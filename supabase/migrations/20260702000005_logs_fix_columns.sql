-- The `logs` table already existed in some environments from an earlier,
-- incomplete definition — this backfills any columns the original
-- 20260702000003_logs.sql migration expected but never got applied
-- (CREATE TABLE IF NOT EXISTS is a no-op when the table already exists).
ALTER TABLE public.logs ADD COLUMN IF NOT EXISTS org_id      uuid REFERENCES public.organizations(id) ON DELETE CASCADE;
ALTER TABLE public.logs ADD COLUMN IF NOT EXISTS action      text;
ALTER TABLE public.logs ADD COLUMN IF NOT EXISTS user_id     uuid;
ALTER TABLE public.logs ADD COLUMN IF NOT EXISTS status      text NOT NULL DEFAULT 'success';
ALTER TABLE public.logs ADD COLUMN IF NOT EXISTS duration_ms integer;
ALTER TABLE public.logs ADD COLUMN IF NOT EXISTS tokens_used integer;
ALTER TABLE public.logs ADD COLUMN IF NOT EXISTS error_text  text;
ALTER TABLE public.logs ADD COLUMN IF NOT EXISTS metadata    jsonb;
ALTER TABLE public.logs ADD COLUMN IF NOT EXISTS created_at  timestamptz DEFAULT now();
