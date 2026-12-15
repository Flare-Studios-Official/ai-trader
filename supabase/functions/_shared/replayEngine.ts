// Chronological replay engine. Pure logic: no I/O, so it can be unit-tested directly.
//
// Execution model (candle-based, no look-ahead):
//  - A decision uses only CLOSED bar i (history = bars[0..i]).
//  - Entry fills at the OPEN of bar i+1, using the contract's bar with the same timestamp.
//    If that contract bar is missing, the entry is skipped and counted. No substitution.
//  - Stop-loss is checked on every bar. If the bar OPENS through the stop, the fill is the open
//    (gap). Otherwise a bar that trades through the stop fills at the stop level. Adverse slippage
//    is applied to every stop fill. Using only OHLC, a stop and a profit target inside one bar cannot
//    be ordered, so this engine has no profit target; exits come from the stop or from the
//    closed-bar exit policy.
//  - Dynamic exits and square-off are decided on CLOSED bars and execute at the NEXT bar's open.
//  - Trailing stops only move in the favourable direction, and only from the next bar onward.
//  - Spread and slippage are MODELLED (no historical bid/ask is available). They are reported as
//    assumptions in the replay output.
//  - Drawdown is mark-to-market at each bar close (excluding estimated exit charges).

import type { ChargeSide } from "./replayCharges.ts";

export interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** LONG = bullish view, SHORT = bearish view. For option replays, SHORT view buys a PE. */
export type View = "LONG" | "SHORT";

export interface ReplayConfig {
  instrumentMode: "OPTION_LONG" | "SPOT";
  initialCapital: number;
  fxMult: number; // quote currency -> INR (1 for INR instruments, USD/INR for crypto)
  riskPerTradePct: number; // % of current equity risked per trade (no minimum-risk floor)
  maxDailyLossInr: number; // realized loss limit per IST day; blocks new entries once reached
  maxTradesPerDay: number;
  unitsPerLot: number; // default units per lot when the series does not provide one
  allowFractional: boolean;
  maxLots: number;
  tick: number;
  stopAtrMult: number;
  atrMinTr?: number; // minimum true-range values before a stop distance is valid (default 4)
  minStopTicks: number;
  cooldownBarsAfterLoss: number;
  cooldownBarsAfterWin: number;
  warmupBars: number;
  sessionStartSec: number;
  sessionEndSec: number;
  entryStartMin: number; // IST minutes from midnight, inclusive
  entryEndMin: number; // exclusive
  squareOffMin: number | null; // exit at next bar open once a bar at/after this minute closes
  allowShort: boolean; // only relevant to SPOT mode
  requireContractVolume: boolean;
  spreadPct: number; // full modelled spread; half applied per side
  slippagePct: number; // extra adverse slippage per fill
  chargeFn: (side: ChargeSide, turnoverInr: number) => number;
  dayKey: (timeSec: number) => string;
  minuteOfDay: (timeSec: number) => number;
}

export interface Decision {
  direction: View;
  regime: string;
  strategy?: string;
  qualityTier?: string;
  score: number;
  reasons: string[];
}

export interface Contract {
  key: string;
  label: string;
  meta?: Record<string, unknown>;
}

export type SeriesResult =
  | { ok: true; bars: Bar[]; unitsPerLot?: number; source?: string }
  | { ok: false; reason: string };

export interface PositionView {
  posDir: "LONG" | "SHORT";
  view: View;
  entryPx: number;
  stop: number;
  target?: number;
  qty: number;
  entryTimeSec: number;
}

export interface ExitDecision {
  action: "HOLD" | "TRAIL" | "EXIT";
  nextStop?: number;
  reason?: string;
}

export interface RecentTrade {
  view: View;
  netInr: number;
  entryTimeSec: number;
  exitTimeSec: number;
}

export interface ReplayHooks {
  decide(i: number, history: Bar[], ctx: { tradesToday: number; recentClosed: RecentTrade[] }): Decision | null;
  selectContract(i: number, history: Bar[], decision: Decision): Contract | null;
  selectContracts?(i: number, history: Bar[], decision: Decision): Contract[];
  ensureSeries(c: Contract): Promise<SeriesResult>;
  computeTarget?: (args: { entryPx: number; stop: number; qty: number; posDir: "LONG" | "SHORT"; stopDist: number }) => number | undefined;
  exitDecide(args: { contractBars: Bar[]; k: number; position: PositionView }): ExitDecision;
}

export interface ClosedTrade {
  contractKey: string;
  label: string;
  view: View;
  posDir: "LONG" | "SHORT";
  qty: number;
  unitsPerLot: number;
  entryTime: number;
  entryPx: number;
  exitTime: number;
  exitPx: number;
  exitReason: string;
  initialStop: number;
  grossInr: number;
  entryCharges: number;
  exitCharges: number;
  netInr: number;
  maeInr: number;
  mfeInr: number;
  regime: string;
  strategy: string;
  qualityTier: string;
  entryReasons: string[];
  barsHeld: number;
}

export interface ReplayMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlInr: number;
  grossProfitInr: number;
  grossLossInr: number;
  profitFactor: number | null; // null when there are no losing trades (undefined, not 99)
  avgWinInr: number;
  avgLossInr: number; // negative or zero
  expectancyInr: number;
  longestLosingStreak: number;
  totalChargesInr: number;
  avgHoldBars: number;
  recoveryFactor: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  byRegime: Record<string, { trades: number; netInr: number }>;
  byStrategy: Record<string, { trades: number; wins: number; netInr: number; chargesInr: number }>;
}

export interface ReplayResult {
  trades: ClosedTrade[];
  finalCash: number;
  metrics: ReplayMetrics;
  skipped: Record<string, number>;
  unavailableContracts: Array<{ key: string; reason: string }>;
  missingContractBars: number;
  missingEntryBars: number;
  maxDrawdownInr: number;
  maxDrawdownPct: number;
  peakEquityInr: number;
}

interface SeriesEntry {
  bars: Bar[];
  idx: Map<number, number>;
  unitsPerLot: number;
}

interface PendingEntry {
  contract: Contract;
  view: View;
  regime: string;
  strategy: string;
  qualityTier: string;
  reasons: string[];
  stopDist: number;
}

interface OpenPosition {
  contractKey: string;
  label: string;
  view: View;
  posDir: "LONG" | "SHORT";
  entryPx: number;
  entryTime: number;
  entryIdx: number;
  stop: number;
  initialStop: number;
  target?: number;
  qty: number;
  unitsPerLot: number;
  inv: number;
  entryCharges: number;
  maeInr: number;
  mfeInr: number;
  regime: string;
  strategy: string;
  qualityTier: string;
  entryReasons: string[];
}

const round2 = (v: number) => Math.round(v * 100) / 100;

export function roundTick(cfg: Pick<ReplayConfig, "tick">, px: number, dir: "UP" | "DOWN"): number {
  const t = cfg.tick;
  const v = dir === "UP" ? Math.ceil(px / t - 1e-9) * t : Math.floor(px / t + 1e-9) * t;
  return Math.max(t, round2(v));
}

export function buyFill(cfg: ReplayConfig, px: number): number {
  return roundTick(cfg, px * (1 + cfg.spreadPct / 2 + cfg.slippagePct), "UP");
}

export function sellFill(cfg: ReplayConfig, px: number): number {
  return roundTick(cfg, px * (1 - cfg.spreadPct / 2 - cfg.slippagePct), "DOWN");
}

/**
 * Mean true range over up to `period` bars ending at endIdx. Uses only bars <= endIdx.
 * Returns NaN when fewer than `minTr` true-range values are available. Simple mean, not Wilder, so
 * option series that start at 09:15 still produce a stop distance once a few bars exist.
 */
export function meanTrueRange(bars: Bar[], endIdx: number, period = 14, minTr = 4): number {
  if (endIdx < 1) return NaN;
  const start = Math.max(1, endIdx - period + 1);
  let sum = 0;
  let count = 0;
  for (let j = start; j <= endIdx; j++) {
    const b = bars[j];
    const pc = bars[j - 1].close;
    sum += Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    count++;
  }
  if (count < minTr) return NaN;
  return sum / count;
}

export function contractVolumeOk(bars: Bar[], k: number): boolean {
  if (!(bars[k].volume > 0)) return false;
  const start = Math.max(0, k - 9);
  let sum = 0;
  for (let j = start; j <= k; j++) sum += bars[j].volume;
  return sum > 0;
}

export function computeMetrics(trades: ClosedTrade[], initialCapital: number, finalCash: number, maxDrawdownInr = 0): ReplayMetrics {
  const wins = trades.filter((t) => t.netInr > 0);
  const losses = trades.filter((t) => t.netInr <= 0);
  const grossProfit = wins.reduce((s, t) => s + t.netInr, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netInr, 0));
  let streak = 0;
  let longest = 0;
  for (const t of trades) {
    if (t.netInr <= 0) {
      streak++;
      if (streak > longest) longest = streak;
    } else {
      streak = 0;
    }
  }
  const byRegime: Record<string, { trades: number; netInr: number }> = {};
  const byStrategy: Record<string, { trades: number; wins: number; netInr: number; chargesInr: number }> = {};
  for (const t of trades) {
    const r = byRegime[t.regime] ?? { trades: 0, netInr: 0 };
    r.trades++;
    r.netInr = round2(r.netInr + t.netInr);
    byRegime[t.regime] = r;

    const stKey = t.strategy || "UNKNOWN";
    const st = byStrategy[stKey] ?? { trades: 0, wins: 0, netInr: 0, chargesInr: 0 };
    st.trades++;
    if (t.netInr > 0) st.wins++;
    st.netInr = round2(st.netInr + t.netInr);
    st.chargesInr = round2(st.chargesInr + t.entryCharges + t.exitCharges);
    byStrategy[stKey] = st;
  }
  const net = round2(finalCash - initialCapital);
  const avgHoldBars = trades.length ? Math.round((trades.reduce((s, t) => s + t.barsHeld, 0) / trades.length) * 10) / 10 : 0;
  const recoveryFactor = maxDrawdownInr > 0 ? Math.round((net / maxDrawdownInr) * 100) / 100 : null;

  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;
  if (trades.length >= 3) {
    const rets = trades.map((t) => t.netInr / Math.max(1, initialCapital));
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1);
    const std = Math.sqrt(variance);
    if (std > 0) sharpeRatio = Math.round(((mean / std) * Math.sqrt(trades.length)) * 100) / 100;
    const down = rets.filter((r) => r < 0);
    if (down.length >= 2) {
      const downVar = down.reduce((s, r) => s + r ** 2, 0) / down.length;
      const downStd = Math.sqrt(downVar);
      if (downStd > 0) sortinoRatio = Math.round(((mean / downStd) * Math.sqrt(trades.length)) * 100) / 100;
    }
  }

  return {
    totalTrades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: trades.length ? Math.round((wins.length / trades.length) * 1000) / 10 : 0,
    netPnlInr: net,
    grossProfitInr: round2(grossProfit),
    grossLossInr: round2(grossLoss),
    profitFactor: grossLoss > 0 ? Math.round((grossProfit / grossLoss) * 100) / 100 : null,
    avgWinInr: wins.length ? round2(grossProfit / wins.length) : 0,
    avgLossInr: losses.length ? round2(-grossLoss / losses.length) : 0,
    expectancyInr: trades.length ? round2(net / trades.length) : 0,
    longestLosingStreak: longest,
    totalChargesInr: round2(trades.reduce((s, t) => s + t.entryCharges + t.exitCharges, 0)),
    avgHoldBars,
    recoveryFactor,
    sharpeRatio,
    sortinoRatio,
    byRegime,
    byStrategy,
  };
}

export async function runReplay(bars: Bar[], cfg: ReplayConfig, hooks: ReplayHooks): Promise<ReplayResult> {
  const trades: ClosedTrade[] = [];
  const skipped: Record<string, number> = {};
  const unavailable = new Map<string, string>();
  const series = new Map<string, SeriesEntry>();
  const tradesPerDay = new Map<string, number>();
  const realizedPerDay = new Map<string, number>();
  const skip = (reason: string) => {
    skipped[reason] = (skipped[reason] ?? 0) + 1;
  };

  let cash = cfg.initialCapital;
  let peakEquity = cash;
  let maxDdInr = 0;
  let maxDdPct = 0;
  let missingContractBars = 0;
  let missingEntryBars = 0;
  let pos: OpenPosition | undefined;
  let pendingExit: string | undefined;
  let pendingEntry: PendingEntry | undefined;
  let cooldownUntilIdx = -1;

  async function getSeries(c: Contract): Promise<SeriesEntry | undefined> {
    const cached = series.get(c.key);
    if (cached) return cached;
    if (unavailable.has(c.key)) return undefined;
    const r = await hooks.ensureSeries(c);
    if (!r.ok) {
      unavailable.set(c.key, r.reason);
      return undefined;
    }
    const idx = new Map<number, number>();
    r.bars.forEach((b, j) => idx.set(b.time, j));
    const entry: SeriesEntry = { bars: r.bars, idx, unitsPerLot: r.unitsPerLot ?? cfg.unitsPerLot };
    series.set(c.key, entry);
    return entry;
  }

  // Settles a position at exitPx. Pure: returns the figures, the caller updates state.
  function settle(p: OpenPosition, exitPx: number, reason: string, timeSec: number, idx: number) {
    const sg = p.posDir === "LONG" ? 1 : -1;
    const gross = round2((exitPx - p.entryPx) * sg * p.qty * cfg.fxMult);
    const xTurnover = round2(exitPx * p.qty * cfg.fxMult);
    const exitSide: ChargeSide = p.posDir === "LONG" ? "SELL" : "BUY";
    const exitCharges = cfg.chargeFn(exitSide, xTurnover);
    const net = round2(gross - p.entryCharges - exitCharges);
    const trade: ClosedTrade = {
      contractKey: p.contractKey,
      label: p.label,
      view: p.view,
      posDir: p.posDir,
      qty: p.qty,
      unitsPerLot: p.unitsPerLot,
      entryTime: p.entryTime,
      entryPx: p.entryPx,
      exitTime: timeSec,
      exitPx,
      exitReason: reason,
      initialStop: p.initialStop,
      grossInr: gross,
      entryCharges: p.entryCharges,
      exitCharges,
      netInr: net,
      maeInr: round2(p.maeInr),
      mfeInr: round2(p.mfeInr),
      regime: p.regime,
      strategy: p.strategy,
      qualityTier: p.qualityTier,
      entryReasons: p.entryReasons,
      barsHeld: idx - p.entryIdx,
    };
    return { trade, cashCredit: round2(p.inv + gross - exitCharges), net, dayKey: cfg.dayKey(timeSec), idx };
  }

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const dayK = cfg.dayKey(bar.time);
    const inSession = bar.time >= cfg.sessionStartSec && bar.time < cfg.sessionEndSec;

    // 1. Execute a pending entry at this bar's OPEN (decision was made on bar i-1, closed).
    if (pendingEntry !== undefined && pos === undefined) {
      const pe = pendingEntry;
      pendingEntry = undefined;
      const s = series.get(pe.contract.key);
      const k = s ? s.idx.get(bar.time) : undefined;
      if (!s) {
        skip("CONTRACT_SERIES_MISSING");
      } else if (k === undefined) {
        missingEntryBars++;
        skip("ENTRY_BAR_MISSING");
      } else {
        const b = s.bars[k];
        const tradesToday = tradesPerDay.get(dayK) ?? 0;
        const realized = realizedPerDay.get(dayK) ?? 0;
        if (tradesToday >= cfg.maxTradesPerDay) {
          skip("MAX_TRADES_PER_DAY");
        } else if (realized <= -cfg.maxDailyLossInr) {
          skip("DAILY_LOSS_LIMIT");
        } else {
          const posDir: "LONG" | "SHORT" = cfg.instrumentMode === "SPOT" ? pe.view : "LONG";
          const fill = posDir === "LONG" ? buyFill(cfg, b.open) : sellFill(cfg, b.open);
          const stopDist = Math.max(pe.stopDist, cfg.minStopTicks * cfg.tick);
          const stop = posDir === "LONG" ? roundTick(cfg, fill - stopDist, "DOWN") : roundTick(cfg, fill + stopDist, "UP");
          const unitCostInr = fill * cfg.fxMult;
          const riskPerUnitInr = stopDist * cfg.fxMult;
          const riskBudgetInr = (cash * cfg.riskPerTradePct) / 100;
          const unitsPerLot = s.unitsPerLot > 0 ? s.unitsPerLot : cfg.unitsPerLot;
          const lotOk = unitsPerLot > 0;
          // 2% buffer on cash so brokerage and charges still fit.
          let units = Math.min(riskBudgetInr / riskPerUnitInr, cash / (unitCostInr * 1.02));
          units = Math.min(units, cfg.maxLots * unitsPerLot);
          const qty = !lotOk
            ? 0
            : cfg.allowFractional
            ? Math.floor(units * 10000) / 10000
            : Math.floor(units / unitsPerLot) * unitsPerLot;
          if (!(qty > 0)) {
            skip(lotOk ? "INSUFFICIENT_RISK_BUDGET_OR_CASH" : "LOT_SIZE_UNKNOWN");
          } else {
            const inv = round2(qty * unitCostInr);
            const entrySide: ChargeSide = posDir === "LONG" ? "BUY" : "SELL";
            const ec = cfg.chargeFn(entrySide, inv);
            if (inv + ec > cash) {
              skip("INSUFFICIENT_CASH_AFTER_CHARGES");
            } else {
              cash = round2(cash - inv - ec);
              const rawTarget = hooks.computeTarget?.({ entryPx: fill, stop, qty, posDir, stopDist });
              const target = rawTarget && rawTarget > 0 ? roundTick(cfg, rawTarget, posDir === "LONG" ? "DOWN" : "UP") : undefined;
              pos = {
                contractKey: pe.contract.key,
                label: pe.contract.label,
                view: pe.view,
                posDir,
                entryPx: fill,
                entryTime: bar.time,
                entryIdx: i,
                stop,
                initialStop: stop,
                target,
                qty,
                unitsPerLot,
                inv,
                entryCharges: ec,
                maeInr: 0,
                mfeInr: 0,
                regime: pe.regime,
                strategy: pe.strategy,
                qualityTier: pe.qualityTier,
                entryReasons: pe.reasons,
              };
              tradesPerDay.set(dayK, tradesToday + 1);
            }
          }
        }
      }
    }

    // 2. Manage the open position on this bar: pending exit, stop, then closed-bar evaluation.
    if (pos !== undefined) {
      const p = pos;
      const s = series.get(p.contractKey);
      const k = s ? s.idx.get(bar.time) : undefined;
      if (!s || k === undefined) {
        missingContractBars++;
      } else {
        const b = s.bars[k];
        const isLong = p.posDir === "LONG";
        const favPx = isLong ? b.high : b.low;
        const advPx = isLong ? b.low : b.high;
        const barMfe = (favPx - p.entryPx) * (isLong ? 1 : -1) * p.qty * cfg.fxMult;
        const barMae = (advPx - p.entryPx) * (isLong ? 1 : -1) * p.qty * cfg.fxMult;
        if (barMfe > p.mfeInr) p.mfeInr = round2(barMfe);
        if (barMae < p.maeInr) p.maeInr = round2(barMae);
        let exitPx: number | undefined;
        let exitReason = "";
        if (pendingExit !== undefined) {
          exitPx = isLong ? sellFill(cfg, b.open) : buyFill(cfg, b.open);
          exitReason = pendingExit;
          pendingExit = undefined;
        } else if (isLong ? b.open <= p.stop : b.open >= p.stop) {
          exitPx = isLong ? sellFill(cfg, b.open) : buyFill(cfg, b.open);
          exitReason = "STOP_GAP";
        } else if (isLong ? b.low <= p.stop : b.high >= p.stop) {
          exitPx = isLong ? sellFill(cfg, p.stop) : buyFill(cfg, p.stop);
          exitReason = "STOP_HIT";
        } else if (p.target !== undefined && p.target > 0 && (isLong ? b.open >= p.target : b.open <= p.target)) {
          exitPx = isLong ? sellFill(cfg, b.open) : buyFill(cfg, b.open);
          exitReason = "TARGET_GAP";
        } else if (p.target !== undefined && p.target > 0 && (isLong ? b.high >= p.target : b.low <= p.target)) {
          exitPx = isLong ? sellFill(cfg, p.target) : buyFill(cfg, p.target);
          exitReason = "TARGET_HIT";
        }

        if (exitPx !== undefined) {
          const st = settle(p, exitPx, exitReason, bar.time, i);
          cash = round2(cash + st.cashCredit);
          realizedPerDay.set(st.dayKey, round2((realizedPerDay.get(st.dayKey) ?? 0) + st.net));
          cooldownUntilIdx = i + (st.net > 0 ? cfg.cooldownBarsAfterWin : cfg.cooldownBarsAfterLoss);
          trades.push(st.trade);
          pos = undefined;
        } else if (cfg.squareOffMin !== null && cfg.minuteOfDay(bar.time) >= cfg.squareOffMin) {
          pendingExit = "SQUARE_OFF";
        } else {
          const ed = hooks.exitDecide({
            contractBars: s.bars,
            k,
            position: {
              posDir: p.posDir,
              view: p.view,
              entryPx: p.entryPx,
              stop: p.stop,
              target: p.target,
              qty: p.qty,
              entryTimeSec: p.entryTime,
            },
          });
          if (ed.action === "EXIT") {
            pendingExit = ed.reason ?? "DYNAMIC_EXIT";
          } else if (ed.action === "TRAIL" && ed.nextStop !== undefined) {
            const ns = roundTick(cfg, ed.nextStop, isLong ? "DOWN" : "UP");
            // Never loosen the stop.
            if (isLong ? ns > p.stop : ns < p.stop) p.stop = ns;
          }
        }
      }
    }

    // 3. Mark-to-market equity and drawdown at this bar's close.
    let equity = cash;
    if (pos !== undefined) {
      const s = series.get(pos.contractKey);
      const k = s ? s.idx.get(bar.time) : undefined;
      const markPx = s && k !== undefined ? s.bars[k].close : pos.entryPx;
      const sg = pos.posDir === "LONG" ? 1 : -1;
      equity = round2(cash + pos.inv + (markPx - pos.entryPx) * sg * pos.qty * cfg.fxMult);
    }
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity - equity;
    if (dd > maxDdInr) {
      maxDdInr = round2(dd);
      maxDdPct = peakEquity > 0 ? Math.round((dd / peakEquity) * 10000) / 100 : 0;
    }

    // 4. Decide on closed bar i. Entry (if any) executes at bar i+1's open.
    if (inSession && pos === undefined && pendingEntry === undefined && i >= cfg.warmupBars && i + 1 < bars.length) {
      const mins = cfg.minuteOfDay(bar.time);
      const tradesToday = tradesPerDay.get(dayK) ?? 0;
      const realized = realizedPerDay.get(dayK) ?? 0;
      const inWindow = mins >= cfg.entryStartMin && mins < cfg.entryEndMin;
      if (inWindow && i > cooldownUntilIdx && tradesToday < cfg.maxTradesPerDay && realized > -cfg.maxDailyLossInr) {
        const history = bars.slice(0, i + 1);
        const recentClosed: RecentTrade[] = trades.slice(-10).map((t) => ({
          view: t.view,
          netInr: t.netInr,
          entryTimeSec: t.entryTime,
          exitTimeSec: t.exitTime,
        }));
        const dec = hooks.decide(i, history, { tradesToday, recentClosed });
        if (dec) {
          if (dec.direction === "SHORT" && cfg.instrumentMode === "SPOT" && !cfg.allowShort) {
            skip("SHORT_NOT_PERMITTED");
          } else {
            const candidates = hooks.selectContracts
              ? hooks.selectContracts(i, history, dec)
              : (() => {
                  const single = hooks.selectContract(i, history, dec);
                  return single ? [single] : [];
                })();
            if (candidates.length === 0) {
              skip("NO_CONTRACT_FOR_SIGNAL");
            } else {
              let chosen: { c: Contract; stopDist: number } | null = null;
              let lastSkipReason = "CONTRACT_DATA_UNAVAILABLE";
              let sawRiskSkip = false;
              const riskBudgetInr = (cash * cfg.riskPerTradePct) / 100;

              for (const c of candidates) {
                const s = await getSeries(c);
                if (!s) {
                  if (!sawRiskSkip) lastSkipReason = "CONTRACT_DATA_UNAVAILABLE";
                  continue;
                }
                const k = s.idx.get(bar.time);
                if (k === undefined) {
                  if (!sawRiskSkip) lastSkipReason = "DECISION_BAR_NOT_IN_CONTRACT";
                  continue;
                }
                if (cfg.requireContractVolume && !contractVolumeOk(s.bars, k)) {
                  if (!sawRiskSkip) lastSkipReason = "ILLIQUID_CONTRACT";
                  continue;
                }
                const minPrem = Number(c.meta?.minPremium || 0);
                if (minPrem > 0 && s.bars[k].close < minPrem) {
                  if (!sawRiskSkip) lastSkipReason = "PREMIUM_BELOW_MIN";
                  continue;
                }
                const atr = meanTrueRange(s.bars, k, 14, cfg.atrMinTr ?? 4);
                if (!Number.isFinite(atr) || atr <= 0) {
                  if (!sawRiskSkip) lastSkipReason = "ATR_UNAVAILABLE";
                  continue;
                }
                const stopDist = Math.max(atr * cfg.stopAtrMult, cfg.minStopTicks * cfg.tick);
                // Check 1-lot affordability on closed bar k when multiple candidate strikes exist
                if (candidates.length > 1 && !cfg.allowFractional) {
                  const unitsPerLot = s.unitsPerLot > 0 ? s.unitsPerLot : cfg.unitsPerLot;
                  const oneLotRisk = stopDist * unitsPerLot * cfg.fxMult;
                  const oneLotCost = s.bars[k].close * unitsPerLot * cfg.fxMult * 1.02;
                  if (oneLotRisk > riskBudgetInr || oneLotCost > cash) {
                    sawRiskSkip = true;
                    lastSkipReason = "INSUFFICIENT_RISK_BUDGET_OR_CASH";
                    continue;
                  }
                }
                chosen = { c, stopDist: atr * cfg.stopAtrMult };
                break;
              }

              if (!chosen) {
                skip(lastSkipReason);
              } else {
                pendingEntry = {
                  contract: chosen.c,
                  view: dec.direction,
                  regime: dec.regime,
                  strategy: dec.strategy || "UNKNOWN",
                  qualityTier: dec.qualityTier || "MEDIUM",
                  reasons: dec.reasons,
                  stopDist: chosen.stopDist,
                };
              }
            }
          }
        }
      }
    }
  }

  // End of data: close any open position at the last available contract close. Labelled explicitly.
  if (pos !== undefined) {
    const p = pos;
    const s = series.get(p.contractKey);
    if (s && s.bars.length > 0) {
      const last = s.bars[s.bars.length - 1];
      const isLong = p.posDir === "LONG";
      const exitPx = isLong ? sellFill(cfg, last.close) : buyFill(cfg, last.close);
      const st = settle(p, exitPx, "END_OF_DATA", last.time, s.bars.length - 1);
      cash = round2(cash + st.cashCredit);
      trades.push(st.trade);
      pos = undefined;
    }
  }

  return {
    trades,
    finalCash: cash,
    metrics: computeMetrics(trades, cfg.initialCapital, cash, maxDdInr),
    skipped,
    unavailableContracts: Array.from(unavailable.entries()).map(([key, reason]) => ({ key, reason })),
    missingContractBars,
    missingEntryBars,
    maxDrawdownInr: maxDdInr,
    maxDrawdownPct: maxDdPct,
    peakEquityInr: round2(peakEquity),
  };
}
