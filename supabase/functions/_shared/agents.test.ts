// Tests for V10 54-Agent Registry, ChiefIntelligenceOrchestrator, and Calendar Auto-Discovery.
import { test } from "node:test";
import { AGENT_REGISTRY, aggregateCandles, getAgentTelemetrySnapshot } from "./agents/registry.ts";
import { clearOrchestratorCaches, orchestrateTradeDecision } from "./agents/orchestrator.ts";
import type { MarketSnapshot } from "./agents/types.ts";
import { computeSmartScalpSignal } from "./quantEngine.ts";
import { getPreviousCompletedIndianSessionYmd } from "./marketSessions.ts";
import type { CandleBar } from "./angelOne.ts";

function assertEquals<T>(actual: T, expected: T, msg = "") {
  if (actual !== expected) throw new Error(`assertEquals ${msg}: expected ${String(expected)}, got ${String(actual)}`);
}
function assert(cond: boolean, msg = "") {
  if (!cond) throw new Error(`assert failed ${msg}`);
}

function makeBars(n: number, startSec: number, startPx = 25000, stepPx = 4): CandleBar[] {
  const out: CandleBar[] = [];
  for (let i = 0; i < n; i++) {
    const o = startPx + i * stepPx;
    out.push({
      time: startSec + i * 60,
      open: o,
      high: o + 6,
      low: o - 2,
      close: o + 4,
      volume: 1000,
    });
  }
  return out;
}

function makeSnapshot(over: Partial<MarketSnapshot> = {}): MarketSnapshot {
  const t0 = Math.floor(Date.parse("2026-12-15T09:15:00+05:30") / 1000);
  const c1 = makeBars(50, t0);
  return {
    eventId: "evt-1",
    idempotencyKey: `key-${Math.random()}`,
    timestampSec: c1[c1.length - 1].time,
    symbol: "NIFTY",
    timeframe: "1m",
    candles1m: c1,
    candles5m: aggregateCandles(c1, 5),
    candles15m: aggregateCandles(c1, 15),
    livePrice: c1[c1.length - 1].close,
    quoteFreshnessSec: 2,
    isCrypto: false,
    isReplay: false,
    accountState: {
      initialCapitalInr: 30000,
      availableCashInr: 30000,
      investedInr: 0,
      riskPerTradePct: 1.5,
      dailyRealizedPnlInr: 0,
      maxDailyLossInr: 1500,
      openPositionsCount: 0,
      openSymbols: [],
    },
    ...over,
  };
}

test("all 54 specialist agents are registered with unique IDs", () => {
  assertEquals(AGENT_REGISTRY.length, 54);
  const ids = new Set(AGENT_REGISTRY.map((a) => a.id));
  assertEquals(ids.size, 54);
});

test("stale feed is vetoed by AGENT_01 Market Feed Supervisor", () => {
  clearOrchestratorCaches();
  const snap = makeSnapshot({ quoteFreshnessSec: 180, isReplay: false });
  const sig = computeSmartScalpSignal(snap.candles1m, snap.livePrice, snap.candles15m, "NIFTY");
  const res = orchestrateTradeDecision(snap, sig);
  assert(!res.approved);
  assert(res.vetoReason?.includes("AGENT_01") ?? false);
});

test("daily loss limit triggers RiskManager AGENT_37 veto", () => {
  clearOrchestratorCaches();
  const snap = makeSnapshot({
    accountState: {
      initialCapitalInr: 30000,
      availableCashInr: 28000,
      investedInr: 0,
      riskPerTradePct: 1.5,
      dailyRealizedPnlInr: -1600,
      maxDailyLossInr: 1500,
      openPositionsCount: 0,
      openSymbols: [],
    },
  });
  const sig = computeSmartScalpSignal(snap.candles1m, snap.livePrice, snap.candles15m, "NIFTY");
  const res = orchestrateTradeDecision(snap, sig);
  assert(!res.approved);
  assert(res.vetoReason?.includes("AGENT_37") ?? false);
});

test("correlated Indian positions trigger AGENT_39 veto", () => {
  clearOrchestratorCaches();
  const snap = makeSnapshot({
    accountState: {
      initialCapitalInr: 30000,
      availableCashInr: 20000,
      investedInr: 10000,
      riskPerTradePct: 1.5,
      dailyRealizedPnlInr: 0,
      maxDailyLossInr: 1500,
      openPositionsCount: 2,
      openSymbols: ["NIFTY", "BANKNIFTY"],
    },
  });
  const sig = computeSmartScalpSignal(snap.candles1m, snap.livePrice, snap.candles15m, "SENSEX");
  const res = orchestrateTradeDecision(snap, sig);
  assert(!res.approved);
  assert(res.vetoReason?.includes("AGENT_39") ?? false);
  const telemetry = getAgentTelemetrySnapshot();
  assertEquals(telemetry.length, 54);
});

test("getPreviousCompletedIndianSessionYmd skips weekends and NSE holidays", () => {
  // Sunday 2026-12-13 12:00 IST -> Friday 2026-12-11
  const sunMs = Date.parse("2026-12-13T12:00:00+05:30");
  assertEquals(getPreviousCompletedIndianSessionYmd(sunMs), "2026-12-11");
  // Saturday 2026-12-26 12:00 IST (Dec 25 is Christmas holiday) -> Thursday 2026-12-24
  const satXmasMs = Date.parse("2026-12-26T12:00:00+05:30");
  assertEquals(getPreviousCompletedIndianSessionYmd(satXmasMs), "2026-12-24");
});
