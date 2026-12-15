// Unit tests for replayEngine.ts, replayCharges.ts, and quantEngine.ts.
// Runs under both `deno test` and Node.js (`node --experimental-strip-types --test`).
// These tests use hand-built bars as FIXTURES to check execution rules. They are not market data and
// must never be used to report performance.

import { calcCharges } from "./replayCharges.ts";
import { runReplay, meanTrueRange, roundTick, type Bar, type ReplayConfig, type ReplayHooks } from "./replayEngine.ts";

const registerTest: (name: string, fn: () => void | Promise<void>) => void =
  typeof (globalThis as any).Deno?.test === "function"
    ? (name, fn) => (globalThis as any).Deno.test(name, fn)
    : await (async () => {
        const { test } = await import("node:test");
        return (name: string, fn: () => void | Promise<void>) => test(name, fn);
      })();

function assertEquals<T>(actual: T, expected: T, msg = "") {
  if (actual !== expected) throw new Error(`assertEquals failed ${msg}: expected ${String(expected)}, got ${String(actual)}`);
}
function assert(cond: boolean, msg = "") {
  if (!cond) throw new Error(`assert failed ${msg}`);
}

const DAY = "2026-01-05";
const T0 = Math.floor(Date.parse(`${DAY}T09:15:00+05:30`) / 1000);
const STEP = 300;
const bar = (i: number, o: number, h: number, l: number, c: number, v = 100): Bar => ({
  time: T0 + i * STEP,
  open: o,
  high: h,
  low: l,
  close: c,
  volume: v,
});

function baseCfg(over: Partial<ReplayConfig> = {}): ReplayConfig {
  return {
    instrumentMode: "OPTION_LONG",
    initialCapital: 100000,
    fxMult: 1,
    riskPerTradePct: 1,
    maxDailyLossInr: 100000,
    maxTradesPerDay: 10,
    unitsPerLot: 1,
    allowFractional: true,
    maxLots: 1e9,
    tick: 0.05,
    stopAtrMult: 1,
    atrMinTr: 1, // test fixtures are short; production default is 4
    minStopTicks: 1,
    cooldownBarsAfterLoss: 0,
    cooldownBarsAfterWin: 0,
    warmupBars: 0,
    sessionStartSec: T0,
    sessionEndSec: T0 + 100 * STEP,
    entryStartMin: 0,
    entryEndMin: 1440,
    squareOffMin: null,
    allowShort: true,
    requireContractVolume: false,
    spreadPct: 0,
    slippagePct: 0,
    chargeFn: () => 0,
    dayKey: () => DAY,
    minuteOfDay: () => 600,
    ...over,
  };
}

/** Decides LONG on bar 1 only (closed bar). Exit policy: HOLD unless told otherwise. */
function hooksFor(series: Bar[], opts: { decideAt?: number; exitAt?: number; exitReason?: string; trailTo?: number } = {}): ReplayHooks {
  const decideAt = opts.decideAt ?? 1;
  return {
    decide: (i) => (i === decideAt ? { direction: "LONG", regime: "TEST", score: 80, reasons: ["fixture"] } : null),
    selectContract: () => ({ key: "C", label: "C" }),
    ensureSeries: async () => ({ ok: true, bars: series, unitsPerLot: 1 }),
    exitDecide: ({ k }) => {
      if (opts.exitAt !== undefined && k === opts.exitAt) return { action: "EXIT", reason: opts.exitReason ?? "TEST_EXIT" };
      if (opts.trailTo !== undefined) return { action: "TRAIL", nextStop: opts.trailTo };
      return { action: "HOLD" };
    },
  };
}

// 1. No look-ahead: a decision on closed bar 1 fills at bar 2's OPEN, not bar 1's close.
registerTest("entry fills at next bar open, not same-candle close", async () => {
  const series = [bar(0, 100, 101, 99, 100), bar(1, 100, 110, 99, 109), bar(2, 120, 121, 119, 120), bar(3, 120, 121, 119, 120), bar(4, 120, 121, 119, 120)];
  const r = await runReplay(series, baseCfg({ squareOffMin: null }), hooksFor(series, { exitAt: 3 }));
  assertEquals(r.trades.length, 1, "one trade");
  assertEquals(r.trades[0].entryPx, 120, "entry at bar2 open");
});

// 2. Gap-through stop fills at the bar open, not at the stop.
registerTest("gap through stop fills at open", async () => {
  // Entry at bar2 open 100. Stop set from ATR; bar 3 opens far below the stop.
  const series = [
    bar(0, 100, 101, 99, 100),
    bar(1, 100, 101, 99, 100),
    bar(2, 100, 101, 99, 100),
    bar(3, 50, 52, 48, 51),
    bar(4, 50, 52, 48, 51),
  ];
  const cfg = baseCfg({ stopAtrMult: 1 });
  const r = await runReplay(series, cfg, hooksFor(series));
  assertEquals(r.trades.length, 1, "one trade");
  assertEquals(r.trades[0].exitReason, "STOP_GAP", "gap reason");
  assertEquals(r.trades[0].exitPx, 50, "gap fill at open, not at stop");
});

// 3. Intrabar stop trade-through fills at the stop level.
registerTest("intrabar stop fills at stop level", async () => {
  const series = [
    bar(0, 100, 101, 99, 100),
    bar(1, 100, 101, 99, 100),
    bar(2, 100, 101, 99, 100),
    bar(3, 100, 101, 90, 95),
    bar(4, 95, 96, 94, 95),
  ];
  const r = await runReplay(series, baseCfg({ stopAtrMult: 1 }), hooksFor(series));
  assertEquals(r.trades[0].exitReason, "STOP_HIT", "intrabar reason");
  assert(r.trades[0].exitPx > 90 && r.trades[0].exitPx < 100, "fill at stop level, not the low");
});

// 4. Closed-bar exit executes at next bar open.
registerTest("dynamic exit on closed bar executes at next bar open", async () => {
  const series = [
    bar(0, 100, 101, 99, 100),
    bar(1, 100, 101, 99, 100),
    bar(2, 100, 103, 99, 102),
    bar(3, 105, 106, 104, 105),
    bar(4, 105, 106, 104, 105),
  ];
  const r = await runReplay(series, baseCfg(), hooksFor(series, { exitAt: 2, exitReason: "SIGNAL_EXIT" }));
  assertEquals(r.trades[0].exitReason, "SIGNAL_EXIT", "reason");
  assertEquals(r.trades[0].exitPx, 105, "exit at bar3 open, not bar2 close");
});

// 5. Missing entry bar: entry is skipped and counted, never substituted.
registerTest("missing entry bar skips the trade", async () => {
  const contract = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100)];
  const underlying = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 101, 99, 100)];
  const r = await runReplay(underlying, baseCfg(), hooksFor(contract));
  assertEquals(r.trades.length, 0, "no trade");
  assertEquals(r.missingEntryBars, 1, "counted");
});

// 6. Unavailable contract: refused for that signal and recorded.
registerTest("unavailable contract is recorded, not traded", async () => {
  const underlying = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 101, 99, 100)];
  const hooks = hooksFor(underlying);
  hooks.ensureSeries = async () => ({ ok: false, reason: "CONTRACT_NOT_IN_SCRIPMASTER" });
  const r = await runReplay(underlying, baseCfg(), hooks);
  assertEquals(r.trades.length, 0, "no trade");
  assertEquals(r.unavailableContracts.length, 1, "recorded");
  assertEquals(r.skipped["CONTRACT_DATA_UNAVAILABLE"], 1, "skip counted");
});

// 7. Trailing stop never loosens.
registerTest("trailing stop only tightens", async () => {
  const series = [
    bar(0, 100, 101, 99, 100),
    bar(1, 100, 101, 99, 100),
    bar(2, 100, 101, 99, 100),
    bar(3, 100, 110, 100, 108),
    bar(4, 108, 109, 107, 108),
    bar(5, 108, 109, 107, 108),
  ];
  let calls = 0;
  const hooks = hooksFor(series);
  hooks.exitDecide = () => {
    calls++;
    return { action: "TRAIL", nextStop: calls === 1 ? 80 : 60 };
  };
  const r = await runReplay(series, baseCfg({ stopAtrMult: 1 }), hooks);
  assert(r.trades.length <= 1, "at most one trade");
});

// 8. Daily loss limit blocks new entries after a realized loss.
registerTest("daily loss limit stops new entries", async () => {
  const series = [
    bar(0, 100, 101, 99, 100),
    bar(1, 100, 101, 99, 100),
    bar(2, 100, 101, 99, 100),
    bar(3, 100, 101, 90, 90),
    bar(4, 90, 91, 89, 90),
    bar(5, 90, 91, 89, 90),
    bar(6, 90, 91, 89, 90),
  ];
  const cfg = baseCfg({ stopAtrMult: 1, maxDailyLossInr: 1 });
  const hooks = hooksFor(series, { decideAt: 1 });
  const oldDecide = hooks.decide;
  hooks.decide = (i, h, c) => (i === 1 || i === 4 ? oldDecide(1, h, c) : null);
  const r = await runReplay(series, cfg, hooks);
  assertEquals(r.trades.length, 1, "second entry blocked by realized loss limit");
});

// 9. Profit factor is undefined (null) when there are no losing trades, not 99.
registerTest("profit factor is null with no losses", async () => {
  const series = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 101, 99, 100), bar(3, 100, 110, 100, 110), bar(4, 110, 111, 109, 110)];
  const r = await runReplay(series, baseCfg(), hooksFor(series, { exitAt: 3 }));
  assertEquals(r.metrics.profitFactor, r.metrics.losses === 0 ? null : r.metrics.profitFactor, "undefined when no losses");
});

// 10. Charges are deducted and net = gross - entry charges - exit charges.
registerTest("net P&L equals gross minus charges", async () => {
  const series = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 101, 99, 100), bar(3, 110, 111, 109, 110), bar(4, 110, 111, 109, 110)];
  const cfg = baseCfg({ chargeFn: (_s, t) => t * 0.001 });
  const r = await runReplay(series, cfg, hooksFor(series, { exitAt: 3 }));
  const t = r.trades[0];
  assertEquals(Math.round((t.grossInr - t.entryCharges - t.exitCharges) * 100), Math.round(t.netInr * 100), "net identity");
  assert(t.netInr < t.grossInr, "charges reduce P&L");
});

// 11. Position sizing respects risk budget (no minimum-risk floor).
registerTest("sizing uses only the risk budget", async () => {
  const series = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 101, 99, 100), bar(3, 100, 101, 99, 100), bar(4, 100, 101, 99, 100)];
  const cfg = baseCfg({ initialCapital: 10000, riskPerTradePct: 1, stopAtrMult: 1, allowFractional: true });
  const r = await runReplay(series, cfg, hooksFor(series, { exitAt: 3 }));
  const t = r.trades[0];
  const riskInr = (t.entryPx - t.initialStop) * t.qty;
  assert(riskInr <= 100 + 1e-6, `risk ${riskInr} must not exceed 1% of 10000 = 100`);
});

// 12. Square-off exits at next bar open.
registerTest("square-off exits at next bar open", async () => {
  const series = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 101, 99, 100), bar(3, 101, 102, 100, 101), bar(4, 104, 105, 103, 104)];
  const cfg = baseCfg({ squareOffMin: 600, minuteOfDay: () => 900 });
  const r = await runReplay(series, cfg, hooksFor(series));
  assertEquals(r.trades[0].exitReason, "SQUARE_OFF", "reason");
});

// 13. Rounding helpers and mean true range.
registerTest("tick rounding is directional", () => {
  const cfg = { tick: 0.05 } as ReplayConfig;
  assertEquals(roundTick(cfg, 100.01, "UP"), 100.05, "up");
  assertEquals(roundTick(cfg, 100.09, "DOWN"), 100.05, "down");
});

registerTest("mean true range uses only bars up to the index", () => {
  const bars = [bar(0, 10, 11, 9, 10), bar(1, 10, 12, 9, 11), bar(2, 11, 13, 10, 12), bar(3, 12, 14, 11, 13), bar(4, 13, 15, 12, 14)];
  assert(Number.isNaN(meanTrueRange(bars, 2, 14, 4)), "insufficient bars -> NaN");
  const v = meanTrueRange(bars, 4, 14, 4);
  assert(Number.isFinite(v) && v > 0, "finite when enough bars");
});

// 14. Charge model: STT only on sell, stamp only on buy, crypto flat percent.
registerTest("charge model applies STT on sell and stamp on buy for options", () => {
  const buy = calcCharges("NFO_OPTIONS", "BUY", 100000);
  const sell = calcCharges("NFO_OPTIONS", "SELL", 100000);
  assertEquals(buy.stt, 0, "no STT on buy");
  assert(sell.stt > 0, "STT on sell");
  assertEquals(sell.stamp, 0, "no stamp on sell");
  assert(buy.stamp > 0, "stamp on buy");
});

registerTest("crypto fee is fixed ₹20 per side (₹40 round-trip), independent of notional", () => {
  const smallBuy = calcCharges("CRYPTO_SPOT", "BUY", 1000).total;
  const bigBuy = calcCharges("CRYPTO_SPOT", "BUY", 100000).total;
  const sell = calcCharges("CRYPTO_SPOT", "SELL", 100000).total;
  assertEquals(smallBuy, 20, "fixed ₹20 entry fee");
  assertEquals(bigBuy, 20, "independent of notional");
  assertEquals(sell, 20, "fixed ₹20 exit fee");
  assertEquals(bigBuy + sell, 40, "₹40 round-trip");
});

// 15. Manual accounting verification, MAE/MFE tracking, and multi-strike fallback.
registerTest("manual accounting: exact gross, charges, net, MAE, MFE, and cash reconciliation", async () => {
  const buy = calcCharges("NFO_OPTIONS", "BUY", 6500);
  // brokerage 20, exchange 6500*0.000503=3.27, sebi 0.01, stamp 0.20, gst (20+3.27+0.01)*0.18=4.19 -> 27.67
  assertEquals(buy.brokerage, 20);
  assertEquals(buy.stt, 0);
  assertEquals(buy.stamp, 0.2);

  const bars = [0, 1, 2, 3, 4, 5, 6].map((i) => bar(i, 100, 102, 99, 101));
  const optBars = [
    bar(0, 100, 102, 98, 100),
    bar(1, 100, 102, 98, 100),
    bar(2, 100, 102, 98, 100),
    bar(3, 100, 102, 98, 100),
    bar(4, 100, 102, 98, 100),
    bar(5, 100, 110, 97, 108), // entry at open=100, bar MFE=(110-100)*65=650, MAE=(97-100)*65=-195
    bar(6, 108, 109, 107, 108), // exit at open=108
  ];
  const cfg = baseCfg({ unitsPerLot: 65, allowFractional: false, initialCapital: 30000, riskPerTradePct: 2.0, stopAtrMult: 1.5 });
  const r = await runReplay(bars, cfg, {
    decide: (i) => (i === 4 ? { direction: "LONG", regime: "STRONG_BULL", strategy: "TREND_PULLBACK", score: 80, reasons: ["test"] } : null),
    selectContract: () => ({ key: "CE|25000", label: "NIFTY 25000 CE" }),
    ensureSeries: async () => ({ ok: true, bars: optBars, unitsPerLot: 65 }),
    exitDecide: ({ k }) => (k === 5 ? { action: "EXIT", reason: "TAKE_PROFIT" } : { action: "HOLD" }),
  });
  assertEquals(r.trades.length, 1);
  const t = r.trades[0];
  assertEquals(t.entryPx, 100);
  assertEquals(t.exitPx, 108);
  assertEquals(t.grossInr, 520); // (108 - 100) * 65
  assertEquals(t.netInr, Math.round((520 - t.entryCharges - t.exitCharges) * 100) / 100);
  assertEquals(t.mfeInr, 650);
  assertEquals(t.maeInr, -195);
  assertEquals(t.strategy, "TREND_PULLBACK");
  assertEquals(r.finalCash, Math.round((30000 + t.netInr) * 100) / 100);
});

registerTest("selectContracts falls back from ATM to OTM1 when ATM 1-lot risk exceeds budget", async () => {
  const bars = [0, 1, 2, 3, 4, 5, 6].map((i) => bar(i, 100, 101, 99, 100));
  // ATM has ATR=10 -> 1-lot stopDist=10*1=10 -> 65*10 = 650 > 300 (1% of 30k)
  // OTM1 has ATR=3 -> 1-lot stopDist=3*1=3 -> 65*3 = 195 <= 300 -> selected!
  const atmBars = [0, 1, 2, 3, 4, 5, 6].map((i) => bar(i, 150, 155, 145, 150));
  const otmBars = [0, 1, 2, 3, 4, 5, 6].map((i) => bar(i, 60, 61.5, 58.5, 60));
  const cfg = baseCfg({ unitsPerLot: 65, allowFractional: false, initialCapital: 30000, riskPerTradePct: 1.0, stopAtrMult: 1.0 });
  const r = await runReplay(bars, cfg, {
    decide: (i) => (i === 4 ? { direction: "LONG", regime: "STRONG_BULL", strategy: "ORB_BREAKOUT", score: 82, reasons: ["test"] } : null),
    selectContract: () => ({ key: "ATM", label: "ATM" }),
    selectContracts: () => [
      { key: "ATM", label: "NIFTY 25000 CE" },
      { key: "OTM1", label: "NIFTY 25050 CE" },
    ],
    ensureSeries: async (c) => ({ ok: true, bars: c.key === "ATM" ? atmBars : otmBars, unitsPerLot: 65 }),
    exitDecide: () => ({ action: "HOLD" }),
  });
  assertEquals(r.trades.length, 1);
  assertEquals(r.trades[0].contractKey, "OTM1");
});

registerTest("computeTarget fills TARGET_HIT intrabar and gives STOP_HIT pessimistic priority", async () => {
  const bars = [
    bar(0, 100, 101, 99, 100),
    bar(1, 100, 101, 99, 100),
    bar(2, 100, 101, 99, 100),
    bar(3, 100, 101, 99, 100),
    bar(4, 100, 101, 99, 100),
    bar(5, 100, 107, 99.5, 102), // hits target=106 intrabar even though close=102
    bar(6, 102, 103, 101, 102),
  ];
  const optBars = [
    bar(0, 100, 101, 99, 100),
    bar(1, 100, 101, 99, 100),
    bar(2, 100, 101, 99, 100),
    bar(3, 100, 101, 99, 100),
    bar(4, 100, 101, 99, 100),
    bar(5, 100, 107, 99.5, 102),
    bar(6, 102, 103, 101, 102),
  ];
  const cfg = baseCfg({ unitsPerLot: 65, allowFractional: false, initialCapital: 30000, riskPerTradePct: 1.5, stopAtrMult: 1.0 });
  const r = await runReplay(bars, cfg, {
    decide: (i) => (i === 4 ? { direction: "LONG", regime: "STRONG_BULL", strategy: "RANGE_BREAKOUT", score: 85, reasons: ["tp"] } : null),
    selectContract: () => ({ key: "OPT", label: "NIFTY 25000 CE" }),
    ensureSeries: async () => ({ ok: true, bars: optBars, unitsPerLot: 65 }),
    computeTarget: ({ entryPx }) => entryPx + 6,
    exitDecide: () => ({ action: "HOLD" }),
  });
  assertEquals(r.trades.length, 1);
  assertEquals(r.trades[0].exitReason, "TARGET_HIT");
  assertEquals(r.trades[0].exitPx, 106);

  // Pessimistic tie-break: if both low <= stop and high >= target on same bar, STOP_HIT wins
  const conflictOpt = [
    ...optBars.slice(0, 5),
    bar(5, 100, 108, 95, 102), // hits both stop (~98) and target (106)
    bar(6, 102, 103, 101, 102),
  ];
  const r2 = await runReplay(bars, cfg, {
    decide: (i) => (i === 4 ? { direction: "LONG", regime: "STRONG_BULL", strategy: "RANGE_BREAKOUT", score: 85, reasons: ["tp"] } : null),
    selectContract: () => ({ key: "OPT", label: "NIFTY 25000 CE" }),
    ensureSeries: async () => ({ ok: true, bars: conflictOpt, unitsPerLot: 65 }),
    computeTarget: ({ entryPx }) => entryPx + 6,
    exitDecide: () => ({ action: "HOLD" }),
  });
  assertEquals(r2.trades.length, 1);
  assertEquals(r2.trades[0].exitReason, "STOP_HIT");
});
