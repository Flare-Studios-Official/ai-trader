// Specialised Indian Market Brains for NIFTY, BANKNIFTY, SENSEX, and BANKEX.
//
// Each index has distinct microstructure: lot size, strike step, beta, spread,
// expiry cadence, opening-range behaviour, and optimal profit-target/stop geometry.
// All four brains share the core quantEngine + aiEntryPolicy pipeline while
// overriding parameters calibrated for each index.

import type { MarketRegime, StrategyFamily } from "./quantEngine.ts";

export type IndianIndexSymbol = "NIFTY" | "BANKNIFTY" | "SENSEX" | "BANKEX";

export type TargetRangePreset = "200-300" | "300-400" | "400-500" | "500-750" | "AUTO";

export interface IndianMarketBrain {
  symbol: IndianIndexSymbol;
  exchange: "NSE" | "BSE";
  optionExch: "NFO" | "BFO";
  strikeStep: number;
  defaultLotSize: number;
  // Minimum option premium (INR per unit) to avoid illiquid/far-OTM theta traps
  minOptionPremiumInr: number;
  // Maximum OTM steps allowed when searching for a risk-budget-compatible strike
  maxOtmSteps: number;
  // Opening Range duration in minutes (15m for fast NSE indices, 30m for BSE)
  orbMinutes: number;
  // Entry session window (IST minutes from midnight)
  entryStartMin: number;
  entryEndMin: number;
  squareOffMin: number;
  // Signal & regime calibration
  adxTrendThreshold: number;
  adxStrongThreshold: number;
  chopSidewaysThreshold: number;
  minWinnerScore: number;
  minMargin: number;
  maxExtensionAtr: number;
  minBreakoutBody: number;
  minBreakoutVolRatio: number;
  // Allowed strategies ordered by priority for this index
  preferredStrategies: StrategyFamily[];
  // Whether MEAN_REVERSION is permitted (strictly in SIDEWAYS/LOW_VOLATILITY only)
  allowMeanReversion: boolean;
  meanRevMaxAdx: number;
  // Position management & small-profit target geometry
  stopAtrMult: number;
  minStopTicks: number;
  defaultTargetNetInr: number;
  maxTargetNetInr: number;
  minRewardRiskRatio: number;
  beTriggerAtr: number;
  beMinNetInr: number;
  trailTriggerAtr: number;
  trailAtrMult: number;
  // Overtrading & cooldowns
  maxEntriesPer30m: number;
  cooldownSecAfterLoss: number;
  cooldownBarsAfterLoss: number;
  cooldownBarsAfterWin: number;
  // Spread & slippage assumptions for realistic replay
  replaySpreadPct: number;
  replaySlippagePct: number;
}

export const INDIAN_MARKET_BRAINS: Record<IndianIndexSymbol, IndianMarketBrain> = {
  NIFTY: {
    symbol: "NIFTY",
    exchange: "NSE",
    optionExch: "NFO",
    strikeStep: 50,
    defaultLotSize: 65,
    minOptionPremiumInr: 25,
    maxOtmSteps: 4,
    orbMinutes: 15, // 09:15 - 09:30 IST
    entryStartMin: 9 * 60 + 25,
    entryEndMin: 14 * 60 + 55,
    squareOffMin: 15 * 60 + 15,
    adxTrendThreshold: 15,
    adxStrongThreshold: 21,
    chopSidewaysThreshold: 60,
    minWinnerScore: 58,
    minMargin: 8,
    maxExtensionAtr: 1.5,
    minBreakoutBody: 0.38,
    minBreakoutVolRatio: 0.9,
    preferredStrategies: [
      "TREND_PULLBACK",
      "VWAP_RECLAIM",
      "ORB_BREAKOUT",
      "TREND_CONTINUATION",
      "MOMENTUM_EXPANSION",
      "RANGE_BREAKOUT",
      "FAILED_BREAKOUT_REVERSAL",
      "MEAN_REVERSION",
    ],
    allowMeanReversion: true,
    meanRevMaxAdx: 18,
    stopAtrMult: 1.25,
    minStopTicks: 8,
    defaultTargetNetInr: 350,
    maxTargetNetInr: 550,
    minRewardRiskRatio: 1.1,
    beTriggerAtr: 0.8,
    beMinNetInr: 110,
    trailTriggerAtr: 1.1,
    trailAtrMult: 0.48,
    maxEntriesPer30m: 5,
    cooldownSecAfterLoss: 5 * 60,
    cooldownBarsAfterLoss: 3,
    cooldownBarsAfterWin: 1,
    replaySpreadPct: 0.008,
    replaySlippagePct: 0.002,
  },

  BANKNIFTY: {
    symbol: "BANKNIFTY",
    exchange: "NSE",
    optionExch: "NFO",
    strikeStep: 100,
    defaultLotSize: 30,
    minOptionPremiumInr: 45,
    maxOtmSteps: 4,
    orbMinutes: 15, // 09:15 - 09:30 IST
    entryStartMin: 9 * 60 + 25,
    entryEndMin: 14 * 60 + 50,
    squareOffMin: 15 * 60 + 15,
    adxTrendThreshold: 16,
    adxStrongThreshold: 22,
    chopSidewaysThreshold: 60,
    minWinnerScore: 59,
    minMargin: 9,
    maxExtensionAtr: 1.55,
    minBreakoutBody: 0.4,
    minBreakoutVolRatio: 0.95,
    preferredStrategies: [
      "ORB_BREAKOUT",
      "MOMENTUM_EXPANSION",
      "TREND_CONTINUATION",
      "TREND_PULLBACK",
      "VWAP_RECLAIM",
      "RANGE_BREAKOUT",
      "FAILED_BREAKOUT_REVERSAL",
      "MEAN_REVERSION",
    ],
    allowMeanReversion: true,
    meanRevMaxAdx: 17,
    stopAtrMult: 1.1,
    minStopTicks: 10,
    defaultTargetNetInr: 400,
    maxTargetNetInr: 650,
    minRewardRiskRatio: 1.15,
    beTriggerAtr: 0.8,
    beMinNetInr: 130,
    trailTriggerAtr: 1.1,
    trailAtrMult: 0.5,
    maxEntriesPer30m: 5,
    cooldownSecAfterLoss: 6 * 60,
    cooldownBarsAfterLoss: 3,
    cooldownBarsAfterWin: 1,
    replaySpreadPct: 0.01,
    replaySlippagePct: 0.0025,
  },

  SENSEX: {
    symbol: "SENSEX",
    exchange: "BSE",
    optionExch: "BFO",
    strikeStep: 100,
    defaultLotSize: 20,
    minOptionPremiumInr: 45,
    maxOtmSteps: 4,
    orbMinutes: 20, // 09:15 - 09:35 IST
    entryStartMin: 9 * 60 + 30,
    entryEndMin: 14 * 60 + 50,
    squareOffMin: 15 * 60 + 15,
    adxTrendThreshold: 15.5,
    adxStrongThreshold: 21.5,
    chopSidewaysThreshold: 60,
    minWinnerScore: 59,
    minMargin: 9,
    maxExtensionAtr: 1.45,
    minBreakoutBody: 0.4,
    minBreakoutVolRatio: 0.95,
    preferredStrategies: [
      "TREND_PULLBACK",
      "TREND_CONTINUATION",
      "MOMENTUM_EXPANSION",
      "ORB_BREAKOUT",
      "VWAP_RECLAIM",
      "RANGE_BREAKOUT",
      "FAILED_BREAKOUT_REVERSAL",
      "MEAN_REVERSION",
    ],
    allowMeanReversion: true,
    meanRevMaxAdx: 17,
    stopAtrMult: 1.15,
    minStopTicks: 10,
    defaultTargetNetInr: 390,
    maxTargetNetInr: 620,
    minRewardRiskRatio: 1.15,
    beTriggerAtr: 0.8,
    beMinNetInr: 130,
    trailTriggerAtr: 1.1,
    trailAtrMult: 0.5,
    maxEntriesPer30m: 4,
    cooldownSecAfterLoss: 6 * 60,
    cooldownBarsAfterLoss: 4,
    cooldownBarsAfterWin: 1,
    replaySpreadPct: 0.011,
    replaySlippagePct: 0.003,
  },

  BANKEX: {
    symbol: "BANKEX",
    exchange: "BSE",
    optionExch: "BFO",
    strikeStep: 100,
    defaultLotSize: 30,
    minOptionPremiumInr: 70,
    maxOtmSteps: 1,
    orbMinutes: 30, // 09:15 - 09:45 IST (BSE BANKEX needs longer opening range due to thinner early ticks)
    entryStartMin: 9 * 60 + 45,
    entryEndMin: 14 * 60 + 40,
    squareOffMin: 15 * 60 + 15,
    adxTrendThreshold: 20,
    adxStrongThreshold: 24,
    chopSidewaysThreshold: 54,
    minWinnerScore: 66,
    minMargin: 13,
    maxExtensionAtr: 1.15,
    minBreakoutBody: 0.48,
    minBreakoutVolRatio: 1.05,
    preferredStrategies: [
      "ORB_BREAKOUT",
      "TREND_PULLBACK",
      "TREND_CONTINUATION",
      "MOMENTUM_EXPANSION",
      "VWAP_RECLAIM",
      "RANGE_BREAKOUT",
    ],
    allowMeanReversion: false, // BANKEX has wider spreads; avoid fading ranges
    meanRevMaxAdx: 15,
    stopAtrMult: 1.5,
    minStopTicks: 10,
    defaultTargetNetInr: 450,
    maxTargetNetInr: 680,
    minRewardRiskRatio: 1.35,
    beTriggerAtr: 1.05,
    beMinNetInr: 190,
    trailTriggerAtr: 1.45,
    trailAtrMult: 0.62,
    maxEntriesPer30m: 3,
    cooldownSecAfterLoss: 12 * 60,
    cooldownBarsAfterLoss: 6,
    cooldownBarsAfterWin: 2,
    replaySpreadPct: 0.014,
    replaySlippagePct: 0.0035,
  },
};

export function getIndianMarketBrain(symbol?: string): IndianMarketBrain | null {
  const s = (symbol || "").toUpperCase().trim() as IndianIndexSymbol;
  return INDIAN_MARKET_BRAINS[s] ?? null;
}

export function resolveTargetNetInr(
  brain: IndianMarketBrain | null,
  preset?: string
): number {
  const p = (preset || "AUTO").toUpperCase().trim() as TargetRangePreset;
  switch (p) {
    case "200-300":
      return 260;
    case "300-400":
      return 360;
    case "400-500":
      return 450;
    case "500-750":
      return 620;
    case "AUTO":
    default:
      return brain ? brain.defaultTargetNetInr : 420;
  }
}

export function isStrategyAllowedForRegime(
  strategy: StrategyFamily,
  regime: MarketRegime,
  brain: IndianMarketBrain | null
): boolean {
  if (strategy === "NONE") return false;
  if (brain && !brain.preferredStrategies.includes(strategy)) return false;

  switch (strategy) {
    case "MEAN_REVERSION":
      if (brain && !brain.allowMeanReversion) return false;
      return regime === "SIDEWAYS" || regime === "LOW_VOLATILITY";
    case "ORB_BREAKOUT":
      return (
        regime === "STRONG_BULL" ||
        regime === "STRONG_BEAR" ||
        regime === "WEAK_BULL" ||
        regime === "WEAK_BEAR" ||
        regime === "HIGH_VOLATILITY"
      );
    case "TREND_PULLBACK":
    case "VWAP_RECLAIM":
    case "TREND_CONTINUATION":
      return (
        regime === "STRONG_BULL" ||
        regime === "STRONG_BEAR" ||
        regime === "WEAK_BULL" ||
        regime === "WEAK_BEAR"
      );
    case "RANGE_BREAKOUT":
      return (
        regime === "SIDEWAYS" ||
        regime === "LOW_VOLATILITY" ||
        regime === "WEAK_BULL" ||
        regime === "WEAK_BEAR" ||
        regime === "STRONG_BULL" ||
        regime === "STRONG_BEAR"
      );
    case "MOMENTUM_EXPANSION":
      return (
        regime === "STRONG_BULL" ||
        regime === "STRONG_BEAR" ||
        regime === "HIGH_VOLATILITY" ||
        regime === "WEAK_BULL" ||
        regime === "WEAK_BEAR"
      );
    case "FAILED_BREAKOUT_REVERSAL":
      return (
        regime === "POSSIBLE_REVERSAL" ||
        regime === "SIDEWAYS" ||
        regime === "WEAK_BULL" ||
        regime === "WEAK_BEAR"
      );
    default:
      return false;
  }
}
