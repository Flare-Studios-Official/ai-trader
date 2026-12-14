# Indian Options Research & Engineering Notes

**Date:** 2026-12-14

## 1. Angel One SmartAPI Data Limitations (Verified)
- `fetchOptionCandles` (`_shared/historicalOptions.ts`) requires `ANGEL_CLIENT_PUBLIC_IP` in Supabase Edge Function secrets; without it, all 4 indices return `422 REAL_OPTION_DATA_UNAVAILABLE` (`MISSING_CONFIG`).
- Angel One SmartAPI `getCandleData` does not reliably serve historical candles for expired F&O contracts (expired tokens are purged from `OpenAPIScripMaster.json`).
- **Policy**: Never synthesize option premiums, OI, volume, or spreads. Unavailable historical option sessions remain marked **BLOCKED**.

## 2. Open-Source Engineering References
- **Freqtrade**: Look-ahead bias prevention (closed-bar evaluation), `StoplossGuard` cooldowns after losses, fee-aware exit checks.
- **QuantConnect LEAN**: Risk-based position sizing (`risk_per_trade_pct` cap), realistic spread/slippage fill modelling, buying-power checks.
- **Backtrader / VectorBT**: Next-bar open fills, chronological mark-to-market drawdown, and segment-aware commission schedules.
