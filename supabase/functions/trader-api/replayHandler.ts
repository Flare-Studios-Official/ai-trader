// Previous Market Trading replay handler (trader-api /replay/run).
//
// Guarantees:
//  - Index replays trade REAL option candles for the contract listed on the trade date. If the
//    probe contracts (ATM CE and PE) cannot be obtained, the replay is refused with 422 and nothing
//    is estimated.
//  - Spot replays (Bitcoin, cash equities) use real underlying candles, and the traded instrument is
//    the underlying itself.
//  - Every saved replay records its data source, contract, expiry, data quality, and modelled
//    assumptions. Legacy rows remain labelled SYNTHETIC_LEGACY or LEGACY_UNVERIFIED.
//  - This handler never writes to paper_account. The replay uses its own simulated account.

import { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { jsonResponse } from "../_shared/auth.ts";
import { CandleBar, CORE_INDICES, fetchAngelHistoricalCandlesForDate } from "../_shared/angelOne.ts";
import { fetchBitcoinHistoricalCandlesForDate, fetchUsdInrRate } from "../_shared/cryptoFeed.ts";
import { isCryptoInstrument, NSE_HOLIDAYS_2026 } from "../_shared/marketSessions.ts";
import { computeSmartScalpSignal, evaluateDynamicExit, STRATEGY_VERSION } from "../_shared/quantEngine.ts";
import { calcCharges } from "../_shared/replayCharges.ts";
import { runReplay, meanTrueRange } from "../_shared/replayEngine.ts";
import type { Bar, Decision, ExitDecision, PositionView, ReplayConfig, ReplayHooks, SeriesResult } from "../_shared/replayEngine.ts";
import {
  ANGEL_ONE_OPTION_PROVIDER,
  assessSeries,
  OPTION_INTERVALS,
  sessionBoundsSec,
} from "../_shared/historicalOptions.ts";
import type { OptionContract, SeriesQuality } from "../_shared/historicalOptions.ts";
import { selectRegimePolicy, evaluateEntryPolicy, getRiskProfilePct } from "../_shared/aiEntryPolicy.ts";

export const ENGINE_VERSION = `replay_engine_v1 (${STRATEGY_VERSION})`;
const IST_MS = 19800 * 1000;
const MAX_LOTS_INDEX = 10;
const SIGNAL_LOG_CAP = 300;

type ResolvedSpec = {
  symbol: string;
  name: string;
  exchange: string;
  token: string;
  lotSize: number;
  instrumenttype: string;
};

interface Risk {
  initialCapital: number;
  riskPerTradePct: number;
  maxDailyLossInr: number;
  maxTradesPerDay: number;
}

interface SignalLogEntry {
  time: string;
  decision: "BUY" | "SELL" | "WAIT";
  strategy: string;
  buyScore: number;
  sellScore: number;
  regime: string;
  trend: string;
  reasons: string[];
  blockers: string[];
  breakdown: unknown;
}

const dayKeyOf = (sec: number) => new Date(sec * 1000 + IST_MS).toISOString().slice(0, 10);
const minuteOfDayOf = (sec: number) => Math.floor(((sec * 1000 + IST_MS) % 86_400_000) / 60_000);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const refuse = (code: string, message: string, details: Record<string, unknown> = {}) =>
  jsonResponse({ ok: false, error_code: code, error: message, details }, 422);

function buildRisk(account: any, body: any): Risk {
  const req = Number(body?.initial_capital);
  const profilePct = body?.risk_profile ? getRiskProfilePct(String(body.risk_profile)) : Number(account.risk_per_trade_pct || 1);
  return {
    initialCapital: Number.isFinite(req) && req >= 10000 ? req : 30000,
    riskPerTradePct: clamp(profilePct, 0.05, 5),
    maxDailyLossInr: Math.max(100, Number(account.max_daily_loss_amount || 5000)),
    maxTradesPerDay: clamp(Math.round(Number(account.max_trades_per_day || 20)), 1, 100),
  };
}

/** Shared decision: computeSmartScalpSignal + evaluateEntryPolicy on CLOSED bars only. */
function decideFromHistory(
  history: Bar[],
  tfSec: number,
  htf15: CandleBar[],
  recent: Array<{ view: "LONG" | "SHORT"; netInr: number; entryTimeSec: number; exitTimeSec: number }>,
  log: SignalLogEntry[],
  applySessionWindow: boolean
): Decision | null {
  const bar = history[history.length - 1];
  // Only 15m candles that closed at or before the current bar's close (no future data).
  const slice15 = htf15.filter((c) => c.time + 900 <= bar.time + tfSec);
  const sig = computeSmartScalpSignal(history as CandleBar[], bar.close, slice15);
  const pol = evaluateEntryPolicy(
    { sig, minuteOfDay: minuteOfDayOf(bar.time), nowSec: bar.time, recent, applySessionWindow },
    selectRegimePolicy(sig.marketRegime)
  );
  if (log.length < SIGNAL_LOG_CAP) {
    log.push({
      time: new Date(bar.time * 1000).toISOString(),
      decision: pol.direction,
      strategy: pol.setupType,
      buyScore: sig.buyScore,
      sellScore: sig.sellScore,
      regime: sig.marketRegime,
      trend: sig.marketTrend,
      reasons: [`Strategy: ${pol.setupType}`, ...pol.reasons, sig.decisionReason],
      blockers: pol.blockers,
      breakdown: sig.breakdown,
    });
  }
  if (pol.direction === "WAIT") return null;
  return {
    direction: pol.direction === "BUY" ? "LONG" : "SHORT",
    regime: sig.marketRegime,
    score: pol.score,
    reasons: [`Strategy: ${pol.setupType}`, ...pol.reasons, sig.decisionReason],
  };
}

/** Dynamic exit on CLOSED bars using the existing quantEngine exit logic, applied to the traded series. */
function exitFromDynamic(
  contractBars: Bar[],
  k: number,
  p: PositionView,
  isCrypto: boolean,
  fx: number,
  tfSec: number,
  chargeSegment: "NFO_OPTIONS" | "NSE_EQUITY_INTRADAY" | "CRYPTO_SPOT"
): ExitDecision {
  const atr = meanTrueRange(contractBars, k, 14, 4);
  const takeProfit = Number.isFinite(atr) && atr > 0
    ? (p.posDir === "LONG" ? p.entryPx + atr * 2.8 : p.entryPx - atr * 2.8)
    : 0;
  const ed = evaluateDynamicExit({
    isLong: p.posDir === "LONG",
    entryPrice: p.entryPx,
    livePrice: contractBars[k].close,
    currentStopLoss: p.stop,
    candles: contractBars.slice(0, k + 1) as CandleBar[],
    isCrypto,
    qty: p.qty,
    usdInrRate: fx,
    openedAtMs: p.entryTimeSec * 1000,
    nowMs: contractBars[k].time * 1000,
    timeframeMin: Math.max(1, Math.round(tfSec / 60)),
    chargeSegment,
    takeProfit,
  });
  if (ed.action === "EXIT_NOW") return { action: "EXIT", reason: ed.reason };
  if (ed.action === "PROTECT_PROFIT") return { action: "TRAIL", nextStop: ed.nextStopLoss, reason: ed.reason };
  return { action: "HOLD" };
}

function sessionRowFields(args: {
  account: any;
  displaySymbol: string;
  exchange: string;
  dateYmd: string;
  tf: string;
  risk: Risk;
  result: Awaited<ReturnType<typeof runReplay>>;
  candleCount: number;
  signals: SignalLogEntry[];
  replayMode: "REAL_OPTIONS" | "REAL_SPOT";
  dataSource: string;
  contracts: Array<{ symbol: string; token: string; expiryDate: string }>;
  fallbackToken: string;
  dataQuality: Record<string, unknown>;
  assumptions: Record<string, unknown>;
}) {
  const m = args.result.metrics;
  return {
    account_id: args.account.id,
    symbol: args.displaySymbol,
    exchange: args.exchange,
    session_date: args.dateYmd,
    timeframe: args.tf,
    strategy_version: STRATEGY_VERSION,
    status: "COMPLETED",
    initial_capital: args.risk.initialCapital,
    final_capital: args.result.finalCash,
    net_pnl: m.netPnlInr,
    total_trades: m.totalTrades,
    wins: m.wins,
    losses: m.losses,
    win_rate: m.winRatePct,
    max_drawdown: args.result.maxDrawdownInr,
    profit_factor: m.profitFactor ?? 0,
    candles_count: args.candleCount,
    trades_json: args.result.trades,
    signals_json: args.signals,
    replay_mode: args.replayMode,
    engine_version: ENGINE_VERSION,
    data_source: args.dataSource,
    contract_symbol: args.contracts.map((c) => c.symbol).join(", ") || args.displaySymbol,
    contract_token: args.contracts.map((c) => c.token).join(", ") || args.fallbackToken,
    contract_expiry: args.contracts.map((c) => c.expiryDate).join(", ") || null,
    data_quality: args.dataQuality,
    assumptions: args.assumptions,
  };
}

export async function handleReplayRun(
  supabase: SupabaseClient,
  body: any,
  resolveSpec: (symbol: string) => Promise<ResolvedSpec | null>,
  todayIst: string
): Promise<Response> {
  const symbol = String(body?.symbol || "NIFTY").trim().toUpperCase();
  const dateYmd = String(body?.date || todayIst).trim();
  const tf = String(body?.timeframe || "5m").trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) return jsonResponse({ ok: false, error: "date must be YYYY-MM-DD" }, 400);
  const tfSpec = OPTION_INTERVALS[tf];
  if (!tfSpec) return jsonResponse({ ok: false, error: `Unsupported timeframe ${tf}. Use 1m, 3m, 5m or 15m.` }, 400);
  const tfSec = tfSpec.seconds;

  const isCrypto = isCryptoInstrument(symbol);
  if (!isCrypto) {
    const dow = new Date(`${dateYmd}T12:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) {
      return jsonResponse({ ok: false, error: `${dateYmd} is a ${dow === 0 ? "Sunday" : "Saturday"}. NSE/BSE are closed.` }, 400);
    }
    if (NSE_HOLIDAYS_2026[dateYmd]) {
      return jsonResponse({ ok: false, error: `${dateYmd} is an NSE/BSE holiday (${NSE_HOLIDAYS_2026[dateYmd]}).` }, 400);
    }
  }

  const { data: account } = await supabase.from("paper_account").select("*").eq("id", "default").single();
  if (!account) return jsonResponse({ ok: false, error: "Account not found" }, 404);
  const risk = buildRisk(account, body);

  // ---------- Bitcoin (24/7 spot) ----------
  if (isCrypto) {
    const [main, m15] = await Promise.all([
      fetchBitcoinHistoricalCandlesForDate(dateYmd, tf),
      fetchBitcoinHistoricalCandlesForDate(dateYmd, "15m"),
    ]);
    if (!main.ok) return refuse("SPOT_DATA_UNAVAILABLE", main.error, { symbol: "BITCOIN", date: dateYmd });
    const fx = await fetchUsdInrRate(supabase);
    return runSpotReplay({
      supabase, account, risk, dateYmd, tf, tfSec,
      kind: "CRYPTO",
      displaySymbol: "BITCOIN",
      exchange: "CRYPTO",
      token: "BTCUSDT",
      main: { candles: main.candles as CandleBar[], sessionStartSec: main.sessionStartSec, sessionEndSec: main.sessionEndSec, source: main.source },
      htf15: m15.ok ? (m15.candles as CandleBar[]) : [],
      htf15Available: m15.ok,
      fx,
    });
  }

  // ---------- Index options ----------
  const core = CORE_INDICES[symbol];
  if (core) {
    return runIndexOptionReplay({ supabase, account, risk, symbol, core, dateYmd, tf, tfSec });
  }

  // ---------- Cash equities (spot) ----------
  const spec = await resolveSpec(symbol);
  if (!spec) return jsonResponse({ ok: false, error: `Unknown instrument '${symbol}'` }, 404);
  if (spec.instrumenttype !== "EQ") {
    return jsonResponse({
      ok: false,
      error: `Historical replay supports NIFTY-family index options, cash equities (EQ) and Bitcoin. '${symbol}' (${spec.instrumenttype}) is not supported.`,
    }, 400);
  }
  const main = await fetchAngelHistoricalCandlesForDate(supabase, spec.exchange, spec.token, dateYmd, tf);
  if (!main.ok) return refuse("SPOT_DATA_UNAVAILABLE", main.error, { symbol, date: dateYmd });
  const m15 = tf === "15m" ? main : await fetchAngelHistoricalCandlesForDate(supabase, spec.exchange, spec.token, dateYmd, "15m");
  return runSpotReplay({
    supabase, account, risk, dateYmd, tf, tfSec,
    kind: "EQUITY",
    displaySymbol: symbol,
    exchange: spec.exchange,
    token: spec.token,
    main: { candles: main.candles as CandleBar[], sessionStartSec: main.sessionStartSec, sessionEndSec: main.sessionEndSec, source: "Angel One SmartAPI Historical" },
    htf15: m15.ok ? (m15.candles as CandleBar[]) : [],
    htf15Available: m15.ok,
    fx: 1,
  });
}

async function runSpotReplay(a: {
  supabase: SupabaseClient;
  account: any;
  risk: Risk;
  dateYmd: string;
  tf: string;
  tfSec: number;
  kind: "CRYPTO" | "EQUITY";
  displaySymbol: string;
  exchange: string;
  token: string;
  main: { candles: CandleBar[]; sessionStartSec: number; sessionEndSec: number; source?: string };
  htf15: CandleBar[];
  htf15Available: boolean;
  fx: number;
}): Promise<Response> {
  const { main, kind, risk, fx } = a;
  const isCrypto = kind === "CRYPTO";
  const sessionCandles = main.candles.filter((c) => c.time >= main.sessionStartSec && c.time < main.sessionEndSec);
  const q = assessSeries(sessionCandles, main.sessionStartSec, main.sessionEndSec, a.tfSec);
  if (!q.passed) {
    return refuse("UNDERLYING_DATA_QUALITY_FAILED", `Underlying candles for ${a.displaySymbol} ${a.dateYmd} failed quality checks: ${q.failures.join("; ")}`, { quality: q });
  }

  const chargeSegment = isCrypto ? "CRYPTO_SPOT" : "NSE_EQUITY_INTRADAY";
  const cfg: ReplayConfig = {
    instrumentMode: "SPOT",
    initialCapital: risk.initialCapital,
    fxMult: isCrypto ? fx : 1,
    riskPerTradePct: risk.riskPerTradePct,
    maxDailyLossInr: risk.maxDailyLossInr,
    maxTradesPerDay: risk.maxTradesPerDay,
    unitsPerLot: 1,
    allowFractional: isCrypto,
    maxLots: isCrypto ? 1e9 : 1e7,
    tick: isCrypto ? 0.01 : 0.05,
    stopAtrMult: 2.0,
    minStopTicks: 10,
    cooldownBarsAfterLoss: 6,
    cooldownBarsAfterWin: 2,
    warmupBars: 25,
    sessionStartSec: main.sessionStartSec,
    sessionEndSec: main.sessionEndSec,
    entryStartMin: isCrypto ? 0 : 9 * 60 + 35,
    entryEndMin: isCrypto ? 1440 : 15 * 60 + 10,
    squareOffMin: isCrypto ? null : 15 * 60 + 15,
    allowShort: isCrypto,
    requireContractVolume: false,
    spreadPct: isCrypto ? 0.0005 : 0.001,
    slippagePct: 0.0005,
    chargeFn: (side, turnover) => calcCharges(chargeSegment, side, turnover).total,
    dayKey: dayKeyOf,
    minuteOfDay: minuteOfDayOf,
  };

  const signals: SignalLogEntry[] = [];
  const hooks: ReplayHooks = {
    decide: (_i, history, ctx) => decideFromHistory(history, a.tfSec, a.htf15, ctx.recentClosed, signals, !isCrypto),
    selectContract: () => ({ key: "SPOT", label: a.displaySymbol }),
    ensureSeries: async (): Promise<SeriesResult> => ({ ok: true, bars: main.candles, unitsPerLot: 1 }),
    exitDecide: ({ contractBars, k, position }) => exitFromDynamic(contractBars, k, position, isCrypto, fx, a.tfSec, chargeSegment),
  };

  const result = await runReplay(main.candles, cfg, hooks);
  const warnings: string[] = [];
  if (!a.htf15Available) warnings.push("15-minute higher-timeframe candles unavailable; policy ran without HTF bias (reported, not hidden)");

  const row = sessionRowFields({
    account: a.account,
    displaySymbol: a.displaySymbol,
    exchange: a.exchange,
    dateYmd: a.dateYmd,
    tf: a.tf,
    risk,
    result,
    candleCount: sessionCandles.length,
    signals,
    replayMode: "REAL_SPOT",
    dataSource: main.source || "Angel One SmartAPI Historical",
    contracts: [],
    fallbackToken: a.token,
    dataQuality: {
      underlying: q,
      contracts: [],
      unavailable_contracts: result.unavailableContracts,
      missing_entry_bars: result.missingEntryBars,
      missing_contract_bars_while_open: result.missingContractBars,
      is_real_market_data: true,
      warnings,
    },
    assumptions: {
      engine_version: ENGINE_VERSION,
      execution: "Decision on closed bar; entry at next bar open; stop intrabar at stop level (gap fills at open); dynamic exit on closed bar executes at next bar open; end-of-data exits labelled",
      spread_pct_full: cfg.spreadPct,
      slippage_pct: cfg.slippagePct,
      spread_source: "MODELLED. No historical bid/ask is available from the configured source.",
      charge_schedule: "ASSUMED. See replayCharges.ts. Verify against current broker and exchange schedules.",
      charge_segment: chargeSegment,
      stop_method: `mean true range (14 bars) x ${cfg.stopAtrMult}, minimum ${cfg.minStopTicks} ticks`,
      drawdown_basis: "mark-to-market at bar closes, excluding estimated exit charges",
      dynamic_exit_charge_estimate: "quantEngine.evaluateDynamicExit uses segment-aware calcCharges",
      capital: risk.initialCapital,
      risk_per_trade_pct: risk.riskPerTradePct,
      max_daily_loss_inr: risk.maxDailyLossInr,
      max_trades_per_day: risk.maxTradesPerDay,
      profit_factor_note: result.metrics.profitFactor === null ? "undefined: no losing trades" : null,
      direction_mode: isCrypto ? "long and short (unlevered spot)" : "long only (cash equity)",
    },
  });
  return saveAndRespond(a.supabase, row, result, signals, q);
}

async function runIndexOptionReplay(a: {
  supabase: SupabaseClient;
  account: any;
  risk: Risk;
  symbol: string;
  core: (typeof CORE_INDICES)[string];
  dateYmd: string;
  tf: string;
  tfSec: number;
}): Promise<Response> {
  const { supabase, risk, symbol, core, dateYmd, tf, tfSec } = a;
  const step = core.strikeStep;

  const main = await fetchAngelHistoricalCandlesForDate(supabase, core.exchange, core.token, dateYmd, tf);
  if (!main.ok) return refuse("UNDERLYING_DATA_UNAVAILABLE", main.error, { symbol, date: dateYmd });
  const m15 = tf === "15m" ? main : await fetchAngelHistoricalCandlesForDate(supabase, core.exchange, core.token, dateYmd, "15m");
  const htf15 = m15.ok ? (m15.candles as CandleBar[]) : [];

  const sessionCandles = (main.candles as CandleBar[]).filter((c) => c.time >= main.sessionStartSec && c.time < main.sessionEndSec);
  const underlyingQ = assessSeries(sessionCandles, main.sessionStartSec, main.sessionEndSec, tfSec);
  if (!underlyingQ.passed) {
    return refuse("UNDERLYING_DATA_QUALITY_FAILED", `Underlying ${symbol} ${dateYmd} failed quality checks: ${underlyingQ.failures.join("; ")}`, { quality: underlyingQ });
  }

  type OptRec =
    | { ok: true; bars: Bar[]; unitsPerLot: number; contract: OptionContract; quality: SeriesQuality; strike: number; optionType: "CE" | "PE" }
    | { ok: false; code: string; reason: string; strike: number; optionType: "CE" | "PE" };
  const cache = new Map<string, OptRec>();

  async function loadOption(optionType: "CE" | "PE", strike: number): Promise<OptRec> {
    const key = `${optionType}|${strike}`;
    const hit = cache.get(key);
    if (hit) return hit;
    let rec: OptRec;
    const lookup = await ANGEL_ONE_OPTION_PROVIDER.resolveContract(supabase, symbol, core.optionExch, optionType, strike, dateYmd);
    if (!lookup.ok) {
      rec = { ok: false, code: lookup.code, reason: lookup.reason, strike, optionType };
    } else if (!(lookup.contract.lotSize > 0)) {
      rec = { ok: false, code: "LOT_SIZE_MISSING", reason: `Scrip master has no lot size for ${lookup.contract.symbol}`, strike, optionType };
    } else {
      const hist = await ANGEL_ONE_OPTION_PROVIDER.fetchCandles(supabase, lookup.contract, dateYmd, tf);
      if (!hist.ok) {
        rec = { ok: false, code: hist.code, reason: hist.reason, strike, optionType };
      } else {
        const q = assessSeries(hist.candles, main.sessionStartSec, main.sessionEndSec, tfSec, hist.droppedDuplicates);
        rec = q.passed
          ? { ok: true, bars: hist.candles, unitsPerLot: lookup.contract.lotSize, contract: lookup.contract, quality: q, strike, optionType }
          : { ok: false, code: "DATA_QUALITY_FAILED", reason: q.failures.join("; "), strike, optionType };
      }
    }
    cache.set(key, rec);
    return rec;
  }

  // Probe: at least one of ATM CE or PE at session open must be real and usable.
  const probeAtm = Math.round(sessionCandles[0].open / step) * step;
  const probeCE = await loadOption("CE", probeAtm);
  const probePE = await loadOption("PE", probeAtm);
  if (!probeCE.ok && !probePE.ok) {
    const failed = [probeCE, probePE].filter((p) => !p.ok).map((p) => ({ strike: p.strike, optionType: p.optionType, code: p.code, reason: p.reason }));
    return refuse(
      "REAL_OPTION_DATA_UNAVAILABLE",
      `Real historical option candles could not be obtained for ${symbol} ${dateYmd} (ATM ${probeAtm}). The replay was NOT run. No estimated prices were substituted.`,
      {
        provider: ANGEL_ONE_OPTION_PROVIDER.name,
        probes: failed,
        note: "Angel One's SmartAPI forum states historical data is not provided for expired F&O contracts. Availability for a given date depends on the provider and instrument_master.",
      }
    );
  }
  const lotProbe = probeCE.ok ? probeCE.unitsPerLot : probePE.ok ? probePE.unitsPerLot : 1;

  const cfg: ReplayConfig = {
    instrumentMode: "OPTION_LONG",
    initialCapital: risk.initialCapital,
    fxMult: 1,
    riskPerTradePct: risk.riskPerTradePct,
    maxDailyLossInr: risk.maxDailyLossInr,
    maxTradesPerDay: risk.maxTradesPerDay,
    unitsPerLot: lotProbe,
    allowFractional: false,
    maxLots: MAX_LOTS_INDEX,
    tick: 0.05,
    stopAtrMult: 1.8,
    minStopTicks: 8,
    cooldownBarsAfterLoss: 6,
    cooldownBarsAfterWin: 2,
    warmupBars: 25,
    sessionStartSec: main.sessionStartSec,
    sessionEndSec: main.sessionEndSec,
    entryStartMin: 9 * 60 + 35,
    entryEndMin: 14 * 60 + 45,
    squareOffMin: 15 * 60 + 15,
    allowShort: false,
    requireContractVolume: true,
    spreadPct: 0.01,
    slippagePct: 0.0025,
    chargeFn: (side, turnover) => calcCharges("NFO_OPTIONS", side, turnover).total,
    dayKey: dayKeyOf,
    minuteOfDay: minuteOfDayOf,
  };

  const signals: SignalLogEntry[] = [];
  const hooks: ReplayHooks = {
    decide: (_i, history, ctx) => decideFromHistory(history, tfSec, htf15, ctx.recentClosed, signals, true),
    selectContract: (_i, history, dec) => {
      const bar = history[history.length - 1];
      const strike = Math.round(bar.close / step) * step;
      const ot: "CE" | "PE" = dec.direction === "LONG" ? "CE" : "PE";
      return { key: `${ot}|${strike}`, label: `${symbol} ${strike} ${ot}`, meta: { optionType: ot, strike } };
    },
    ensureSeries: async (c): Promise<SeriesResult> => {
      const ot = c.meta?.optionType as "CE" | "PE";
      const strike = Number(c.meta?.strike);
      const rec = await loadOption(ot, strike);
      if (!rec.ok) return { ok: false, reason: `${rec.code}: ${rec.reason}` };
      return { ok: true, bars: rec.bars, unitsPerLot: rec.unitsPerLot };
    },
    exitDecide: ({ contractBars, k, position }) => exitFromDynamic(contractBars, k, position, false, 1, tfSec, "NFO_OPTIONS"),
  };

  const result = await runReplay(main.candles as Bar[], cfg, hooks);

  const okRecs = Array.from(cache.values()).filter((r): r is Extract<OptRec, { ok: true }> => r.ok);
  const failedRecs = Array.from(cache.values()).filter((r) => !r.ok);
  const contracts = okRecs.map((r) => ({
    symbol: r.contract.symbol,
    token: r.contract.token,
    expiryDate: r.contract.expiryDate,
    lotSize: r.unitsPerLot,
    strike: r.strike,
    optionType: r.optionType,
    candles: r.bars.length,
    quality: r.quality,
  }));

  const row = sessionRowFields({
    account: a.account,
    displaySymbol: symbol,
    exchange: core.exchange,
    dateYmd,
    tf,
    risk,
    result,
    candleCount: sessionCandles.length,
    signals,
    replayMode: "REAL_OPTIONS",
    dataSource: `${ANGEL_ONE_OPTION_PROVIDER.name}; underlying ${main.ok ? "Angel One SmartAPI Historical" : ""}`,
    contracts: contracts.map((c) => ({ symbol: c.symbol, token: c.token, expiryDate: c.expiryDate })),
    fallbackToken: core.token,
    dataQuality: {
      underlying: underlyingQ,
      contracts: contracts.map((c) => ({ symbol: c.symbol, strike: c.strike, optionType: c.optionType, expiry: c.expiryDate, candles: c.candles, quality: c.quality })),
      unavailable_contracts: [
        ...failedRecs.map((r) => ({ strike: r.strike, optionType: r.optionType, code: r.code, reason: r.reason })),
        ...result.unavailableContracts,
      ],
      missing_entry_bars: result.missingEntryBars,
      missing_contract_bars_while_open: result.missingContractBars,
      is_real_market_data: true,
      warnings: m15Warnings(m15.ok),
    },
    assumptions: {
      engine_version: ENGINE_VERSION,
      execution: "Decision on closed underlying bar; entry at next bar OPEN of the contract (same timestamp); stop intrabar at stop level (gap fills at open); dynamic exit on closed contract bar executes at next bar open; square-off at next bar open after the square-off minute",
      spread_pct_full: cfg.spreadPct,
      slippage_pct: cfg.slippagePct,
      spread_source: "MODELLED. No historical bid/ask is available from the configured source. Fills are NOT at real quotes.",
      charge_schedule: "ASSUMED. See replayCharges.ts (NFO options). Verify against current broker and exchange schedules.",
      charge_segment: "NFO_OPTIONS",
      lot_size_source: "instrument_master (current scrip master). Historical lot-size changes are not modelled.",
      contract_selection: "ATM strike at closed decision bar; CE for LONG view, PE for SHORT view; expiry = earliest expiry on or after trade date (as-of-date, from instrument_master)",
      stop_method: `mean true range of the OPTION series (14 bars, minimum 4) x ${cfg.stopAtrMult}, minimum ${cfg.minStopTicks} ticks`,
      drawdown_basis: "mark-to-market of the option close at bar closes, excluding estimated exit charges",
      dynamic_exit_charge_estimate: "quantEngine.evaluateDynamicExit uses segment-aware calcCharges",
      capital: risk.initialCapital,
      risk_per_trade_pct: risk.riskPerTradePct,
      max_daily_loss_inr: risk.maxDailyLossInr,
      max_trades_per_day: risk.maxTradesPerDay,
      profit_factor_note: result.metrics.profitFactor === null ? "undefined: no losing trades" : null,
      provider: ANGEL_ONE_OPTION_PROVIDER.name,
    },
  });
  return saveAndRespond(supabase, row, result, signals, underlyingQ, contracts, failedRecs);
}

function m15Warnings(ok: boolean): string[] {
  return ok ? [] : ["15-minute higher-timeframe candles unavailable; policy ran without HTF bias (reported, not hidden)"];
}

async function saveAndRespond(
  supabase: SupabaseClient,
  row: Record<string, unknown>,
  result: Awaited<ReturnType<typeof runReplay>>,
  signals: SignalLogEntry[],
  underlyingQ: SeriesQuality,
  contracts: unknown[] = [],
  failedRecs: unknown[] = []
): Promise<Response> {
  const { data: saved, error } = await supabase.from("replay_sessions").insert(row).select("*").single();
  if (error) return jsonResponse({ ok: false, error: `Replay computed but could not be saved: ${error.message}` }, 500);
  return jsonResponse({
    ok: true,
    session: saved,
    metrics: result.metrics,
    skipped: result.skipped,
    contracts,
    unavailableContracts: [...failedRecs, ...result.unavailableContracts],
    underlyingQuality: underlyingQ,
    signalsLogged: signals.length,
  });
}
