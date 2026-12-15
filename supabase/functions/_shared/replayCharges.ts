// Transaction-charge model, segment-aware.
//
// IMPORTANT: every rate below is an ASSUMPTION written from public schedules as understood at
// implementation time. They are NOT authoritative and were not fetched from a live source in this
// build. Verify them against your broker's and the exchanges' current published schedules before
// relying on net P&L. Change them here in one place; every replay reads from this table.

export type ChargeSegment = "NFO_OPTIONS" | "NSE_EQUITY_INTRADAY" | "CRYPTO_SPOT";
export type ChargeSide = "BUY" | "SELL";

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
  brokerageFlatInr: number; // per order
  brokeragePctCap: number; // 0 => flat only; otherwise min(flat, pct * turnover)
  sttSellPct: number; // securities transaction tax, sell side only
  exchangePct: number;
  sebiPct: number;
  stampBuyPct: number; // stamp duty, buy side only
  gstPct: number; // applied to brokerage + exchange + SEBI
  cryptoPctPerSide: number; // crypto only: all-in fee per side on notional
}

export const CHARGE_RATES: Record<ChargeSegment, SegmentRates> = {
  NFO_OPTIONS: {
    brokerageFlatInr: 20,
    brokeragePctCap: 0,
    sttSellPct: 0.001,
    exchangePct: 0.000503,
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
    brokerageFlatInr: 20, // fixed ₹20 entry + ₹20 exit = ₹40 round-trip
    brokeragePctCap: 0,
    sttSellPct: 0,
    exchangePct: 0,
    sebiPct: 0,
    stampBuyPct: 0,
    gstPct: 0,
    cryptoPctPerSide: 0,
  },
};

const r2 = (v: number) => Math.round(v * 100) / 100;

export function calcCharges(
  segment: ChargeSegment,
  side: ChargeSide,
  turnoverInr: number,
  rates: Record<ChargeSegment, SegmentRates> = CHARGE_RATES
): ChargeBreakdown {
  const t = Math.max(0, Number(turnoverInr) || 0);
  const r = rates[segment];
  if (segment === "CRYPTO_SPOT") {
    const total = r2(r.brokerageFlatInr);
    return { total, brokerage: total, stt: 0, exchange: 0, sebi: 0, stamp: 0, gst: 0 };
  }
  const brokerage = r.brokeragePctCap > 0 ? Math.min(r.brokerageFlatInr, t * r.brokeragePctCap) : r.brokerageFlatInr;
  const stt = side === "SELL" ? t * r.sttSellPct : 0;
  const exchange = t * r.exchangePct;
  const sebi = t * r.sebiPct;
  const stamp = side === "BUY" ? t * r.stampBuyPct : 0;
  const gst = (brokerage + exchange + sebi) * r.gstPct;
  const parts = {
    brokerage: r2(brokerage),
    stt: r2(stt),
    exchange: r2(exchange),
    sebi: r2(sebi),
    stamp: r2(stamp),
    gst: r2(gst),
  };
  const total = r2(parts.brokerage + parts.stt + parts.exchange + parts.sebi + parts.stamp + parts.gst);
  return { total, ...parts };
}
