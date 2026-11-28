-- Same legacy-table issue as actor: org_id is NOT NULL with no default on
-- the pre-existing logs table, but error paths in the edge functions (e.g.
-- an auth failure before the org is resolved) legitimately have no org_id
-- yet. Relax the constraint so those failures can still be logged.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'logs'
      AND column_name = 'org_id' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.logs ALTER COLUMN org_id DROP NOT NULL;
  END IF;
END $$;
