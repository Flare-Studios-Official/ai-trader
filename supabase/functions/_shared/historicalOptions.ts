// Historical option data layer.
//
// Rules this module enforces:
//  - Never estimates, interpolates, or invents option prices. Every candle returned is a candle
//    Angel One returned for that exact option token on that exact date.
//  - Never falls back silently. Every failure returns { ok: false, code, reason } and the caller
//    must refuse the replay (or skip the affected signal) and say why.
//  - Contract resolution uses instrument_master as-of the trade date. NOTE: instrument_master holds
//    the scrip master as synced (current listings). Angel One's SmartAPI forum states historical data
//    is not provided for expired F&O contracts; a later moderator reply mentions some option history
//    for BANKNIFTY. Whether a given expired contract is retrievable is UNVERIFIED here and is reported
//    per replay, not assumed.
//
// Required env: ANGEL_CLIENT_PUBLIC_IP (the public IP registered with your Angel One API key).

import { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { CandleBar, getAngelJwtToken } from "./angelOne.ts";

const ANGEL_BASE = "https://apiconnect.angelone.in";

export const OPTION_INTERVALS: Record<string, { api: string; seconds: number }> = {
  "1m": { api: "ONE_MINUTE", seconds: 60 },
  "3m": { api: "THREE_MINUTE", seconds: 180 },
  "5m": { api: "FIVE_MINUTE", seconds: 300 },
  "15m": { api: "FIFTEEN_MINUTE", seconds: 900 },
};

export const IST_OFFSET_SEC = 19800;

export function sessionBoundsSec(dateYmd: string): { startSec: number; endSec: number } {
  return {
    startSec: Math.floor(Date.parse(`${dateYmd}T09:15:00+05:30`) / 1000),
    endSec: Math.floor(Date.parse(`${dateYmd}T15:30:00+05:30`) / 1000),
  };
}

export interface OptionContract {
  symbol: string;
  token: string;
  exchange: string;
  expiry: string;
  expiryDate: string;
  lotSize: number;
  strike: number;
  optionType: "CE" | "PE";
}

export type ContractLookup =
  | { ok: true; contract: OptionContract }
  | { ok: false; code: string; reason: string };

export type HistoryResult =
  | { ok: true; candles: CandleBar[]; droppedDuplicates: number; rawRows: number }
  | { ok: false; code: string; reason: string };

export interface SeriesQuality {
  expectedBars: number;
  actualBars: number;
  coverage: number;
  invalidOhlcBars: number;
  nonPositiveBars: number;
  zeroVolumeBars: number;
  maxGapBars: number;
  droppedDuplicates: number;
  passed: boolean;
  failures: string[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Earliest contract (expiry on/after trade date) for an exact strike and option type. */
export async function resolveOptionContract(
  supabase: SupabaseClient,
  underlying: string,
  optionExch: string,
  optionType: "CE" | "PE",
  strike: number,
  tradeDateYmd: string
): Promise<ContractLookup> {
  const { data, error } = await supabase
    .from("instrument_master")
    .select("symbol, token, exch_seg, expiry, expiry_date, lotsize, strike, option_type")
    .eq("name", underlying)
    .eq("exch_seg", optionExch)
    .eq("instrumenttype", "OPTIDX")
    .eq("option_type", optionType)
    .gte("strike", strike - 0.5)
    .lte("strike", strike + 0.5)
    .gte("expiry_date", tradeDateYmd)
    .order("expiry_date", { ascending: true })
    .limit(1);

  if (error) return { ok: false, code: "SCRIPMASTER_QUERY_FAILED", reason: error.message };
  const row = data?.[0];
  if (!row) {
    return {
      ok: false,
      code: "CONTRACT_NOT_IN_SCRIPMASTER",
      reason:
        `No ${optionType} ${underlying} ${strike} contract with expiry on/after ${tradeDateYmd} in instrument_master. ` +
        `The scrip master holds current listings; contracts that expired before the sync may be absent.`,
    };
  }
  return {
    ok: true,
    contract: {
      symbol: String(row.symbol),
      token: String(row.token),
      exchange: String(row.exch_seg),
      expiry: String(row.expiry),
      expiryDate: String(row.expiry_date),
      lotSize: Number(row.lotsize || 0),
      strike: Number(row.strike),
      optionType,
    },
  };
}

/** Real option candles for one contract, for one IST session. No synthetic data. */
export async function fetchOptionCandles(
  supabase: SupabaseClient,
  exchange: string,
  token: string,
  dateYmd: string,
  timeframe: string
): Promise<HistoryResult> {
  const spec = OPTION_INTERVALS[timeframe];
  if (!spec) return { ok: false, code: "UNSUPPORTED_TIMEFRAME", reason: `Timeframe ${timeframe} not supported for option replay` };

  const publicIp = Deno.env.get("ANGEL_CLIENT_PUBLIC_IP");
  if (!publicIp) {
    return { ok: false, code: "MISSING_CONFIG", reason: "ANGEL_CLIENT_PUBLIC_IP is not set; Angel One historical requests need it." };
  }

  const { startSec, endSec } = sessionBoundsSec(dateYmd);
  const requestBody = JSON.stringify({
    exchange,
    symboltoken: token,
    interval: spec.api,
    fromdate: `${dateYmd} 09:15`,
    todate: `${dateYmd} 15:30`,
  });

  let auth = await getAngelJwtToken(supabase, false);
  if (!auth.ok) return { ok: false, code: "ANGEL_AUTH_FAILED", reason: auth.error };

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-UserType": "USER",
        "X-SourceID": "WEB",
        "X-ClientLocalIP": "127.0.0.1",
        "X-ClientPublicIP": publicIp,
        "X-MACAddress": "fe80::1",
        "X-PrivateKey": auth.apiKey,
        Authorization: `Bearer ${auth.jwt}`,
      };
      const res = await fetch(`${ANGEL_BASE}/rest/secure/angelbroking/historical/v1/getCandleData`, {
        method: "POST",
        headers,
        body: requestBody,
      });
      const raw = await res.text();

      if (res.status === 403 || raw.includes("exceeding access rate")) {
        if (attempt < 2) {
          await sleep(1100);
          continue;
        }
        return { ok: false, code: "RATE_LIMITED", reason: "Angel One historical rate limit reached" };
      }
      if (res.status === 401 && attempt === 0) {
        auth = await getAngelJwtToken(supabase, true);
        if (!auth.ok) return { ok: false, code: "ANGEL_AUTH_FAILED", reason: auth.error };
        continue;
      }

      let json: any;
      try {
        json = JSON.parse(raw);
      } catch {
        return { ok: false, code: "BAD_RESPONSE", reason: `Non-JSON response (HTTP ${res.status})` };
      }
      if (!json?.status) {
        return { ok: false, code: "NO_HISTORY", reason: String(json?.message || `HTTP ${res.status}`) };
      }

      const rows = (json.data || []) as Array<[string, number, number, number, number, number]>;
      const byTime = new Map<number, CandleBar>();
      let droppedDuplicates = 0;
      for (const row of rows) {
        const ms = Date.parse(row[0]);
        if (!Number.isFinite(ms)) continue;
        const sec = Math.floor(ms / 1000);
        if (sec < startSec || sec >= endSec) continue;
        if (byTime.has(sec)) droppedDuplicates++;
        byTime.set(sec, {
          time: sec,
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5] || 0),
        });
      }
      const candles = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
      if (candles.length === 0) {
        return { ok: false, code: "NO_SESSION_CANDLES", reason: `Angel One returned no candles inside the ${dateYmd} session` };
      }
      return { ok: true, candles, droppedDuplicates, rawRows: rows.length };
    } catch (e) {
      if (attempt === 2) return { ok: false, code: "NETWORK_ERROR", reason: String(e) };
      await sleep(700);
    }
  }
  return { ok: false, code: "RETRIES_EXHAUSTED", reason: "Historical option fetch retries exhausted" };
}

/** Quality checks on a candle series. A series that fails is never used for trading decisions. */
export function assessSeries(
  candles: CandleBar[],
  startSec: number,
  endSec: number,
  intervalSec: number,
  droppedDuplicates = 0,
  minCoverage = 0.9
): SeriesQuality {
  const expectedBars = Math.max(1, Math.floor((endSec - startSec) / intervalSec));
  const inSession = candles.filter((c) => c.time >= startSec && c.time < endSec);
  let invalidOhlcBars = 0;
  let nonPositiveBars = 0;
  let zeroVolumeBars = 0;
  let maxGapBars = 0;
  for (let i = 0; i < inSession.length; i++) {
    const c = inSession[i];
    if (c.open <= 0 || c.high <= 0 || c.low <= 0 || c.close <= 0) nonPositiveBars++;
    if (c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close) || c.high < c.low) invalidOhlcBars++;
    if (!(c.volume > 0)) zeroVolumeBars++;
    if (i > 0) {
      const gap = Math.round((c.time - inSession[i - 1].time) / intervalSec) - 1;
      if (gap > maxGapBars) maxGapBars = gap;
    }
  }
  const coverage = inSession.length / expectedBars;
  const failures: string[] = [];
  if (inSession.length === 0) failures.push("EMPTY");
  if (coverage < minCoverage) failures.push(`COVERAGE_${(coverage * 100).toFixed(1)}PCT_BELOW_${Math.round(minCoverage * 100)}PCT`);
  if (invalidOhlcBars > 0) failures.push(`INVALID_OHLC_BARS_${invalidOhlcBars}`);
  if (nonPositiveBars > 0) failures.push(`NON_POSITIVE_PRICES_${nonPositiveBars}`);
  return {
    expectedBars,
    actualBars: inSession.length,
    coverage: Math.round(coverage * 1000) / 1000,
    invalidOhlcBars,
    nonPositiveBars,
    zeroVolumeBars,
    maxGapBars,
    droppedDuplicates,
    passed: failures.length === 0,
    failures,
  };
}

/**
 * Provider interface. A future paid or alternative vendor must implement this and return real
 * vendor data only. Nothing in this repo currently enables a paid provider.
 */
export interface OptionHistoryProvider {
  readonly name: string;
  readonly isRealMarketData: true;
  resolveContract(
    supabase: SupabaseClient,
    underlying: string,
    optionExch: string,
    optionType: "CE" | "PE",
    strike: number,
    tradeDateYmd: string
  ): Promise<ContractLookup>;
  fetchCandles(
    supabase: SupabaseClient,
    contract: OptionContract,
    dateYmd: string,
    timeframe: string
  ): Promise<HistoryResult>;
}

export const ANGEL_ONE_OPTION_PROVIDER: OptionHistoryProvider = {
  name: "Angel One SmartAPI historical getCandleData (NFO option token, intraday)",
  isRealMarketData: true,
  resolveContract: (supabase, underlying, optionExch, optionType, strike, tradeDateYmd) =>
    resolveOptionContract(supabase, underlying, optionExch, optionType, strike, tradeDateYmd),
  fetchCandles: (supabase, contract, dateYmd, timeframe) =>
    fetchOptionCandles(supabase, contract.exchange, contract.token, dateYmd, timeframe),
};