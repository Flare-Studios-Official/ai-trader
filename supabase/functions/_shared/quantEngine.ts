import type { CandleBar } from "./angelOne.ts";
import { calcCharges, type ChargeSegment } from "./replayCharges.ts";

export interface V12State {
  barIndex: number;
  barTime: number;
  signal: 'BUY' | 'SELL' | 'HOLD';
  confidence: number;
  trendDir: 1 | -1;
  closePrice: number;
  baseline: number;
  atr: number;
  rsi: number;
  chopIndex: number;
  fuelState: string;
  stretchAtr: number;
  roomToWallAtr: number;
  bodyRatio: number;
  upperWickRatio: number;
  lowerWickRatio: number;
  isExhausted: boolean;
  hittingWall: boolean;
  isSidewaysBox: boolean;
  higherLowStaircase: boolean;
  lowerHighStaircase: boolean;
  patternText: string;
}

export interface AICandidateContract {
  symbol: string;
  token: string;
  exchange: string;
  optionType: 'CE' | 'PE' | 'SPOT' | 'EQ';
  strikePrice: number;
  expiryDate: string;
  lotSize: number;
  ltp: number;
  volume: number;
  oi: number;
  spreadPct: number;
  approxDelta: number;
}

export interface AIBrainEvaluation {
  decision: 'APPROVED' | 'REJECTED' | 'WAITING';
  score: number;
  reason: string;
  warnings: string[];
  breakdown: Record<string, { score: number; max: number; note: string }>;
  suggestedLots: number;
  suggestedQuantity: number;
  investedInr: number;
  stopLoss: number;
  takeProfit: number;
  expectedProfitInr: number;
  maxLossInr: number;
  riskRewardRatio: number;
  marketStrengthLabel: 'STRONG' | 'MODERATE' | 'WEAK';
}

export function calcRma(values: number[], length: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(NaN);
  if (n < length || length <= 0) return out;
  let sum = 0;
  for (let i = 0; i < length; i++) sum += values[i];
  out[length - 1] = sum / length;
  const alpha = 1 / length;
  for (let i = length; i < n; i++) {
    out[i] = alpha * values[i] + (1 - alpha) * out[i - 1];
  }
  return out;
}

export function calcEma(values: number[], length: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(0);
  if (n === 0) return out;
  const k = 2 / (length + 1);
  out[0] = values[0];
  for (let i = 1; i < n; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

export function calcRsiSeries(closes: number[], length = 14): number[] {
  const n = closes.length;
  const diffs = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) diffs[i] = closes[i] - closes[i - 1];
  const gains = diffs.map((d) => (d > 0 ? d : 0));
  const losses = diffs.map((d) => (d < 0 ? -d : 0));
  const avgGain = calcRma(gains, length);
  const avgLoss = calcRma(losses, length);
  const rsi = new Array<number>(n).fill(50);
  for (let i = length - 1; i < n; i++) {
    const g = avgGain[i];
    const l = avgLoss[i];
    if (!Number.isFinite(g) || !Number.isFinite(l)) continue;
    if (l === 0) rsi[i] = 100;
    else {
      const rs = g / l;
      rsi[i] = 100 - 100 / (1 + rs);
    }
  }
  return rsi;
}

export function calcAdx(candles: CandleBar[], length = 14): number {
  const n = candles.length;
  if (n < length * 2) return 22;
  const tr = new Array<number>(n).fill(0);
  const plusDm = new Array<number>(n).fill(0);
  const minusDm = new Array<number>(n).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const pc = candles[i - 1].close;
    tr[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    const up = c.high - candles[i - 1].high;
    const dn = candles[i - 1].low - c.low;
    if (up > dn && up > 0) plusDm[i] = up;
    if (dn > up && dn > 0) minusDm[i] = dn;
  }
  const trS = calcRma(tr, length);
  const pS = calcRma(plusDm, length);
  const mS = calcRma(minusDm, length);
  const dx = new Array<number>(n).fill(20);
  for (let i = length - 1; i < n; i++) {
    const st = Math.max(trS[i] || 1e-4, 1e-4);
    const pdi = (100 * (pS[i] || 0)) / st;
    const mdi = (100 * (mS[i] || 0)) / st;
    dx[i] = (100 * Math.abs(pdi - mdi)) / Math.max(pdi + mdi, 1e-4);
  }
  const adxSeries = calcRma(dx, length);
  const last = adxSeries[n - 1];
  return Number.isFinite(last) ? Math.round(last * 10) / 10 : 22;
}

export function computeV12Engine(candles: CandleBar[], mintick = 0.05): V12State[] {
  const n = candles.length;
  if (n < 20) return [];

  const opens = candles.map((c) => c.open);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const closes = candles.map((c) => c.close);

  const tr = new Array<number>(n).fill(0);
  tr[0] = highs[0] - lows[0];
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );
  }

  const atrRaw = calcRma(tr, 10);
  const safeAtr = atrRaw.map((v, i) => Math.max(Number.isFinite(v) ? v : tr[i], mintick));
  const atrBaseline = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - 49);
    let sum = 0;
    for (let j = start; j <= i; j++) sum += safeAtr[j];
    atrBaseline[i] = sum / (i - start + 1);
  }

  const fastEma = calcEma(closes, 8);
  const slowEma = calcEma(closes, 21);
  const rsiSeries = calcRsiSeries(closes, 14);

  const upperBand = new Array<number>(n).fill(0);
  const lowerBand = new Array<number>(n).fill(0);
  const trendDir = new Array<1 | -1>(n).fill(1);
  const buyFlip = new Array<boolean>(n).fill(false);
  const sellFlip = new Array<boolean>(n).fill(false);

  const consecBull = new Array<number>(n).fill(0);
  const consecBear = new Array<number>(n).fill(0);
  const higherLowStair = new Array<boolean>(n).fill(false);
  const lowerHighStair = new Array<boolean>(n).fill(false);

  let cb = 0;
  let cs = 0;
  for (let i = 0; i < n; i++) {
    if (closes[i] > opens[i]) { cb++; cs = 0; }
    else if (closes[i] < opens[i]) { cs++; cb = 0; }
    consecBull[i] = cb;
    consecBear[i] = cs;
  }

  const lowest3 = new Array<number>(n).fill(0);
  const highest3 = new Array<number>(n).fill(0);
  const bullStretch = new Array<number>(n).fill(0);
  const bearStretch = new Array<number>(n).fill(0);
  const isBullExh = new Array<boolean>(n).fill(false);
  const isBearExh = new Array<boolean>(n).fill(false);
  const boxCeiling = new Array<number>(n).fill(0);
  const boxFloor = new Array<number>(n).fill(0);
  const roomCeilAtr = new Array<number>(n).fill(0);
  const roomFloorAtr = new Array<number>(n).fill(0);

  const maxFuelStretch = 1.85;
  for (let i = 0; i < n; i++) {
    let l3 = lows[i], h3 = highs[i];
    for (let j = Math.max(0, i - 2); j <= i; j++) {
      if (lows[j] < l3) l3 = lows[j];
      if (highs[j] > h3) h3 = highs[j];
    }
    lowest3[i] = l3;
    highest3[i] = h3;
    bullStretch[i] = (closes[i] - l3) / safeAtr[i];
    bearStretch[i] = (h3 - closes[i]) / safeAtr[i];
    isBullExh[i] = (consecBull[i] >= 3 && bullStretch[i] >= maxFuelStretch) || bullStretch[i] >= maxFuelStretch * 1.3;
    isBearExh[i] = (consecBear[i] >= 3 && bearStretch[i] >= maxFuelStretch) || bearStretch[i] >= maxFuelStretch * 1.3;

    if (i >= 5) {
      higherLowStair[i] = lowest3[i] > lowest3[i - 3] && closes[i] > opens[i] && closes[i] > highs[i - 1];
      lowerHighStair[i] = highest3[i] < highest3[i - 3] && closes[i] < opens[i] && closes[i] < lows[i - 1];
    }

    let bc = highs[0], bf = lows[0];
    if (i > 0) {
      bc = -Infinity; bf = Infinity;
      for (let j = Math.max(0, i - 15); j < i; j++) {
        if (highs[j] > bc) bc = highs[j];
        if (lows[j] < bf) bf = lows[j];
      }
    }
    boxCeiling[i] = bc;
    boxFloor[i] = bf;
    roomCeilAtr[i] = (bc - closes[i]) / safeAtr[i];
    roomFloorAtr[i] = (closes[i] - bf) / safeAtr[i];
  }

  for (let i = 0; i < n; i++) {
    const volRatio = safeAtr[i] / Math.max(atrBaseline[i], mintick);
    const adaptiveFactor = 2.0 * Math.max(0.8, Math.min(1.2, 1.0 / Math.sqrt(Math.max(0.3, volRatio))));
    const hl2 = (highs[i] + lows[i]) / 2;
    const rawUpper = hl2 + adaptiveFactor * safeAtr[i];
    const rawLower = hl2 - adaptiveFactor * safeAtr[i];
    const bodySz = Math.abs(closes[i] - opens[i]);
    const fullRng = Math.max(highs[i] - lows[i], mintick);
    const bodyRatio = bodySz / fullRng;

    if (i === 0) {
      upperBand[0] = rawUpper;
      lowerBand[0] = rawLower;
      trendDir[0] = 1;
      continue;
    }

    const prevLower = lowerBand[i - 1];
    const prevUpper = upperBand[i - 1];
    const prevClose = closes[i - 1];
    const prevTrend = trendDir[i - 1];

    const currLower = rawLower > prevLower || prevClose < prevLower ? rawLower : prevLower;
    const currUpper = rawUpper < prevUpper || prevClose > prevUpper ? rawUpper : prevUpper;
    const prevUpper2 = i >= 2 ? upperBand[i - 2] : prevUpper;
    const prevLower2 = i >= 2 ? lowerBand[i - 2] : prevLower;

    const velBull = fastEma[i] > slowEma[i] || higherLowStair[i];
    const velBear = fastEma[i] < slowEma[i] || lowerHighStair[i];

    if (prevTrend === -1 && closes[i] > prevUpper) {
      const validBody = closes[i] > opens[i] && bodyRatio >= 0.35 && (velBull || prevClose > prevUpper2);
      const pullbackOk = prevClose > prevUpper2 && closes[i] > opens[i] && closes[i] > highs[i - 1];
      const blockedExh = isBullExh[i] && !pullbackOk;
      if (!validBody || blockedExh) {
        trendDir[i] = -1;
        upperBand[i] = prevUpper;
        lowerBand[i] = currLower;
      } else {
        trendDir[i] = 1;
        lowerBand[i] = rawLower;
        upperBand[i] = currUpper;
      }
    } else if (prevTrend === 1 && closes[i] < prevLower) {
      const validBody = closes[i] < opens[i] && bodyRatio >= 0.35 && (velBear || prevClose < prevLower2);
      const pullbackOk = prevClose < prevLower2 && closes[i] < opens[i] && closes[i] < lows[i - 1];
      const blockedExh = isBearExh[i] && !pullbackOk;
      if (!validBody || blockedExh) {
        trendDir[i] = 1;
        lowerBand[i] = prevLower;
        upperBand[i] = currUpper;
      } else {
        trendDir[i] = -1;
        upperBand[i] = rawUpper;
        lowerBand[i] = currLower;
      }
    } else {
      trendDir[i] = prevTrend;
      lowerBand[i] = currLower;
      upperBand[i] = currUpper;
    }

    buyFlip[i] = trendDir[i] === 1 && prevTrend === -1;
    sellFlip[i] = trendDir[i] === -1 && prevTrend === 1;
  }

  const log14 = Math.log10(14);
  const out: V12State[] = [];
  for (let i = 0; i < n; i++) {
    let chop = 50;
    if (i >= 13) {
      let sTr = 0, hMax = -Infinity, lMin = Infinity;
      for (let j = i - 13; j <= i; j++) {
        sTr += tr[j];
        if (highs[j] > hMax) hMax = highs[j];
        if (lows[j] < lMin) lMin = lows[j];
      }
      const rng = Math.max(hMax - lMin, mintick);
      chop = Math.min(100, Math.max(0, (100 * Math.log10(sTr / rng)) / log14));
    }

    const fullRng = Math.max(highs[i] - lows[i], mintick);
    const bodySz = Math.abs(closes[i] - opens[i]);
    const bodyRatio = bodySz / fullRng;
    const uWickRatio = (highs[i] - Math.max(opens[i], closes[i])) / fullRng;
    const lWickRatio = (Math.min(opens[i], closes[i]) - lows[i]) / fullRng;

    const isSidewaysBox = chop > 61.8 && bodySz < safeAtr[i] * 0.45 && !higherLowStair[i] && !lowerHighStair[i];
    const hitCeil = roomCeilAtr[i] > -0.15 && roomCeilAtr[i] < 0.35 && !higherLowStair[i];
    const hitFloor = roomFloorAtr[i] > -0.15 && roomFloorAtr[i] < 0.35 && !lowerHighStair[i];

    const bStr = bullStretch[i];
    const sStr = bearStretch[i];

    const bFuel = bStr >= 0.55 && bStr <= 1.45 ? 35 : bStr < maxFuelStretch ? 20 : 4;
    const sFuel = sStr >= 0.55 && sStr <= 1.45 ? 35 : sStr < maxFuelStretch ? 20 : 4;
    const bStruct = (higherLowStair[i] ? 15 : 6) + (fastEma[i] > slowEma[i] ? 10 : 3);
    const sStruct = (lowerHighStair[i] ? 15 : 6) + (fastEma[i] < slowEma[i] ? 10 : 3);
    const rv = rsiSeries[i];
    const bRsi = rv >= 50 && rv <= 64 ? 20 : rv > 64 && rv <= 70 ? 12 : 5;
    const sRsi = rv >= 36 && rv <= 50 ? 20 : rv >= 30 && rv < 36 ? 12 : 5;
    const bPat = Math.min(20, (closes[i] - lows[i]) / fullRng >= 0.7 ? 16 : 6);
    const sPat = Math.min(20, (highs[i] - closes[i]) / fullRng >= 0.7 ? 16 : 6);

    let rawBull = bFuel + bStruct + bRsi + bPat;
    let rawBear = sFuel + sStruct + sRsi + sPat;
    if (isBullExh[i]) rawBull *= 0.22;
    if (hitCeil) rawBull *= 0.45;
    if (isBearExh[i]) rawBear *= 0.22;
    if (hitFloor) rawBear *= 0.45;
    if (isSidewaysBox) { rawBull *= 0.35; rawBear *= 0.35; }

    const bConf = Math.round(Math.max(1, Math.min(99, rawBull)));
    const sConf = Math.round(Math.max(1, Math.min(99, rawBear)));

    let sig: 'BUY' | 'SELL' | 'HOLD' = 'HOLD';
    const conf = trendDir[i] === 1 ? bConf : sConf;
    let fuelState = 'Moderate Fuel';
    let pattern = 'Standard';
    if (bodyRatio >= 0.7) pattern = closes[i] >= opens[i] ? 'Marubozu Bull' : 'Marubozu Bear';
    else if (lWickRatio >= bodyRatio * 1.8 && bodyRatio >= 0.1) pattern = 'Hammer';
    else if (uWickRatio >= bodyRatio * 1.8 && bodyRatio >= 0.1) pattern = 'Shooting Star';

    if (buyFlip[i]) {
      sig = 'BUY';
      fuelState = isBullExh[i] ? 'Exhausted (Low Fuel)' : higherLowStair[i] ? 'Coiled Spring (Full Fuel)' : 'Fresh Breakout';
    } else if (sellFlip[i]) {
      sig = 'SELL';
      fuelState = isBearExh[i] ? 'Exhausted (Low Fuel)' : lowerHighStair[i] ? 'Coiled Spring (Full Fuel)' : 'Fresh Breakdown';
    } else {
      fuelState = (trendDir[i] === 1 ? isBullExh[i] : isBearExh[i]) ? 'Exhausted' : 'In Trend';
    }

    out.push({
      barIndex: i,
      barTime: candles[i].time,
      signal: sig,
      confidence: conf,
      trendDir: trendDir[i],
      closePrice: closes[i],
      baseline: trendDir[i] === 1 ? lowerBand[i] : upperBand[i],
      atr: Math.round(safeAtr[i] * 100) / 100,
      rsi: Math.round(rv * 10) / 10,
      chopIndex: Math.round(chop * 10) / 10,
      fuelState,
      stretchAtr: Math.round((sig === 'SELL' ? sStr : bStr) * 100) / 100,
      roomToWallAtr: Math.round((sig === 'SELL' ? roomFloorAtr[i] : roomCeilAtr[i]) * 100) / 100,
      bodyRatio: Math.round(bodyRatio * 100) / 100,
      upperWickRatio: Math.round(uWickRatio * 100) / 100,
      lowerWickRatio: Math.round(lWickRatio * 100) / 100,
      isExhausted: sig === 'SELL' ? isBearExh[i] : isBullExh[i],
      hittingWall: sig === 'SELL' ? hitFloor : hitCeil,
      isSidewaysBox,
      higherLowStaircase: higherLowStair[i],
      lowerHighStaircase: lowerHighStair[i],
      patternText: pattern,
    });
  }
  return out;
}

export function computeAllocatedBudget(account: any): number {
  const avail = Number(account.available_balance || 0);
  const initCap = Number(account.initial_capital || 100000);
  const invested = Number(account.invested_amount || 0);
  const totalEquity = avail + invested;
  const maxCapPct = Number(account.max_capital_used_pct || 100);
  const remainingCapCeiling = Math.max(0, (initCap * (maxCapPct / 100)) - invested);

  let desired = avail;
  switch (account.capital_allocation_mode) {
    case 'ONE_THIRD':
      desired = totalEquity / 3;
      break;
    case 'TWO_THIRDS':
      desired = (totalEquity * 2) / 3;
      break;
    case 'CUSTOM':
      desired = Number(account.custom_allocation_amount || avail);
      break;
    case 'FULL':
    default:
      desired = avail;
      break;
  }
  return Math.max(0, Math.min(avail, remainingCapCeiling, desired));
}

import { getIndianMarketBrain, isStrategyAllowedForRegime } from "./indianMarketBrains.ts";

export const STRATEGY_VERSION = "v10.0_quantum_agents";

export type StrategyFamily =
  | 'ORB_BREAKOUT'
  | 'TREND_PULLBACK'
  | 'TREND_CONTINUATION'
  | 'VWAP_RECLAIM'
  | 'MOMENTUM_EXPANSION'
  | 'RANGE_BREAKOUT'
  | 'FAILED_BREAKOUT_REVERSAL'
  | 'MEAN_REVERSION'
  | 'NONE';

export type QualityTier = 'HIGH' | 'MEDIUM' | 'LOW' | 'NO_TRADE';

export type MarketRegime =
  | 'STRONG_BULL'
  | 'WEAK_BULL'
  | 'STRONG_BEAR'
  | 'WEAK_BEAR'
  | 'SIDEWAYS'
  | 'HIGH_VOLATILITY'
  | 'LOW_VOLATILITY'
  | 'POSSIBLE_REVERSAL'
  | 'UNCERTAIN';

export interface SmartScalpSignal extends V12State {
  marketTrend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
  marketRegime: MarketRegime;
  selectedStrategy: StrategyFamily;
  qualityTier?: QualityTier;
  marketBrain?: string;
  strategyScores?: Record<string, number>;
  orbHigh?: number;
  orbLow?: number;
  buyScore: number;
  sellScore: number;
  adx: number;
  ema9: number;
  ema21: number;
  ema50: number;
  macdHist: number;
  vwap: number;
  volRatio: number;
  rangeExpansion: number;
  candlePressure?: CandlePressure;
  detectedPatterns?: string[];
  warnings: string[];
  breakdown: Record<string, { score: number; max: number; note: string }>;
  decisionReason: string;
}

export function calcMacd(closes: number[]): { line: number[]; signal: number[]; hist: number[] } {
  const ema12 = calcEma(closes, 12);
  const ema26 = calcEma(closes, 26);
  const line = closes.map((_, i) => ema12[i] - ema26[i]);
  const signal = calcEma(line, 9);
  const hist = line.map((v, i) => v - signal[i]);
  return { line, signal, hist };
}

/**
 * Advanced multi-factor scalping intelligence (v3_pro_scalp):
 * Combines original fast-profit scalping cadence with 9-class regime detection,
 * multi-candle price action (body/wick, engulfing, breakout vs false breakout),
 * EMA9/21/50 + MACD + VWAP + RSI + ATR/Chop/ADX + volume confirmation.
 */
export function computeSmartScalpSignal(
  candles1m: CandleBar[],
  livePrice: number,
  candlesHtf: CandleBar[] = [],
  marketSymbol?: string
): SmartScalpSignal {
  const brain = getIndianMarketBrain(marketSymbol);
  const safeLive = Number.isFinite(livePrice) && livePrice > 0
    ? livePrice
    : (candles1m[candles1m.length - 1]?.close || 0);

  if (safeLive <= 0 || candles1m.length < 20) {
    return {
      barIndex: 0,
      barTime: Math.floor(Date.now() / 1000),
      signal: 'HOLD',
      confidence: 0,
      trendDir: 1,
      closePrice: safeLive,
      baseline: safeLive,
      atr: 0,
      rsi: 50,
      chopIndex: 50,
      fuelState: 'Insufficient History',
      stretchAtr: 0,
      roomToWallAtr: 0,
      bodyRatio: 0,
      upperWickRatio: 0,
      lowerWickRatio: 0,
      isExhausted: false,
      hittingWall: false,
      isSidewaysBox: true,
      higherLowStaircase: false,
      lowerHighStaircase: false,
      patternText: 'Insufficient Candles',
      marketTrend: 'SIDEWAYS',
      marketRegime: 'UNCERTAIN',
      selectedStrategy: 'NONE',
      buyScore: 0,
      sellScore: 0,
      adx: 0,
      ema9: safeLive,
      ema21: safeLive,
      ema50: safeLive,
      macdHist: 0,
      vwap: safeLive,
      volRatio: 1,
      rangeExpansion: 1,
      warnings: ['Insufficient candle history (<20 bars) or invalid live price'],
      breakdown: {},
      decisionReason: 'HOLD: Insufficient market candle history for reliable technical analysis.',
    };
  }

  const lastRaw = candles1m[candles1m.length - 1];
  const merged: CandleBar[] = [
    ...candles1m.slice(0, -1),
    {
      ...lastRaw,
      close: safeLive,
      high: Math.max(lastRaw.high, safeLive),
      low: Math.min(lastRaw.low, safeLive),
    },
  ];

  const n = merged.length;
  const highs = merged.map((c) => c.high);
  const lows = merged.map((c) => c.low);
  const closes = merged.map((c) => c.close);
  const vols = merged.map((c) => Number(c.volume || 0));

  const ema9Arr = calcEma(closes, 9);
  const ema21Arr = calcEma(closes, 21);
  const ema50Arr = calcEma(closes, 50);
  const rsiArr = calcRsiSeries(closes, 14);
  const macd = calcMacd(closes);
  const adx = calcAdx(merged, 14);

  const ema9 = ema9Arr[n - 1] ?? safeLive;
  const ema21 = ema21Arr[n - 1] ?? safeLive;
  const ema50 = ema50Arr[n - 1] ?? safeLive;
  const prevEma9 = ema9Arr[Math.max(0, n - 2)] ?? ema9;
  const prevEma21 = ema21Arr[Math.max(0, n - 2)] ?? ema21;
  const rsi = Math.round((rsiArr[n - 1] ?? 50) * 10) / 10;
  const prevRsi = rsiArr[Math.max(0, n - 2)] ?? rsi;
  const macdHist = macd.hist[n - 1] ?? 0;
  const prevMacdHist = macd.hist[Math.max(0, n - 2)] ?? macdHist;
  const macdRising = macdHist > prevMacdHist;
  const macdFalling = macdHist < prevMacdHist;

  // True intraday session VWAP (from 09:15 IST for current IST day; falls back to rolling 20-bar for 24/7 or 0-volume session typical avg)
  const IST_OFFSET_SEC = 19800;
  const lastBarIstMs = (merged[n - 1].time + IST_OFFSET_SEC) * 1000;
  const lastBarDay = new Date(lastBarIstMs).toISOString().slice(0, 10);
  const sessionStartSec = Math.floor(Date.parse(`${lastBarDay}T09:15:00+05:30`) / 1000);
  const orbMins = brain ? brain.orbMinutes : 30;
  const orbEndSec = sessionStartSec + orbMins * 60;

  let pvSum = 0;
  let vSum = 0;
  let tpSum = 0;
  let tpCount = 0;
  const sessionTps: number[] = [];
  let orbHigh = -Infinity;
  let orbLow = Infinity;
  let orbBars = 0;
  let hasSessionBars = false;

  for (let j = 0; j < n; j++) {
    const b = merged[j];
    const bDay = new Date((b.time + IST_OFFSET_SEC) * 1000).toISOString().slice(0, 10);
    if (bDay !== lastBarDay) continue;
    hasSessionBars = true;
    const tp = (b.high + b.low + b.close) / 3;
    const v = Math.max(0, vols[j]);
    pvSum += tp * v;
    vSum += v;
    tpSum += tp;
    tpCount++;
    sessionTps.push(tp);
    if (b.time >= sessionStartSec && b.time < orbEndSec) {
      if (b.high > orbHigh) orbHigh = b.high;
      if (b.low < orbLow) orbLow = b.low;
      orbBars++;
    }
  }

  if (!hasSessionBars || tpCount === 0) {
    for (let j = Math.max(0, n - 20); j < n; j++) {
      const tp = (merged[j].high + merged[j].low + merged[j].close) / 3;
      const v = Math.max(0, vols[j]);
      pvSum += tp * v;
      vSum += v;
      tpSum += tp;
      tpCount++;
      sessionTps.push(tp);
    }
  }
  let vwap = safeLive;
  if (vSum > 0) {
    vwap = pvSum / vSum;
  } else if (sessionTps.length > 0) {
    // Index spot candles have volume=0: blend EMA(20) of typical price with session mean so intraday trends don't lag
    const tpEma = calcEma(sessionTps, Math.min(20, sessionTps.length));
    const emaVal = tpEma[tpEma.length - 1] ?? safeLive;
    const meanVal = tpSum / tpCount;
    vwap = emaVal * 0.7 + meanVal * 0.3;
  }
  const orbReady = orbBars >= 2 && merged[n - 1].time >= orbEndSec && Number.isFinite(orbHigh) && Number.isFinite(orbLow);

  // Volume confirmation
  const recentVols = vols.slice(Math.max(0, n - 21), n - 1).filter((v) => v > 0);
  const avgVol20 = recentVols.length > 0 ? recentVols.reduce((a, b) => a + b, 0) / recentVols.length : 0;
  const curVol = vols[n - 1] || 0;
  const hasRealVol = avgVol20 > 0 && curVol > 0;
  const volRatio = hasRealVol ? Math.round((curVol / avgVol20) * 100) / 100 : 1.0;

  const tr = new Array<number>(n).fill(0);
  tr[0] = highs[0] - lows[0];
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );
  }
  const atrArr = calcRma(tr, 10);
  const minTick = Math.max(0.01, safeLive * 0.0001);
  const atr = Math.max(Number.isFinite(atrArr[n - 1]) ? atrArr[n - 1] : tr[n - 1], minTick);

  // Baseline ATR (30-bar average) for High/Low Volatility regime detection
  let atrSum = 0;
  let atrCnt = 0;
  for (let j = Math.max(0, n - 30); j < n; j++) {
    if (Number.isFinite(atrArr[j])) {
      atrSum += atrArr[j];
      atrCnt++;
    }
  }
  const avgAtr30 = atrCnt > 0 ? Math.max(minTick, atrSum / atrCnt) : atr;
  const atrVolRatio = atr / avgAtr30;

  let chopIndex = 50;
  if (n >= 14) {
    let sTr = 0, hMax = -Infinity, lMin = Infinity;
    for (let j = n - 14; j < n; j++) {
      sTr += tr[j];
      if (highs[j] > hMax) hMax = highs[j];
      if (lows[j] < lMin) lMin = lows[j];
    }
    const rng = Math.max(hMax - lMin, minTick);
    chopIndex = Math.round(Math.min(100, Math.max(0, (100 * Math.log10(sTr / rng)) / Math.log10(14))) * 10) / 10;
  }

  // Multi-candle intelligence (last 5 bars)
  const bar = merged[n - 1];
  const prevBar = merged[n - 2];
  const prev2Bar = merged[Math.max(0, n - 3)];
  const fullRng = Math.max(bar.high - bar.low, minTick);
  const bodySz = Math.abs(bar.close - bar.open);
  const bodyRatio = Math.round((bodySz / fullRng) * 100) / 100;
  const uWickRatio = Math.round(((bar.high - Math.max(bar.open, bar.close)) / fullRng) * 100) / 100;
  const lWickRatio = Math.round(((Math.min(bar.open, bar.close) - bar.low) / fullRng) * 100) / 100;

  let rngSum5 = 0;
  for (let j = Math.max(0, n - 6); j < n - 1; j++) {
    rngSum5 += Math.max(merged[j].high - merged[j].low, minTick);
  }
  const avgRng5 = rngSum5 / Math.max(1, Math.min(5, n - 1));
  const rangeExpansion = Math.round((fullRng / Math.max(minTick, avgRng5)) * 100) / 100;

  let bullBars3 = 0;
  let bearBars3 = 0;
  for (let j = Math.max(0, n - 3); j < n; j++) {
    if (merged[j].close > merged[j].open) bullBars3++;
    else if (merged[j].close < merged[j].open) bearBars3++;
  }

  const bullEngulf =
    bar.close > bar.open &&
    prevBar.close < prevBar.open &&
    bar.close >= prevBar.open &&
    bar.open <= prevBar.close &&
    bodyRatio >= 0.45;
  const bearEngulf =
    bar.close < bar.open &&
    prevBar.close > prevBar.open &&
    bar.close <= prevBar.open &&
    bar.open >= prevBar.close &&
    bodyRatio >= 0.45;

  const higherLowStair = bar.low >= prevBar.low && prevBar.low >= prev2Bar.low && bar.close > prevBar.close;
  const lowerHighStair = bar.high <= prevBar.high && prevBar.high <= prev2Bar.high && bar.close < prevBar.close;

  let srHigh = -Infinity, srLow = Infinity;
  for (let j = Math.max(0, n - 16); j < n - 1; j++) {
    if (highs[j] > srHigh) srHigh = highs[j];
    if (lows[j] < srLow) srLow = lows[j];
  }
  const roomCeilAtr = Math.round(((srHigh - safeLive) / atr) * 100) / 100;
  const roomFloorAtr = Math.round(((safeLive - srLow) / atr) * 100) / 100;

  // Breakout vs False Breakout detection
  const bullBreakout = safeLive > srHigh && bar.close > bar.open && bodyRatio >= 0.45 && (!hasRealVol || volRatio >= 1.0);
  const bearBreakout = safeLive < srLow && bar.close < bar.open && bodyRatio >= 0.45 && (!hasRealVol || volRatio >= 1.0);
  const falseBullBreakout = bar.high > srHigh && safeLive < srHigh && uWickRatio >= 0.38;
  const falseBearBreakout = bar.low < srLow && safeLive > srLow && lWickRatio >= 0.38;

  let l3 = bar.low, h3 = bar.high;
  for (let j = Math.max(0, n - 3); j < n; j++) {
    if (lows[j] < l3) l3 = lows[j];
    if (highs[j] > h3) h3 = highs[j];
  }
  const bullStretch = Math.round(((safeLive - l3) / atr) * 100) / 100;
  const bearStretch = Math.round(((h3 - safeLive) / atr) * 100) / 100;
  const bullExhausted = bullStretch >= 3.2;
  const bearExhausted = bearStretch >= 3.2;

  let htfBias: 1 | -1 | 0 = 0;
  if (candlesHtf.length >= 25) {
    const htfV12 = computeV12Engine(candlesHtf);
    const lastHtf = htfV12[htfV12.length - 1];
    if (lastHtf) htfBias = lastHtf.trendDir;
  }

  // V10 5-minute intermediate structural confirmation (synthesized strictly from closed 1m history, zero lookahead)
  let mtf5Bias: 1 | -1 | 0 = 0;
  if (n >= 45) {
    const bars5: CandleBar[] = [];
    let cur5: CandleBar | null = null;
    let bk5 = -1;
    for (let j = 0; j < n; j++) {
      const b = merged[j];
      const bk = Math.floor(b.time / 300) * 300;
      if (bk !== bk5) {
        if (cur5) bars5.push(cur5);
        bk5 = bk;
        cur5 = { time: bk, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
      } else if (cur5) {
        if (b.high > cur5.high) cur5.high = b.high;
        if (b.low < cur5.low) cur5.low = b.low;
        cur5.close = b.close;
        cur5.volume += b.volume;
      }
    }
    if (cur5) bars5.push(cur5);
    if (bars5.length >= 10) {
      const c5 = bars5.map((x) => x.close);
      const e5Fast = calcEma(c5, 5);
      const e5Slow = calcEma(c5, 13);
      const l5 = bars5.length - 1;
      if (e5Fast[l5] > e5Slow[l5] && c5[l5] >= e5Fast[l5] * 0.9995) mtf5Bias = 1;
      else if (e5Fast[l5] < e5Slow[l5] && c5[l5] <= e5Fast[l5] * 1.0005) mtf5Bias = -1;
    }
  }

  // 9-Class Market Regime Detection (V9: brain-calibrated chop/ADX gating)
  const chopLimit = brain ? brain.chopSidewaysThreshold : 57.5;
  const adxMin = brain ? brain.adxTrendThreshold : 18.5;
  const adxStrong = brain ? brain.adxStrongThreshold : 22;
  const isDeadChop = chopIndex > chopLimit || adx < adxMin;
  const emaRising = ema9 > prevEma9;
  const emaFalling = ema9 < prevEma9;
  const ema21Rising = ema21 > prevEma21;
  const ema21Falling = ema21 < prevEma21;
  const strongBullTrend = ema9 > ema21 && ema21 > ema50 && safeLive >= ema9 && emaRising;
  const strongBearTrend = ema9 < ema21 && ema21 < ema50 && safeLive <= ema9 && emaFalling;

  let marketTrend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS' = 'SIDEWAYS';
  if (!isDeadChop) {
    if (ema9 > ema21 && safeLive >= ema21) marketTrend = 'BULLISH';
    else if (ema9 < ema21 && safeLive <= ema21) marketTrend = 'BEARISH';
  }

  let marketRegime: MarketRegime = 'UNCERTAIN';
  if (isDeadChop) {
    marketRegime = 'SIDEWAYS';
  } else if (atrVolRatio >= 1.55) {
    marketRegime = 'HIGH_VOLATILITY';
  } else if (atrVolRatio <= 0.65 && adx < 20) {
    marketRegime = 'LOW_VOLATILITY';
  } else if ((marketTrend === 'BEARISH' && bullEngulf && macdRising) || (marketTrend === 'BULLISH' && bearEngulf && macdFalling) || falseBullBreakout || falseBearBreakout) {
    marketRegime = 'POSSIBLE_REVERSAL';
  } else if (strongBullTrend && adx >= adxStrong && chopIndex < 54) {
    marketRegime = 'STRONG_BULL';
  } else if (strongBearTrend && adx >= adxStrong && chopIndex < 54) {
    marketRegime = 'STRONG_BEAR';
  } else if (marketTrend === 'BULLISH') {
    marketRegime = 'WEAK_BULL';
  } else if (marketTrend === 'BEARISH') {
    marketRegime = 'WEAK_BEAR';
  } else {
    marketRegime = 'UNCERTAIN';
  }

  const candlePat = analyzeCandlestickPatterns(merged);
  const liveAboveOpen = safeLive > bar.open && (safeLive >= prevBar.close || candlePat.pressure === 'STRONG_BULL' || bullBreakout);
  const liveBelowOpen = safeLive < bar.open && (safeLive <= prevBar.close || candlePat.pressure === 'STRONG_BEAR' || bearBreakout);

  // --- Independent BUY Scoring (0-100) ---
  let buyTrend = 0;
  if (ema9 > ema21 && ema21 > ema50) buyTrend += 12;
  else if (ema9 > ema21) buyTrend += 7;
  else if (safeLive > ema50) buyTrend += 4;
  if (safeLive >= vwap) buyTrend += 5;
  if (htfBias === 1) buyTrend += 8;
  else if (htfBias === 0) buyTrend += 4;

  let buyMom = 0;
  if (rsi >= 48 && rsi <= 66 && rsi >= prevRsi - 1) buyMom += 9;
  else if (rsi >= 38 && rsi < 48 && liveAboveOpen && rsi > prevRsi) buyMom += 6;
  else if (rsi > 66 && rsi <= 73 && strongBullTrend) buyMom += 5;
  if (macdHist > 0 && macdRising) buyMom += 8;
  else if (macdRising && emaRising) buyMom += 5;
  if (liveAboveOpen && ema21Rising) buyMom += 3;

  let buyCandle = 0;
  if (bullBreakout || bullEngulf || candlePat.bullishPatternScore >= 14) buyCandle += 12;
  else if (bar.close >= bar.open && bodyRatio >= 0.45 && uWickRatio <= 0.28) buyCandle += 10;
  else if (lWickRatio >= 0.42 && uWickRatio <= 0.25 && bar.close >= prevBar.close) buyCandle += 8;
  else if (bar.close >= bar.open) buyCandle += 4;
  if (higherLowStair || bullBars3 >= 2 || candlePat.pressure === 'STRONG_BULL') buyCandle += 8;
  else if (!bullExhausted && candlePat.pressure !== 'BUYING_EXHAUSTION') buyCandle += 3;

  let buyVolSr = 0;
  if (chopIndex < 52 && adx >= 20) buyVolSr += 9;
  else if (chopIndex <= 60 && adx >= 16) buyVolSr += 5;
  if (roomCeilAtr >= 0.6 || bullBreakout) buyVolSr += 6;
  else if (roomCeilAtr >= 0.25) buyVolSr += 3;
  if (hasRealVol) {
    if (volRatio >= 1.15) buyVolSr += 5;
    else if (volRatio >= 0.85) buyVolSr += 3;
  } else {
    buyVolSr += 3;
  }

  let buyTiming = !bullExhausted && !falseBullBreakout ? 8 : 0;
  if (Math.abs(safeLive - ema9) <= atr * 1.1) buyTiming += 7;
  else if (Math.abs(safeLive - ema21) <= atr * 1.5) buyTiming += 4;

  const buyScore = Math.round(Math.min(100, buyTrend + buyMom + buyCandle + buyVolSr + buyTiming));

  // --- Independent SELL Scoring (0-100) ---
  let sellTrend = 0;
  if (ema9 < ema21 && ema21 < ema50) sellTrend += 12;
  else if (ema9 < ema21) sellTrend += 7;
  else if (safeLive < ema50) sellTrend += 4;
  if (safeLive <= vwap) sellTrend += 5;
  if (htfBias === -1) sellTrend += 8;
  else if (htfBias === 0) sellTrend += 4;

  let sellMom = 0;
  if (rsi >= 34 && rsi <= 52 && rsi <= prevRsi + 1) sellMom += 9;
  else if (rsi > 52 && rsi <= 62 && liveBelowOpen && rsi < prevRsi) sellMom += 6;
  else if (rsi >= 27 && rsi < 34 && strongBearTrend) sellMom += 5;
  if (macdHist < 0 && macdFalling) sellMom += 8;
  else if (macdFalling && emaFalling) sellMom += 5;
  if (liveBelowOpen && ema21Falling) sellMom += 3;

  let sellCandle = 0;
  if (bearBreakout || bearEngulf || candlePat.bearishPatternScore >= 14) sellCandle += 12;
  else if (bar.close <= bar.open && bodyRatio >= 0.45 && lWickRatio <= 0.28) sellCandle += 10;
  else if (uWickRatio >= 0.42 && lWickRatio <= 0.25 && bar.close <= prevBar.close) sellCandle += 8;
  else if (bar.close <= bar.open) sellCandle += 4;
  if (lowerHighStair || bearBars3 >= 2 || candlePat.pressure === 'STRONG_BEAR') sellCandle += 8;
  else if (!bearExhausted && candlePat.pressure !== 'SELLING_EXHAUSTION') sellCandle += 3;

  let sellVolSr = 0;
  if (chopIndex < 52 && adx >= 20) sellVolSr += 9;
  else if (chopIndex <= 60 && adx >= 16) sellVolSr += 5;
  if (roomFloorAtr >= 0.6 || bearBreakout) sellVolSr += 6;
  else if (roomFloorAtr >= 0.25) sellVolSr += 3;
  if (hasRealVol) {
    if (volRatio >= 1.15) sellVolSr += 5;
    else if (volRatio >= 0.85) sellVolSr += 3;
  } else {
    sellVolSr += 3;
  }

  let sellTiming = !bearExhausted && !falseBearBreakout ? 8 : 0;
  if (Math.abs(safeLive - ema9) <= atr * 1.1) sellTiming += 7;
  else if (Math.abs(safeLive - ema21) <= atr * 1.5) sellTiming += 4;

  const sellScore = Math.round(Math.min(100, sellTrend + sellMom + sellCandle + sellVolSr + sellTiming));

  const warnings: string[] = [];
  if (chopIndex > 60) warnings.push(`Choppy market (Chop ${chopIndex})`);
  if (adx < 16) warnings.push(`Weak trend (ADX ${adx})`);
  if (falseBullBreakout) warnings.push('False upside breakout wick');
  if (falseBearBreakout) warnings.push('False downside breakdown wick');
  if (hasRealVol && volRatio < 0.75) warnings.push(`Low volume (${volRatio}x avg)`);

  // Quality & Conflict Gates (v6: regime-aware confirmation + anti-chasing exhaustion gates)
  const smallIndecisiveBar = bodyRatio < 0.25 && rangeExpansion < 0.75;
  const counterTrendBull = marketTrend === 'BEARISH' && marketRegime !== 'POSSIBLE_REVERSAL';
  const counterTrendBear = marketTrend === 'BULLISH' && marketRegime !== 'POSSIBLE_REVERSAL';
  const isWeakRegime = marketRegime === 'WEAK_BULL' || marketRegime === 'WEAK_BEAR' || marketRegime === 'LOW_VOLATILITY';
  const isReversalRegime = marketRegime === 'POSSIBLE_REVERSAL';

  const buyBlocked =
    rsi > (bullBreakout && bullStretch <= 1.4 && adx >= 24 ? 73 : 69) ||
    bullStretch >= 2.5 ||
    (marketRegime === 'STRONG_BULL' && (bullStretch > 1.25 || roomCeilAtr < 0.35)) ||
    counterTrendBull ||
    falseBullBreakout ||
    candlePat.pressure === 'BUYING_EXHAUSTION' ||
    candlePat.bearishPatternScore >= 18 ||
    (bullExhausted && !strongBullTrend) ||
    (!isReversalRegime && safeLive < vwap * 0.999) ||
    (htfBias === -1 && ema9 < ema21) ||
    (isReversalRegime && (adx < 22 || candlePat.bullishPatternScore < 14 || rsi > 62 || bodyRatio < 0.42));

  const sellBlocked =
    rsi < (bearBreakout && bearStretch <= 1.4 && adx >= 24 ? 27 : 31) ||
    bearStretch >= 2.5 ||
    (marketRegime === 'STRONG_BEAR' && (bearStretch > 1.25 || roomFloorAtr < 0.35)) ||
    counterTrendBear ||
    falseBearBreakout ||
    candlePat.pressure === 'SELLING_EXHAUSTION' ||
    candlePat.bullishPatternScore >= 18 ||
    (bearExhausted && !strongBearTrend) ||
    (!isReversalRegime && safeLive > vwap * 1.001) ||
    (htfBias === 1 && ema9 > ema21) ||
    (isReversalRegime && (adx < 22 || candlePat.bearishPatternScore < 14 || rsi < 38 || bodyRatio < 0.42));

  // Bollinger Bands (20, 1.85) for Regime-Aware Mean Reversion
  const bbPeriod = Math.min(20, n);
  const bbSlice = closes.slice(n - bbPeriod);
  const bbMean = bbSlice.reduce((a, b) => a + b, 0) / bbPeriod;
  const bbStd = Math.sqrt(bbSlice.reduce((s, v) => s + (v - bbMean) ** 2, 0) / bbPeriod);
  const bbUpper = bbMean + 1.85 * bbStd;
  const bbLower = bbMean - 1.85 * bbStd;
  const prevBbSlice = closes.slice(Math.max(0, n - 1 - bbPeriod), n - 1);
  const prevBbMean = prevBbSlice.length ? prevBbSlice.reduce((a, b) => a + b, 0) / prevBbSlice.length : bbMean;
  const prevBbStd = prevBbSlice.length ? Math.sqrt(prevBbSlice.reduce((s, v) => s + (v - prevBbMean) ** 2, 0) / prevBbSlice.length) : bbStd;
  const prevBbUpper = prevBbMean + 1.85 * prevBbStd;
  const prevBbLower = prevBbMean - 1.85 * prevBbStd;

  const meanRevAllowed = isStrategyAllowedForRegime('MEAN_REVERSION', marketRegime, brain);
  const meanRevAdxCap = brain ? brain.meanRevMaxAdx : 19;
  const isMeanRevBull = meanRevAllowed && adx <= meanRevAdxCap && chopIndex >= 50 && htfBias !== -1 && (rsi < 36 || prevBar.low <= prevBbLower || bar.low <= bbLower) && rsi <= 42 && rsi > prevRsi && bar.close > bar.open && bodyRatio >= 0.40;
  const isMeanRevBear = meanRevAllowed && adx <= meanRevAdxCap && chopIndex >= 50 && htfBias !== 1 && (rsi > 64 || prevBar.high >= prevBbUpper || bar.high >= bbUpper) && rsi >= 58 && rsi < prevRsi && bar.close < bar.open && bodyRatio >= 0.40;

  // --- Independent Multi-Strategy Evaluation (ORB_BREAKOUT, VWAP_RECLAIM, TREND_PULLBACK, MOMENTUM_EXPANSION, FAILED_BREAKOUT_REVERSAL, MEAN_REVERSION) ---
  const orbWidthAtr = orbReady ? (orbHigh - orbLow) / atr : 0;
  const orbBullDistAtr = orbReady ? (safeLive - orbHigh) / atr : 99;
  const orbBearDistAtr = orbReady ? (orbLow - safeLive) / atr : 99;
  const isBullOrbBreak = orbReady && orbWidthAtr >= 0.35 && safeLive > orbHigh && orbBullDistAtr <= 2.5 && bar.close > bar.open && bodyRatio >= 0.40 && safeLive >= vwap && htfBias !== -1 && ema9 >= ema21;
  const isBearOrbBreak = orbReady && orbWidthAtr >= 0.35 && safeLive < orbLow && orbBearDistAtr <= 2.5 && bar.close < bar.open && bodyRatio >= 0.40 && safeLive <= vwap && htfBias !== 1 && ema9 <= ema21;

  // VWAP Reclaim & Rejection (only when genuine volume exists or strong 5m+15m confluence)
  const touchedVwapBull = bar.low <= vwap * 1.0012 || prevBar.low <= vwap * 1.0012;
  const touchedVwapBear = bar.high >= vwap * 0.9988 || prevBar.high >= vwap * 0.9988;
  const isBullVwapReclaim = isStrategyAllowedForRegime('VWAP_RECLAIM', marketRegime, brain) && (hasRealVol || (mtf5Bias === 1 && htfBias === 1)) && safeLive > vwap && touchedVwapBull && bar.close > bar.open && bodyRatio >= 0.42 && ema9 >= ema21 && macdRising && htfBias !== -1 && rsi >= 46 && rsi <= 66;
  const isBearVwapReclaim = isStrategyAllowedForRegime('VWAP_RECLAIM', marketRegime, brain) && (hasRealVol || (mtf5Bias === -1 && htfBias === -1)) && safeLive < vwap && touchedVwapBear && bar.close < bar.open && bodyRatio >= 0.42 && ema9 <= ema21 && macdFalling && htfBias !== 1 && rsi >= 34 && rsi <= 54;

  // Fair Value Gap (3-candle displacement)
  const bullFvg = n >= 3 && bar.low > prev2Bar.high && prevBar.close > prevBar.open && bodyRatio >= 0.48;
  const bearFvg = n >= 3 && bar.high < prev2Bar.low && prevBar.close < prevBar.open && bodyRatio >= 0.48;

  // Trend Pullback to EMA9/21 (requires 5m alignment + genuine rejection/reversal candle to avoid 1m chop)
  const distEma9Atr = Math.abs(safeLive - ema9) / atr;
  const touchedEmaBull = bar.low <= ema9 * 1.0015 || prevBar.low <= ema9 * 1.0015 || bar.low <= ema21 * 1.0015;
  const touchedEmaBear = bar.high >= ema9 * 0.9985 || prevBar.high >= ema9 * 0.9985 || bar.high >= ema21 * 0.9985;
  const bullPullbackConfirm = bar.close > prevBar.high || bullEngulf || (lWickRatio >= 0.22 && bodyRatio >= 0.42);
  const bearPullbackConfirm = bar.close < prevBar.low || bearEngulf || (uWickRatio >= 0.22 && bodyRatio >= 0.42);
  const isBullPullback = isStrategyAllowedForRegime('TREND_PULLBACK', marketRegime, brain) && mtf5Bias !== -1 && htfBias !== -1 && ema9 > ema21 && safeLive >= vwap && touchedEmaBull && bullPullbackConfirm && distEma9Atr <= 1.0 && bar.close > bar.open && bodyRatio >= 0.42 && (macdRising || rsi > prevRsi) && rsi >= 44 && rsi <= 64;
  const isBearPullback = isStrategyAllowedForRegime('TREND_PULLBACK', marketRegime, brain) && mtf5Bias !== 1 && htfBias !== 1 && ema9 < ema21 && safeLive <= vwap && touchedEmaBear && bearPullbackConfirm && distEma9Atr <= 1.0 && bar.close < bar.open && bodyRatio >= 0.42 && (macdFalling || rsi < prevRsi) && rsi >= 36 && rsi <= 56;

  // Trend Continuation (smooth aligned EMA9/21 + VWAP + RSI momentum without requiring exact EMA touch)
  const isBullCont = isStrategyAllowedForRegime('TREND_CONTINUATION', marketRegime, brain) && ema9 > ema21 && safeLive > vwap && bar.close > bar.open && bodyRatio >= 0.38 && rsi >= 48 && rsi <= 68 && (macdHist > 0 || macdRising) && distEma9Atr <= 1.5;
  const isBearCont = isStrategyAllowedForRegime('TREND_CONTINUATION', marketRegime, brain) && ema9 < ema21 && safeLive < vwap && bar.close < bar.open && bodyRatio >= 0.38 && rsi >= 32 && rsi <= 52 && (macdHist < 0 || macdFalling) && distEma9Atr <= 1.5;

  // Range Breakout (requires 5m alignment + strong body >=0.50 to filter 1m fakeouts)
  const isBullRangeBreak = isStrategyAllowedForRegime('RANGE_BREAKOUT', marketRegime, brain) && mtf5Bias !== -1 && bullBreakout && bodyRatio >= 0.50 && rangeExpansion >= 1.10 && safeLive >= vwap && rsi >= 50 && rsi <= 68;
  const isBearRangeBreak = isStrategyAllowedForRegime('RANGE_BREAKOUT', marketRegime, brain) && mtf5Bias !== 1 && bearBreakout && bodyRatio >= 0.50 && rangeExpansion >= 1.10 && safeLive <= vwap && rsi >= 32 && rsi <= 50;

  // Momentum / Volatility Expansion
  const isBullMomExp = isStrategyAllowedForRegime('MOMENTUM_EXPANSION', marketRegime, brain) && (bullFvg || (rangeExpansion >= 1.15 && bodyRatio >= 0.50)) && bullBreakout && safeLive >= vwap && htfBias !== -1 && rsi <= 70;
  const isBearMomExp = isStrategyAllowedForRegime('MOMENTUM_EXPANSION', marketRegime, brain) && (bearFvg || (rangeExpansion >= 1.15 && bodyRatio >= 0.50)) && bearBreakout && safeLive <= vwap && htfBias !== 1 && rsi >= 30;

  // Failed-Breakout Reversal (Liquidity Sweep)
  const isBullSweepRev = isStrategyAllowedForRegime('FAILED_BREAKOUT_REVERSAL', marketRegime, brain) && falseBearBreakout && bar.close > bar.open && bodyRatio >= 0.40 && macdRising && rsi >= 30 && rsi <= 58 && !(strongBearTrend && htfBias === -1);
  const isBearSweepRev = isStrategyAllowedForRegime('FAILED_BREAKOUT_REVERSAL', marketRegime, brain) && falseBullBreakout && bar.close < bar.open && bodyRatio >= 0.40 && macdFalling && rsi >= 42 && rsi <= 70 && !(strongBullTrend && htfBias === 1);

  const strategyScores: Record<string, number> = {
    MEAN_REVERSION: isMeanRevBull || isMeanRevBear ? Math.min(82, Math.max(buyScore, sellScore) + 8) : 0,
    ORB_BREAKOUT: isBullOrbBreak || isBearOrbBreak ? Math.min(96, Math.max(buyScore, sellScore) + 7) : 0,
    VWAP_RECLAIM: isBullVwapReclaim || isBearVwapReclaim ? Math.min(93, Math.max(buyScore, sellScore) + 5) : 0,
    TREND_PULLBACK: isBullPullback || isBearPullback ? Math.min(94, Math.max(buyScore, sellScore) + 5) : 0,
    TREND_CONTINUATION: isBullCont || isBearCont ? Math.min(91, Math.max(buyScore, sellScore) + 3) : 0,
    MOMENTUM_EXPANSION: isBullMomExp || isBearMomExp ? Math.min(95, Math.max(buyScore, sellScore) + 6) : 0,
    RANGE_BREAKOUT: isBullRangeBreak || isBearRangeBreak ? Math.min(90, Math.max(buyScore, sellScore) + 4) : 0,
    FAILED_BREAKOUT_REVERSAL: isBullSweepRev || isBearSweepRev ? Math.min(90, Math.max(buyScore, sellScore) + 3) : 0,
  };

  let signal: 'BUY' | 'SELL' | 'HOLD' = 'HOLD';
  let confidence = Math.max(buyScore, sellScore);
  let selectedStrategy: StrategyFamily = 'NONE';
  let patternText = 'Neutral / Waiting';
  let fuelState = 'Standby (HOLD)';
  let decisionReason = '';

  const baseConviction = brain ? brain.minWinnerScore : 62;
  const baseMargin = brain ? brain.minMargin : 10;
  const minConviction = isReversalRegime ? Math.max(baseConviction + 4, 68) : marketRegime === 'HIGH_VOLATILITY' ? baseConviction + 3 : baseConviction;
  const minMargin = isWeakRegime ? baseMargin + 1 : baseMargin;

  const pickStrategy = (isBuySide: boolean): StrategyFamily => {
    const candidates: Array<{ name: StrategyFamily; active: boolean }> = isBuySide
      ? [
          { name: 'ORB_BREAKOUT', active: isBullOrbBreak },
          { name: 'MOMENTUM_EXPANSION', active: isBullMomExp },
          { name: 'VWAP_RECLAIM', active: isBullVwapReclaim },
          { name: 'TREND_PULLBACK', active: isBullPullback },
          { name: 'TREND_CONTINUATION', active: isBullCont },
          { name: 'RANGE_BREAKOUT', active: isBullRangeBreak },
          { name: 'FAILED_BREAKOUT_REVERSAL', active: isBullSweepRev },
        ]
      : [
          { name: 'ORB_BREAKOUT', active: isBearOrbBreak },
          { name: 'MOMENTUM_EXPANSION', active: isBearMomExp },
          { name: 'VWAP_RECLAIM', active: isBearVwapReclaim },
          { name: 'TREND_PULLBACK', active: isBearPullback },
          { name: 'TREND_CONTINUATION', active: isBearCont },
          { name: 'RANGE_BREAKOUT', active: isBearRangeBreak },
          { name: 'FAILED_BREAKOUT_REVERSAL', active: isBearSweepRev },
        ];
    let best: StrategyFamily = 'NONE';
    let bestScore = 0;
    for (const c of candidates) {
      if (!c.active) continue;
      if (!isStrategyAllowedForRegime(c.name, marketRegime, brain)) continue;
      const sc = strategyScores[c.name] || 0;
      if (sc > bestScore) {
        bestScore = sc;
        best = c.name;
      }
    }
    return best;
  };

  // Only UNCERTAIN or tiny indecisive bars force HOLD; SIDEWAYS/LOW_VOL can still fire RANGE_BREAKOUT or MEAN_REVERSION
  const hardHoldRegime = marketRegime === 'UNCERTAIN' || ((marketRegime === 'SIDEWAYS' || marketRegime === 'LOW_VOLATILITY') && !isBullRangeBreak && !isBearRangeBreak);
  if (isMeanRevBull && !isMeanRevBear) {
    signal = 'BUY';
    selectedStrategy = 'MEAN_REVERSION';
    confidence = strategyScores.MEAN_REVERSION;
    patternText = 'BB+RSI Oversold Reversal';
    fuelState = 'Mean Reversion Bounce';
    decisionReason = `BUY [MEAN_REVERSION/${marketRegime}] (${confidence}/100): RSI ${rsi} turning up from oversold/BB lower, ADX ${adx}.`;
  } else if (isMeanRevBear && !isMeanRevBull) {
    signal = 'SELL';
    selectedStrategy = 'MEAN_REVERSION';
    confidence = strategyScores.MEAN_REVERSION;
    patternText = 'BB+RSI Overbought Fade';
    fuelState = 'Mean Reversion Fade';
    decisionReason = `SELL [MEAN_REVERSION/${marketRegime}] (${confidence}/100): RSI ${rsi} turning down from overbought/BB upper, ADX ${adx}.`;
  } else if (hardHoldRegime || smallIndecisiveBar) {
    signal = 'HOLD';
    if (smallIndecisiveBar) warnings.push(`Indecisive candle (Body ${Math.round(bodyRatio * 100)}%)`);
    decisionReason = `HOLD [${marketRegime}]: ${warnings.join('; ') || 'Waiting for clear directional candle structure'}.`;
  } else if (buyScore >= minConviction && buyScore >= sellScore + minMargin && !buyBlocked && pickStrategy(true) !== 'NONE') {
    signal = 'BUY';
    selectedStrategy = pickStrategy(true);
    confidence = Math.max(buyScore, strategyScores[selectedStrategy] || buyScore);
    patternText = selectedStrategy === 'ORB_BREAKOUT' ? 'ORB Breakout' : selectedStrategy === 'VWAP_RECLAIM' ? 'VWAP Reclaim' : bullBreakout ? 'Breakout Confirmed' : bullEngulf ? 'Bullish Engulfing' : higherLowStair ? 'Bullish Staircase' : bodyRatio >= 0.65 ? 'Bull Impulse' : 'EMA Bull Pullback';
    fuelState = bullStretch <= 1.2 ? 'Fresh Bull Fuel' : 'Moderate Bull Fuel';
    decisionReason = `BUY [${selectedStrategy}/${marketRegime}] (${confidence}/100 vs SELL ${sellScore}): ${patternText}, EMA9>${ema21.toFixed(1)}, MACD ${macdRising ? '+' : '-'}, VWAP ${safeLive >= vwap ? 'above' : 'below'}, RSI ${rsi}, ADX ${adx}.`;
  } else if (sellScore >= minConviction && sellScore >= buyScore + minMargin && !sellBlocked && pickStrategy(false) !== 'NONE') {
    signal = 'SELL';
    selectedStrategy = pickStrategy(false);
    confidence = Math.max(sellScore, strategyScores[selectedStrategy] || sellScore);
    patternText = selectedStrategy === 'ORB_BREAKOUT' ? 'ORB Breakdown' : selectedStrategy === 'VWAP_RECLAIM' ? 'VWAP Rejection' : bearBreakout ? 'Breakdown Confirmed' : bearEngulf ? 'Bearish Engulfing' : lowerHighStair ? 'Bearish Staircase' : bodyRatio >= 0.65 ? 'Bear Impulse' : 'EMA Bear Pullback';
    fuelState = bearStretch <= 1.2 ? 'Fresh Bear Fuel' : 'Moderate Bear Fuel';
    decisionReason = `SELL [${selectedStrategy}/${marketRegime}] (${confidence}/100 vs BUY ${buyScore}): ${patternText}, EMA9<${ema21.toFixed(1)}, MACD ${macdFalling ? '-' : '+'}, VWAP ${safeLive <= vwap ? 'below' : 'above'}, RSI ${rsi}, ADX ${adx}.`;
  } else {
    signal = 'HOLD';
    if (buyScore > sellScore && buyBlocked) {
      if (falseBullBreakout) warnings.push('BUY blocked: False breakout upper wick');
      else if (rsi > 75) warnings.push(`BUY blocked: RSI Overbought (${rsi})`);
      else if (bullExhausted) warnings.push(`BUY blocked: Extended (${bullStretch}x ATR)`);
      else if (!liveAboveOpen) warnings.push('BUY blocked: Live price pulling back below candle open');
      else warnings.push('BUY blocked: MACD/HTF conflict or resistance wall');
    } else if (sellScore > buyScore && sellBlocked) {
      if (falseBearBreakout) warnings.push('SELL blocked: False breakdown lower wick');
      else if (rsi < 25) warnings.push(`SELL blocked: RSI Oversold (${rsi})`);
      else if (bearExhausted) warnings.push(`SELL blocked: Extended (${bearStretch}x ATR)`);
      else if (!liveBelowOpen) warnings.push('SELL blocked: Live price bouncing above candle open');
      else warnings.push('SELL blocked: MACD/HTF conflict or support floor');
    } else {
      warnings.push(`No clear edge (BUY ${buyScore} vs SELL ${sellScore}, need >=${minConviction} & +${minMargin} lead)`);
    }
    decisionReason = `HOLD [${marketRegime}]: ${warnings.join('; ')}.`;
  }

  const isSellBias = signal === 'SELL' || (signal === 'HOLD' && sellScore > buyScore);
  const breakdown: Record<string, { score: number; max: number; note: string }> = {
    trend_vwap_concordance: {
      score: isSellBias ? sellTrend : buyTrend,
      max: 25,
      note: `${marketRegime}, HTF ${htfBias === 1 ? 'BULL' : htfBias === -1 ? 'BEAR' : 'NEUTRAL'}, VWAP ${vwap.toFixed(1)}, EMA9 ${ema9.toFixed(1)} vs EMA21 ${ema21.toFixed(1)}`,
    },
    momentum_macd_rsi: {
      score: isSellBias ? sellMom : buyMom,
      max: 20,
      note: `RSI ${rsi}, MACD Hist ${macdHist.toFixed(2)} (${macdRising ? 'rising' : 'falling'})`,
    },
    candle_intelligence: {
      score: isSellBias ? sellCandle : buyCandle,
      max: 20,
      note: `${patternText} | Body ${Math.round(bodyRatio * 100)}%, Rng ${rangeExpansion}x`,
    },
    volatility_volume_sr: {
      score: isSellBias ? sellVolSr : buyVolSr,
      max: 20,
      note: `ADX ${adx}, Chop ${chopIndex}, Vol ${volRatio}x, Room ${isSellBias ? roomFloorAtr : roomCeilAtr} ATR`,
    },
    entry_timing: {
      score: isSellBias ? sellTiming : buyTiming,
      max: 15,
      note: `Stretch ${isSellBias ? bearStretch : bullStretch}x ATR (BUY ${buyScore} vs SELL ${sellScore})`,
    },
  };

  const qualityTier: QualityTier =
    signal === 'HOLD'
      ? 'NO_TRADE'
      : confidence >= 80 && Math.abs(buyScore - sellScore) >= 18
      ? 'HIGH'
      : confidence >= 68
      ? 'MEDIUM'
      : 'LOW';

  return {
    barIndex: n - 1,
    barTime: bar.time,
    signal,
    confidence,
    qualityTier,
    marketBrain: brain ? brain.symbol : 'GENERIC',
    trendDir: marketTrend === 'BEARISH' ? -1 : 1,
    closePrice: safeLive,
    baseline: Math.round(ema21 * 100) / 100,
    atr: Math.round(atr * 100) / 100,
    rsi,
    chopIndex,
    fuelState,
    stretchAtr: isSellBias ? bearStretch : bullStretch,
    roomToWallAtr: isSellBias ? roomFloorAtr : roomCeilAtr,
    bodyRatio,
    upperWickRatio: uWickRatio,
    lowerWickRatio: lWickRatio,
    isExhausted: signal === 'BUY' ? bullExhausted : signal === 'SELL' ? bearExhausted : false,
    hittingWall: false,
    isSidewaysBox: isDeadChop,
    higherLowStaircase: higherLowStair,
    lowerHighStaircase: lowerHighStair,
    patternText,
    marketTrend,
    marketRegime,
    selectedStrategy,
    strategyScores,
    orbHigh: orbReady ? Math.round(orbHigh * 100) / 100 : undefined,
    orbLow: orbReady ? Math.round(orbLow * 100) / 100 : undefined,
    buyScore,
    sellScore,
    adx,
    ema9: Math.round(ema9 * 100) / 100,
    ema21: Math.round(ema21 * 100) / 100,
    ema50: Math.round(ema50 * 100) / 100,
    macdHist: Math.round(macdHist * 100) / 100,
    vwap: Math.round(vwap * 100) / 100,
    volRatio,
    rangeExpansion,
    candlePressure: candlePat.pressure,
    detectedPatterns: candlePat.detectedPatterns,
    warnings,
    breakdown,
    decisionReason,
  };
}

export function computeFastScalpSignal(candles1m: CandleBar[], livePrice: number, candlesHtf: CandleBar[] = []): SmartScalpSignal {
  return computeSmartScalpSignal(candles1m, livePrice, candlesHtf);
}

export function evaluateSmartScalpTrade(
  sig: SmartScalpSignal,
  account: any,
  candidate: AICandidateContract,
  usdInrRate: number,
  isCrypto: boolean
): AIBrainEvaluation {
  if (sig.signal === 'HOLD') {
    return {
      decision: 'WAITING',
      score: sig.confidence,
      reason: sig.decisionReason,
      warnings: sig.warnings,
      breakdown: sig.breakdown,
      suggestedLots: 0,
      suggestedQuantity: 0,
      investedInr: 0,
      stopLoss: 0,
      takeProfit: 0,
      expectedProfitInr: 0,
      maxLossInr: 0,
      riskRewardRatio: 0,
      marketStrengthLabel: 'WEAK',
    };
  }

  const isBull = sig.signal === 'BUY';
  const rawBudget = computeAllocatedBudget(account);
  const avail = Number(account.available_balance || 0);
  const effectiveBudget = Math.min(avail, rawBudget);

  if (effectiveBudget < 500) {
    return {
      decision: 'REJECTED',
      score: sig.confidence,
      reason: `Insufficient allocated virtual balance (₹${effectiveBudget.toFixed(0)})`,
      warnings: [...sig.warnings, 'Insufficient balance'],
      breakdown: sig.breakdown,
      suggestedLots: 0,
      suggestedQuantity: 0,
      investedInr: 0,
      stopLoss: 0,
      takeProfit: 0,
      expectedProfitInr: 0,
      maxLossInr: 0,
      riskRewardRatio: 0,
      marketStrengthLabel: 'WEAK',
    };
  }

  // Adaptive TP/SL multipliers (v6: tighter protective SL + positive R:R geometry; exit remains 100% dynamic)
  const isStrongImpulse =
    (sig.marketRegime === 'STRONG_BULL' || sig.marketRegime === 'STRONG_BEAR') ||
    (sig.bodyRatio >= 0.55 && sig.rangeExpansion >= 1.05);
  const isWeakOrLowVol =
    sig.marketRegime === 'WEAK_BULL' ||
    sig.marketRegime === 'WEAK_BEAR' ||
    sig.marketRegime === 'LOW_VOLATILITY';

  const adaptiveTpMult = isStrongImpulse ? 1.15 : isWeakOrLowVol ? 0.85 : 0.98;
  const adaptiveSlMult = isStrongImpulse ? 0.82 : isWeakOrLowVol ? 0.68 : 0.76;

  if (isCrypto) {
    const marginBudgetInr = account.capital_allocation_mode === 'CUSTOM'
      ? Math.min(effectiveBudget, Number(account.custom_allocation_amount || 100_000))
      : Math.min(effectiveBudget, 100_000);
    const leverage = 10;
    const atrFloorTpPct = (sig.atr * adaptiveTpMult) / Math.max(1, candidate.ltp);
    const atrFloorSlPct = (sig.atr * adaptiveSlMult) / Math.max(1, candidate.ltp);
    const cfgSlPct = Math.max(0.0014, atrFloorSlPct, Number(account.stop_loss_pct || 0.14) / 100);
    const cfgTpPct = Math.max(0.0018, atrFloorTpPct, cfgSlPct * 1.20, Number(account.target_profit_pct || 0.18) / 100);

    // Risk-based position sizing cap (QuantConnect LEAN pattern): respect risk_per_trade_pct so SL stays controlled
    const totalEq = Math.max(avail, avail + Number(account.invested_amount || 0));
    const riskPct = Math.max(0.25, Math.min(5, Number(account.risk_per_trade_pct || 1.0)));
    const maxRiskInr = Math.max(450, totalEq * (riskPct / 100));
    const riskCapNotionalUsd = (maxRiskInr / usdInrRate) / Math.max(0.0005, cfgSlPct);
    const levCapNotionalUsd = (marginBudgetInr * leverage) / Math.max(70, usdInrRate);
    const notionalUsd = Math.min(levCapNotionalUsd, riskCapNotionalUsd);
    const qty = Math.max(0.01, Math.floor((notionalUsd / candidate.ltp) * 10000) / 10000);
    const actualMarginInr = Math.round(((qty * candidate.ltp * usdInrRate) / leverage) * 100) / 100;

    const stopLoss = Math.round((isBull ? candidate.ltp * (1 - cfgSlPct) : candidate.ltp * (1 + cfgSlPct)) * 100) / 100;
    const takeProfit = Math.round((isBull ? candidate.ltp * (1 + cfgTpPct) : candidate.ltp * (1 - cfgTpPct)) * 100) / 100;
    const roundTripChargesInr = 40;
    const grossTargetInr = qty * candidate.ltp * cfgTpPct * usdInrRate;
    const grossRiskInr = qty * candidate.ltp * cfgSlPct * usdInrRate;
    const expProfitInr = Math.round((grossTargetInr - roundTripChargesInr) * 100) / 100;
    const maxLossInr = Math.round((grossRiskInr + roundTripChargesInr) * 100) / 100;
    const rr = Math.round((expProfitInr / Math.max(1, maxLossInr)) * 100) / 100;

    if (expProfitInr < 180 || rr < 0.85) {
      return {
        decision: 'REJECTED',
        score: sig.confidence,
        reason: `Rejected ${sig.signal} [${sig.marketRegime}]: Net target ₹${expProfitInr.toFixed(0)} / Risk ₹${maxLossInr.toFixed(0)} (R:R ${rr}:1) below 0.85:1 minimum.`,
        warnings: [...sig.warnings, `Poor R:R (${rr}:1)`],
        breakdown: sig.breakdown,
        suggestedLots: 0,
        suggestedQuantity: 0,
        investedInr: 0,
        stopLoss,
        takeProfit,
        expectedProfitInr: expProfitInr,
        maxLossInr,
        riskRewardRatio: rr,
        marketStrengthLabel: 'WEAK',
      };
    }

    const strength: 'STRONG' | 'MODERATE' | 'WEAK' = sig.confidence >= 80 ? 'STRONG' : sig.confidence >= 68 ? 'MODERATE' : 'WEAK';
    return {
      decision: 'APPROVED',
      score: sig.confidence,
      reason: `${sig.decisionReason} | Entry $${candidate.ltp.toFixed(2)}, SL $${stopLoss}, TP $${takeProfit}, Net R:R ${rr}:1 (~$${(expProfitInr / usdInrRate).toFixed(2)} net target).`,
      warnings: sig.warnings,
      breakdown: sig.breakdown,
      suggestedLots: 1,
      suggestedQuantity: qty,
      investedInr: actualMarginInr,
      stopLoss,
      takeProfit,
      expectedProfitInr: expProfitInr,
      maxLossInr,
      riskRewardRatio: rr,
      marketStrengthLabel: strength,
    };
  }

  const tick = 0.05;
  const lotSize = Math.max(1, candidate.lotSize);
  const singleLotCost = candidate.ltp * lotSize;
  const maxLotsAfford = Math.floor(effectiveBudget / singleLotCost);
  if (maxLotsAfford < 1) {
    return {
      decision: 'REJECTED',
      score: sig.confidence,
      reason: `Insufficient balance for 1 lot of ${candidate.symbol} (₹${singleLotCost.toFixed(0)} > ₹${effectiveBudget.toFixed(0)})`,
      warnings: [...sig.warnings, 'Insufficient balance'],
      breakdown: sig.breakdown,
      suggestedLots: 0,
      suggestedQuantity: 0,
      investedInr: 0,
      stopLoss: 0,
      takeProfit: 0,
      expectedProfitInr: 0,
      maxLossInr: 0,
      riskRewardRatio: 0,
      marketStrengthLabel: 'WEAK',
    };
  }

  const isEquity = candidate.optionType === 'EQ';
  const delta = isEquity ? 1.0 : Math.max(0.3, Math.abs(candidate.approxDelta || 0.5));
  const instAtr = Math.max(isEquity ? candidate.ltp * 0.0025 : 3.5, sig.atr * delta);
  const indSlMult = isStrongImpulse ? 1.85 : isWeakOrLowVol ? 1.65 : 1.80;
  const indTpMult = isStrongImpulse ? 3.10 : isWeakOrLowVol ? 2.65 : 2.95;
  const slPts = Math.max(tick * 12, Math.round((instAtr * indSlMult) / tick) * tick);
  const tpPts = Math.max(slPts * 1.50, Math.round((instAtr * indTpMult) / tick) * tick);

  // Risk-based lot sizing (QuantConnect LEAN): respect configured risk_per_trade_pct without silent ₹1500 floor
  const totalEq = Math.max(avail, avail + Number(account.invested_amount || 0));
  const riskPct = Math.max(0.25, Math.min(5, Number(account.risk_per_trade_pct || 1.0)));
  const maxRiskInr = Math.max(50, totalEq * (riskPct / 100));
  const estRoundTripCharges = isEquity ? 45 : 60;
  const oneLotRiskInr = slPts * lotSize + estRoundTripCharges;
  if (oneLotRiskInr > maxRiskInr * 1.15) {
    return {
      decision: 'REJECTED',
      score: sig.confidence,
      reason: `Rejected ${candidate.symbol}: 1 lot risk ₹${oneLotRiskInr.toFixed(0)} exceeds configured risk budget ₹${maxRiskInr.toFixed(0)} (${riskPct}%).`,
      warnings: [...sig.warnings, 'Risk budget exceeded for 1 lot'],
      breakdown: sig.breakdown,
      suggestedLots: 0,
      suggestedQuantity: 0,
      investedInr: 0,
      stopLoss: 0,
      takeProfit: 0,
      expectedProfitInr: 0,
      maxLossInr: oneLotRiskInr,
      riskRewardRatio: 0,
      marketStrengthLabel: 'WEAK',
    };
  }
  const maxLotsByRisk = Math.max(1, Math.floor((maxRiskInr - estRoundTripCharges) / Math.max(1, slPts * lotSize)));
  const deployCapInr = Math.min(effectiveBudget, 60_000);
  const lots = isEquity
    ? Math.max(1, Math.min(maxLotsAfford, maxLotsByRisk, Math.floor(Math.min(effectiveBudget, 100_000) / singleLotCost)))
    : Math.max(1, Math.min(maxLotsAfford, maxLotsByRisk, Math.floor(deployCapInr / singleLotCost), 8));
  const qty = lots * lotSize;

  const isLongEntry = candidate.optionType === 'CE' || candidate.optionType === 'PE' || isBull;
  const stopLoss = Math.max(tick, Math.round((isLongEntry ? candidate.ltp - slPts : candidate.ltp + slPts) * 100) / 100);
  const takeProfit = Math.round((isLongEntry ? candidate.ltp + tpPts : Math.max(tick, candidate.ltp - tpPts)) * 100) / 100;
  const estCharges = isEquity ? 60 : 120;
  const expProfitInr = Math.round((tpPts * qty - estCharges) * 100) / 100;
  const maxLossInr = Math.round((slPts * qty + estCharges) * 100) / 100;
  const rr = Math.round((expProfitInr / Math.max(1, maxLossInr)) * 100) / 100;

  if (expProfitInr < 220 || rr < 0.85) {
    return {
      decision: 'REJECTED',
      score: sig.confidence,
      reason: `Rejected ${candidate.symbol} [${sig.marketRegime}]: Net target ₹${expProfitInr.toFixed(0)} / Risk ₹${maxLossInr.toFixed(0)} (R:R ${rr}:1) too low.`,
      warnings: [...sig.warnings, `Poor R:R (${rr}:1)`],
      breakdown: sig.breakdown,
      suggestedLots: 0,
      suggestedQuantity: 0,
      investedInr: 0,
      stopLoss,
      takeProfit,
      expectedProfitInr: expProfitInr,
      maxLossInr,
      riskRewardRatio: rr,
      marketStrengthLabel: 'WEAK',
    };
  }

  const strength: 'STRONG' | 'MODERATE' | 'WEAK' = sig.confidence >= 80 ? 'STRONG' : sig.confidence >= 68 ? 'MODERATE' : 'WEAK';
  return {
    decision: 'APPROVED',
    score: sig.confidence,
    reason: `${sig.decisionReason} | Contract ${candidate.symbol} @ ₹${candidate.ltp}, SL ₹${stopLoss}, TP ₹${takeProfit}, R:R ${rr}:1.`,
    warnings,
    breakdown: sig.breakdown,
    suggestedLots: lots,
    suggestedQuantity: qty,
    investedInr: Math.round(candidate.ltp * qty * 100) / 100,
    stopLoss,
    takeProfit,
    expectedProfitInr: expProfitInr,
    maxLossInr,
    riskRewardRatio: rr,
    marketStrengthLabel: strength,
  };
}

export function evaluateFastScalpTrade(
  sig: SmartScalpSignal,
  account: any,
  candidate: AICandidateContract,
  usdInrRate: number,
  isCrypto: boolean
): AIBrainEvaluation {
  return evaluateSmartScalpTrade(sig, account, candidate, usdInrRate, isCrypto);
}

export function evaluateWithAIBrain(
  sig: V12State,
  candles5m: CandleBar[],
  candles15m: CandleBar[],
  account: any,
  candidate: AICandidateContract,
  usdInrRate: number,
  isCrypto: boolean
): AIBrainEvaluation {
  const warnings: string[] = [];
  const breakdown: Record<string, { score: number; max: number; note: string }> = {};
  const isBull = sig.signal === 'BUY';

  const makeReject = (score: number, reason: string, strength: 'STRONG' | 'MODERATE' | 'WEAK' = 'WEAK'): AIBrainEvaluation => ({
    decision: 'REJECTED',
    score,
    reason,
    warnings,
    breakdown,
    suggestedLots: 0,
    suggestedQuantity: 0,
    investedInr: 0,
    stopLoss: 0,
    takeProfit: 0,
    expectedProfitInr: 0,
    maxLossInr: 0,
    riskRewardRatio: 0,
    marketStrengthLabel: strength,
  });

  if (sig.signal === 'HOLD') {
    return {
      decision: 'WAITING',
      score: 0,
      reason: 'Stage 1 V12 indicator is HOLD. Standing by for fresh signal.',
      warnings: [],
      breakdown: {},
      suggestedLots: 0,
      suggestedQuantity: 0,
      investedInr: 0,
      stopLoss: 0,
      takeProfit: 0,
      expectedProfitInr: 0,
      maxLossInr: 0,
      riskRewardRatio: 0,
      marketStrengthLabel: 'MODERATE',
    };
  }

  const ageSec = Math.floor(Date.now() / 1000) - sig.barTime;
  if (ageSec > 1800 && !(account as any).__isReplay) {
    warnings.push(`Stale candle timestamp (${Math.round(ageSec / 60)}m old)`);
    return makeReject(10, `Data is stale (${Math.round(ageSec / 60)}m old). AI refuses to trade stale prices.`);
  }

  // Factor A (Max 25 pts): Original v1 Macro EMA 50/200 Concordance + 15m HTF + ADX
  const closes5 = candles5m.map((c) => c.close);
  const ema50Arr = calcEma(closes5, 50);
  const ema200Arr = calcEma(closes5, 200);
  const ema50 = ema50Arr[ema50Arr.length - 1] ?? sig.closePrice;
  const ema200 = ema200Arr[ema200Arr.length - 1] ?? sig.closePrice;
  const above200 = sig.closePrice > ema200;
  const emaAligned = isBull ? ema50 > ema200 : ema50 < ema200;
  const macroBullOk = isBull ? (above200 && emaAligned) : (!above200 && emaAligned);
  const macroPartialOk = isBull ? (above200 || emaAligned) : (!above200 || emaAligned);

  const adx5 = calcAdx(candles5m, 14);
  let adx15 = 22;
  let aligned15 = true;
  let mtfNote = '15m neutral';
  if (candles15m.length >= 25) {
    const v12_15m = computeV12Engine(candles15m);
    adx15 = calcAdx(candles15m, 14);
    const last15 = v12_15m[v12_15m.length - 1];
    if (last15) {
      aligned15 = isBull ? last15.trendDir === 1 : last15.trendDir === -1;
      mtfNote = aligned15
        ? `15m aligned (${last15.trendDir === 1 ? 'BULL' : 'BEAR'}, ADX15 ${adx15})`
        : `Counter-trend vs 15m (${last15.trendDir === 1 ? 'BULL' : 'BEAR'}, ADX15 ${adx15})`;
      if (!aligned15) warnings.push(mtfNote);
    }
  }

  let trendScore = macroBullOk ? 15 : macroPartialOk ? 8 : 2;
  if (!macroPartialOk) warnings.push(`${sig.signal} against macro EMA50/200`);
  if (adx5 >= 25) trendScore += 10;
  else if (adx5 >= 18) trendScore += 6;
  else {
    trendScore += 2;
    warnings.push(`Weak trend strength (ADX5 ${adx5} < 18)`);
  }
  breakdown['trend_concordance'] = {
    score: trendScore,
    max: 25,
    note: `${mtfNote}; EMA200 ${above200 ? 'above' : 'below'}, ADX5 ${adx5}`,
  };

  // Factor B (Max 20 pts): Momentum, RSI & Candle Structure
  let momScore = 8;
  const oppWick = isBull ? sig.upperWickRatio : sig.lowerWickRatio;
  if (isBull) {
    if (sig.rsi >= 50 && sig.rsi <= 65) momScore = 12;
    else if (sig.rsi > 65 && sig.rsi <= 72) momScore = 8;
    else if (sig.rsi > 74) { momScore = 2; warnings.push(`RSI Overbought (${sig.rsi})`); }
    else momScore = 5;
  } else {
    if (sig.rsi >= 35 && sig.rsi <= 50) momScore = 12;
    else if (sig.rsi >= 28 && sig.rsi < 35) momScore = 8;
    else if (sig.rsi < 26) { momScore = 2; warnings.push(`RSI Oversold (${sig.rsi})`); }
    else momScore = 5;
  }
  if (sig.bodyRatio >= 0.50 && oppWick <= 0.25) momScore += 8;
  else if (sig.bodyRatio >= 0.38 && oppWick <= 0.35) momScore += 5;
  else {
    momScore += 1;
    if (oppWick > 0.35) warnings.push(`Rejection wick (${Math.round(oppWick * 100)}%)`);
    if (sig.bodyRatio < 0.38) warnings.push(`Weak body (${Math.round(sig.bodyRatio * 100)}%)`);
  }
  breakdown['momentum_candle'] = {
    score: momScore,
    max: 20,
    note: `RSI ${sig.rsi}, Body ${Math.round(sig.bodyRatio * 100)}%, OppWick ${Math.round(oppWick * 100)}% (${sig.patternText})`,
  };

  // Factor C (Max 20 pts): Volatility Regime, Chop Index & Structure Walls
  let volScore = sig.chopIndex < 50 ? 12 : sig.chopIndex <= 61.8 ? 8 : 2;
  if (sig.chopIndex > 60) warnings.push(`Choppy market (Chop ${sig.chopIndex})`);
  if (sig.roomToWallAtr >= 1.2 || (isBull ? sig.higherLowStaircase : sig.lowerHighStaircase)) volScore += 8;
  else if (!sig.hittingWall) volScore += 4;
  if (sig.isExhausted) {
    volScore = Math.round(volScore * 0.3);
    warnings.push(`Climax exhaustion (${sig.stretchAtr}x ATR)`);
  }
  if (sig.hittingWall) {
    volScore = Math.round(volScore * 0.4);
    warnings.push(`Firing into 15-bar S/R wall (${sig.roomToWallAtr} ATR)`);
  }
  breakdown['volatility_structure'] = {
    score: volScore,
    max: 20,
    note: `Chop ${sig.chopIndex}, Room ${sig.roomToWallAtr} ATR`,
  };

  // Factor D (Max 15 pts): Volume Confirmation & Option Liquidity
  const vols5 = candles5m.map((c) => Number(c.volume || 0));
  const recentVols = vols5.slice(-21, -1);
  const avgVol20 = recentVols.length > 0 ? recentVols.reduce((a, b) => a + b, 0) / recentVols.length : 0;
  const curVol = vols5[vols5.length - 1] || 0;
  const volRatio = avgVol20 > 0 ? curVol / avgVol20 : 1.0;

  let liqScore = volRatio >= 1.15 ? 8 : volRatio >= 0.8 ? 5 : 2;
  if (avgVol20 > 0 && volRatio < 0.8) warnings.push(`Low volume (${volRatio.toFixed(2)}x avg)`);

  let liqNote = `Vol ${volRatio.toFixed(2)}x SMA20`;
  if (!isCrypto && candidate.optionType !== 'SPOT') {
    if (candidate.ltp <= 1.0) {
      liqScore = 0;
      warnings.push('Contract price too low / invalid LTP');
    } else if (candidate.spreadPct > 0.05) {
      liqScore = 1;
      warnings.push(`Wide bid-ask spread (${(candidate.spreadPct * 100).toFixed(1)}%)`);
    } else if (candidate.oi <= 0 && candidate.volume <= 0 && candidate.optionType !== 'EQ') {
      liqScore = 1;
      warnings.push('Zero OI and Zero Volume on contract');
    } else {
      liqScore += 7;
      liqNote = `Vol ${volRatio.toFixed(2)}x; OI ${candidate.oi.toLocaleString()}, Spread ${(candidate.spreadPct * 100).toFixed(2)}%`;
    }
  } else {
    liqScore += 7;
  }
  breakdown['volume_liquidity'] = { score: liqScore, max: 15, note: liqNote };

  // Factor E (Max 20 pts): Stage 1 V12 Confidence Inheritance
  const stage1Score = Math.round((sig.confidence / 100) * 20);
  breakdown['stage1_v12'] = {
    score: stage1Score,
    max: 20,
    note: `V12 Conf ${sig.confidence}% (${sig.fuelState})`,
  };

  const totalScore = Math.round(trendScore + momScore + volScore + liqScore + stage1Score);
  const strengthLabel: 'STRONG' | 'MODERATE' | 'WEAK' =
    totalScore >= 82 && sig.bodyRatio >= 0.5 && sig.chopIndex < 52 ? 'STRONG' : totalScore >= 70 ? 'MODERATE' : 'WEAK';

  // Hard Quality Gates: prevent the counter-trend & low-ADX losses seen in live logs
  const hardCounterTrend = !aligned15 && (adx15 >= 18 || !macroPartialOk);
  const hardDeadChop = adx5 < 17 || sig.chopIndex > 60.5 || sig.isSidewaysBox;
  if (hardCounterTrend) warnings.push('Blocked counter-trend entry against 15m/EMA200');
  if (hardDeadChop) warnings.push(`Blocked choppy/weak regime (ADX5 ${adx5}, Chop ${sig.chopIndex})`);

  if (
    sig.isExhausted ||
    sig.hittingWall ||
    hardCounterTrend ||
    hardDeadChop ||
    totalScore < 65 ||
    liqScore <= 3
  ) {
    return makeReject(
      totalScore,
      `AI Rejected ${sig.signal} (Score ${totalScore}/100): ${warnings.join('; ') || 'Setup below 65/100 conviction threshold'}.`,
      strengthLabel
    );
  }

  const budgetInr = computeAllocatedBudget(account);
  if (budgetInr < 500) {
    return makeReject(totalScore, `Insufficient available virtual balance/allocation (₹${budgetInr.toFixed(0)})`, strengthLabel);
  }

  const totalEquity = Number(account.available_balance || 0) + Number(account.invested_amount || 0);
  const maxRiskByPct = totalEquity * (Number(account.risk_per_trade_pct || 1.0) / 100);

  if (isCrypto) {
    // REDUCED TO 1/3: Stop-loss and target distances reduced to ~1/3 of previous values per user specification
    // Previously: SL ~0.85-1.0% (~$600 pts on $60k), TP ~1.65-2.0% (~$1,200 pts on $60k)
    // New 1/3: SL ~0.25-0.33% (~$150-$200 pts), TP ~0.50-0.65% (~$300-$390 pts)
    const cfgSlPct = Math.max(0.20, Number(account.stop_loss_pct || 0.20)) / 100;
    const cfgTpPct = Math.max(0.40, Number(account.target_profit_pct || 0.40)) / 100;
    const atrSlPct = (sig.atr * 0.65) / Math.max(1, sig.closePrice); // 1/3 of previous 2.0x ATR
    const atrTpPct = (sig.atr * 1.30) / Math.max(1, sig.closePrice); // 1/3 of previous 4.0x ATR
    const effSlPct = Math.max(cfgSlPct, Math.min(0.008, atrSlPct));
    const effTpPct = Math.max(cfgTpPct, effSlPct * 1.8, atrTpPct);

    // Limit single Bitcoin margin size so trading fee (0.1%) doesn't eat profits
    const maxAllocBudgetInr = Math.min(budgetInr, totalEquity > 200000 ? 50000 : budgetInr);
    const budgetUsd = maxAllocBudgetInr / usdInrRate;
    const maxQtyByAlloc = budgetUsd / candidate.ltp;
    const maxRiskUsd = maxRiskByPct / usdInrRate;
    const maxQtyByRisk = maxRiskUsd / (candidate.ltp * effSlPct);
    const qty = Math.floor(Math.min(maxQtyByAlloc, maxQtyByRisk) * 10000) / 10000;

    if (qty < 0.0005) {
      return makeReject(totalScore, 'Allocated capital or risk limit too small for minimum BTC lot (0.0005 BTC).', strengthLabel);
    }

    const investedInr = Math.round(qty * candidate.ltp * usdInrRate * 100) / 100;
    const stopLoss = Math.round((isBull ? candidate.ltp * (1 - effSlPct) : candidate.ltp * (1 + effSlPct)) * 100) / 100;
    const takeProfit = Math.round((isBull ? candidate.ltp * (1 + effTpPct) : candidate.ltp * (1 - effTpPct)) * 100) / 100;
    const maxLossInr = Math.round(qty * candidate.ltp * effSlPct * usdInrRate * 100) / 100;
    const expProfitInr = Math.round(qty * candidate.ltp * effTpPct * usdInrRate * 100) / 100;
    const rr = Math.round((expProfitInr / Math.max(1, maxLossInr)) * 100) / 100;

    return {
      decision: 'APPROVED',
      score: totalScore,
      reason: `AI Approved BTC ${sig.signal} [${STRATEGY_VERSION}] (Score ${totalScore}/100, ${strengthLabel}): ${mtfNote}; ADX5 ${adx5}; Vol ${volRatio.toFixed(2)}x; R:R ${rr}:1 (SL ~${(effSlPct * 100).toFixed(2)}%, TP ~${(effTpPct * 100).toFixed(2)}%).`,
      warnings,
      breakdown,
      suggestedLots: 1,
      suggestedQuantity: qty,
      investedInr,
      stopLoss,
      takeProfit,
      expectedProfitInr: expProfitInr,
      maxLossInr,
      riskRewardRatio: rr,
      marketStrengthLabel: strengthLabel,
    };
  }

  const tick = 0.05;
  const lotSize = Math.max(1, candidate.lotSize);
  const singleLotCost = candidate.ltp * lotSize;
  const maxLotsAfford = Math.floor(budgetInr / singleLotCost);
  if (maxLotsAfford < 1) {
    return makeReject(
      totalScore,
      `1 lot of ${candidate.symbol} (${lotSize} qty × ₹${candidate.ltp} = ₹${singleLotCost.toFixed(0)}) exceeds selected allocation ₹${budgetInr.toFixed(0)}.`,
      strengthLabel
    );
  }

  // REDUCED TO 1/3: Indian Options SL & TP distances reduced to ~1/3 of previous values per user specification
  // Previously: SL = 1.5x ATR * delta (~45 pts), TP = 2.5x ATR * delta (~80-100 pts)
  // New 1/3: SL = 0.50x ATR * delta (~12-15 pts), TP = 0.85x ATR * delta (~25-30 pts)
  const delta = Math.max(0.25, Math.abs(candidate.approxDelta || 0.5));
  const optAtr = Math.max(2.0, sig.atr * delta);
  const minSafeSlPts = Math.max(tick * 8, optAtr * 0.40);
  const naturalSlPts = Math.max(minSafeSlPts, optAtr * 0.50);

  const configuredMaxLoss = Number(account.indian_max_loss_inr || 250);
  const maxAllowedLossInr = Math.min(configuredMaxLoss, Math.max(configuredMaxLoss * 0.7, maxRiskByPct));

  let lots = Math.min(maxLotsAfford, Math.max(1, Math.floor(maxAllowedLossInr / (naturalSlPts * lotSize))));
  const minLossForOneLot = minSafeSlPts * lotSize + 55;
  if (minLossForOneLot > maxAllowedLossInr * 1.5) {
    warnings.push(`Minimum structural SL for 1 lot (₹${minLossForOneLot.toFixed(0)}) exceeds max loss limit ₹${maxAllowedLossInr.toFixed(0)}`);
    return makeReject(totalScore, `AI Skipped: ${warnings[warnings.length - 1]}. Protecting loss ceiling.`, strengthLabel);
  }

  const isLongEntry = candidate.optionType === 'CE' || candidate.optionType === 'PE' || isBull;
  lots = Math.max(1, Math.min(maxLotsAfford, lots));
  const qty = lots * lotSize;
  const slPts = Math.max(minSafeSlPts, Math.min(naturalSlPts, Math.max(1, maxAllowedLossInr - 50) / qty));
  const roundedSlPts = Math.round(slPts / tick) * tick;
  const stopLoss = Math.max(tick, Math.round((isLongEntry ? candidate.ltp - roundedSlPts : candidate.ltp + roundedSlPts) * 100) / 100);

  const minTargetPref = Number(account.indian_min_target_inr || 200);
  const rawDesiredTargetInr =
    strengthLabel === 'STRONG'
      ? Math.min(800, Math.max(minTargetPref + 100, 350))
      : Math.min(500, Math.max(180, minTargetPref));

  const structuralRoomPts = Math.max(optAtr * 0.85, Math.max(0.5, sig.roomToWallAtr) * optAtr * 0.4);
  const targetPtsFromPref = (rawDesiredTargetInr + 55) / qty;
  const tpPts = Math.min(structuralRoomPts, Math.max(roundedSlPts * 1.5, targetPtsFromPref));
  const roundedTpPts = Math.round(tpPts / tick) * tick;
  const takeProfit = Math.round((isLongEntry ? candidate.ltp + roundedTpPts : Math.max(tick, candidate.ltp - roundedTpPts)) * 100) / 100;

  const estCharges = 55;
  const maxLossInr = Math.round((roundedSlPts * qty + estCharges) * 100) / 100;
  const expProfitInr = Math.round((roundedTpPts * qty - estCharges) * 100) / 100;
  const rr = Math.round((expProfitInr / Math.max(1, maxLossInr)) * 100) / 100;

  if (expProfitInr < 100 || rr < 1.25) {
    return makeReject(
      totalScore,
      `AI Skipped: Net target ₹${expProfitInr.toFixed(0)} / Risk ₹${maxLossInr.toFixed(0)} (R:R ${rr}:1) insufficient for structural room (${sig.roomToWallAtr} ATR).`,
      strengthLabel
    );
  }

  return {
    decision: 'APPROVED',
    score: totalScore,
    reason: `AI Approved ${candidate.symbol} [${STRATEGY_VERSION}] (${strengthLabel}, Score ${totalScore}/100): Target ~₹${expProfitInr.toFixed(0)}, Max Risk ~₹${maxLossInr.toFixed(0)} (R:R ${rr}:1). ${mtfNote}.`,
    warnings,
    breakdown,
    suggestedLots: lots,
    suggestedQuantity: qty,
    investedInr: Math.round(candidate.ltp * qty * 100) / 100,
    stopLoss,
    takeProfit,
    expectedProfitInr: expProfitInr,
    maxLossInr,
    riskRewardRatio: rr,
    marketStrengthLabel: strengthLabel,
  };
}

export type CandlePressure =
  | 'STRONG_BULL'
  | 'WEAK_BULL'
  | 'STRONG_BEAR'
  | 'WEAK_BEAR'
  | 'BUYING_EXHAUSTION'
  | 'SELLING_EXHAUSTION'
  | 'INDECISION';

export interface CandlePatternResult {
  detectedPatterns: string[];
  bullishPatterns: string[];
  bearishPatterns: string[];
  bullishPatternScore: number;
  bearishPatternScore: number;
  pressure: CandlePressure;
  rejectionSignal: 'UPPER_REJECTION' | 'LOWER_REJECTION' | 'NONE';
  bodyRatio: number;
  upperWickRatio: number;
  lowerWickRatio: number;
}

/**
 * Comprehensive single-, two-, three-, and multi-candle pattern recognition
 * plus full candle structure strength analysis on completed candles.
 */
export function analyzeCandlestickPatterns(candles: CandleBar[]): CandlePatternResult {
  const n = candles.length;
  if (n < 3) {
    return {
      detectedPatterns: [],
      bullishPatterns: [],
      bearishPatterns: [],
      bullishPatternScore: 0,
      bearishPatternScore: 0,
      pressure: 'INDECISION',
      rejectionSignal: 'NONE',
      bodyRatio: 0,
      upperWickRatio: 0,
      lowerWickRatio: 0,
    };
  }

  const c1 = candles[n - 1];
  const c2 = candles[n - 2];
  const c3 = candles[n - 3];

  const stats = (c: CandleBar) => {
    const range = Math.max(1e-9, c.high - c.low);
    const body = Math.abs(c.close - c.open);
    const upper = c.high - Math.max(c.open, c.close);
    const lower = Math.min(c.open, c.close) - c.low;
    const isBull = c.close >= c.open;
    return {
      range,
      body,
      upper,
      lower,
      isBull,
      isBear: !isBull,
      bodyRatio: body / range,
      upperRatio: upper / range,
      lowerRatio: lower / range,
      mid: (c.open + c.close) / 2,
    };
  };

  const s1 = stats(c1);
  const s2 = stats(c2);
  const s3 = stats(c3);

  const avgRange =
    candles.slice(Math.max(0, n - 10), n).reduce((s, c) => s + Math.max(1e-9, c.high - c.low), 0) /
    Math.min(10, n);
  const isPriorDown = c3.close < c3.open && c2.close < c3.open;
  const isPriorUp = c3.close > c3.open && c2.close > c3.open;

  const bullishPatterns: string[] = [];
  const bearishPatterns: string[] = [];
  let bullScore = 0;
  let bearScore = 0;

  // --- Single-Candle Patterns ---
  const isDoji = s1.bodyRatio <= 0.12;
  if (isDoji) {
    if (s1.lowerRatio >= 0.60 && s1.upperRatio <= 0.15) {
      bullishPatterns.push('Dragonfly Doji');
      bullScore += 12;
    } else if (s1.upperRatio >= 0.60 && s1.lowerRatio <= 0.15) {
      bearishPatterns.push('Gravestone Doji');
      bearScore += 12;
    } else if (s1.upperRatio >= 0.35 && s1.lowerRatio >= 0.35) {
      bullishPatterns.push('Long-Legged Doji');
    } else {
      bullishPatterns.push('Doji');
    }
  } else if (s1.bodyRatio <= 0.28 && s1.upperRatio >= 0.28 && s1.lowerRatio >= 0.28) {
    bullishPatterns.push('Spinning Top');
  }

  if (s1.bodyRatio >= 0.82) {
    if (s1.isBull) {
      bullishPatterns.push('Bullish Marubozu');
      bullScore += 18;
    } else {
      bearishPatterns.push('Bearish Marubozu');
      bearScore += 18;
    }
  }

  if (s1.lowerRatio >= 0.55 && s1.upperRatio <= 0.15 && s1.bodyRatio <= 0.35) {
    if (isPriorDown) {
      bullishPatterns.push('Hammer');
      bullScore += 15;
    } else if (isPriorUp) {
      bearishPatterns.push('Hanging Man');
      bearScore += 10;
    }
  }

  if (s1.upperRatio >= 0.55 && s1.lowerRatio <= 0.15 && s1.bodyRatio <= 0.35) {
    if (isPriorUp) {
      bearishPatterns.push('Shooting Star');
      bearScore += 15;
    } else if (isPriorDown) {
      bullishPatterns.push('Inverted Hammer');
      bullScore += 10;
    }
  }

  // --- Two-Candle Patterns ---
  if (s2.isBear && s1.isBull && c1.close > c2.open && c1.open <= c2.close && s1.body > s2.body * 1.05) {
    bullishPatterns.push('Bullish Engulfing');
    bullScore += 20;
  }
  if (s2.isBull && s1.isBear && c1.close < c2.open && c1.open >= c2.close && s1.body > s2.body * 1.05) {
    bearishPatterns.push('Bearish Engulfing');
    bearScore += 20;
  }
  if (s2.isBear && s1.isBull && c1.open > c2.close && c1.close < c2.open && s1.body < s2.body * 0.6) {
    bullishPatterns.push('Bullish Harami');
    bullScore += 10;
  }
  if (s2.isBull && s1.isBear && c1.open < c2.close && c1.close > c2.open && s1.body < s2.body * 0.6) {
    bearishPatterns.push('Bearish Harami');
    bearScore += 10;
  }
  if (s2.isBear && s1.isBull && c1.open <= c2.low && c1.close > s2.mid && c1.close < c2.open) {
    bullishPatterns.push('Piercing Line');
    bullScore += 14;
  }
  if (s2.isBull && s1.isBear && c1.open >= c2.high && c1.close < s2.mid && c1.close > c2.open) {
    bearishPatterns.push('Dark Cloud Cover');
    bearScore += 14;
  }
  if (Math.abs(c1.high - c2.high) <= avgRange * 0.08 && s2.isBull && s1.isBear) {
    bearishPatterns.push('Tweezer Top');
    bearScore += 12;
  }
  if (Math.abs(c1.low - c2.low) <= avgRange * 0.08 && s2.isBear && s1.isBull) {
    bullishPatterns.push('Tweezer Bottom');
    bullScore += 12;
  }
  if (s2.isBear && s1.isBull && s2.bodyRatio >= 0.75 && s1.bodyRatio >= 0.75 && c1.open >= c2.open) {
    bullishPatterns.push('Bullish Kicking');
    bullScore += 18;
  }
  if (s2.isBull && s1.isBear && s2.bodyRatio >= 0.75 && s1.bodyRatio >= 0.75 && c1.open <= c2.open) {
    bearishPatterns.push('Bearish Kicking');
    bearScore += 18;
  }

  // --- Three-Candle & Multi-Candle Patterns ---
  if (s3.isBear && s3.bodyRatio >= 0.5 && s2.bodyRatio <= 0.3 && s1.isBull && c1.close > s3.mid) {
    bullishPatterns.push(s2.bodyRatio <= 0.12 ? 'Morning Doji Star' : 'Morning Star');
    bullScore += 22;
  }
  if (s3.isBull && s3.bodyRatio >= 0.5 && s2.bodyRatio <= 0.3 && s1.isBear && c1.close < s3.mid) {
    bearishPatterns.push(s2.bodyRatio <= 0.12 ? 'Evening Doji Star' : 'Evening Star');
    bearScore += 22;
  }
  if (s3.isBull && s2.isBull && s1.isBull && c2.close > c3.close && c1.close > c2.close && s1.bodyRatio >= 0.5 && s2.bodyRatio >= 0.5) {
    if (s1.body < s2.body * 0.7 && s1.upperRatio > 0.3) {
      bearishPatterns.push('Advance Block');
      bearScore += 10;
    } else {
      bullishPatterns.push('Three White Soldiers');
      bullScore += 20;
    }
  }
  if (s3.isBear && s2.isBear && s1.isBear && c2.close < c3.close && c1.close < c2.close && s1.bodyRatio >= 0.5 && s2.bodyRatio >= 0.5) {
    bearishPatterns.push('Three Black Crows');
    bearScore += 20;
  }
  if (s3.isBear && s2.isBull && s1.isBull && c2.open > c3.close && c2.close < c3.open && c1.close > c3.open) {
    bullishPatterns.push('Three Inside Up');
    bullScore += 16;
  }
  if (s3.isBull && s2.isBear && s1.isBear && c2.open < c3.close && c2.close > c3.open && c1.close < c3.open) {
    bearishPatterns.push('Three Inside Down');
    bearScore += 16;
  }

  // --- Price Action Formations (6-bar lookback) ---
  if (n >= 6) {
    const prev5 = candles.slice(n - 6, n - 1);
    const maxPrevH = Math.max(...prev5.map((c) => c.high));
    const minPrevL = Math.min(...prev5.map((c) => c.low));
    if (c1.close > maxPrevH && s1.bodyRatio >= 0.5) {
      bullishPatterns.push('Range Breakout');
      bullScore += 14;
    } else if (c1.high > maxPrevH && c1.close < maxPrevH && s1.upperRatio >= 0.4) {
      bearishPatterns.push('Failed Breakout');
      bearScore += 15;
    }
    if (c1.close < minPrevL && s1.bodyRatio >= 0.5) {
      bearishPatterns.push('Range Breakdown');
      bearScore += 14;
    } else if (c1.low < minPrevL && c1.close > minPrevL && s1.lowerRatio >= 0.4) {
      bullishPatterns.push('Failed Breakdown');
      bullScore += 15;
    }
  }

  const rejectionSignal: 'UPPER_REJECTION' | 'LOWER_REJECTION' | 'NONE' =
    s1.upperRatio >= 0.45 && s1.upperRatio > s1.lowerRatio * 1.8
      ? 'UPPER_REJECTION'
      : s1.lowerRatio >= 0.45 && s1.lowerRatio > s1.upperRatio * 1.8
      ? 'LOWER_REJECTION'
      : 'NONE';

  let pressure: CandlePressure = 'INDECISION';
  if (s1.isBull) {
    if (rejectionSignal === 'UPPER_REJECTION') pressure = 'BUYING_EXHAUSTION';
    else if (s1.bodyRatio >= 0.58) pressure = 'STRONG_BULL';
    else if (s1.bodyRatio >= 0.28) pressure = 'WEAK_BULL';
  } else {
    if (rejectionSignal === 'LOWER_REJECTION') pressure = 'SELLING_EXHAUSTION';
    else if (s1.bodyRatio >= 0.58) pressure = 'STRONG_BEAR';
    else if (s1.bodyRatio >= 0.28) pressure = 'WEAK_BEAR';
  }

  return {
    detectedPatterns: [...bullishPatterns, ...bearishPatterns],
    bullishPatterns,
    bearishPatterns,
    bullishPatternScore: Math.min(30, bullScore),
    bearishPatternScore: Math.min(30, bearScore),
    pressure,
    rejectionSignal,
    bodyRatio: Math.round(s1.bodyRatio * 100) / 100,
    upperWickRatio: Math.round(s1.upperRatio * 100) / 100,
    lowerWickRatio: Math.round(s1.lowerRatio * 100) / 100,
  };
}

export interface DynamicExitDecision {
  action: 'HOLD_POSITION' | 'PROTECT_PROFIT' | 'EXIT_NOW';
  nextStopLoss: number;
  reason: string;
  netUnrealizedInr: number;
}

/**
 * Dynamic Exit Engine: replaces fixed take-profit dependency.
 * Continuously evaluates live price, completed candle patterns, momentum (EMA9/21 + RSI),
 * and net profit after charges to decide whether to HOLD, PROTECT_PROFIT (trail SL), or EXIT_NOW.
 */
export function evaluateDynamicExit(params: {
  isLong: boolean;
  entryPrice: number;
  livePrice: number;
  currentStopLoss: number;
  candles: CandleBar[];
  isCrypto: boolean;
  qty: number;
  usdInrRate: number;
  openedAtMs: number;
  nowMs: number;
  timeframeMin?: number;
  chargeSegment?: ChargeSegment;
  takeProfit?: number;
  brainParams?: {
    beTriggerAtr?: number;
    beMinNetInr?: number;
    trailTriggerAtr?: number;
    trailAtrMult?: number;
  };
}): DynamicExitDecision {
  const { isLong, entryPrice, livePrice, currentStopLoss, candles, isCrypto, qty, usdInrRate, openedAtMs, nowMs, timeframeMin = 1, chargeSegment, takeProfit = 0, brainParams } = params;
  const mult = isCrypto ? usdInrRate : 1;
  const seg: ChargeSegment = chargeSegment ?? (isCrypto ? "CRYPTO_SPOT" : "NFO_OPTIONS");
  const entryTurnover = entryPrice * qty * mult;
  const exitTurnover = livePrice * qty * mult;
  const grossInr = (isLong ? livePrice - entryPrice : entryPrice - livePrice) * qty * mult;
  const estCharges = Math.round((calcCharges(seg, "BUY", entryTurnover).total + calcCharges(seg, "SELL", exitTurnover).total) * 100) / 100;
  const netUnrealizedInr = Math.round((grossInr - estCharges) * 100) / 100;

  // 1. Hard protective risk boundary (never widened)
  if ((isLong && livePrice <= currentStopLoss) || (!isLong && livePrice >= currentStopLoss)) {
    return {
      action: 'EXIT_NOW',
      nextStopLoss: currentStopLoss,
      reason: `Stop-Loss Triggered @ ${livePrice}`,
      netUnrealizedInr,
    };
  }

  // 1b. Enforceable profit target when configured
  if (takeProfit > 0 && ((isLong && livePrice >= takeProfit) || (!isLong && livePrice <= takeProfit))) {
    return {
      action: 'EXIT_NOW',
      nextStopLoss: currentStopLoss,
      reason: `Target Reached @ ${livePrice} (+₹${netUnrealizedInr.toFixed(0)})`,
      netUnrealizedInr,
    };
  }

  const closes = candles.map((c) => c.close);
  const n = candles.length;
  const atr = n >= 15
    ? calcRma(
        candles.map((c, i) =>
          i === 0 ? c.high - c.low : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close))
        ),
        14
      )[n - 1]
    : Math.max(livePrice * 0.001, 1);

  const ema9 = n >= 9 ? calcEma(closes, 9)[n - 1] : livePrice;
  const ema21 = n >= 21 ? calcEma(closes, 21)[n - 1] : livePrice;
  const rsi = n >= 15 ? calcRsiSeries(closes, 14)[n - 1] : 50;
  const pat = analyzeCandlestickPatterns(candles);

  const favMove = isLong ? livePrice - entryPrice : entryPrice - livePrice;
  const minBookInr = isCrypto ? 200 : 250;
  const chargeBufferPerUnit = (estCharges * 1.25) / Math.max(0.0001, qty * mult);
  let nextStopLoss = currentStopLoss;

  // 2. Active profit-taking: only exit early on hard multi-factor structural flip (avoid cutting winners on single-candle option wicks)
  if (netUnrealizedInr >= minBookInr) {
    const meaningfulProfit = favMove >= atr * 1.65;
    if (isLong) {
      const hardStructuralFlip = meaningfulProfit && pat.bearishPatternScore >= 20 && pat.bodyRatio >= 0.55 && ema9 < ema21 && rsi < 45;
      if (hardStructuralFlip) {
        const tag = pat.bearishPatterns[0] || pat.pressure;
        return {
          action: 'EXIT_NOW',
          nextStopLoss,
          reason: `Dynamic Exit (${tag}, +₹${netUnrealizedInr.toFixed(0)})`,
          netUnrealizedInr,
        };
      }
    } else {
      const hardStructuralFlip = meaningfulProfit && pat.bullishPatternScore >= 20 && pat.bodyRatio >= 0.55 && ema9 > ema21 && rsi > 55;
      if (hardStructuralFlip) {
        const tag = pat.bullishPatterns[0] || pat.pressure;
        return {
          action: 'EXIT_NOW',
          nextStopLoss,
          reason: `Dynamic Exit (${tag}, +₹${netUnrealizedInr.toFixed(0)})`,
          netUnrealizedInr,
        };
      }
    }
  }

  // 3. Charge-covered breakeven + profit-lock trailing SL (lets runners run, locks small repeatable gains)
  const beTriggerAtr = brainParams?.beTriggerAtr ?? (isCrypto ? 1.50 : 0.85);
  const beMinNet = brainParams?.beMinNetInr ?? (isCrypto ? 150 : 120);
  const trailTriggerAtr = brainParams?.trailTriggerAtr ?? (isCrypto ? 1.80 : 1.15);
  const trailAtrMult = brainParams?.trailAtrMult ?? (isCrypto ? 0.85 : 0.52);
  const slipBufferPerUnit = Math.max(entryPrice * 0.0003, 0.2);
  if (favMove >= atr * beTriggerAtr && netUnrealizedInr >= beMinNet) {
    if (isLong) {
      const be = entryPrice + chargeBufferPerUnit + slipBufferPerUnit;
      const trailDist = favMove >= atr * 2.0 ? atr * (trailAtrMult * 0.85) : atr * trailAtrMult;
      const trail = favMove >= atr * trailTriggerAtr || (takeProfit > entryPrice && (livePrice - entryPrice) >= (takeProfit - entryPrice) * 0.55)
        ? Math.max(be, livePrice - trailDist)
        : be;
      nextStopLoss = Math.max(nextStopLoss, Math.round(trail * 100) / 100);
    } else {
      const be = Math.max(0.5, entryPrice - chargeBufferPerUnit - slipBufferPerUnit);
      const trailDist = favMove >= atr * 2.0 ? atr * (trailAtrMult * 0.85) : atr * trailAtrMult;
      const trail = favMove >= atr * trailTriggerAtr || (takeProfit > 0 && takeProfit < entryPrice && (entryPrice - livePrice) >= (entryPrice - takeProfit) * 0.65)
        ? Math.min(be, livePrice + trailDist)
        : be;
      nextStopLoss = Math.min(nextStopLoss, Math.round(trail * 100) / 100);
    }
    if (nextStopLoss !== currentStopLoss) {
      return {
        action: 'PROTECT_PROFIT',
        nextStopLoss,
        reason: `Trailing SL updated to ${nextStopLoss} (+₹${netUnrealizedInr.toFixed(0)})`,
        netUnrealizedInr,
      };
    }
  }

  // 4. Timeframe-aware thesis invalidation exit (require sustained multi-factor break, never panic-exit on 1m option noise)
  const heldMin = (nowMs - openedAtMs) / 60_000;
  const minInvalidationMin = Math.max(8, timeframeMin * 3);
  if (heldMin >= minInvalidationMin && netUnrealizedInr < -100 && favMove <= -atr * 0.45) {
    const strongOppBody = pat.bodyRatio >= 0.60;
    const flippedAgainst = isLong
      ? ema9 < ema21 && rsi < 42 && (pat.pressure === 'STRONG_BEAR' || (pat.bearishPatternScore >= 20 && strongOppBody))
      : ema9 > ema21 && rsi > 58 && (pat.pressure === 'STRONG_BULL' || (pat.bullishPatternScore >= 20 && strongOppBody));
    if (flippedAgainst) {
      return {
        action: 'EXIT_NOW',
        nextStopLoss,
        reason: `Dynamic Exit: Thesis Invalidated (${pat.detectedPatterns[0] || pat.pressure})`,
        netUnrealizedInr,
      };
    }
  }

  // 5. Time-based momentum stall exit: free capital if trade stagnates after 10+ bars without progress
  const maxStallMin = Math.max(10, timeframeMin * 10);
  if (heldMin >= maxStallMin && netUnrealizedInr <= 50 && netUnrealizedInr >= -120) {
    const momWeak = isLong ? (ema9 < ema21 && rsi < 48) : (ema9 > ema21 && rsi > 52);
    if (momWeak) {
      return {
        action: 'EXIT_NOW',
        nextStopLoss,
        reason: `Dynamic Exit: Momentum Stall (${heldMin.toFixed(0)}m, net ₹${netUnrealizedInr.toFixed(0)})`,
        netUnrealizedInr,
      };
    }
  }

  return {
    action: 'HOLD_POSITION',
    nextStopLoss,
    reason: `Holding (${pat.pressure}, RSI ${rsi.toFixed(0)})`,
    netUnrealizedInr,
  };
}