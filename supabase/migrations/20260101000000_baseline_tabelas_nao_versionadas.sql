-- Baseline das dez tabelas que existiam em produção sem DDL versionado.
--
-- Elas foram criadas à mão no SQL Editor, ou por scripts de bootstrap
-- (schema.sql, 002_content_and_admin.sql) que o `supabase db push` nunca
-- aplica. O repositório não conseguia reconstruir o banco, e várias migrations
-- faziam ALTER TABLE em tabelas que nenhuma migration criava.
--
-- O conteúdo abaixo foi extraído do catálogo do próprio Postgres de produção
-- (pg_attribute, pg_attrdef, pg_constraint, pg_indexes) — não de engenharia
-- reversa sobre o código, que produziria um schema plausível e errado.
--
-- É NO-OP em produção: tudo é `if not exists`. O que ela muda é que um
-- ambiente novo passa a nascer com o schema certo.
--
--

create table if not exists public.organizations (
  id uuid default gen_random_uuid() not null,
  name text not null,
  plan text default 'Starter'::text not null,
  status text default 'ativa'::text not null,
  created_at timestamptz default now() not null,
  token_limit_monthly integer
);

create table if not exists public.profiles (
  id uuid not null,
  org_id uuid not null,
  name text,
  email text not null,
  role text default 'Admin'::text not null,
  permissions text[] default ARRAY['dashboard'::text, 'documentos'::text, 'configuracoes'::text, 'chat'::text, 'conhecimento'::text] not null,
  is_profix_admin boolean default false not null,
  created_at timestamptz default now() not null
);

create table if not exists public.documents (
  id uuid default gen_random_uuid() not null,
  org_id uuid not null,
  name text not null,
  type text default 'Outro'::text not null,
  description text not null,
  uploaded_by uuid,
  uploaded_by_name text,
  status text default 'processando'::text not null,
  created_at timestamptz default now() not null,
  file_path text,
  file_size bigint,
  file_type text,
  periodo_inicio text,
  periodo_fim text
);

create table if not exists public.integrations (
  id uuid default gen_random_uuid() not null,
  org_id uuid not null,
  name text not null,
  category text,
  description text,
  status text default 'desconectado'::text not null,
  connected_at timestamptz,
  created_at timestamptz default now() not null,
  provider text,
  metadata jsonb default '{}'::jsonb not null,
  enabled boolean default true not null
);

create table if not exists public.agent_configs (
  org_id uuid not null,
  agent_name text default 'CFO Copiloto'::text not null,
  model text default 'claude-sonnet-5'::text not null,
  tone text default 'Direto e executivo'::text not null,
  language text default 'Português (Brasil)'::text not null,
  auto_insights boolean default true not null,
  proactive_alerts boolean default true not null,
  use_documents boolean default true not null
);

create table if not exists public.knowledge_items (
  id uuid default gen_random_uuid() not null,
  org_id uuid not null,
  title text not null,
  category text default 'FAQ'::text not null,
  body text not null,
  created_by uuid,
  created_by_name text,
  created_at timestamptz default now() not null
);

create table if not exists public.integration_sync_runs (
  id uuid default gen_random_uuid() not null,
  org_id uuid,
  source text default 'manual'::text not null,
  resources text[] default '{}'::text[] not null,
  status text default 'running'::text not null,
  started_at timestamptz default now() not null,
  finished_at timestamptz,
  result jsonb,
  error_message text
);

create table if not exists public.pluggy_items (
  id uuid default gen_random_uuid() not null,
  org_id uuid not null,
  integration_id uuid,
  user_id uuid,
  pluggy_item_id text not null,
  client_user_id text,
  connector_name text,
  status text,
  execution_status text,
  raw jsonb default '{}'::jsonb not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  -- organization_id e item_id são colunas legadas, duplicando org_id e
  -- pluggy_item_id. Continuam aqui porque existem em produção; confira
  -- quem ainda as usa antes de tentar removê-las.
  organization_id uuid,
  item_id text,
  connector_id text,
  last_sync_at timestamptz,
  last_error text,
  disconnected_at timestamptz
);

create table if not exists public.pluggy_accounts (
  id uuid default gen_random_uuid() not null,
  org_id uuid not null,
  pluggy_item_id text not null,
  pluggy_account_id text not null,
  type text,
  subtype text,
  name text,
  marketing_name text,
  number text,
  owner text,
  balance numeric(18,2),
  currency_code text,
  raw jsonb default '{}'::jsonb not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);

create table if not exists public.pluggy_transactions (
  id uuid default gen_random_uuid() not null,
  org_id uuid not null,
  pluggy_item_id text not null,
  pluggy_account_id text not null,
  pluggy_transaction_id text not null,
  date date,
  description text,
  amount numeric(18,2),
  currency_code text,
  type text,
  status text,
  category text,
  category_id text,
  raw jsonb default '{}'::jsonb not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  nature_category_id uuid,
  nature_category_name text,
  cluster_label text,
  ai_cashflow_type text,
  cluster_category_id uuid,
  nature_source text,
  nature_classified_at timestamptz,
  cluster_source text,
  cluster_classified_at timestamptz,
  group_id uuid,
  group_label text,
  cashflow_ignore boolean,
  cashflow_ignore_reason text,
  cashflow_type text,
  cashflow_effective_amount numeric,
  cashflow_source text,
  cashflow_computed_at timestamptz,
  counterparty_name text,
  counterparty_document text,
  counterparty_document_type text,
  payment_method_label text,
  deleted_at timestamptz
);

-- ── Funções e RLS de organizations/profiles ────────────────────────────────
--
-- Vinham de schema.sql, que o `supabase db push` nunca aplica. Sem elas,
-- treze migrations posteriores falham num banco novo, porque as policies
-- delas chamam current_org_id() e is_profix_admin().

create or replace function public.current_org_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select org_id from profiles where id = auth.uid()
$$;

create or replace function public.is_profix_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select is_profix_admin from profiles where id = auth.uid()), false)
$$;

-- Cria perfil (e organização, se preciso) quando alguém se cadastra. O
-- cadastro é invite-only; este gatilho é o que liga o usuário convidado à
-- organização certa no primeiro acesso.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_org_id uuid;
  v_org_name text;
begin
  v_org_name := coalesce(new.raw_user_meta_data->>'org_name', 'Teste');

  select id into v_org_id from organizations where name = v_org_name;
  if v_org_id is null then
    insert into organizations (name) values (v_org_name) returning id into v_org_id;
  end if;

  insert into profiles (id, org_id, name, email, role, permissions)
  values (
    new.id,
    v_org_id,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    new.email,
    'Admin',
    array['dashboard', 'documentos', 'configuracoes', 'chat']
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;

drop policy if exists "org members can view their org" on public.organizations;
create policy "org members can view their org" on public.organizations
  for select using (id = public.current_org_id() or public.is_profix_admin());

drop policy if exists "profix admin manage orgs" on public.organizations;
create policy "profix admin manage orgs" on public.organizations
  for all using (public.is_profix_admin());

drop policy if exists "users can view org peers" on public.profiles;
create policy "users can view org peers" on public.profiles
  for select using (org_id = public.current_org_id() or id = auth.uid() or public.is_profix_admin());

drop policy if exists "users can update own profile" on public.profiles;
create policy "users can update own profile" on public.profiles
  for update using (id = auth.uid());

drop policy if exists "profix admin manage profiles" on public.profiles;
create policy "profix admin manage profiles" on public.profiles
  for all using (public.is_profix_admin());

-- ── Chaves e restrições ────────────────────────────────────────────────────
--
-- Adicionadas por nome, uma a uma: `add constraint` não aceita `if not
-- exists`, então a guarda é a consulta a pg_constraint.

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('organizations','organizations_pkey','primary key (id)'),
      ('organizations','organizations_name_key','unique (name)'),
      ('profiles','profiles_pkey','primary key (id)'),
      ('profiles','profiles_id_fkey','foreign key (id) references auth.users(id) on delete cascade'),
      ('profiles','profiles_org_id_fkey','foreign key (org_id) references public.organizations(id) on delete cascade'),
      ('documents','documents_pkey','primary key (id)'),
      ('documents','documents_org_id_fkey','foreign key (org_id) references public.organizations(id) on delete cascade'),
      ('documents','documents_uploaded_by_fkey','foreign key (uploaded_by) references auth.users(id) on delete set null'),
      ('documents','documents_status_check','check (status = any (array[''processando''::text, ''concluido''::text, ''pronto''::text, ''erro''::text]))'),
      ('integrations','integrations_pkey','primary key (id)'),
      ('integrations','integrations_org_id_fkey','foreign key (org_id) references public.organizations(id) on delete cascade'),
      ('agent_configs','agent_configs_pkey','primary key (org_id)'),
      ('agent_configs','agent_configs_org_id_fkey','foreign key (org_id) references public.organizations(id) on delete cascade'),
      ('knowledge_items','knowledge_items_pkey','primary key (id)'),
      ('knowledge_items','knowledge_items_org_id_fkey','foreign key (org_id) references public.organizations(id) on delete cascade'),
      ('knowledge_items','knowledge_items_created_by_fkey','foreign key (created_by) references auth.users(id) on delete set null'),
      ('integration_sync_runs','integration_sync_runs_pkey','primary key (id)'),
      ('pluggy_items','pluggy_items_pkey','primary key (id)'),
      ('pluggy_items','pluggy_items_org_id_pluggy_item_id_key','unique (org_id, pluggy_item_id)'),
      ('pluggy_items','pluggy_items_org_id_fkey','foreign key (org_id) references public.organizations(id) on delete cascade'),
      ('pluggy_items','pluggy_items_integration_id_fkey','foreign key (integration_id) references public.integrations(id) on delete set null'),
      ('pluggy_items','pluggy_items_user_id_fkey','foreign key (user_id) references auth.users(id) on delete set null'),
      ('pluggy_accounts','pluggy_accounts_pkey','primary key (id)'),
      ('pluggy_accounts','pluggy_accounts_org_id_pluggy_account_id_key','unique (org_id, pluggy_account_id)'),
      ('pluggy_accounts','pluggy_accounts_org_id_fkey','foreign key (org_id) references public.organizations(id) on delete cascade'),
      ('pluggy_transactions','pluggy_transactions_pkey','primary key (id)'),
      ('pluggy_transactions','pluggy_transactions_org_id_pluggy_transaction_id_key','unique (org_id, pluggy_transaction_id)'),
      ('pluggy_transactions','pluggy_transactions_org_id_fkey','foreign key (org_id) references public.organizations(id) on delete cascade'),
      ('pluggy_transactions','pluggy_transactions_ai_cashflow_type_check','check (ai_cashflow_type is null or ai_cashflow_type = any (array[''FCO''::text, ''FCI''::text, ''FCF''::text]))'),
      ('pluggy_transactions','pluggy_transactions_nature_source_check','check (nature_source is null or nature_source = any (array[''ai''::text, ''manual''::text]))'),
      ('pluggy_transactions','pluggy_transactions_cluster_source_check','check (cluster_source is null or cluster_source = any (array[''rule''::text, ''ai''::text, ''manual''::text]))')
    ) as t(tabela, nome, definicao)
  loop
    if to_regclass('public.' || r.tabela) is not null
       and not exists (select 1 from pg_constraint where conname = r.nome) then
      execute format('alter table public.%I add constraint %I %s', r.tabela, r.nome, r.definicao);
    end if;
  end loop;
end;
$$;

-- As chaves estrangeiras para cluster_categories e nature_position_categories
-- ficam num bloco separado porque essas tabelas são criadas por outra
-- migration: num ambiente novo a ordem de aplicação já garante que existam,
-- mas a guarda evita falha se alguém rodar esta isolada.
do $$
begin
  if to_regclass('public.cluster_categories') is not null
     and not exists (select 1 from pg_constraint where conname = 'pluggy_transactions_cluster_category_id_fkey') then
    alter table public.pluggy_transactions
      add constraint pluggy_transactions_cluster_category_id_fkey
      foreign key (cluster_category_id) references public.cluster_categories(id) on delete set null;
  end if;

  if to_regclass('public.nature_position_categories') is not null
     and not exists (select 1 from pg_constraint where conname = 'pluggy_transactions_nature_category_id_fkey') then
    alter table public.pluggy_transactions
      add constraint pluggy_transactions_nature_category_id_fkey
      foreign key (nature_category_id) references public.nature_position_categories(id) on delete set null;
  end if;
end;
$$;

-- ── Índices de desempenho ──────────────────────────────────────────────────

create index if not exists idx_pluggy_items_item_id on public.pluggy_items (item_id);
create index if not exists idx_pluggy_items_organization_id on public.pluggy_items (organization_id);
create index if not exists idx_pluggy_items_status on public.pluggy_items (status);
create index if not exists idx_pluggy_transactions_group_id on public.pluggy_transactions (group_id);
create index if not exists idx_pluggy_transactions_cashflow_computed_at
  on public.pluggy_transactions (org_id, cashflow_computed_at);
create index if not exists pluggy_transactions_org_date_live_idx
  on public.pluggy_transactions (org_id, date) where deleted_at is null;
