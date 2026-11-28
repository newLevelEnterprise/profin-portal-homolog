-- The pre-existing `logs` table also carries a legacy `actor` column with a
-- NOT NULL constraint that nothing in the current schema populates.
-- Relax it so inserts from the edge functions succeed.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'logs' AND column_name = 'actor'
  ) THEN
    ALTER TABLE public.logs ALTER COLUMN actor DROP NOT NULL;
  END IF;
END $$;
