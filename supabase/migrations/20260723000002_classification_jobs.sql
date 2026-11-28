-- Tracks the progress of a classify-transactions run across batches so it
-- survives the user navigating away or closing the tab mid-run. The actual
-- loop still lives client-side (ofRunClassifyTransactions), but every batch
-- now records its cursor/status here — so the dashboard can show "há uma
-- classificação em andamento" and offer to resume from where it stopped,
-- instead of silently forgetting that thousands of transactions were only
-- partway processed.

create table if not exists classification_jobs (
  org_id         uuid primary key references organizations(id) on delete cascade,
  mode           text not null check (mode in ('all', 'pending')),
  cursor_id      uuid,
  status         text not null check (status in ('running', 'done')) default 'running',
  total_pending  integer,
  updated_at     timestamptz not null default now()
);

alter table classification_jobs enable row level security;

drop policy if exists "org members can read classification jobs" on classification_jobs;
create policy "org members can read classification jobs"
  on classification_jobs for select
  using (org_id in (select org_id from profiles where id = auth.uid()));
