// V10 Integer-Paise Accounting & Date-Effective Fee Engine.
// Single source of truth for both Replay and Live Paper Trading.
// All monetary calculations use integer paise (1 INR = 100 paise) to prevent float drift.

export type ChargeSegment = "NFO_OPTIONS" | "BFO_OPTIONS" | "NSE_EQUITY_INTRADAY" | "CRYPTO_SPOT";
export type ChargeSide = "BUY" | "SELL";

export interface FeeSchedule {
  effectiveFrom: string; // YYYY-MM-DD
  source: string;
  brokerageFlatPaise: number;
  brokeragePctBps: number; // 0 => flat only; else min(flat, turnover * bps / 10000)
  sttSellRate: number;
  exchangeRate: number;
  sebiRate: number;
  stampBuyRate: number;
  gstRate: number;
}

export interface ChargeBreakdown {
  total: number;
  brokerage: number;
  stt: number;
  exchange: number;
  sebi: number;
  stamp: number;
  gst: number;
  scheduleEffectiveFrom: string;
}

export const toPaise = (inr: number): number => Math.round((Number.isFinite(inr) ? inr : 0) * 100);
export const fromPaise = (paise: number): number => Math.round(paise) / 100;

const SCHEDULES: Record<ChargeSegment, FeeSchedule[]> = {
  NFO_OPTIONS: [
    {
      effectiveFrom: "2026-04-01",
      source: "Union Budget 2026 STT (0.15% option sell) + NSE F&O schedule",
      brokerageFlatPaise: 2000,
      brokeragePctBps: 0,
      sttSellRate: 0.0015,
      exchangeRate: 0.0003503,
      sebiRate: 0.000001,
      stampBuyRate: 0.00003,
      gstRate: 0.18,
    },
    {
      effectiveFrom: "2024-10-01",
      source: "SEBI/NSE F&O schedule (0.10% option sell STT)",
      brokerageFlatPaise: 2000,
      brokeragePctBps: 0,
      sttSellRate: 0.001,
      exchangeRate: 0.000503,
      sebiRate: 0.000001,
      stampBuyRate: 0.00003,
      gstRate: 0.18,
    },
  ],
  BFO_OPTIONS: [
    {
      effectiveFrom: "2026-04-01",
      source: "Union Budget 2026 STT (0.15% option sell) + BSE F&O schedule",
      brokerageFlatPaise: 2000,
      brokeragePctBps: 0,
      sttSellRate: 0.0015,
      exchangeRate: 0.000325,
      sebiRate: 0.000001,
      stampBuyRate: 0.00003,
      gstRate: 0.18,
    },
    {
      effectiveFrom: "2024-10-01",
      source: "BSE F&O schedule (0.10% option sell STT)",
      brokerageFlatPaise: 2000,
      brokeragePctBps: 0,
      sttSellRate: 0.001,
      exchangeRate: 0.000325,
      sebiRate: 0.000001,
      stampBuyRate: 0.00003,
      gstRate: 0.18,
    },
  ],
  NSE_EQUITY_INTRADAY: [
    {
      effectiveFrom: "2024-10-01",
      source: "NSE Intraday Equity schedule",
      brokerageFlatPaise: 2000,
      brokeragePctBps: 3, // 0.03%
      sttSellRate: 0.00025,
      exchangeRate: 0.0000297,
      sebiRate: 0.000001,
      stampBuyRate: 0.00003,
      gstRate: 0.18,
    },
  ],
  CRYPTO_SPOT: [
    {
      effectiveFrom: "2024-01-01",
      source: "Fixed ₹20/side (₹40 round-trip) paper spot fee",
      brokerageFlatPaise: 2000,
      brokeragePctBps: 0,
      sttSellRate: 0,
      exchangeRate: 0,
      sebiRate: 0,
      stampBuyRate: 0,
      gstRate: 0,
    },
  ],
};

export function resolveFeeSchedule(segment: ChargeSegment, asOfYmd = "2026-12-16"): FeeSchedule {
  const list = SCHEDULES[segment] ?? SCHEDULES.NFO_OPTIONS;
  for (const s of list) {
    if (asOfYmd >= s.effectiveFrom) return s;
  }
  return list[list.length - 1];
}

export function calcChargesPaise(
  segment: ChargeSegment,
  side: ChargeSide,
  turnoverInr: number,
  asOfYmd = "2026-12-16"
): ChargeBreakdown {
  const sched = resolveFeeSchedule(segment, asOfYmd);
  const tPaise = Math.max(0, toPaise(turnoverInr));
  if (segment === "CRYPTO_SPOT") {
    return {
      total: fromPaise(sched.brokerageFlatPaise),
      brokerage: fromPaise(sched.brokerageFlatPaise),
      stt: 0,
      exchange: 0,
      sebi: 0,
      stamp: 0,
      gst: 0,
      scheduleEffectiveFrom: sched.effectiveFrom,
    };
  }
  const brokerageP = sched.brokeragePctBps > 0
    ? Math.min(sched.brokerageFlatPaise, Math.round((tPaise * sched.brokeragePctBps) / 10000))
    : sched.brokerageFlatPaise;
  const sttP = side === "SELL" ? Math.round(tPaise * sched.sttSellRate) : 0;
  const exchangeP = Math.round(tPaise * sched.exchangeRate);
  const sebiP = Math.round(tPaise * sched.sebiRate);
  const stampP = side === "BUY" ? Math.round(tPaise * sched.stampBuyRate) : 0;
  const gstP = Math.round((brokerageP + exchangeP + sebiP) * sched.gstRate);
  const totalP = brokerageP + sttP + exchangeP + sebiP + stampP + gstP;
  return {
    total: fromPaise(totalP),
    brokerage: fromPaise(brokerageP),
    stt: fromPaise(sttP),
    exchange: fromPaise(exchangeP),
    sebi: fromPaise(sebiP),
    stamp: fromPaise(stampP),
    gst: fromPaise(gstP),
    scheduleEffectiveFrom: sched.effectiveFrom,
  };
}

export interface TradeAuditInput {
  entryPx: number;
  exitPx: number;
  qty: number;
  posDir: "LONG" | "SHORT";
  fxMult: number;
  entryCharges: number;
  exitCharges: number;
  reportedGrossInr: number;
  reportedNetInr: number;
}

export function verifyTradeAccounting(t: TradeAuditInput): {
  ok: boolean;
  expectedGrossInr: number;
  expectedNetInr: number;
  discrepancyInr: number;
} {
  const sg = t.posDir === "LONG" ? 1 : -1;
  const grossP = Math.round((t.exitPx - t.entryPx) * sg * t.qty * t.fxMult * 100);
  const netP = grossP - toPaise(t.entryCharges) - toPaise(t.exitCharges);
  const expectedGrossInr = fromPaise(grossP);
  const expectedNetInr = fromPaise(netP);
  const discrepancyInr = fromPaise(Math.abs(netP - toPaise(t.reportedNetInr)));
  return {
    ok: discrepancyInr <= 0.02 && Math.abs(expectedGrossInr - t.reportedGrossInr) <= 0.02,
    expectedGrossInr,
    expectedNetInr,
    discrepancyInr,
  };
}

export function verifyLedgerInvariant(args: {
  openingBalanceInr: number;
  closingBalanceInr: number;
  realizedNetPnlInr: number;
  depositsInr?: number;
  withdrawalsInr?: number;
}): { ok: boolean; expectedClosingInr: number; diffInr: number } {
  const expectedP =
    toPaise(args.openingBalanceInr) +
    toPaise(args.realizedNetPnlInr) +
    toPaise(args.depositsInr ?? 0) -
    toPaise(args.withdrawalsInr ?? 0);
  const actualP = toPaise(args.closingBalanceInr);
  const diffInr = fromPaise(Math.abs(expectedP - actualP));
  return {
    ok: diffInr <= 0.05,
    expectedClosingInr: fromPaise(expectedP),
    diffInr,
  };
}
