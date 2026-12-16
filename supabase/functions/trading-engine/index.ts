import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { CORS_HEADERS, jsonResponse, verifyGatewayOrWorkerRequest } from "../_shared/auth.ts";
import {
  CORE_INDICES,
  POPULAR_EQUITY_TOKENS,
  AngelQuoteItem,
  fetchAngelCandles,
  fetchAngelQuotes,
  isAngelConfigured,
} from "../_shared/angelOne.ts";
import { fetchBitcoinCandles, fetchBitcoinQuote, fetchUsdInrRate } from "../_shared/cryptoFeed.ts";
import {
  formatIstDateYmd,
  getCryptoSession,
  getIndianMarketSession,
  getIstDate,
  isCryptoInstrument,
} from "../_shared/marketSessions.ts";
import {
  AICandidateContract,
  computeAllocatedBudget,
  computeSmartScalpSignal,
  evaluateDynamicExit,
  evaluateSmartScalpTrade,
  STRATEGY_VERSION,
} from "../_shared/quantEngine.ts";
import { closePaperPosition, openPaperPosition, selectRealOptionCandidate } from "../_shared/paperBroker.ts";
import { selectRegimePolicy, evaluateEntryPolicy } from "../_shared/aiEntryPolicy.ts";
import { getIndianMarketBrain } from "../_shared/indianMarketBrains.ts";
import { orchestrateTradeDecision } from "../_shared/agents/orchestrator.ts";
import { aggregateCandles } from "../_shared/agents/registry.ts";
import type { MarketSnapshot } from "../_shared/agents/types.ts";

async function refreshAllLiveQuotes(
  supabase: SupabaseClient,
  openPositions: any[],
  extraSymbols: string[] = []
): Promise<{
  quoteBySymbol: Map<string, AngelQuoteItem>;
  quoteByExchToken: Map<string, AngelQuoteItem>;
  btcPrice: number | null;
  btcSource: string;
  angelError: string | null;
  usdInrRate: number;
}> {
  const indianSession = getIndianMarketSession();
  const usdInrRate = await fetchUsdInrRate(supabase);
  const nowIso = new Date().toISOString();
  const cacheRows: any[] = [];

  const btcQ = await fetchBitcoinQuote();
  let btcPrice: number | null = null;
  let btcSource = "UNAVAILABLE";
  if (btcQ.ok) {
    btcPrice = btcQ.price;
    btcSource = btcQ.source;
    cacheRows.push({
      symbol: "BITCOIN",
      display_name: "Bitcoin (BTC/USDT)",
      exchange: "CRYPTO",
      token: "BTCUSDT",
      asset_type: "CRYPTO_SPOT",
      ltp: btcQ.price,
      open_price: btcQ.open,
      high_price: btcQ.high,
      low_price: btcQ.low,
      close_price: btcQ.open,
      net_change: btcQ.change,
      percent_change: btcQ.changePct,
      volume: btcQ.volume,
      oi: 0,
      feed_time: nowIso,
      data_status: "LIVE",
      source: btcQ.source,
      updated_at: nowIso,
    });
  } else {
    cacheRows.push({
      symbol: "BITCOIN",
      display_name: "Bitcoin (BTC/USDT)",
      exchange: "CRYPTO",
      token: "BTCUSDT",
      asset_type: "CRYPTO_SPOT",
      ltp: 0,
      open_price: 0,
      high_price: 0,
      low_price: 0,
      close_price: 0,
      net_change: 0,
      percent_change: 0,
      volume: 0,
      oi: 0,
      feed_time: nowIso,
      data_status: "UNAVAILABLE",
      source: btcQ.error,
      updated_at: nowIso,
    });
  }

  const exchangeTokens: Record<string, string[]> = { NSE: [], BSE: [], NFO: [], BFO: [] };
  const tokenMeta = new Map<string, { symbol: string; displayName: string; assetType: string }>();

  for (const spec of Object.values(CORE_INDICES)) {
    exchangeTokens[spec.exchange].push(spec.token);
    tokenMeta.set(`${spec.exchange}:${spec.token}`, {
      symbol: spec.symbol,
      displayName: spec.displayName,
      assetType: "INDEX_SPOT",
    });
  }

  for (const eq of Object.values(POPULAR_EQUITY_TOKENS)) {
    exchangeTokens.NSE.push(eq.token);
    tokenMeta.set(`NSE:${eq.token}`, {
      symbol: eq.symbol,
      displayName: eq.name,
      assetType: "EQUITY_SPOT",
    });
  }

  for (const pos of openPositions) {
    if (pos.exchange && pos.instrument_token && pos.exchange !== "CRYPTO") {
      if (!exchangeTokens[pos.exchange]) exchangeTokens[pos.exchange] = [];
      exchangeTokens[pos.exchange].push(String(pos.instrument_token));
      tokenMeta.set(`${pos.exchange}:${pos.instrument_token}`, {
        symbol: String(pos.symbol),
        displayName: String(pos.symbol),
        assetType: String(pos.asset_type || "INDEX_F_AND_O"),
      });
    }
  }

  const missingLookup = extraSymbols.filter(
    (s) => s && !isCryptoInstrument(s) && !CORE_INDICES[s] && !POPULAR_EQUITY_TOKENS[s]
  );
  if (missingLookup.length > 0) {
    const { data: extraRows } = await supabase
      .from("instrument_master")
      .select("symbol, name, exch_seg, token, instrumenttype")
      .in("symbol", missingLookup)
      .limit(20);
    for (const r of extraRows || []) {
      const ex = String(r.exch_seg);
      const tok = String(r.token);
      if (!exchangeTokens[ex]) exchangeTokens[ex] = [];
      exchangeTokens[ex].push(tok);
      tokenMeta.set(`${ex}:${tok}`, {
        symbol: String(r.symbol),
        displayName: String(r.name || r.symbol),
        assetType: r.instrumenttype === "OPTIDX" ? "INDEX_F_AND_O" : "EQUITY_SPOT",
      });
    }
  }

  const quoteBySymbol = new Map<string, AngelQuoteItem>();
  const quoteByExchToken = new Map<string, AngelQuoteItem>();
  let angelError: string | null = null;

  const qRes = await fetchAngelQuotes(supabase, exchangeTokens);
  if (!qRes.ok) {
    angelError = qRes.error;
  } else {
      for (const item of qRes.fetched) {
        const key = `${item.exchange}:${item.symbolToken}`;
        const meta = tokenMeta.get(key);
        quoteByExchToken.set(key, item);
        if (meta) {
          quoteBySymbol.set(meta.symbol, item);
          const hasValidPrice = Number(item.ltp) > 0;
          cacheRows.push({
            symbol: meta.symbol,
            display_name: meta.displayName,
            exchange: item.exchange,
            token: String(item.symbolToken),
            asset_type: meta.assetType,
            ltp: item.ltp,
            open_price: item.open,
            high_price: item.high,
            low_price: item.low,
            close_price: item.close,
            net_change: item.netChange,
            percent_change: item.percentChange,
            volume: item.tradeVolume || 0,
            oi: item.opnInterest || 0,
            feed_time: item.exchFeedTime || nowIso,
            data_status: hasValidPrice ? (indianSession.isOpen ? "LIVE" : "MARKET_CLOSED") : "UNAVAILABLE",
            source: "Angel One SmartAPI",
            updated_at: nowIso,
          });
        }
      }
  }

  if (angelError) {
    for (const spec of Object.values(CORE_INDICES)) {
      cacheRows.push({
        symbol: spec.symbol,
        display_name: spec.displayName,
        exchange: spec.exchange,
        token: spec.token,
        asset_type: "INDEX_SPOT",
        ltp: 0,
        open_price: 0,
        high_price: 0,
        low_price: 0,
        close_price: 0,
        net_change: 0,
        percent_change: 0,
        volume: 0,
        oi: 0,
        feed_time: nowIso,
        data_status: "UNAVAILABLE",
        source: angelError,
        updated_at: nowIso,
      });
    }
  }

  if (cacheRows.length > 0) {
    await supabase.from("market_quotes_cache").upsert(cacheRows, { onConflict: "symbol" });
  }

  return { quoteBySymbol, quoteByExchToken, btcPrice, btcSource, angelError, usdInrRate };
}

async function evaluateAndUpdatePositions(
  supabase: SupabaseClient,
  account: any,
  openPositions: any[],
  quoteByExchToken: Map<string, AngelQuoteItem>,
  btcPrice: number | null,
  usdInrRate: number,
  shouldSquareOffIndian: boolean
): Promise<{ closedCount: number; openUnrealizedInr: number; dailyLossBreached: boolean }> {
  let closedCount = 0;
  let openUnrealizedInr = 0;
  const maxDailyLoss = Math.abs(Number(account.max_daily_loss_amount || 1500));

  for (const pos of openPositions) {
    const isCrypto = pos.asset_type === "CRYPTO_SPOT" || isCryptoInstrument(pos.symbol);
    let livePx: number | null = null;

    if (isCrypto) {
      livePx = btcPrice;
    } else {
      const q = quoteByExchToken.get(`${pos.exchange}:${pos.instrument_token}`);
      if (q && q.ltp > 0) livePx = Number(q.ltp);
    }

    if (livePx === null || livePx <= 0) continue;

    const isLong = pos.side === "BUY" || pos.side === "BUY_CE" || pos.side === "BUY_PE";
    const qty = Number(pos.quantity);
    const entryPx = Number(pos.entry_price);
    const mult = isCrypto ? usdInrRate : 1;
    const unrealizedInr = Math.round((isLong ? livePx - entryPx : entryPx - livePx) * qty * mult * 100) / 100;

    let closeReason: string | null = null;
    let nextStopLoss = Number(pos.stop_loss);

    if (!isCrypto && shouldSquareOffIndian) {
      closeReason = "Market Close Intraday Square-Off (15:25 IST)";
    } else {
      const cRes = isCrypto
        ? await fetchBitcoinCandles("1m", 35)
        : await fetchAngelCandles(supabase, String(pos.exchange), String(pos.instrument_token), "1m", 10_000);
      const candles = cRes.ok ? cRes.candles : [];
      const isEquityPos = pos.asset_type === "EQUITY_SPOT" || (!pos.option_type && !isCrypto);
      const posBrain = !isCrypto && !isEquityPos ? getIndianMarketBrain(String(pos.underlying || pos.symbol)) : null;
      const dyn = evaluateDynamicExit({
        isLong,
        entryPrice: entryPx,
        livePrice: livePx,
        currentStopLoss: nextStopLoss,
        candles,
        isCrypto,
        qty,
        usdInrRate,
        openedAtMs: pos.opened_at ? Date.parse(pos.opened_at) : Date.now(),
        nowMs: Date.now(),
        chargeSegment: isCrypto ? "CRYPTO_SPOT" : isEquityPos ? "NSE_EQUITY_INTRADAY" : "NFO_OPTIONS",
        takeProfit: Number(pos.take_profit || 0),
        brainParams: posBrain
          ? {
              beTriggerAtr: posBrain.beTriggerAtr,
              beMinNetInr: posBrain.beMinNetInr,
              trailTriggerAtr: posBrain.trailTriggerAtr,
              trailAtrMult: posBrain.trailAtrMult,
            }
          : undefined,
      });
      nextStopLoss = dyn.nextStopLoss;
      if (dyn.action === "EXIT_NOW") {
        closeReason = dyn.reason;
      }
    }

    if (closeReason) {
      await closePaperPosition(supabase, account, pos, livePx, closeReason, usdInrRate);
      closedCount++;
    } else {
      openUnrealizedInr += unrealizedInr;
      await supabase
        .from("positions")
        .update({
          current_price: livePx,
          stop_loss: nextStopLoss,
          unrealized_pnl: unrealizedInr,
          updated_at: new Date().toISOString(),
        })
        .eq("position_id", pos.position_id)
        .eq("status", "OPEN");
    }
  }

  const { data: latestAcc } = await supabase.from("paper_account").select("*").eq("id", account.id).single();
  const { data: anchorRow } = await supabase
    .from("system_kv")
    .select("value")
    .eq("key", `auto_trade_loss_anchor:${account.id}`)
    .maybeSingle();
  const anchorPnl = Number((anchorRow?.value as any)?.anchor_pnl || 0);
  const todayRealized = Number(latestAcc?.today_realized_pnl || 0);
  const sessionPnlSinceStart = (todayRealized - anchorPnl) + openUnrealizedInr;
  let dailyLossBreached = false;

  if (sessionPnlSinceStart <= -maxDailyLoss && maxDailyLoss > 0) {
    dailyLossBreached = true;
    const { data: remOpen } = await supabase
      .from("positions")
      .select("*")
      .eq("account_id", account.id)
      .eq("status", "OPEN");
    for (const pos of remOpen || []) {
      const isCrypto = pos.asset_type === "CRYPTO_SPOT" || isCryptoInstrument(pos.symbol);
      const livePx = isCrypto
        ? btcPrice || Number(pos.current_price)
        : Number(quoteByExchToken.get(`${pos.exchange}:${pos.instrument_token}`)?.ltp || pos.current_price);
      // Close only if position is currently losing; protect profitable trades
      const isLong = pos.side === "BUY" || pos.side === "BUY_CE" || pos.side === "BUY_PE";
      const isLosing = isLong ? livePx < Number(pos.entry_price) : livePx > Number(pos.entry_price);
      if (isLosing) {
        await closePaperPosition(supabase, latestAcc || account, pos, livePx, "Max Daily Loss Limit Guard", usdInrRate);
        closedCount++;
      }
    }
    await supabase
      .from("paper_account")
      .update({
        auto_trade_active: false,
        last_worker_status: `PAUSED_DAILY_LOSS (Session P&L ₹${sessionPnlSinceStart.toFixed(0)})`,
        updated_at: new Date().toISOString(),
      })
      .eq("id", account.id);
  }

  return { closedCount, openUnrealizedInr, dailyLossBreached };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
  );

  const auth = await verifyGatewayOrWorkerRequest(req, supabase, ["gateway", "worker"]);
  if (!auth.authorized) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const url = new URL(req.url);
  const _fastMode = url.searchParams.get("fast") === "true";

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const lockUntilIso = new Date(nowMs + 4_000).toISOString();

  const { data: lockedAcc, error: lockErr } = await supabase
    .from("paper_account")
    .update({ worker_lock_until: lockUntilIso })
    .eq("id", "default")
    .or(`worker_lock_until.is.null,worker_lock_until.lt.${nowIso}`)
    .select("*")
    .maybeSingle();

  if (lockErr || !lockedAcc) {
    return jsonResponse({ skipped: true, reason: lockErr?.message || "Another worker instance holds lock" });
  }

  let account = lockedAcc;

  try {
    const istNow = getIstDate(nowMs);
    const todayIst = formatIstDateYmd(istNow);
    const istMinutes = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();
    const indianSession = getIndianMarketSession(nowMs);
    const cryptoSession = getCryptoSession(nowMs);

    if (account.session_date && account.session_date !== todayIst) {
      await supabase.from("daily_summaries").upsert({
        summary_date: account.session_date,
        trades_count: Number(account.today_trades_count || 0),
        realized_pnl: Number(account.today_realized_pnl || 0),
        ending_equity: Number(account.available_balance || 0) + Number(account.invested_amount || 0),
        net_pnl: Number(account.realized_pnl || 0),
        charges_paid: Number(account.total_charges_paid || 0),
        notes: "Automatic IST End-of-Day Archive",
      }, { onConflict: "summary_date" });

      const { data: resetAcc } = await supabase
        .from("paper_account")
        .update({
          session_date: todayIst,
          today_realized_pnl: 0,
          today_trades_count: 0,
          updated_at: nowIso,
        })
        .eq("id", account.id)
        .select("*")
        .single();
      if (resetAcc) account = resetAcc;
    }

    const { data: openPositionsRaw } = await supabase
      .from("positions")
      .select("*")
      .eq("account_id", account.id)
      .eq("status", "OPEN");
    const openPositions = openPositionsRaw || [];

    const selected = String(account.selected_instrument || "NIFTY").toUpperCase();
    const isCryptoSelected = isCryptoInstrument(selected);

    const quotesRes = await refreshAllLiveQuotes(supabase, openPositions, [selected]);

    if (account.kill_switch_active) {
      for (const pos of openPositions) {
        const isPosCrypto = pos.asset_type === "CRYPTO_SPOT" || isCryptoInstrument(pos.symbol);
        const livePx = isPosCrypto
          ? quotesRes.btcPrice || Number(pos.current_price)
          : Number(quotesRes.quoteByExchToken.get(`${pos.exchange}:${pos.instrument_token}`)?.ltp || pos.current_price);
        await closePaperPosition(supabase, account, pos, livePx, "Emergency Kill Switch", quotesRes.usdInrRate);
      }
      await supabase.from("paper_account").update({
        auto_trade_active: false,
        last_worker_status: "KILL_SWITCH_ACTIVE",
        last_worker_run_at: nowIso,
        updated_at: nowIso,
      }).eq("id", account.id);

      return jsonResponse({ status: "KILL_SWITCH_ACTIVE", closed: openPositions.length });
    }

    const posCheck = await evaluateAndUpdatePositions(
      supabase,
      account,
      openPositions,
      quotesRes.quoteByExchToken,
      quotesRes.btcPrice,
      quotesRes.usdInrRate,
      indianSession.shouldSquareOffIntraday
    );

    const { data: freshAcc } = await supabase.from("paper_account").select("*").eq("id", account.id).single();
    if (freshAcc) account = freshAcc;

    let workerStatus = "IDLE";
    if (account.trading_mode === "REALTIME_REAL") {
      workerStatus = "REAL_TRADING_DISABLED_COMING_SOON";
      if (account.auto_trade_active) {
        await supabase.from("paper_account").update({ auto_trade_active: false, last_worker_status: workerStatus, updated_at: nowIso }).eq("id", account.id);
      }
    } else if (account.trading_mode === "PREVIOUS_MARKET") {
      workerStatus = "PREVIOUS_MARKET_REPLAY_MODE";
    } else if (!account.auto_trade_active) {
      workerStatus = "AUTO_TRADE_OFF";
    } else if (!isCryptoSelected && !indianSession.isOpen) {
      await supabase.from("paper_account").update({
        auto_trade_active: false,
        last_worker_status: `AUTO_OFF_SESSION_CLOSED: ${indianSession.message}`,
        last_worker_run_at: nowIso,
        updated_at: nowIso,
      }).eq("id", account.id);
      await supabase.from("system_kv").upsert({
        key: "last_session_event",
        value: {
          message: `Auto Trade turned OFF for ${selected}: ${indianSession.message}`,
          at: nowIso,
        },
        updated_at: nowIso,
      });
      return jsonResponse({ status: "AUTO_OFF_SESSION_CLOSED", reason: indianSession.message });
    } else if (!posCheck.dailyLossBreached) {
      const sessionCanEnter = isCryptoSelected ? cryptoSession.canEnterNewTrade : indianSession.canEnterNewTrade;
      const { data: currentOpen } = await supabase
        .from("positions")
        .select("position_id, underlying")
        .eq("account_id", account.id)
        .eq("status", "OPEN");

      const openCount = (currentOpen || []).length;
      const hasOpenForSelected = (currentOpen || []).some((p: any) => p.underlying === selected);
      const maxDailyLoss = Math.abs(Number(account.max_daily_loss_amount || 0));

      if (!sessionCanEnter) {
        workerStatus = isCryptoSelected ? "WAITING_SESSION" : "NO_NEW_ENTRIES_NEAR_CLOSE";
      } else if (hasOpenForSelected) {
        workerStatus = `MANAGING_OPEN_${selected}`;
      } else if (openCount >= Number(account.max_open_positions || 2)) {
        workerStatus = "MAX_OPEN_POSITIONS_REACHED";
      } else if (Number(account.today_trades_count || 0) >= Number(account.max_trades_per_day || 10)) {
        workerStatus = "MAX_DAILY_TRADES_REACHED";
      } else if (
        Number(account.daily_profit_target || 0) > 0 &&
        Number(account.today_realized_pnl || 0) >= Number(account.daily_profit_target)
      ) {
        workerStatus = "DAILY_PROFIT_TARGET_ACHIEVED";
      } else if (posCheck.dailyLossBreached) {
        workerStatus = `DAILY_LOSS_LIMIT_REACHED`;
      } else {
        const { data: cdRow } = await supabase
          .from("system_kv")
          .select("value")
          .eq("key", `cooldown:${selected}`)
          .maybeSingle();
        const cdUntil = Number((cdRow?.value as any)?.until_ms || 0);
        if (Date.now() < cdUntil) {
          workerStatus = `COOLDOWN_${selected}`;
        } else {
          let res1m: { ok: true; candles: any[]; source?: string } | { ok: false; error: string };
          let res5m: { ok: true; candles: any[]; source?: string } | { ok: false; error: string } = { ok: false, error: "skip" };
          let instExch = "CRYPTO";
          let instTok = "BTCUSDT";
          let lotSz = 1;
          let isEqStock = false;
          let liveSpotPx = 0;

          if (isCryptoSelected) {
            [res1m, res5m] = await Promise.all([
              fetchBitcoinCandles("1m", 80),
              fetchBitcoinCandles("5m", 60),
            ]);
            liveSpotPx = Number(quotesRes.btcPrice || 0);
          } else if (CORE_INDICES[selected]) {
            const spec = CORE_INDICES[selected];
            instExch = spec.exchange;
            instTok = spec.token;
            [res1m, res5m] = await Promise.all([
              fetchAngelCandles(supabase, instExch, instTok, "1m", 5_000),
              fetchAngelCandles(supabase, instExch, instTok, "5m", 20_000),
            ]);
            liveSpotPx = Number(quotesRes.quoteBySymbol.get(selected)?.ltp || 0);
          } else {
            const { data: eqRow } = await supabase
              .from("instrument_master")
              .select("*")
              .eq("symbol", selected)
              .limit(1)
              .maybeSingle();
            if (!eqRow) {
              res1m = { ok: false, error: `Unknown instrument ${selected}` };
            } else {
              isEqStock = true;
              instExch = String(eqRow.exch_seg);
              instTok = String(eqRow.token);
              lotSz = Number(eqRow.lotsize || 1);
              [res1m, res5m] = await Promise.all([
                fetchAngelCandles(supabase, instExch, instTok, "1m", 5_000),
                fetchAngelCandles(supabase, instExch, instTok, "5m", 20_000),
              ]);
              liveSpotPx = Number(quotesRes.quoteBySymbol.get(selected)?.ltp || 0);
            }
          }

          const dataSrcLabel = isCryptoSelected ? quotesRes.btcSource : "Angel One SmartAPI";
          const candles1m = res1m.ok ? res1m.candles : [];
          const candles5m = res5m.ok ? res5m.candles : [];
          const lastBarAgeSec = candles1m.length > 0 ? Math.floor(Date.now() / 1000) - candles1m[candles1m.length - 1].time : 9999;

          if (!res1m.ok || liveSpotPx <= 0 || lastBarAgeSec > 300) {
            workerStatus = `DATA_UNAVAILABLE: ${!res1m.ok ? res1m.error : liveSpotPx <= 0 ? "Live price missing" : `Stale 1m candle (${lastBarAgeSec}s old)`}`;
          } else {
            const latestSig = computeSmartScalpSignal(candles1m, liveSpotPx, candles5m, selected);
            const sigTsIso = new Date().toISOString();

            const oneHourAgoIso = new Date(Date.now() - 3600_000).toISOString();
            const { data: recentClosedRows } = await supabase
              .from("positions")
              .select("side, realized_pnl, opened_at, closed_at")
              .eq("account_id", account.id)
              .eq("underlying", selected)
              .eq("status", "CLOSED")
              .gte("closed_at", oneHourAgoIso)
              .order("closed_at", { ascending: true })
              .limit(10);
            const recentClosed = (recentClosedRows || []).map((r: any) => ({
              view: (r.side === "SELL" || r.side === "BUY_PE" ? "SHORT" : "LONG") as "LONG" | "SHORT",
              netInr: Number(r.realized_pnl || 0),
              entryTimeSec: Math.floor(Date.parse(r.opened_at) / 1000),
              exitTimeSec: Math.floor(Date.parse(r.closed_at) / 1000),
            }));
            const entryPolicy = evaluateEntryPolicy(
              {
                sig: latestSig,
                minuteOfDay: istMinutes,
                nowSec: Math.floor(Date.now() / 1000),
                recent: recentClosed,
                applySessionWindow: !isCryptoSelected,
              },
              selectRegimePolicy(latestSig.marketRegime, selected)
            );
            const snap: MarketSnapshot = {
              eventId: `live-${selected}-${Date.now()}`,
              idempotencyKey: `live:${selected}:${candles1m[candles1m.length - 1]?.time ?? 0}`,
              timestampSec: Math.floor(Date.now() / 1000),
              symbol: selected,
              timeframe: "1m",
              candles1m,
              candles5m: candles5m.length >= 10 ? candles5m : aggregateCandles(candles1m, 5),
              candles15m: [],
              livePrice: liveSpotPx,
              quoteFreshnessSec: Math.max(0, lastBarAgeSec),
              isCrypto: isCryptoSelected,
              isReplay: false,
              accountState: {
                initialCapitalInr: Number(account.initial_capital || 30000),
                availableCashInr: Number(account.available_balance || 0),
                investedInr: Number(account.invested_amount || 0),
                riskPerTradePct: Number(account.risk_per_trade_pct || 1.5),
                dailyRealizedPnlInr: Number(account.realized_pnl || 0),
                maxDailyLossInr: Number(account.max_daily_loss_amount || 1500),
                openPositionsCount: openPositions?.length || 0,
                openSymbols: (openPositions || []).map((p: any) => String(p.underlying || p.symbol || "")),
              },
            };
            const orch = orchestrateTradeDecision(snap, latestSig, { recordTrace: true });
            const effectiveSignal: "BUY" | "SELL" | "HOLD" =
              entryPolicy.direction === "WAIT" || !orch.approved ? "HOLD" : entryPolicy.direction;
            const effectiveReason =
              entryPolicy.direction === "WAIT" && latestSig.signal !== "HOLD"
                ? `WAIT (Entry Policy): ${entryPolicy.blockers.join("; ")}`
                : latestSig.decisionReason;
            const effectiveWarnings =
              entryPolicy.direction === "WAIT" && latestSig.signal !== "HOLD"
                ? [...latestSig.warnings, ...entryPolicy.blockers]
                : latestSig.warnings;

            const { data: prevScanRow } = await supabase
              .from("system_kv")
              .select("value")
              .eq("key", "live_scan_state")
              .maybeSingle();
            const prevScanVal = prevScanRow?.value as any;
            const prevSignalLoggedAt = prevScanVal?.last_signal_log_ms ? Number(prevScanVal.last_signal_log_ms) : 0;
            const shouldLogHoldOrReject =
              latestSig.signal !== prevScanVal?.signal ||
              (latestSig.signal !== "HOLD" && Date.now() - prevSignalLoggedAt >= 15_000);

            await supabase.from("system_kv").upsert({
              key: "live_scan_state",
              value: {
                underlying: selected,
                timeframe: "1m",
                barTime: latestSig.barTime,
                trendDir: latestSig.trendDir,
                marketTrend: latestSig.marketTrend,
                signal: effectiveSignal,
                buyScore: latestSig.buyScore,
                sellScore: latestSig.sellScore,
                rsi: latestSig.rsi,
                chopIndex: latestSig.chopIndex,
                adx: latestSig.adx,
                ai_policy_blockers: entryPolicy.blockers,
                ai_policy_reasons: entryPolicy.reasons,
                atr: latestSig.atr,
                fuelState: latestSig.fuelState,
                closePrice: latestSig.closePrice,
                decisionReason: effectiveReason,
                waitingFreshAfterActivation: false,
                last_signal_log_ms: shouldLogHoldOrReject ? Date.now() : prevSignalLoggedAt,
                updated_at: sigTsIso,
              },
              updated_at: sigTsIso,
            });

            if (effectiveSignal === "HOLD") {
              workerStatus = `HOLD_${selected} (${latestSig.marketTrend}, BUY ${latestSig.buyScore} / SELL ${latestSig.sellScore})`;
              if (shouldLogHoldOrReject) {
                await supabase.from("ai_signals").insert({
                  account_id: account.id,
                  symbol: selected,
                  underlying: selected,
                  timeframe: "1m",
                  bar_timestamp: sigTsIso,
                  stage1_signal: "HOLD",
                  stage1_confidence: latestSig.confidence,
                  close_price: latestSig.closePrice,
                  baseline: latestSig.baseline,
                  fuel_state: latestSig.fuelState,
                  rsi: latestSig.rsi,
                  chop_index: latestSig.chopIndex,
                  adx: latestSig.adx,
                  ai_decision: "WAITING",
                  ai_score: latestSig.confidence,
                  ai_reason: effectiveReason,
                  ai_breakdown: {
                    ...latestSig.breakdown,
                    marketTrend: latestSig.marketTrend,
                    buyScore: latestSig.buyScore,
                    sellScore: latestSig.sellScore,
                    warnings: effectiveWarnings,
                  },
                  risk_status: "NO_SETUP",
                  risk_reason: effectiveWarnings.join("; ") || "Waiting for high-conviction setup",
                  executed: false,
                  position_id: null,
                  data_source: dataSrcLabel,
                  strategy_version: STRATEGY_VERSION,
                  created_at: sigTsIso,
                });
              }
            } else {
              // Duplicate-signal & post-loss guard (Freqtrade confirm_trade_entry + StoplossGuard):
              // Block same-bar duplicates AND require stronger conviction (>=72) to re-enter same direction after a loss
              const { data: dupRow } = await supabase
                .from("system_kv")
                .select("value")
                .eq("key", `last_trade_signal:${selected}`)
                .maybeSingle();
              const lastTraded = dupRow?.value as { signal?: string; barTime?: number; atMs?: number } | undefined;
              const cdVal = cdRow?.value as { last_is_loss?: boolean; last_side?: string; until_ms?: number } | undefined;
              const isPostLossSameSideWeak =
                Boolean(cdVal?.last_is_loss) &&
                cdVal?.last_side === latestSig.signal &&
                Date.now() - Number(cdVal?.until_ms || 0) < 180_000 &&
                latestSig.confidence < 72;
              const isDuplicateBarSignal =
                lastTraded &&
                lastTraded.signal === latestSig.signal &&
                lastTraded.barTime === latestSig.barTime;

              if (isDuplicateBarSignal) {
                workerStatus = `DUPLICATE_SIGNAL_BLOCKED (${latestSig.signal} on same 1m bar)`;
              } else if (isPostLossSameSideWeak) {
                workerStatus = `POST_LOSS_FILTER (${latestSig.signal} conf ${latestSig.confidence} < 72)`;
              } else {
                const budgetInr = computeAllocatedBudget(account);
                let candRes: { ok: true; candidate: AICandidateContract } | { ok: false; reason: string };

                if (isCryptoSelected) {
                  if (!quotesRes.btcPrice || quotesRes.btcPrice <= 0) {
                    candRes = { ok: false, reason: "Live Bitcoin quote unavailable" };
                  } else {
                    candRes = {
                      ok: true,
                      candidate: {
                        symbol: "BITCOIN",
                        token: "BTCUSDT",
                        exchange: "CRYPTO",
                        optionType: "SPOT",
                        strikePrice: 0,
                        expiryDate: "",
                        lotSize: 1,
                        ltp: quotesRes.btcPrice,
                        volume: 0,
                        oi: 0,
                        spreadPct: 0.0001,
                        approxDelta: 1.0,
                      },
                    };
                  }
                } else if (isEqStock) {
                  const q = quotesRes.quoteBySymbol.get(selected);
                  if (!q || q.ltp <= 0) {
                    candRes = { ok: false, reason: `Live Angel One quote unavailable for ${selected}` };
                  } else {
                    candRes = {
                      ok: true,
                      candidate: {
                        symbol: selected,
                        token: instTok,
                        exchange: instExch,
                        optionType: "EQ",
                        strikePrice: 0,
                        expiryDate: "",
                        lotSize: lotSz,
                        ltp: q.ltp,
                        volume: q.tradeVolume || 0,
                        oi: 0,
                        spreadPct: 0.0005,
                        approxDelta: 1.0,
                      },
                    };
                  }
                } else {
                  candRes = await selectRealOptionCandidate(
                    supabase,
                    selected,
                    latestSig.closePrice,
                    latestSig.signal === "BUY",
                    budgetInr,
                    todayIst,
                    istMinutes
                  );
                }

                if (!candRes.ok) {
                  if (shouldLogHoldOrReject) {
                    await supabase.from("ai_signals").insert({
                      account_id: account.id,
                      symbol: selected,
                      underlying: selected,
                      timeframe: "1m",
                      bar_timestamp: sigTsIso,
                      stage1_signal: latestSig.signal,
                      stage1_confidence: latestSig.confidence,
                      close_price: latestSig.closePrice,
                      baseline: latestSig.baseline,
                      fuel_state: latestSig.fuelState,
                      rsi: latestSig.rsi,
                      chop_index: latestSig.chopIndex,
                      adx: latestSig.adx,
                      ai_decision: "REJECTED",
                      ai_score: latestSig.confidence,
                      ai_reason: candRes.reason,
                      ai_breakdown: { ...latestSig.breakdown, marketTrend: latestSig.marketTrend, warnings: latestSig.warnings },
                      risk_status: "CANDIDATE_UNAVAILABLE",
                      risk_reason: candRes.reason,
                      executed: false,
                      position_id: null,
                      data_source: dataSrcLabel,
                      strategy_version: STRATEGY_VERSION,
                      created_at: sigTsIso,
                    });
                  }
                  workerStatus = `CANDIDATE_REJECTED: ${candRes.reason}`;
                } else {
                  const aiEval = evaluateSmartScalpTrade(
                    latestSig,
                    account,
                    candRes.candidate,
                    quotesRes.usdInrRate,
                    isCryptoSelected
                  );

                  let executed = false;
                  let positionId: string | null = null;
                  let riskStatus = aiEval.decision === "APPROVED" ? "PASSED" : "BLOCKED";
                  let riskReason = aiEval.decision === "APPROVED"
                    ? `SL ${aiEval.stopLoss}, TP ${aiEval.takeProfit}, R:R ${aiEval.riskRewardRatio}:1`
                    : aiEval.reason;

                  if (aiEval.decision === "APPROVED") {
                    const openRes = await openPaperPosition(
                      supabase,
                      account,
                      candRes.candidate,
                      latestSig,
                      aiEval,
                      selected,
                      quotesRes.usdInrRate,
                      isCryptoSelected,
                      dataSrcLabel
                    );
                    if (openRes.ok) {
                      executed = true;
                      positionId = openRes.positionId;
                      workerStatus = `EXECUTED_${candRes.candidate.symbol} (${openRes.positionId})`;
                      await supabase.from("system_kv").upsert({
                        key: `last_trade_signal:${selected}`,
                        value: {
                          signal: latestSig.signal,
                          barTime: latestSig.barTime,
                          price: candRes.candidate.ltp,
                          atMs: Date.now(),
                        },
                        updated_at: sigTsIso,
                      });
                    } else {
                      riskStatus = "EXECUTION_BLOCKED";
                      riskReason = openRes.error;
                      workerStatus = `EXECUTION_BLOCKED: ${openRes.error}`;
                    }
                  } else {
                    workerStatus = `AI_REJECTED_${selected} (${aiEval.score}/100)`;
                  }

                  if (executed || shouldLogHoldOrReject) {
                    await supabase.from("ai_signals").insert({
                      account_id: account.id,
                      symbol: candRes.candidate.symbol,
                      underlying: selected,
                      timeframe: "1m",
                      bar_timestamp: sigTsIso,
                      stage1_signal: latestSig.signal,
                      stage1_confidence: latestSig.confidence,
                      close_price: latestSig.closePrice,
                      baseline: latestSig.baseline,
                      fuel_state: latestSig.fuelState,
                      rsi: latestSig.rsi,
                      chop_index: latestSig.chopIndex,
                      adx: latestSig.adx,
                      ai_decision: aiEval.decision,
                      ai_score: aiEval.score,
                      ai_reason: aiEval.reason,
                      ai_breakdown: {
                        ...aiEval.breakdown,
                        marketTrend: latestSig.marketTrend,
                        buyScore: latestSig.buyScore,
                        sellScore: latestSig.sellScore,
                        entryPrice: candRes.candidate.ltp,
                        stopLoss: aiEval.stopLoss,
                        takeProfit: aiEval.takeProfit,
                        riskRewardRatio: aiEval.riskRewardRatio,
                        selectedContract: candRes.candidate.symbol,
                        lotSize: candRes.candidate.lotSize,
                        warnings: aiEval.warnings,
                      },
                      risk_status: riskStatus,
                      risk_reason: riskReason,
                      executed,
                      position_id: positionId,
                      data_source: dataSrcLabel,
                      strategy_version: STRATEGY_VERSION,
                      created_at: sigTsIso,
                    });
                  }
                }
              }
            }
          }
        }
      }
    }

    const { data: activePosAfter } = await supabase
      .from("positions")
      .select("*")
      .eq("account_id", account.id)
      .eq("status", "OPEN");

    await supabase
      .from("paper_account")
      .update({
        last_worker_run_at: new Date().toISOString(),
        last_worker_status: workerStatus,
      })
      .eq("id", account.id);

    return jsonResponse({
      success: true,
      workerStatus,
      selected,
      autoTradeActive: account.auto_trade_active,
      openPositionsCount: activePosAfter?.length || 0,
      btcPrice: quotesRes.btcPrice,
      angelConnected: !quotesRes.angelError,
    });
  } finally {
    await supabase
      .from("paper_account")
      .update({ worker_lock_until: null })
      .eq("id", account.id);
  }
});