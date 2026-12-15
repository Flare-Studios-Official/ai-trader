# New Quant Brain Design

**Strategy Version:** `v7_candle_master`  
**Shared Modules:** `_shared/quantEngine.ts`, `_shared/aiEntryPolicy.ts`, `_shared/replayCharges.ts`

## 1. Canonical Pipeline
`Market Data -> Data Validation -> Regime Detection (9-class) -> Directional Bias (BUY/SELL/WAIT) -> Entry Policy (selectRegimePolicy) -> Risk Sizing -> Execution -> Dynamic Exit (SL + TP + Chandelier Trail + Thesis Invalidation)`

## 2. Key Design Rules
- **Regime Gating**: `SIDEWAYS`, `UNCERTAIN`, `WEAK_BULL`, `WEAK_BEAR`, and `LOW_VOLATILITY` are blocked in `evaluateEntryPolicy`.
- **Risk Sizing**: Strict `risk_per_trade_pct` of equity (`1%` = `₹300` on `₹30,000`), no silent `₹1,500` floor, no forced 1-lot entries when 1-lot risk exceeds budget.
- **Exit Policy**: Hard protective SL, enforceable `takeProfit`, cost-covered breakeven (`1.05x` ATR Indian / `1.15x` ATR crypto), Chandelier trailing SL, and timeframe-aware thesis invalidation.
- **Charges**: `NFO_OPTIONS` (`₹20`/order + STT/exchange/SEBI/stamp/GST), `NSE_EQUITY_INTRADAY`, and `CRYPTO_SPOT` (fixed `₹20` entry + `₹20` exit = `₹40` round-trip).
