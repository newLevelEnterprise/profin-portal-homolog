-- Base de pagamentos do ERP como fonte da natureza das saídas.
--
-- O problema: o extrato do banco diz quanto saiu, para quem e quando, mas não
-- diz *por quê*. A Timbre já sabe o porquê de cada pagamento — o ERP dela
-- exporta título a título, com a despesa ("001002-LIQUIDO DE PAGAMENTO -
-- TEMPORARIOS") que a planilha do cliente traduz em natureza ("Pessoal
-- temporário"). Na revisão de 15/10/2026, casar cada saída da ProFin com o
-- título da base por banco, data e valor derrubou a diferença por categoria
-- contra o fluxo de caixa do cliente de R$ 18,8 mi para R$ 1,2 mi em agosto.
-- Regra por CNPJ e IA não chegam perto: Pix a trabalhador não tem CNPJ, e a
-- mesma guia "SISPAG TRIB" é COFINS num mês e REFIS no outro.
--
-- Esta migration só *acrescenta*. Nada do que já existia muda:
--   * `cluster_source` ganha o valor 'erp'; nenhuma linha existente é tocada.
--   * `organizations` ganha duas colunas com default que reproduz o
--     comportamento atual (importação desligada; entrada continua "Entrada").
--   * `transaction_cluster_rules.applies_to` nasce 'saida' para toda regra
--     existente — exatamente como o classificador as usa hoje.
--   * tabelas novas, vazias, com RLS na mesma migration.
-- O bloco final escreve dados, e só nas linhas da organização Timbre.

-- ── 1. Nova origem de cluster ──────────────────────────────────────────────
alter table pluggy_transactions drop constraint if exists pluggy_transactions_cluster_source_check;
alter table pluggy_transactions add constraint pluggy_transactions_cluster_source_check
  check (cluster_source is null or cluster_source in ('rule', 'ai', 'manual', 'erp'));

-- ── 2. Chaves por organização ──────────────────────────────────────────────
alter table public.organizations
  add column if not exists erp_payment_import_enabled boolean not null default false;

comment on column public.organizations.erp_payment_import_enabled is
  'Liga a importação da base de pagamentos do ERP (Configurações › Classificação). '
  'Desligada por padrão: o recurso só aparece e só escreve onde for ligado. Ver 20261015150000.';

alter table public.organizations
  add column if not exists inflow_cluster_label text;

comment on column public.organizations.inflow_cluster_label is
  'Cluster padrão das entradas. Nulo = comportamento histórico (toda entrada vira "Entrada" '
  'e não passa por regra). Preenchido = entradas passam pelas regras com applies_to = ''entrada'' '
  'e, sem regra, recebem este rótulo. Ver 20261015150000.';

-- ── 3. Regras que valem para entradas ─────────────────────────────────────
alter table transaction_cluster_rules
  add column if not exists applies_to text not null default 'saida';

alter table transaction_cluster_rules drop constraint if exists transaction_cluster_rules_applies_to_check;
alter table transaction_cluster_rules add constraint transaction_cluster_rules_applies_to_check
  check (applies_to in ('saida', 'entrada'));

-- ── 4. Títulos importados e o casamento com o banco ───────────────────────
create table if not exists erp_payment_imports (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  file_name    text,
  titles_count integer not null default 0,
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);

create table if not exists erp_payment_titles (
  id                     uuid primary key default gen_random_uuid(),
  org_id                 uuid not null references organizations(id) on delete cascade,
  import_id              uuid references erp_payment_imports(id) on delete set null,
  bank_code              integer,
  paid_on                date not null,
  amount                 numeric(18,2) not null check (amount > 0),
  supplier               text,
  supplier_document      text,
  expense                text,
  category               text,
  history                text,
  title_ref              text,
  -- Identifica o título entre importações, para que subir a base de novo
  -- (todo mês ela vem inteira) não duplique o que já está aqui.
  row_key                text not null,
  matched_transaction_id uuid,
  match_kind             text check (match_kind is null or match_kind in ('exact', 'batch')),
  created_at             timestamptz not null default now(),
  unique (org_id, row_key)
);

create index if not exists idx_erp_titles_org_paid_on on erp_payment_titles (org_id, paid_on);
create index if not exists idx_erp_titles_unmatched on erp_payment_titles (org_id, paid_on)
  where matched_transaction_id is null;

-- Uma linha por transação classificada pela base, com a evidência: quais
-- títulos explicam o débito e de que jeito. 'same_day' não tem título — é
-- alocação pelo que sobrou no banco e no dia, e a tela precisa poder dizer isso.
create table if not exists erp_payment_matches (
  transaction_id uuid primary key,
  org_id         uuid not null references organizations(id) on delete cascade,
  kind           text not null check (kind in ('exact', 'batch', 'same_day')),
  category       text not null,
  title_ids      uuid[] not null default '{}',
  matched_at     timestamptz not null default now()
);

create index if not exists idx_erp_matches_org on erp_payment_matches (org_id);

alter table erp_payment_imports enable row level security;
alter table erp_payment_titles  enable row level security;
alter table erp_payment_matches enable row level security;

drop policy if exists "org members read erp imports" on erp_payment_imports;
create policy "org members read erp imports" on erp_payment_imports for select
  using (org_id = (select public.current_org_id()) or (select public.is_profix_admin()));

drop policy if exists "org members read erp titles" on erp_payment_titles;
create policy "org members read erp titles" on erp_payment_titles for select
  using (org_id = (select public.current_org_id()) or (select public.is_profix_admin()));

drop policy if exists "org members read erp matches" on erp_payment_matches;
create policy "org members read erp matches" on erp_payment_matches for select
  using (org_id = (select public.current_org_id()) or (select public.is_profix_admin()));

-- Quem sobe a base: Admin/Financeiro da própria organização, e só se a
-- importação estiver ligada nela. O casamento (erp_payment_matches e as
-- colunas de pluggy_transactions) só é escrito pela Edge Function, com a
-- service role — por isso essas tabelas não têm policy de escrita.
drop policy if exists "org finance inserts erp imports" on erp_payment_imports;
create policy "org finance inserts erp imports" on erp_payment_imports for insert
  with check (
    org_id in (select org_id from profiles where id = (select auth.uid()) and role in ('Admin', 'Financeiro'))
    and exists (select 1 from organizations o where o.id = org_id and o.erp_payment_import_enabled)
  );

drop policy if exists "org finance inserts erp titles" on erp_payment_titles;
create policy "org finance inserts erp titles" on erp_payment_titles for insert
  with check (
    org_id in (select org_id from profiles where id = (select auth.uid()) and role in ('Admin', 'Financeiro'))
    and exists (select 1 from organizations o where o.id = org_id and o.erp_payment_import_enabled)
    and matched_transaction_id is null
  );

-- ── 5. Gravação do casamento em lote ──────────────────────────────────────
-- A Edge Function casa milhares de linhas por chamada; uma atualização por
-- linha pelo PostgREST não cabe no tempo dela. Esta função grava o lote numa
-- ida só e se recusa a sair da organização informada.
--
-- Correção manual ('manual') nunca é sobrescrita: é decisão de uma pessoa
-- sobre aquela linha, e a base do ERP é evidência sobre o título, não sobre
-- o que o usuário viu. Linha removida pela Pluggy (deleted_at) também fica de
-- fora, pelo mesmo motivo do classificador: ela não conta.
create or replace function public.apply_erp_matches(p_org_id uuid, p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  with items as (
    select *
      from jsonb_to_recordset(p_items)
        as x(transaction_id uuid, category text, category_id uuid, kind text, title_ids uuid[])
  ),
  changed as (
    update pluggy_transactions t
       set cluster_label = i.category,
           cluster_category_id = i.category_id,
           cluster_source = 'erp',
           cluster_classified_at = now()
      from items i
     where t.id = i.transaction_id
       and t.org_id = p_org_id
       and t.deleted_at is null
       and t.amount < 0
       and t.cluster_source is distinct from 'manual'
    returning t.id
  ),
  recorded as (
    insert into erp_payment_matches (transaction_id, org_id, kind, category, title_ids, matched_at)
    select i.transaction_id, p_org_id, i.kind, i.category, coalesce(i.title_ids, '{}'), now()
      from items i
     where i.transaction_id in (select id from changed)
    on conflict (transaction_id) do update
      set kind = excluded.kind, category = excluded.category,
          title_ids = excluded.title_ids, matched_at = excluded.matched_at
    returning transaction_id
  ),
  consumed as (
    update erp_payment_titles et
       set matched_transaction_id = i.transaction_id,
           match_kind = i.kind
      from items i
     where et.org_id = p_org_id
       and et.id = any(i.title_ids)
       and i.kind in ('exact', 'batch')
       and i.transaction_id in (select id from changed)
    returning et.id
  )
  select count(*) into v_updated from changed;

  return v_updated;
end;
$$;

revoke all on function public.apply_erp_matches(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_erp_matches(uuid, jsonb) to service_role;

-- ── 6. Timbre ──────────────────────────────────────────────────────────────
-- Casada por nome, como nas migrations anteriores da Timbre. Se a organização
-- não existir (banco local, staging), o bloco não faz nada.
do $$
declare
  v_org_id uuid;
  v_max_order integer;
begin
  select id into v_org_id from organizations where name = 'Timbre' limit 1;
  if v_org_id is null then
    raise notice 'Org "Timbre" not found — skipping ERP payment base setup.';
    return;
  end if;

  update organizations
     set erp_payment_import_enabled = true,
         inflow_cluster_label = coalesce(inflow_cluster_label, 'Clientes diversos')
   where id = v_org_id;

  -- Categorias que o fluxo de caixa da Timbre usa e a ProFin ainda não tinha.
  select coalesce(max(sort_order), 0) into v_max_order from cluster_categories where org_id = v_org_id;
  insert into cluster_categories (org_id, name, sort_order)
  select v_org_id, n.name, v_max_order + n.ord
    from (values ('Clientes diversos', 1), ('Captações', 2)) as n(name, ord)
   where not exists (select 1 from cluster_categories c where c.org_id = v_org_id and c.name = n.name);

  -- Operações do próprio banco: não têm título na base do ERP, então a
  -- natureza vem por descrição. As naturezas seguem o "Comparativo mensal" da
  -- Timbre (fluxo de caixa de 02/10/2026):
  --   * recompra de duplicata descontada abate o recebimento de clientes;
  --   * parcela de capital de giro e liquidação de empréstimo são empréstimos;
  --   * Pix à "CEF MATRIZ" é guia de FGTS rescisório (GRFC), que a Timbre
  --     lança em pessoal temporário;
  --   * débito automático da Receita no Santander é parcelamento (REFIS);
  --   * "Transf Valor P/ Conta Dif Titular" são as retiradas dos sócios;
  --   * juros, IOF e tarifas (cesta, pacote, custas de cobrança, lançamento
  --     de crédito de folha) são despesas financeiras — hoje estão espalhados
  --     entre Transferências, Pessoal temporário e Serviços de terceiros.
  -- supplier_name é casado por "contém" na descrição normalizada
  -- (matchClusterRule), por isso os textos abaixo já vêm sem pontuação.
  insert into transaction_cluster_rules (org_id, supplier_name, cluster_label, cluster_category_id, applies_to)
  select v_org_id, r.needle, r.label, c.id, r.applies_to
    from (values
      ('DESC DP BAIXA',                 'Clientes diversos',         'saida'),
      ('BX TIT TRANSF COB',             'Clientes diversos',         'saida'),
      ('PARCELA GIRO',                  'Empréstimos',               'saida'),
      ('LIQUIDACAO DE EMPRESTIMO',      'Empréstimos',               'saida'),
      ('PREST DE EMPREST',              'Empréstimos',               'saida'),
      ('JUROS',                         'Despesas financeiras',      'saida'),
      ('IOF',                           'Despesas financeiras',      'saida'),
      ('TARIFA',                        'Despesas financeiras',      'saida'),
      ('PACOTE PJ',                     'Despesas financeiras',      'saida'),
      ('TAR CUSTAS',                    'Despesas financeiras',      'saida'),
      ('CEF MATRIZ',                    'Pessoal temporário',        'saida'),
      ('RECEITA FEDERAL DO BR',         'Parcelamentos tributários', 'saida'),
      ('TRANSF VALOR P CONTA DIF TITU', 'Gastos diretoria',          'saida'),
      ('CREDITO EMPRESTIMO',            'Captações',                 'entrada')
    ) as r(needle, label, applies_to)
    left join cluster_categories c on c.org_id = v_org_id and c.name = r.label
   where not exists (
     select 1 from transaction_cluster_rules x
      where x.org_id = v_org_id and x.supplier_name = r.needle and x.applies_to = r.applies_to
   );

  -- Reclassificação dirigida, só da Timbre:
  --   * entradas: hoje todas são 'manual'/"Entrada" pelo caminho histórico;
  --     voltam a pendentes para passar pelo rótulo e pelas regras de entrada;
  --   * saídas de operação do banco que hoje estão por regra antiga ou IA.
  -- Correção manual de usuário (saída com 'manual') não é tocada. As demais
  -- saídas ficam como estão até a base do ERP ser importada — reabrir todas
  -- mandaria milhares de linhas de volta para a IA sem necessidade.
  update pluggy_transactions
     set cluster_category_id = null, cluster_label = null,
         cluster_source = null, cluster_classified_at = null
   where org_id = v_org_id
     and amount > 0
     and cluster_source = 'manual'
     and cluster_label = 'Entrada';

  update pluggy_transactions
     set cluster_category_id = null, cluster_label = null,
         cluster_source = null, cluster_classified_at = null
   where org_id = v_org_id
     and amount < 0
     and cluster_source in ('rule', 'ai')
     and (
       description ilike '%DESC DP BAIXA%' or description ilike '%BX TIT TRANSF COB%'
       or description ilike '%PARCELA GIRO%' or description ilike '%LIQUIDACAO DE EMPRESTIMO%'
       or description ilike '%PREST%EMPREST%' or description ilike '%JUROS%'
       or description ilike '%IOF%' or description ilike '%TARIFA%'
       or description ilike '%PACOTE PJ%' or description ilike '%TAR CUSTAS%'
       or description ilike '%CEF MATRIZ%'
       or description ilike '%RECEITA FEDERAL DO BR%' or description ilike '%TRANSF VALOR P%CONTA DIF TITU%'
     );
end $$;
