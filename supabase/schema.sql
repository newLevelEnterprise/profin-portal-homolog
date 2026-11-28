-- Profix / FinPilot — real organizations & users structure
-- Run this once in the Supabase SQL editor (Project → SQL Editor → New query → Run).
-- Safe to re-run: uses "if not exists" / "or replace" everywhere.

create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  plan text not null default 'Starter',
  status text not null default 'ativa',
  created_at timestamptz not null default now()
);

create table if not exists profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  org_id uuid not null references organizations (id) on delete cascade,
  name text,
  email text not null,
  role text not null default 'Admin',
  permissions text[] not null default array['dashboard', 'documentos', 'configuracoes', 'chat'],
  is_profix_admin boolean not null default false,
  created_at timestamptz not null default now()
);

alter table organizations enable row level security;
alter table profiles enable row level security;

-- Helper functions (security definer so they can read profiles without
-- triggering recursive RLS checks on the policies that call them).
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

drop policy if exists "org members can view their org" on organizations;
create policy "org members can view their org" on organizations
  for select using (id = public.current_org_id() or public.is_profix_admin());

drop policy if exists "profix admin manage orgs" on organizations;
create policy "profix admin manage orgs" on organizations
  for all using (public.is_profix_admin());

drop policy if exists "users can view org peers" on profiles;
create policy "users can view org peers" on profiles
  for select using (org_id = public.current_org_id() or id = auth.uid() or public.is_profix_admin());

drop policy if exists "users can update own profile" on profiles;
create policy "users can update own profile" on profiles
  for update using (id = auth.uid());

drop policy if exists "profix admin manage profiles" on profiles;
create policy "profix admin manage profiles" on profiles
  for all using (public.is_profix_admin());

-- Auto-create a profile (and the org, if needed) whenever someone signs up.
-- The org name comes from user_metadata.org_name (defaults to "Teste").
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

-- Seed the first real organization.
insert into organizations (name, plan, status)
values ('Teste', 'Starter', 'ativa')
on conflict (name) do nothing;
