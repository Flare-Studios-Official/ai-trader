# AI Trader Forensic Audit

**Branch:** `replay-rebuild` | **Date:** 2026-12-14

## 1. Active Architecture & Canonical Call Path
- **Live Paper Trading (`supabase/functions/trading-engine/index.ts`)**:
  - Fetches 1m + 5m candles -> calls `computeSmartScalpSignal` (`_shared/quantEngine.ts`) -> `evaluateEntryPolicy(..., selectRegimePolicy(...))` (`_shared/aiEntryPolicy.ts`) -> `selectRealOptionCandidate` (`_shared/paperBroker.ts`) -> `evaluateSmartScalpTrade` (`_shared/quantEngine.ts`) -> `openPaperPosition` / `closePaperPosition` (`_shared/paperBroker.ts`).
  - Open position management calls `evaluateDynamicExit` (`_shared/quantEngine.ts`).
- **PDMT Historical Replay (`supabase/functions/trader-api/replayHandler.ts`)**:
  - Fetches historical candles -> `runReplay` (`_shared/replayEngine.ts`) -> `computeSmartScalpSignal` + `evaluateEntryPolicy(..., selectRegimePolicy(...))` -> `evaluateDynamicExit`.

## 2. Verified Defects Found & Fixed
1. **Indian Risk-Sizing Defect (`quantEngine.ts`)**: `evaluateSmartScalpTrade` had `Math.max(1500, totalEq * (riskPct / 100))`, forcing ₹1,500 (5% of ₹30,000) minimum risk per trade instead of respecting 1% (₹300). **Fixed**: `maxRiskInr = Math.max(50, totalEq * (riskPct / 100))` and rejects 1-lot trades that exceed `maxRiskInr * 1.15`.
2. **Profit-Target Mismatch (`quantEngine.ts`, `trading-engine/index.ts`)**: `take_profit` was stored at entry but ignored by `evaluateDynamicExit`. **Fixed**: Added enforceable `takeProfit` check in `evaluateDynamicExit` and passed `pos.take_profit` from `trading-engine/index.ts`.
3. **Expiry Metadata Mismatch (`paperBroker.ts`)**: `selectRealOptionCandidate` assigned `row.expiry` (raw `DDMMMYYYY`) to `expiryDate` instead of `row.expiry_date` (ISO `YYYY-MM-DD`). **Fixed**: `String(row.expiry_date || row.expiry)`.
4. **Bitcoin Fee Mismatch (`replayCharges.ts`)**: `CRYPTO_SPOT` used `0.001` (0.1%/side) instead of fixed ₹40 round-trip. **Fixed**: `brokerageFlatInr: 20` per side (`₹20` entry + `₹20` exit = `₹40` round-trip).
5. **Opening-ATM Preflight Bug (`replayHandler.ts`)**: `runIndexOptionReplay` refused the entire replay if either `probeCE` or `probePE` failed at bar 0. **Fixed**: Only refuses with `422 REAL_OPTION_DATA_UNAVAILABLE` if **both** `probeCE` and `probePE` fail.

## 3. Root Causes of 19-Session `SPOT/INDEX-ONLY` Losses
- Across 19 sessions (`2026-11-16` to `2026-12-11`), 42 trades (`20 BUY` / `22 SELL`) produced 2.4% WR and `-₹3,069.82` net P&L.
- **Cause**: On ₹30,000 capital (`₹300` risk/trade), `NSE_EQUITY_INTRADAY` flat brokerage (`~₹31`/round-trip) + `0.15%` spread/slippage consumes ~15–20% of the risk budget per trade, while `STRONG_BULL`/`STRONG_BEAR` entries fire after initial impulse extension.
