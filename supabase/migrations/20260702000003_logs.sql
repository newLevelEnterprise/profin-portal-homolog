-- Edge function execution log — written by edge functions via service role
CREATE TABLE IF NOT EXISTS public.logs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  action       text NOT NULL,
  user_id      uuid,
  status       text NOT NULL DEFAULT 'success',  -- 'success' | 'error'
  duration_ms  integer,
  tokens_used  integer,
  error_text   text,
  metadata     jsonb,
  created_at   timestamptz DEFAULT now()
);

ALTER TABLE public.logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profix admins can read all logs" ON public.logs;
CREATE POLICY "profix admins can read all logs"
  ON public.logs FOR SELECT
  USING (public.is_profix_admin());
