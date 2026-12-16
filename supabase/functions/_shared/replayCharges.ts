// Transaction-charge model, segment-aware — backed by V10 integer-paise accountingEngine.ts.
import { calcChargesPaise, type ChargeSegment as AccSegment, type ChargeSide } from "./accountingEngine.ts";

export type ChargeSegment = AccSegment;
export type { ChargeSide };

export interface ChargeBreakdown {
  total: number;
  brokerage: number;
  stt: number;
  exchange: number;
  sebi: number;
  stamp: number;
  gst: number;
}

interface SegmentRates {
  brokerageFlatInr: number;
  brokeragePctCap: number;
  sttSellPct: number;
  exchangePct: number;
  sebiPct: number;
  stampBuyPct: number;
  gstPct: number;
  cryptoPctPerSide: number;
}

export const CHARGE_RATES: Record<ChargeSegment, SegmentRates> = {
  NFO_OPTIONS: {
    brokerageFlatInr: 20,
    brokeragePctCap: 0,
    sttSellPct: 0.0015,
    exchangePct: 0.0003503,
    sebiPct: 0.000001,
    stampBuyPct: 0.00003,
    gstPct: 0.18,
    cryptoPctPerSide: 0,
  },
  BFO_OPTIONS: {
    brokerageFlatInr: 20,
    brokeragePctCap: 0,
    sttSellPct: 0.0015,
    exchangePct: 0.000325,
    sebiPct: 0.000001,
    stampBuyPct: 0.00003,
    gstPct: 0.18,
    cryptoPctPerSide: 0,
  },
  NSE_EQUITY_INTRADAY: {
    brokerageFlatInr: 20,
    brokeragePctCap: 0.0003,
    sttSellPct: 0.00025,
    exchangePct: 0.0000297,
    sebiPct: 0.000001,
    stampBuyPct: 0.00003,
    gstPct: 0.18,
    cryptoPctPerSide: 0,
  },
  CRYPTO_SPOT: {
    brokerageFlatInr: 20,
    brokeragePctCap: 0,
    sttSellPct: 0,
    exchangePct: 0,
    sebiPct: 0,
    stampBuyPct: 0,
    gstPct: 0,
    cryptoPctPerSide: 0,
  },
};

export function calcCharges(
  segment: ChargeSegment,
  side: ChargeSide,
  turnoverInr: number,
  asOfYmd = "2026-12-16"
): ChargeBreakdown {
  const c = calcChargesPaise(segment, side, turnoverInr, asOfYmd);
  return {
    total: c.total,
    brokerage: c.brokerage,
    stt: c.stt,
    exchange: c.exchange,
    sebi: c.sebi,
    stamp: c.stamp,
    gst: c.gst,
  };
}
