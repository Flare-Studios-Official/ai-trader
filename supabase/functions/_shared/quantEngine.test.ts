import { test } from "node:test";
import {
  computeSmartScalpSignal,
  evaluateSmartScalpTrade,
  evaluateDynamicExit,
  type AICandidateContract,
} from "./quantEngine.ts";
import { evaluateEntryPolicy, getRiskProfilePct, selectRegimePolicy, type PolicySignal } from "./aiEntryPolicy.ts";
import { getIndianMarketBrain, isStrategyAllowedForRegime, resolveTargetNetInr } from "./indianMarketBrains.ts";
import type { CandleBar } from "./angelOne.ts";

function assert(cond: boolean, msg = "") {
  if (!cond) throw new Error(`assert failed: ${msg}`);
}
function assertEquals<T>(actual: T, expected: T, msg = "") {
  if (actual !== expected) throw new Error(`assertEquals ${msg}: expected ${String(expected)}, got ${String(actual)}`);
}

test("Indian risk sizing rejects 1-lot option when risk exceeds 1% of ₹30,000 (no ₹1,500 floor)", () => {
  const sig = {
    barIndex: 30,
    barTime: 1765000000,
    signal: "BUY",
    confidence: 85,
    trendDir: 1,
    closePrice: 25500,
    baseline: 25450,
    atr: 40,
    rsi: 58,
    chopIndex: 42,
    fuelState: "Fresh Bull Fuel",
    stretchAtr: 0.8,
    roomToWallAtr: 2.0,
    bodyRatio: 0.7,
    upperWickRatio: 0.1,
    lowerWickRatio: 0.2,
    isExhausted: false,
    hittingWall: false,
    isSidewaysBox: false,
    higherLowStaircase: true,
    lowerHighStaircase: false,
    patternText: "Bull Impulse",
    marketTrend: "BULLISH",
    marketRegime: "STRONG_BULL",
    buyScore: 85,
    sellScore: 20,
    adx: 30,
    ema9: 25490,
    ema21: 25450,
    ema50: 25400,
    macdHist: 5,
    vwap: 25460,
    volRatio: 1.4,
    rangeExpansion: 1.2,
    warnings: [],
    breakdown: {},
    decisionReason: "Strong bull",
  } as const;

  const candidate: AICandidateContract = {
    symbol: "NIFTY29DEC2625500CE",
    token: "12345",
    exchange: "NFO",
    optionType: "CE",
    strikePrice: 25500,
    expiryDate: "2026-12-29",
    lotSize: 75,
    ltp: 200,
    volume: 100000,
    oi: 500000,
    spreadPct: 0.005,
    approxDelta: 0.5,
  };

  const account = {
    available_balance: 30000,
    invested_amount: 0,
    initial_capital: 30000,
    capital_allocation_mode: "FULL",
    risk_per_trade_pct: 1,
  };

  const ev = evaluateSmartScalpTrade(sig as any, account, candidate, 86, false);
  assertEquals(ev.decision, "REJECTED", "must reject when 1 lot exceeds ₹300 risk budget");
  assert(ev.reason.includes("exceeds configured risk budget"), `reason should explain budget: ${ev.reason}`);
});

test("evaluateDynamicExit enforces stored takeProfit target for LONG and SHORT", () => {
  const nowMs = Date.now();
  const candles: CandleBar[] = Array.from({ length: 25 }, (_, i) => ({
    time: Math.floor(nowMs / 1000) - (25 - i) * 300,
    open: 100,
    high: 102,
    low: 99,
    close: 101,
    volume: 1000,
  }));

  const longTp = evaluateDynamicExit({
    isLong: true,
    entryPrice: 100,
    livePrice: 112,
    currentStopLoss: 92,
    candles,
    isCrypto: false,
    qty: 75,
    usdInrRate: 1,
    openedAtMs: nowMs - 60000,
    nowMs,
    takeProfit: 110,
  });
  assertEquals(longTp.action, "EXIT_NOW", "long TP hit");
  assert(longTp.reason.includes("Target Reached"), `reason: ${longTp.reason}`);

  const shortTp = evaluateDynamicExit({
    isLong: false,
    entryPrice: 100,
    livePrice: 88,
    currentStopLoss: 108,
    candles,
    isCrypto: false,
    qty: 75,
    usdInrRate: 1,
    openedAtMs: nowMs - 60000,
    nowMs,
    takeProfit: 90,
  });
  assertEquals(shortTp.action, "EXIT_NOW", "short TP hit");
  assert(shortTp.reason.includes("Target Reached"), `reason: ${shortTp.reason}`);
});

test("evaluateEntryPolicy blocks SIDEWAYS/WEAK_BULL and allows confirmed STRONG_BULL", () => {
  const baseSig: PolicySignal = {
    signal: "BUY",
    buyScore: 78,
    sellScore: 22,
    marketRegime: "SIDEWAYS",
    marketTrend: "BULLISH",
    adx: 28,
    chopIndex: 45,
    ema9: 25500,
    ema21: 25450,
    vwap: 25470,
    macdHist: 3,
    rsi: 58,
    atr: 30,
    closePrice: 25510,
    volRatio: 1.3,
    rangeExpansion: 1.1,
    bodyRatio: 0.65,
    patternText: "Bull Impulse",
    higherLowStaircase: true,
    lowerHighStaircase: false,
    hittingWall: false,
    isExhausted: false,
    decisionReason: "test",
    warnings: [],
  };

  const sideways = evaluateEntryPolicy(
    { sig: baseSig, minuteOfDay: 650, nowSec: 1765000000, recent: [], applySessionWindow: true },
    selectRegimePolicy("SIDEWAYS")
  );
  assertEquals(sideways.direction, "WAIT", "SIDEWAYS must WAIT");

  const strongBull = evaluateEntryPolicy(
    { sig: { ...baseSig, marketRegime: "STRONG_BULL" }, minuteOfDay: 650, nowSec: 1765000000, recent: [], applySessionWindow: true },
    selectRegimePolicy("STRONG_BULL")
  );
  assertEquals(strongBull.direction, "BUY", "confirmed STRONG_BULL must allow BUY");
});

test("computeSmartScalpSignal returns HOLD when fewer than 20 candles", () => {
  const bars: CandleBar[] = [{ time: 1765000000, open: 100, high: 101, low: 99, close: 100, volume: 10 }];
  const s = computeSmartScalpSignal(bars, 100, []);
  assertEquals(s.signal, "HOLD");
  assertEquals(s.marketRegime, "UNCERTAIN");
});

test("getRiskProfilePct maps CONSERVATIVE, MODERATE, and RESEARCH profiles", () => {
  assertEquals(getRiskProfilePct("CONSERVATIVE"), 1.0);
  assertEquals(getRiskProfilePct("MODERATE"), 1.5);
  assertEquals(getRiskProfilePct("RESEARCH"), 2.0);
  assertEquals(getRiskProfilePct(undefined), 1.0);
});

test("evaluateEntryPolicy qualifies WEAK_BULL as TREND_PULLBACK when confirmed and never overrides HOLD", () => {
  const sig: PolicySignal = {
    signal: "BUY",
    selectedStrategy: "TREND_PULLBACK",
    buyScore: 74,
    sellScore: 26,
    marketRegime: "WEAK_BULL",
    marketTrend: "BULLISH",
    adx: 24,
    chopIndex: 48,
    ema9: 25500,
    ema21: 25460,
    vwap: 25470,
    macdHist: 2.5,
    rsi: 57,
    atr: 30,
    closePrice: 25505,
    volRatio: 1.2,
    rangeExpansion: 1.05,
    bodyRatio: 0.6,
    patternText: "Pullback Continuation",
    higherLowStaircase: true,
    lowerHighStaircase: false,
    hittingWall: false,
    isExhausted: false,
    decisionReason: "test weak bull",
    warnings: [],
  };
  const decision = evaluateEntryPolicy(
    { sig, minuteOfDay: 650, nowSec: 1765000000, recent: [], applySessionWindow: true },
    selectRegimePolicy("WEAK_BULL")
  );
  assertEquals(decision.direction, "BUY", "confirmed WEAK_BULL should qualify BUY");
  assertEquals(decision.setupType, "TREND_PULLBACK");

  const holdDecision = evaluateEntryPolicy(
    { sig: { ...sig, signal: "HOLD" }, minuteOfDay: 650, nowSec: 1765000000, recent: [], applySessionWindow: true },
    selectRegimePolicy("WEAK_BULL")
  );
  assertEquals(holdDecision.direction, "WAIT", "HOLD from engine must never be overridden");
});

test("Indian market brains configure NIFTY, BANKNIFTY, SENSEX, and BANKEX independently", () => {
  const nifty = getIndianMarketBrain("NIFTY")!;
  const bnf = getIndianMarketBrain("BANKNIFTY")!;
  const sensex = getIndianMarketBrain("SENSEX")!;
  const bankex = getIndianMarketBrain("BANKEX")!;

  assertEquals(nifty.defaultLotSize, 65);
  assertEquals(bnf.defaultLotSize, 30);
  assertEquals(sensex.defaultLotSize, 20);
  assertEquals(bankex.defaultLotSize, 30);

  assertEquals(nifty.orbMinutes, 15);
  assertEquals(bankex.orbMinutes, 30);
  assertEquals(nifty.allowMeanReversion, true);
  assertEquals(bankex.allowMeanReversion, false);

  assertEquals(isStrategyAllowedForRegime("MEAN_REVERSION", "STRONG_BULL", nifty), false);
  assertEquals(isStrategyAllowedForRegime("MEAN_REVERSION", "WEAK_BEAR", sensex), false);
  assertEquals(isStrategyAllowedForRegime("MEAN_REVERSION", "SIDEWAYS", nifty), true);
  assertEquals(isStrategyAllowedForRegime("MEAN_REVERSION", "SIDEWAYS", bankex), false);

  assertEquals(resolveTargetNetInr(nifty, "200-300"), 260);
  assertEquals(resolveTargetNetInr(nifty, "400-500"), 450);
  assertEquals(resolveTargetNetInr(bnf, "AUTO"), bnf.defaultTargetNetInr);
});

test("getRiskProfilePct supports BALANCED and AGGRESSIVE aliases", () => {
  assertEquals(getRiskProfilePct("BALANCED"), 1.5);
  assertEquals(getRiskProfilePct("AGGRESSIVE"), 2.0);
});

test("evaluateEntryPolicy blocks MEAN_REVERSION in trending regimes", () => {
  const sig: PolicySignal = {
    signal: "SELL",
    selectedStrategy: "MEAN_REVERSION",
    buyScore: 69,
    sellScore: 33,
    marketRegime: "STRONG_BULL",
    marketTrend: "BULLISH",
    adx: 24,
    chopIndex: 44,
    ema9: 25963,
    ema21: 25937,
    vwap: 25902,
    macdHist: 5.7,
    rsi: 67,
    atr: 20,
    closePrice: 25970,
    volRatio: 1.0,
    rangeExpansion: 0.9,
    bodyRatio: 0.45,
    patternText: "BB+RSI Overbought Fade",
    higherLowStaircase: true,
    lowerHighStaircase: false,
    hittingWall: false,
    isExhausted: false,
    decisionReason: "test mean rev in strong bull",
    warnings: [],
  };
  const d = evaluateEntryPolicy(
    { sig, minuteOfDay: 650, nowSec: 1765000000, recent: [], applySessionWindow: true },
    selectRegimePolicy("STRONG_BULL", "NIFTY")
  );
  assertEquals(d.direction, "WAIT", "MEAN_REVERSION must be blocked in STRONG_BULL");
});

test("evaluateDynamicExit moves SL to charge-covered breakeven on profit", () => {
  const bars = Array.from({ length: 20 }, (_, i) => ({
    time: 1765000000 + i * 60,
    open: 100 + i * 0.5,
    high: 102 + i * 0.5,
    low: 99 + i * 0.5,
    close: 101 + i * 0.5,
    volume: 1000,
  }));
  const dec = evaluateDynamicExit({
    isLong: true,
    entryPrice: 100,
    livePrice: 107,
    currentStopLoss: 94,
    candles: bars,
    isCrypto: false,
    qty: 65,
    usdInrRate: 85,
    openedAtMs: 1765000000 * 1000,
    nowMs: 1765000600 * 1000,
    chargeSegment: "NFO_OPTIONS",
    takeProfit: 112,
    brainParams: { beTriggerAtr: 1.0, beMinNetInr: 160, trailTriggerAtr: 1.4, trailAtrMult: 0.55 },
  });
  assertEquals(dec.action, "PROTECT_PROFIT");
  assert(dec.nextStopLoss > 100, `Expected breakeven SL > 100, got ${dec.nextStopLoss}`);
});

test("V9.2 allows TREND_CONTINUATION in WEAK_BULL and RANGE_BREAKOUT in SIDEWAYS", () => {
  const contSig: PolicySignal = {
    signal: "BUY",
    selectedStrategy: "TREND_CONTINUATION",
    buyScore: 68,
    sellScore: 32,
    marketRegime: "WEAK_BULL",
    marketTrend: "BULLISH",
    adx: 20,
    chopIndex: 52,
    ema9: 25510,
    ema21: 25490,
    vwap: 25480,
    macdHist: 1.8,
    rsi: 56,
    atr: 25,
    closePrice: 25525,
    volRatio: 1.1,
    rangeExpansion: 1.0,
    bodyRatio: 0.48,
    patternText: "Bull Continuation",
    higherLowStaircase: true,
    lowerHighStaircase: false,
    hittingWall: false,
    isExhausted: false,
    decisionReason: "test cont",
    warnings: [],
  };
  const dCont = evaluateEntryPolicy(
    { sig: contSig, minuteOfDay: 650, nowSec: 1765000000, recent: [], applySessionWindow: true },
    selectRegimePolicy("WEAK_BULL", "NIFTY")
  );
  assertEquals(dCont.direction, "BUY");
  assertEquals(dCont.setupType, "TREND_CONTINUATION");

  const rbSig: PolicySignal = {
    ...contSig,
    selectedStrategy: "RANGE_BREAKOUT",
    marketRegime: "SIDEWAYS",
    patternText: "Range Breakout",
  };
  const dRb = evaluateEntryPolicy(
    { sig: rbSig, minuteOfDay: 650, nowSec: 1765000000, recent: [], applySessionWindow: true },
    selectRegimePolicy("SIDEWAYS", "NIFTY")
  );
  assertEquals(dRb.direction, "BUY");
  assertEquals(dRb.setupType, "RANGE_BREAKOUT");
});
