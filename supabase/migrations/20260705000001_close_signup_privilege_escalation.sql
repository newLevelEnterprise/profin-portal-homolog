-- CRITICAL FIX: the repo (and with it, the public anon key + project URL in
-- supabase-client.js) is now public. handle_new_user() (see
-- 20260702000010_lock_signup_to_invite_only.sql) only checks that org_id is
-- *present and valid* — it still trusts the org_id, role and permissions
-- verbatim from the new user's raw_user_meta_data. Since any client can call
-- supabase.auth.signUp() directly with the public anon key, anyone who
-- learns (or guesses) an existing organization's UUID can self-register
-- with { org_id: "<that org>", role: "Admin" } and land inside it as
-- Admin — full RLS-authorized read/write access to another customer's
-- financial data. The 2026-07-02 fix only closed the missing/invalid-org_id
-- case, not an attacker-chosen valid one.
--
-- Fix: stop trusting client-supplied signup metadata for org_id/role/
-- permissions entirely. invite-user (the only legitimate way to add a user)
-- now records the intended org_id/role/permissions in this service-role-only
-- allowlist, keyed by email, before calling the Auth admin API. The trigger
-- looks the invite up by e-mail instead of reading raw_user_meta_data, and
-- rejects signup outright if no matching invite exists. The row is consumed
-- (deleted) once used, so it can't be replayed for a different account.
create table if not exists public.pending_invites (
  email       text primary key,
  org_id      uuid not null references organizations(id) on delete cascade,
  role        text not null default 'Viewer',
  permissions text[] not null default array['dashboard'],
  invited_by  uuid,
  created_at  timestamptz not null default now()
);

alter table public.pending_invites enable row level security;
-- Intentionally no policies: only the service-role key (used exclusively by
-- the invite-user edge function) can read or write this table.

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_invite public.pending_invites;
begin
  select * into v_invite from pending_invites where email = new.email;

  if v_invite is null then
    raise exception 'Signup is invite-only. Contact your organization admin for an invite.';
  end if;

  insert into profiles (id, org_id, name, email, role, permissions)
  values (
    new.id,
    v_invite.org_id,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    new.email,
    v_invite.role,
    v_invite.permissions
  );

  delete from pending_invites where email = new.email;

  return new;
end;
$$;

-- Hardening: pin an explicit search_path on the default-seed lookup
-- functions so they can't be tricked by a session-level search_path change
-- (flagged by the Supabase security advisor).
alter function public.get_default_nature_categories() set search_path = public;
alter function public.get_default_cluster_categories() set search_path = public;
alter function public.get_default_schema_nodes() set search_path = public;
