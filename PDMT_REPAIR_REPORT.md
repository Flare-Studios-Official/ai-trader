# PDMT Repair Report

**Date:** 2026-12-14

## 1. Fixes Implemented
- **Expiry Metadata (`_shared/paperBroker.ts`)**: Fixed `expiryDate` to use normalized ISO `row.expiry_date` instead of raw `row.expiry`.
- **Opening-ATM Preflight (`trader-api/replayHandler.ts`)**: Relaxed `runIndexOptionReplay` so it only refuses with `422 REAL_OPTION_DATA_UNAVAILABLE` when **both** ATM CE and ATM PE probes fail, rather than blocking the entire replay if one side is unavailable.
- **Index vs Option Separation**: `NIFTY`, `BANKNIFTY`, `SENSEX`, and `BANKEX` remain selectable as underlying indices; option contract availability is checked per date.

## 2. Current Data Availability
- **Index Candles (`/historical-candles`)**: **AVAILABLE** for `NIFTY`, `BANKNIFTY`, `SENSEX`, `BANKEX` via Angel One SmartAPI Historical.
- **Historical Options (`/replay/run`)**: **BLOCKED** (`422 REAL_OPTION_DATA_UNAVAILABLE`: `ANGEL_CLIENT_PUBLIC_IP` secret not set in Supabase `opmkursqgkqvqvlwtzin`).
