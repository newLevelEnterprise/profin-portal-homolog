-- Lets a user select several same-day Open Finance transactions and merge
-- them into a single displayed row (e.g. several individual payroll PIX
-- payments into one "SISPAG SALARIOS" line). This is purely a display-layer
-- grouping — the original rows and their amounts are untouched, so every
-- other aggregation (KPIs, DFC charts, cluster distribution) that sums the
-- underlying transactions is unaffected. Only the transactions table
-- renderer collapses same-group rows into one summed line with no
-- CPF/CNPJ (an aggregate of multiple counterparties has no single origin).

alter table pluggy_transactions add column if not exists group_id uuid;
alter table pluggy_transactions add column if not exists group_label text;

create index if not exists idx_pluggy_transactions_group_id on pluggy_transactions (group_id);
