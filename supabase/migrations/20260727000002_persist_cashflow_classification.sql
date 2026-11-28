-- ── Persisted cash-flow classification ──────────────────────────────────────
-- Which transactions are excluded from the cash view, and each one's effective
-- amount, used to be computed in the browser on every page load. That forced
-- the client to download every transaction's full `raw` payload — roughly 90%
-- of each row's bytes — purely to evaluate three rules. The result is now
-- computed server-side on a schedule and stored here.
--
-- These columns are derived data, not user input: they are overwritten wholesale
-- by each classification pass and should never be edited by hand.

alter table if exists pluggy_transactions
  add column if not exists cashflow_ignore            boolean,
  add column if not exists cashflow_ignore_reason     text,
  add column if not exists cashflow_type              text,
  add column if not exists cashflow_effective_amount  numeric,
  add column if not exists cashflow_source            text,
  add column if not exists cashflow_computed_at       timestamptz;

-- Rows still awaiting their first server-side pass have cashflow_computed_at
-- null; the dashboard uses that to tell "not classified yet" apart from
-- "classified, and the answer is not ignored".
create index if not exists idx_pluggy_transactions_cashflow_computed_at
  on pluggy_transactions (org_id, cashflow_computed_at);

-- Applies a whole batch in one statement. A plain upsert is NOT usable here:
-- it would insert full rows and blank out every column absent from the
-- payload, destroying the transaction data itself. This updates only the
-- derived columns, matched by id, and is scoped to a single org so a bug in
-- the caller cannot reach across tenants.
create or replace function public.apply_cashflow_classification(
  p_org_id uuid,
  p_rows   jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return 0;
  end if;

  update pluggy_transactions t
  set
    cashflow_ignore           = (r.value->>'cashflow_ignore')::boolean,
    cashflow_ignore_reason    =  r.value->>'cashflow_ignore_reason',
    cashflow_type             =  r.value->>'cashflow_type',
    cashflow_effective_amount = (r.value->>'cashflow_effective_amount')::numeric,
    cashflow_source           =  r.value->>'cashflow_source',
    cashflow_computed_at      = now()
  from jsonb_array_elements(p_rows) as r(value)
  where t.id = (r.value->>'id')::uuid
    and t.org_id = p_org_id;

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

-- Only the platform (service role) runs classification passes.
revoke all on function public.apply_cashflow_classification(uuid, jsonb) from public, anon, authenticated;
