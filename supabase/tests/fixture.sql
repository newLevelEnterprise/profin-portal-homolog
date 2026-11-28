-- Fixture com o formato das tabelas de produção que as migrations de
-- empresas e visões dependem, mais dados de exemplo:
-- Timbre com dois CNPJs, Empresa B e Empresa C com um, Empresa D só com documentos
-- (nenhuma conta, logo nenhum CNPJ derivável) e Empresa E vazia.
--
-- Como usar: ver supabase/tests/README.md

create schema if not exists auth;
create table auth.users (id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;

create table public.organizations (
  id uuid primary key default gen_random_uuid(), name text not null,
  plan text, status text default 'ativa', created_at timestamptz default now());

create table public.profiles (
  id uuid primary key, org_id uuid references public.organizations(id),
  name text, email text, role text, permissions jsonb, is_profix_admin boolean default false);

create table public.pluggy_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id),
  pluggy_item_id text not null, connector_name text, status text,
  constraint pluggy_items_org_id_pluggy_item_id_key unique (org_id, pluggy_item_id));

create table public.pluggy_accounts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id),
  pluggy_item_id text not null, name text, owner text, raw jsonb);

create table public.pluggy_transactions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id),
  pluggy_item_id text not null, description text, amount numeric,
  counterparty_document text, deleted_at timestamptz);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id),
  name text not null, type text not null default 'Balancete',
  description text not null default '', status text not null default 'concluido');

create or replace function public.current_org_id() returns uuid
  language sql stable security definer set search_path = public
  as $$ select org_id from profiles where id = auth.uid() $$;

create or replace function public.is_profix_admin() returns boolean
  language sql stable security definer set search_path = public
  as $$ select coalesce((select is_profix_admin from profiles where id = auth.uid()), false) $$;

-- Dados de exemplo
insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111','Timbre'),
  ('22222222-2222-2222-2222-222222222222','Empresa B'),
  ('33333333-3333-3333-3333-333333333333','Empresa C'),
  ('44444444-4444-4444-4444-444444444444','Empresa D'),
  ('55555555-5555-5555-5555-555555555555','Empresa E');

-- Timbre: 2 CNPJs em 2 conexões vivas + 1 conexão morta sem conta
insert into public.pluggy_items (org_id, pluggy_item_id, status) values
  ('11111111-1111-1111-1111-111111111111','item-tbrh','UPDATED'),
  ('11111111-1111-1111-1111-111111111111','item-tec','UPDATED'),
  ('11111111-1111-1111-1111-111111111111','item-morto','deleted'),
  ('22222222-2222-2222-2222-222222222222','item-b','UPDATED'),
  ('33333333-3333-3333-3333-333333333333','item-c','UPDATED'),
  ('44444444-4444-4444-4444-444444444444','item-d-morto','deleted');

insert into public.pluggy_accounts (org_id, pluggy_item_id, name, raw) values
  ('11111111-1111-1111-1111-111111111111','item-tbrh','Itau',  '{"taxNumber":"04.159.780/0001-78"}'),
  ('11111111-1111-1111-1111-111111111111','item-tbrh','Caixa', '{"taxNumber":"04.159.780/0001-78"}'),
  ('11111111-1111-1111-1111-111111111111','item-tbrh','Cartao','{}'),
  ('11111111-1111-1111-1111-111111111111','item-tec','Bradesco','{"taxNumber":"01.315.540/0001-27"}'),
  ('22222222-2222-2222-2222-222222222222','item-b','Inter','{"taxNumber":"12.345.678/0001-95"}'),
  ('33333333-3333-3333-3333-333333333333','item-c','Nubank','{"taxNumber":"98.765.432/0001-98"}');

insert into public.pluggy_transactions (org_id, pluggy_item_id, description, amount) values
  ('11111111-1111-1111-1111-111111111111','item-tbrh','TED TBRH 1', -100),
  ('11111111-1111-1111-1111-111111111111','item-tbrh','TED TBRH 2', 200),
  ('11111111-1111-1111-1111-111111111111','item-tec','PIX Timbre Tec', 50);

-- Empresa D: só documentos, nenhuma conta (não dá para derivar CNPJ)
insert into public.documents (org_id, name) values
  ('44444444-4444-4444-4444-444444444444','Balancete 01.2026'),
  ('44444444-4444-4444-4444-444444444444','Balancete 02.2026'),
  ('22222222-2222-2222-2222-222222222222','Balancete Empresa B 01/2026');
