-- Table to store AI-generated financial projections (DRE + Balanço + DFC)
CREATE TABLE IF NOT EXISTS public.financial_projections (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  periodo      text NOT NULL,          -- "MM/YYYY"
  source       text NOT NULL DEFAULT 'Claude AI',
  dre          jsonb,
  balanco      jsonb,
  dfc          jsonb,
  raw_json     jsonb,
  created_at   timestamptz DEFAULT now(),
  UNIQUE (org_id, periodo)
);

ALTER TABLE public.financial_projections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org members can read projections" ON public.financial_projections;
CREATE POLICY "org members can read projections"
  ON public.financial_projections FOR SELECT
  USING (org_id = public.current_org_id() OR public.is_profix_admin());

DROP POLICY IF EXISTS "org members can insert projections" ON public.financial_projections;
CREATE POLICY "org members can insert projections"
  ON public.financial_projections FOR INSERT
  WITH CHECK (org_id = public.current_org_id());

DROP POLICY IF EXISTS "org members can update projections" ON public.financial_projections;
CREATE POLICY "org members can update projections"
  ON public.financial_projections FOR UPDATE
  USING (org_id = public.current_org_id() OR public.is_profix_admin())
  WITH CHECK (org_id = public.current_org_id());

DROP POLICY IF EXISTS "org members can delete projections" ON public.financial_projections;
CREATE POLICY "org members can delete projections"
  ON public.financial_projections FOR DELETE
  USING (org_id = public.current_org_id() OR public.is_profix_admin());
