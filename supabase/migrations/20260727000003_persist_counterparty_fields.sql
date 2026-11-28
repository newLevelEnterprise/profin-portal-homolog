-- ── Persisted counterparty fields ───────────────────────────────────────────
-- The dashboard's "Origem/Destino" column and the cluster drill-down's
-- supplier name were both derived in the browser from `raw.paymentData` and
-- `raw.merchant`. That made `raw` — about 90% of each row's bytes — required
-- reading for display, not just for classification, so dropping it from the
-- client fetch would have silently emptied those two places.
--
-- Deriving them in the same server-side pass that computes the cash-flow
-- classification lets the client stop fetching `raw` entirely.
--
-- Derived data: overwritten wholesale by each pass, never edited by hand.

alter table if exists pluggy_transactions
  add column if not exists counterparty_name          text,
  add column if not exists counterparty_document      text,
  add column if not exists counterparty_document_type text,
  add column if not exists payment_method_label       text;

-- Replaces the previous version so one statement writes both the cash-flow
-- verdict and the counterparty fields. Still an UPDATE rather than an upsert:
-- an upsert would insert whole rows and blank out every column missing from
-- the payload, destroying the transaction data itself.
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
    cashflow_ignore            = (r.value->>'cashflow_ignore')::boolean,
    cashflow_ignore_reason     =  r.value->>'cashflow_ignore_reason',
    cashflow_type              =  r.value->>'cashflow_type',
    cashflow_effective_amount  = (r.value->>'cashflow_effective_amount')::numeric,
    cashflow_source            =  r.value->>'cashflow_source',
    counterparty_name          =  r.value->>'counterparty_name',
    counterparty_document      =  r.value->>'counterparty_document',
    counterparty_document_type =  r.value->>'counterparty_document_type',
    payment_method_label       =  r.value->>'payment_method_label',
    cashflow_computed_at       = now()
  from jsonb_array_elements(p_rows) as r(value)
  where t.id = (r.value->>'id')::uuid
    and t.org_id = p_org_id;

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

revoke all on function public.apply_cashflow_classification(uuid, jsonb) from public, anon, authenticated;
