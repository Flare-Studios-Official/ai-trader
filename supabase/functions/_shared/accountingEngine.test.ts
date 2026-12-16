// Tests for V10 integer-paise accountingEngine.ts and date-effective fee schedules.
import { test } from "node:test";
import {
  calcChargesPaise,
  fromPaise,
  toPaise,
  verifyLedgerInvariant,
  verifyTradeAccounting,
} from "./accountingEngine.ts";

function assertEquals<T>(actual: T, expected: T, msg = "") {
  if (actual !== expected) throw new Error(`assertEquals ${msg}: expected ${String(expected)}, got ${String(actual)}`);
}
function assert(cond: boolean, msg = "") {
  if (!cond) throw new Error(`assert failed ${msg}`);
}

test("integer paise avoids floating point drift", () => {
  assertEquals(toPaise(0.1 + 0.2), 30);
  assertEquals(fromPaise(30), 0.3);
});

test("date-effective STT uses 0.10% before 2026-04-01 and 0.15% from 2026-04-01", () => {
  const pre = calcChargesPaise("NFO_OPTIONS", "SELL", 10000, "2026-03-31");
  const post = calcChargesPaise("NFO_OPTIONS", "SELL", 10000, "2026-04-01");
  assertEquals(pre.stt, 10); // 0.10% of 10,000
  assertEquals(post.stt, 15); // 0.15% of 10,000
  assert(post.total > pre.total);
});

test("BFO_OPTIONS and NFO_OPTIONS apply distinct exchange rates", () => {
  const nfo = calcChargesPaise("NFO_OPTIONS", "BUY", 100000, "2026-12-15");
  const bfo = calcChargesPaise("BFO_OPTIONS", "BUY", 100000, "2026-12-15");
  assert(nfo.exchange !== bfo.exchange);
  assertEquals(nfo.stt, 0);
  assertEquals(bfo.stt, 0);
});

test("verifyTradeAccounting and verifyLedgerInvariant catch discrepancies", () => {
  const okTrade = verifyTradeAccounting({
    entryPx: 100,
    exitPx: 108,
    qty: 65,
    posDir: "LONG",
    fxMult: 1,
    entryCharges: 26,
    exitCharges: 37,
    reportedGrossInr: 520,
    reportedNetInr: 457,
  });
  assert(okTrade.ok);

  const badTrade = verifyTradeAccounting({
    entryPx: 100,
    exitPx: 108,
    qty: 65,
    posDir: "LONG",
    fxMult: 1,
    entryCharges: 26,
    exitCharges: 37,
    reportedGrossInr: 520,
    reportedNetInr: 500, // wrong!
  });
  assert(!badTrade.ok);

  const ledger = verifyLedgerInvariant({
    openingBalanceInr: 30000,
    closingBalanceInr: 30457,
    realizedNetPnlInr: 457,
  });
  assert(ledger.ok);
});
