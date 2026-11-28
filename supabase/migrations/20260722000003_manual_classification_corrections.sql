-- Lets a user manually correct a transaction's natureza/cluster (previously
-- only 'ai'/'rule' were valid sources), and logs that correction keyed by
-- the counterparty's CNPJ/normalized supplier name (not the transaction id)
-- so classify-transactions can apply the same fix deterministically to
-- every future transaction from that supplier — no repeat mistake, and no
-- AI call needed for transactions a correction already covers.

alter table pluggy_transactions drop constraint if exists pluggy_transactions_nature_source_check;
alter table pluggy_transactions add constraint pluggy_transactions_nature_source_check
  check (nature_source is null or nature_source in ('ai', 'manual'));

alter table pluggy_transactions drop constraint if exists pluggy_transactions_cluster_source_check;
alter table pluggy_transactions add constraint pluggy_transactions_cluster_source_check
  check (cluster_source is null or cluster_source in ('rule', 'ai', 'manual'));

create table if not exists transaction_classification_corrections (
  id                    uuid primary key default gen_random_uuid(),
  org_id                uuid not null references organizations(id) on delete cascade,
  match_type            text not null check (match_type in ('cnpj', 'supplier_name')),
  match_value           text not null,
  sample_description    text,
  nature_category_id    uuid references nature_position_categories(id) on delete set null,
  nature_category_name  text,
  ai_cashflow_type      text check (ai_cashflow_type is null or ai_cashflow_type in ('FCO', 'FCI', 'FCF')),
  cluster_category_id   uuid references cluster_categories(id) on delete set null,
  cluster_label         text,
  corrected_by          uuid references profiles(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (org_id, match_type, match_value)
);

create index if not exists idx_tx_corrections_org on transaction_classification_corrections (org_id);

alter table transaction_classification_corrections enable row level security;

drop policy if exists "org members can read classification corrections" on transaction_classification_corrections;
create policy "org members can read classification corrections"
  on transaction_classification_corrections for select
  using (org_id in (select org_id from profiles where id = auth.uid()));

drop policy if exists "org admins can manage classification corrections" on transaction_classification_corrections;
create policy "org admins can manage classification corrections"
  on transaction_classification_corrections for all
  using (
    org_id in (
      select org_id from profiles where id = auth.uid() and role in ('Admin', 'Financeiro')
    )
  );
