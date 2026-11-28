-- Pluggy serialises every transaction timestamp in UTC. The ingestion stored
-- the UTC calendar day directly into `date`, so any movement booked late in
-- the Brazilian evening — Pluggy stamps 23:59 local when the institution
-- reports a day without a time — landed on the following day: 23:59 BRT is
-- 02:59Z of the next date.
--
-- Inside a month the shift cancels out and nothing looks wrong. It only
-- surfaces at the period boundary, where the last evening of one month is
-- counted in the next: reconciling July/2026 against the bank statements, the
-- Itaú BBA account showed R$ 657.693,84 of net outflow against R$ 649.328,95
-- on the statement. Re-deriving the day in America/Sao_Paulo reproduces the
-- statement figure exactly, and leaves the accounts that already reconciled
-- (Bradesco 00303960-9, CAIXA, Safra, both Santander) untouched.
--
-- Note this does not explain every discrepancy: Bradesco 00262987-9 is off by
-- a similar shift that is already present in the `raw` payload itself, so the
-- institution — not this conversion — is reporting the wrong day there. That
-- one needs a separate fix and is deliberately out of scope here.

create or replace function sync_pluggy_transaction_local_date()
returns trigger
language plpgsql
as $$
declare
  raw_date text := new.raw->>'date';
begin
  -- The ingestion lives outside this repository and keeps writing the UTC day,
  -- so the correction is applied on every write rather than once at backfill.
  -- Tombstoned rows carry no 'date' key and simply keep whatever they had.
  if raw_date is null or raw_date = '' then
    return new;
  end if;

  begin
    new.date := (raw_date::timestamptz at time zone 'America/Sao_Paulo')::date;
  exception when others then
    -- An unparseable timestamp is not a reason to reject the ingestion write;
    -- keeping the value the caller supplied is strictly better than failing.
    null;
  end;

  return new;
end;
$$;

drop trigger if exists pluggy_transactions_sync_local_date on pluggy_transactions;
create trigger pluggy_transactions_sync_local_date
  before insert or update on pluggy_transactions
  for each row
  execute function sync_pluggy_transaction_local_date();

comment on function sync_pluggy_transaction_local_date() is
  'Re-derives pluggy_transactions.date as the America/Sao_Paulo calendar day '
  'of raw->>''date''. The ingestion writes the UTC day, which shifts evening '
  'movement into the next day and leaks across month boundaries.';

-- Backfill through the trigger so the conversion lives in exactly one place.
-- This intentionally spans every org: the ingestion path is shared, so the
-- shift affects all tenants, not just the one where it was found.
update pluggy_transactions
   set raw = raw
 where raw ? 'date';
