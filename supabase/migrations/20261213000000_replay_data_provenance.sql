-- Additive only. Applied to Supabase project opmkursqgkqvqvlwtzin (ai-trader) on 2026-12-13.
-- Adds provenance columns so replay results state their data source, contract, expiry and quality.
ALTER TABLE public.replay_sessions ADD COLUMN IF NOT EXISTS replay_mode text NOT NULL DEFAULT 'LEGACY_UNVERIFIED';
ALTER TABLE public.replay_sessions ADD COLUMN IF NOT EXISTS engine_version text;
ALTER TABLE public.replay_sessions ADD COLUMN IF NOT EXISTS data_source text;
ALTER TABLE public.replay_sessions ADD COLUMN IF NOT EXISTS contract_symbol text;
ALTER TABLE public.replay_sessions ADD COLUMN IF NOT EXISTS contract_token text;
ALTER TABLE public.replay_sessions ADD COLUMN IF NOT EXISTS contract_expiry text;
ALTER TABLE public.replay_sessions ADD COLUMN IF NOT EXISTS data_quality jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.replay_sessions ADD COLUMN IF NOT EXISTS assumptions jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Index-option replays before this change used estimated premiums (close * 0.006, delta 0.5).
UPDATE public.replay_sessions
SET replay_mode = 'SYNTHETIC_LEGACY'
WHERE replay_mode = 'LEGACY_UNVERIFIED'
  AND symbol IN ('NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX','BANKEX');

CREATE INDEX IF NOT EXISTS replay_sessions_mode_idx ON public.replay_sessions (replay_mode, created_at DESC);