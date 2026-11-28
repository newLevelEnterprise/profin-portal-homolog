-- Optional monthly token budget per organization, enforced/tracked in the
-- backoffice UI. Null = no limit.
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS token_limit_monthly integer;
