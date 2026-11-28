-- Pluggy retracts a transaction through the transactions/deleted webhook when
-- the institution reverses or restates it. The ingestion records that by
-- replacing the row's `raw` payload with a
-- {deletedAt, deletedByWebhook, webhook} tombstone instead of removing the
-- row, so retracted transactions stayed in every aggregation: counted once as
-- movement that never happened, and counted again each time the institution
-- re-sent the same operation under a new id.
--
-- Promoting the tombstone to a real column is what makes it filterable from a
-- plain `deleted_at is null` predicate. A raw->>'deletedAt' JSON path would
-- work too, but every future query would have to remember to spell it out,
-- and forgetting it fails silently — as inflated totals, not as an error.

alter table pluggy_transactions
  add column if not exists deleted_at timestamptz;

comment on column pluggy_transactions.deleted_at is
  'Set when Pluggy retracts the transaction (transactions/deleted webhook). '
  'Derived from raw->>''deletedAt'' by trigger — never written by callers. '
  'Rows with a value here are not real movement and must be excluded from '
  'balances, cash-flow classification and every aggregation.';

create or replace function sync_pluggy_transaction_deleted_at()
returns trigger
language plpgsql
as $$
declare
  raw_deleted_at text := new.raw->>'deletedAt';
begin
  -- The ingestion only ever writes the tombstone into `raw`, so the column is
  -- derived on every write rather than being maintained by the caller. That
  -- keeps it correct even though the ingestion lives outside this repository
  -- and knows nothing about this column.
  if raw_deleted_at is null or raw_deleted_at = '' then
    new.deleted_at := null;
    return new;
  end if;

  begin
    new.deleted_at := raw_deleted_at::timestamptz;
  exception when others then
    -- A tombstone whose timestamp we cannot parse still means the institution
    -- retracted this transaction. Record the fact rather than letting the
    -- ingestion write fail over a formatting difference.
    new.deleted_at := now();
  end;

  return new;
end;
$$;

drop trigger if exists pluggy_transactions_sync_deleted_at on pluggy_transactions;
create trigger pluggy_transactions_sync_deleted_at
  before insert or update on pluggy_transactions
  for each row
  execute function sync_pluggy_transaction_deleted_at();

-- Backfill through the trigger itself (a no-op write re-derives the column)
-- so the parsing rules above are applied in exactly one place.
update pluggy_transactions
   set raw = raw
 where raw->>'deletedAt' is not null;

-- Every read path filters on deleted_at, so the live-rows predicate belongs in
-- the index that already serves the org+period scans.
create index if not exists pluggy_transactions_org_date_live_idx
  on pluggy_transactions (org_id, date)
  where deleted_at is null;
