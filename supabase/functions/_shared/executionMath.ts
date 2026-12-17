// Pure execution and position-direction helpers (shared by paperBroker.ts and Node unit tests).

export function isLongContractPosition(posSide: string): boolean {
  const s = String(posSide || "").toUpperCase();
  return s === "BUY" || s === "BUY_CE" || s === "BUY_PE";
}

/**
 * V12 Bug A fix: Map a position side to its underlying directional bias ("BUY" = bullish, "SELL" = bearish).
 * BUY_CE & SELL_PE & BUY -> "BUY" (bullish); BUY_PE & SELL_CE & SELL -> "SELL" (bearish).
 */
export function resolveDirectionalSide(posSide: string): "BUY" | "SELL" {
  const s = String(posSide || "").toUpperCase();
  if (s === "BUY_PE" || s === "SELL_CE" || s === "SELL") return "SELL";
  return "BUY";
}

/**
 * V12 Bug E fix: Realistic paper fill price crossing bid/ask spread + configurable slippage.
 * Buying crosses the ask (+ slippage); selling crosses the bid (- slippage).
 */
export function computeRealisticFillPrice(params: {
  side: "BUY" | "SELL";
  ltp: number;
  bestBid?: number;
  bestAsk?: number;
  spreadPct?: number;
  slippagePct?: number;
}): number {
  const { side, ltp, bestBid = 0, bestAsk = 0, spreadPct = 0.002, slippagePct = 0.0005 } = params;
  if (!Number.isFinite(ltp) || ltp <= 0) return 0;
  const halfSpread = Math.max(0.0001, Math.min(0.05, spreadPct)) / 2;
  let basePx = ltp;
  if (side === "BUY") {
    basePx = bestAsk > 0 && bestAsk >= ltp * 0.9 ? bestAsk : ltp * (1 + halfSpread);
    return Math.round(basePx * (1 + Math.max(0, slippagePct)) * 100) / 100;
  }
  basePx = bestBid > 0 && bestBid <= ltp * 1.1 ? bestBid : ltp * (1 - halfSpread);
  return Math.max(0.05, Math.round(basePx * (1 - Math.max(0, slippagePct)) * 100) / 100);
}
