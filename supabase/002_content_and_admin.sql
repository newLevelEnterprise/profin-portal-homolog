-- Profix / FinPilot — content tables (documents, integrations, agent config,
-- logs, knowledge base) + real Profix-admin flag for the backoffice.
-- Run this in the Supabase SQL editor AFTER schema.sql. Safe to re-run.

create table if not exists documents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  name text not null,
  type text not null default 'Outro',
  description text not null,
  uploaded_by uuid references auth.users (id) on delete set null,
  uploaded_by_name text,
  status text not null default 'processando',
  created_at timestamptz not null default now()
);

create table if not exists integrations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  name text not null,
  category text,
  description text,
  status text not null default 'desconectado',
  connected_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists agent_configs (
  org_id uuid primary key references organizations (id) on delete cascade,
  agent_name text not null default 'CFO Copiloto',
  model text not null default 'Claude Sonnet',
  tone text not null default 'Direto e executivo',
  language text not null default 'Português (Brasil)',
  auto_insights boolean not null default true,
  proactive_alerts boolean not null default true,
  use_documents boolean not null default true
);

create table if not exists logs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  actor text not null,
  action text not null,
  status text not null default 'sucesso',
  tokens int,
  created_at timestamptz not null default now()
);

create table if not exists knowledge_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  title text not null,
  category text not null default 'FAQ',
  body text not null,
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now()
);

alter table documents enable row level security;
alter table integrations enable row level security;
alter table agent_configs enable row level security;
alter table logs enable row level security;
alter table knowledge_items enable row level security;

-- Same shape for every org-scoped table: members of an org (or a Profix
-- admin) can read; only members of that same org can write.
do $$
declare
  t text;
begin
  foreach t in array array['documents', 'integrations', 'logs', 'knowledge_items'] loop
    execute format('drop policy if exists "org members can view %1$s" on %1$s', t);
    execute format(
      'create policy "org members can view %1$s" on %1$s for select using (org_id = public.current_org_id() or public.is_profix_admin())',
      t
    );
    execute format('drop policy if exists "org members can write %1$s" on %1$s', t);
    execute format(
      'create policy "org members can write %1$s" on %1$s for all using (org_id = public.current_org_id() or public.is_profix_admin()) with check (org_id = public.current_org_id())',
      t
    );
  end loop;
end $$;

drop policy if exists "org members can view agent_configs" on agent_configs;
create policy "org members can view agent_configs" on agent_configs
  for select using (org_id = public.current_org_id() or public.is_profix_admin());
drop policy if exists "org members can write agent_configs" on agent_configs;
create policy "org members can write agent_configs" on agent_configs
  for all using (org_id = public.current_org_id() or public.is_profix_admin()) with check (org_id = public.current_org_id());

-- New signups (after this migration) also get the Conhecimento tab.
alter table profiles alter column permissions
  set default array['dashboard', 'documentos', 'configuracoes', 'chat', 'conhecimento'];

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
    array['dashboard', 'documentos', 'configuracoes', 'chat', 'conhecimento']
  );

  insert into agent_configs (org_id) values (v_org_id) on conflict (org_id) do nothing;

  return new;
end;
$$;

-- Existing accounts created before this migration: grant them the new tab too.
update profiles set permissions = permissions || array['conhecimento']::text[]
  where not ('conhecimento' = any(permissions));

-- Seed content for the "Teste" organization.
do $$
declare
  v_org_id uuid;
begin
  select id into v_org_id from organizations where name = 'Teste';

  insert into agent_configs (org_id) values (v_org_id) on conflict (org_id) do nothing;

  insert into integrations (org_id, name, category, description, status) values
    (v_org_id, 'Banco A — Open Finance', 'Bancário', 'Conecta extratos e saldo em tempo real via Open Finance.', 'desconectado'),
    (v_org_id, 'Banco B — Open Finance', 'Bancário', 'Conecta extratos e saldo em tempo real via Open Finance.', 'desconectado'),
    (v_org_id, 'ERP TOTVS Protheus', 'ERP', 'Sincroniza contas a pagar/receber e centros de custo.', 'desconectado'),
    (v_org_id, 'Google Sheets', 'Planilhas', 'Importa planilhas de orçamento e projeções.', 'desconectado'),
    (v_org_id, 'Contabilidade Domínio', 'Contábil', 'Importa lançamentos contábeis e fechamento mensal.', 'desconectado')
  on conflict do nothing;

  insert into knowledge_items (org_id, title, category, body, created_by_name) values
    (v_org_id, 'Como funciona o CFO Copiloto', 'FAQ', 'O chat no canto inferior direito acompanha sua navegação e responde perguntas sobre saldo, projeções e desvios. Hoje as respostas são simuladas — a leitura real de documentos via Claude é o próximo passo.', 'Profix'),
    (v_org_id, 'Boas práticas para enviar documentos', 'Treinamento', 'Na aba Documentos, descreva o contexto do arquivo (ex: "extrato consolidado usado para conciliação") — essa descrição é o que a IA vai usar para entender o documento quando a leitura automática estiver ativa.', 'Profix')
  on conflict do nothing;
end $$;

-- After creating your own account, flag it as a Profix admin to access the
-- backoffice, e.g.:
-- update profiles set is_profix_admin = true where email = 'voce@suaempresa.com';
