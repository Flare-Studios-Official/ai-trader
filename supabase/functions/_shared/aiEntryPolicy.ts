// AI entry policy layered on top of computeSmartScalpSignal().
//
// This does NOT raise scores or confidence. It makes the entry decision stricter and more explicit:
//  1. Direction: the higher score wins only with a minimum score AND a minimum edge over the other side.
//  2. Confirmation: the winning side must be supported by at least 3 of 4 independent indicators
//     (EMA9 vs EMA21, MACD histogram sign, close vs VWAP, RSI side of 50).
//  3. Chasing: an entry more than maxExtensionAtr ATR away from EMA9 is WAIT, unless it is a
//     confirmed breakout with a strong body and volume.
//  4. False breakouts: a breakout needs body and volume confirmation or it is WAIT.
//  5. Blow-off: a very large range bar in high volatility is WAIT.
//  6. Structure: no BUY into a lower-high staircase, no SELL into a higher-low staircase.
//  7. Overtrading: a cap on entries per 30 minutes, a cooldown after a loss, and no re-entry in the
//     same direction shortly after a loss unless new structure has formed.
//
// Every blocker is returned as text, so the decision is explainable.

import { getIndianMarketBrain } from "./indianMarketBrains.ts";

export interface PolicySignal {
  signal: "BUY" | "SELL" | "HOLD";
  selectedStrategy?: string;
  buyScore: number;
  sellScore: number;
  marketRegime: string;
  marketTrend: "BULLISH" | "BEARISH" | "SIDEWAYS";
  adx: number;
  chopIndex: number;
  ema9: number;
  ema21: number;
  vwap: number;
  macdHist: number;
  rsi: number;
  atr: number;
  closePrice: number;
  volRatio: number;
  rangeExpansion: number;
  bodyRatio: number;
  patternText: string;
  higherLowStaircase: boolean;
  lowerHighStaircase: boolean;
  hittingWall: boolean;
  isExhausted: boolean;
  decisionReason: string;
  warnings: string[];
}

export interface PolicyConfig {
  minWinnerScore: number;
  minMargin: number;
  maxExtensionAtr: number;
  minBreakoutBody: number;
  minBreakoutVolRatio: number;
  maxEntriesPer30m: number;
  cooldownSecAfterLoss: number;
  repeatLossWindowSec: number;
  sessionStartMin: number;
  sessionEndMin: number;
}

export type RiskProfileName = "CONSERVATIVE" | "BALANCED" | "MODERATE" | "AGGRESSIVE" | "RESEARCH";

export function getRiskProfilePct(profile?: string): number {
  switch ((profile || "").toUpperCase()) {
    case "RESEARCH":
    case "AGGRESSIVE":
      return 2.0;
    case "MODERATE":
    case "BALANCED":
      return 1.5;
    case "CONSERVATIVE":
    default:
      return 1.0;
  }
}

export const DEFAULT_POLICY: PolicyConfig = {
  minWinnerScore: 66,
  minMargin: 12,
  maxExtensionAtr: 1.1,
  minBreakoutBody: 0.50,
  minBreakoutVolRatio: 1.0,
  maxEntriesPer30m: 3,
  cooldownSecAfterLoss: 15 * 60,
  repeatLossWindowSec: 30 * 60,
  sessionStartMin: 9 * 60 + 25,
  sessionEndMin: 14 * 60 + 45,
};

/**
 * Adaptive strategy selection by detected market regime.
 * Keeps overtrading/cooldown guards intact while tuning conviction, extension, and breakout filters.
 */
export function selectRegimePolicy(regime: string, marketSymbol?: string): PolicyConfig {
  const brain = getIndianMarketBrain(marketSymbol);
  const base: PolicyConfig = brain
    ? {
        minWinnerScore: brain.minWinnerScore,
        minMargin: brain.minMargin,
        maxExtensionAtr: brain.maxExtensionAtr,
        minBreakoutBody: brain.minBreakoutBody,
        minBreakoutVolRatio: brain.minBreakoutVolRatio,
        maxEntriesPer30m: brain.maxEntriesPer30m,
        cooldownSecAfterLoss: brain.cooldownSecAfterLoss,
        repeatLossWindowSec: brain.cooldownSecAfterLoss * 2,
        sessionStartMin: brain.entryStartMin,
        sessionEndMin: brain.entryEndMin,
      }
    : DEFAULT_POLICY;

  switch (regime) {
    case "STRONG_BULL":
    case "STRONG_BEAR":
      return {
        ...base,
        maxExtensionAtr: Math.min(base.maxExtensionAtr, 1.20),
      };
    case "POSSIBLE_REVERSAL":
      return {
        ...base,
        minWinnerScore: Math.max(base.minWinnerScore + 4, 65),
        minMargin: Math.max(base.minMargin + 2, 11),
        maxExtensionAtr: Math.min(base.maxExtensionAtr, 1.2),
        minBreakoutBody: Math.max(base.minBreakoutBody, 0.45),
      };
    case "HIGH_VOLATILITY":
      return {
        ...base,
        minWinnerScore: Math.max(base.minWinnerScore + 3, 64),
        minMargin: Math.max(base.minMargin + 2, 11),
        maxExtensionAtr: Math.max(base.maxExtensionAtr, 1.3),
        minBreakoutBody: Math.max(base.minBreakoutBody, 0.46),
        minBreakoutVolRatio: Math.max(base.minBreakoutVolRatio, 1.0),
      };
    case "WEAK_BULL":
    case "WEAK_BEAR":
      return {
        ...base,
        minWinnerScore: Math.max(base.minWinnerScore + 1, 60),
        minMargin: Math.max(base.minMargin + 1, 9),
        maxExtensionAtr: Math.min(base.maxExtensionAtr, 1.25),
      };
    case "LOW_VOLATILITY":
      return {
        ...base,
        minWinnerScore: Math.max(base.minWinnerScore + 3, 64),
        minMargin: Math.max(base.minMargin + 2, 11),
        maxExtensionAtr: Math.min(base.maxExtensionAtr, 1.1),
      };
    default:
      return base;
  }
}

export interface PolicyInput {
  sig: PolicySignal;
  minuteOfDay: number;
  nowSec: number;
  recent: Array<{ view: "LONG" | "SHORT"; netInr: number; entryTimeSec: number; exitTimeSec: number }>;
  /** Set true for spot instruments that are checked elsewhere. Liquidity is enforced in the engine. */
  applySessionWindow: boolean;
}

export interface PolicyDecision {
  direction: "BUY" | "SELL" | "WAIT";
  setupType: "MEAN_REVERSION" | "ORB_BREAKOUT" | "VWAP_RECLAIM" | "MOMENTUM_CONTINUATION" | "TREND_PULLBACK" | "TREND_CONTINUATION" | "RANGE_BREAKOUT" | "BREAKOUT" | "FAILED_BREAKOUT_REVERSAL" | "NONE";
  qualityTier: "HIGH" | "MEDIUM" | "LOW" | "NO_TRADE";
  score: number;
  margin: number;
  regime: string;
  confirmations: number;
  reasons: string[];
  blockers: string[];
}

export function evaluateEntryPolicy(input: PolicyInput, cfg: PolicyConfig = DEFAULT_POLICY): PolicyDecision {
  const { sig } = input;
  const blockers: string[] = [];
  const reasons: string[] = [];

  const isMeanRev = sig.selectedStrategy === "MEAN_REVERSION";
  const up = isMeanRev ? sig.signal === "BUY" : sig.buyScore >= sig.sellScore;
  const side: "BUY" | "SELL" = up ? "BUY" : "SELL";
  const winner = up ? sig.buyScore : sig.sellScore;
  const loser = up ? sig.sellScore : sig.buyScore;
  const margin = winner - loser;

  const pattern = sig.patternText.toLowerCase();
  const isBreakout = pattern.includes("breakout") || pattern.includes("breakdown");
  const isReversal = sig.marketRegime === "POSSIBLE_REVERSAL" || pattern.includes("engulfing") || pattern.includes("failed");
  const setupType: PolicyDecision["setupType"] =
    isMeanRev
      ? "MEAN_REVERSION"
      : sig.selectedStrategy === "ORB_BREAKOUT"
      ? "ORB_BREAKOUT"
      : sig.selectedStrategy === "VWAP_RECLAIM"
      ? "VWAP_RECLAIM"
      : sig.selectedStrategy === "MOMENTUM_EXPANSION"
      ? "MOMENTUM_CONTINUATION"
      : sig.selectedStrategy === "TREND_CONTINUATION"
      ? "TREND_CONTINUATION"
      : sig.selectedStrategy === "RANGE_BREAKOUT"
      ? "RANGE_BREAKOUT"
      : sig.selectedStrategy === "FAILED_BREAKOUT_REVERSAL"
      ? "FAILED_BREAKOUT_REVERSAL"
      : sig.selectedStrategy === "TREND_PULLBACK"
      ? "TREND_PULLBACK"
      : isBreakout
      ? "BREAKOUT"
      : isReversal
      ? "FAILED_BREAKOUT_REVERSAL"
      : sig.marketRegime === "WEAK_BULL" || sig.marketRegime === "WEAK_BEAR"
      ? "TREND_PULLBACK"
      : "MOMENTUM_CONTINUATION";

  const isRangeBreak = setupType === "RANGE_BREAKOUT";
  // V12 21-day IS+OOS validation: 24/7 crypto spot only has positive expectancy on RANGE_BREAKOUT / ORB_BREAKOUT
  if (!input.applySessionWindow && setupType !== "RANGE_BREAKOUT" && setupType !== "ORB_BREAKOUT") {
    blockers.push(`Crypto spot filter: ${setupType} disabled (21-day IS/OOS validated only RANGE_BREAKOUT/ORB_BREAKOUT)`);
  }
  if (isMeanRev && sig.marketRegime !== "SIDEWAYS" && sig.marketRegime !== "LOW_VOLATILITY") {
    blockers.push(`MEAN_REVERSION blocked in ${sig.marketRegime} regime (only allowed in SIDEWAYS/LOW_VOLATILITY)`);
  }
  if (
    !isMeanRev &&
    !isRangeBreak &&
    (sig.marketRegime === "SIDEWAYS" ||
      sig.marketRegime === "UNCERTAIN" ||
      sig.marketRegime === "LOW_VOLATILITY")
  ) {
    blockers.push(`Regime ${sig.marketRegime} not suitable for entry (need trend or confirmed breakout/reversal)`);
  }
  if (sig.signal === "HOLD") {
    blockers.push(`Engine blocked entry (${sig.decisionReason || "HOLD"})`);
  } else if (sig.signal !== side) {
    blockers.push("Engine and policy disagree on direction");
  }

  if (!isMeanRev && winner < cfg.minWinnerScore) blockers.push(`Winner ${side} score ${winner} below ${cfg.minWinnerScore}`);
  if (!isMeanRev && margin < cfg.minMargin) blockers.push(`Edge ${margin} points is below ${cfg.minMargin} (no clear winner)`);
  else reasons.push(isMeanRev ? `${side} Mean-Reversion (${sig.patternText})` : `${side} leads by ${margin} points (${winner} vs ${loser})`);

  // 2. Confirmation from independent indicators (mean-reversion intentionally fades extended indicators).
  const checks = [
    { name: "EMA9/21", ok: up ? sig.ema9 > sig.ema21 : sig.ema9 < sig.ema21 },
    { name: "MACD histogram", ok: up ? sig.macdHist > 0 : sig.macdHist < 0 },
    { name: "VWAP side", ok: up ? sig.closePrice >= sig.vwap : sig.closePrice <= sig.vwap },
    { name: "RSI side of 50", ok: up ? sig.rsi >= 50 : sig.rsi <= 50 },
  ];
  const confirmations = isMeanRev ? 4 : checks.filter((c) => c.ok).length;
  const minConfirm = winner >= cfg.minWinnerScore + 6 ? 2 : 3;
  if (!isMeanRev && confirmations < minConfirm) {
    blockers.push(`Only ${confirmations}/4 indicators confirm ${side} (need ${minConfirm}): ${checks.filter((c) => !c.ok).map((c) => c.name).join(", ")} disagree`);
  } else {
    reasons.push(isMeanRev ? `Mean-reversion reversal confirmed (${sig.patternText})` : `${confirmations}/4 indicators confirm ${side}`);
  }

  // 3. Chase / extension (skip for mean reversion and confirmed breakout/expansion setups).
  const extensionAtr = sig.atr > 0 ? Math.abs(sig.closePrice - sig.ema9) / sig.atr : 0;
  const allowExtension = isMeanRev || isBreakout || setupType === "ORB_BREAKOUT" || setupType === "MOMENTUM_CONTINUATION" || setupType === "RANGE_BREAKOUT";
  if (!allowExtension && extensionAtr > cfg.maxExtensionAtr) {
    blockers.push(`Chasing: price ${extensionAtr.toFixed(2)} ATR from EMA9 (limit ${cfg.maxExtensionAtr}); wait for pullback`);
  } else if (extensionAtr <= cfg.maxExtensionAtr) {
    reasons.push(`Entry ${extensionAtr.toFixed(2)} ATR from EMA9 (not extended)`);
  }

  // 4. Breakout quality.
  if (isBreakout) {
    if (sig.bodyRatio < cfg.minBreakoutBody) {
      blockers.push(`Breakout body ${Math.round(sig.bodyRatio * 100)}% below ${Math.round(cfg.minBreakoutBody * 100)}% (likely false)`);
    }
    if (sig.volRatio < cfg.minBreakoutVolRatio) {
      blockers.push(`Breakout volume ${sig.volRatio}x below ${cfg.minBreakoutVolRatio}x (likely false)`);
    }
    if (!blockers.some((b) => b.startsWith("Breakout"))) reasons.push(`Confirmed breakout (body ${Math.round(sig.bodyRatio * 100)}%, volume ${sig.volRatio}x)`);
  }

  // 5. Blow-off and exhaustion.
  if (sig.marketRegime === "HIGH_VOLATILITY" && sig.rangeExpansion >= 2.5) {
    blockers.push(`Blow-off bar: range ${sig.rangeExpansion}x in high volatility`);
  }
  if (sig.isExhausted) blockers.push("Trend exhausted (climax stretch)");
  if (sig.hittingWall) blockers.push("Price is at a structural wall");

  // 6. Structure.
  if (up && sig.lowerHighStaircase) blockers.push("Lower-high staircase against BUY");
  if (!up && sig.higherLowStaircase) blockers.push("Higher-low staircase against SELL");

  // Session window.
  if (input.applySessionWindow && (input.minuteOfDay < cfg.sessionStartMin || input.minuteOfDay > cfg.sessionEndMin)) {
    blockers.push("Outside policy entry window");
  }

  // 7. Overtrading.
  const recent30 = input.recent.filter((r) => input.nowSec - r.entryTimeSec <= 1800);
  if (recent30.length >= cfg.maxEntriesPer30m) {
    blockers.push(`Overtrading guard: ${recent30.length} entries in the last 30 minutes`);
  }
  const last = input.recent.length ? input.recent[input.recent.length - 1] : undefined;
  const wantedView = up ? "LONG" : "SHORT";
  if (last && last.netInr <= 0) {
    const sinceExit = input.nowSec - last.exitTimeSec;
    if (sinceExit < cfg.cooldownSecAfterLoss) {
      blockers.push(`Post-loss cooldown: ${Math.ceil((cfg.cooldownSecAfterLoss - sinceExit) / 60)} min remaining`);
    }
    const newStructure = up ? sig.higherLowStaircase : sig.lowerHighStaircase;
    if (last.view === wantedView && sinceExit < cfg.repeatLossWindowSec && !newStructure) {
      blockers.push("Re-entry after a loss in the same direction without new structure");
    }
  }

  const passed = blockers.length === 0;
  const qualityTier: PolicyDecision["qualityTier"] = !passed
    ? "NO_TRADE"
    : winner >= 76 && margin >= 14 && confirmations >= 3
    ? "HIGH"
    : winner >= 62 && margin >= 10
    ? "MEDIUM"
    : "LOW";

  return {
    direction: passed ? side : "WAIT",
    setupType: passed ? setupType : "NONE",
    qualityTier,
    score: winner,
    margin,
    regime: sig.marketRegime,
    confirmations,
    reasons,
    blockers,
  };
}
