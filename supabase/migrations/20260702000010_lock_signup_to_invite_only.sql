-- CRITICAL FIX: handle_new_user() previously trusted org_name from the raw
-- signup metadata to auto-create-or-join an organization, and trusted an
-- arbitrary `role` from that same metadata (defaulting to 'Admin'). Since
-- the anon key is public and any client can call supabase.auth.signUp()
-- directly (bypassing this app's UI, which has no signup form), anyone
-- could self-register with { org_name: "<existing org>" } and land inside
-- that organization as Admin — full read/write access to another
-- customer's financial data.
--
-- The invite-user edge function (the only supported way to add users)
-- always sets org_id explicitly in user_metadata after verifying the
-- caller is an admin of that org. So: require org_id to be present and to
-- reference a real organization; reject everything else. This closes the
-- hole at the database layer regardless of the Auth "allow signups"
-- dashboard toggle (which should also be disabled, but this does not
-- depend on it).
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_org_id      uuid;
  v_role        text;
  v_permissions text[];
begin
  v_org_id := (new.raw_user_meta_data->>'org_id')::uuid;

  if v_org_id is null then
    raise exception 'Signup is invite-only. Contact your organization admin for an invite.';
  end if;

  if not exists (select 1 from organizations where id = v_org_id) then
    raise exception 'Invalid organization.';
  end if;

  v_role := coalesce(new.raw_user_meta_data->>'role', 'Viewer');

  select array(
    select jsonb_array_elements_text(
      coalesce(new.raw_user_meta_data->'permissions', '["dashboard"]'::jsonb)
    )
  ) into v_permissions;

  if v_permissions is null or array_length(v_permissions, 1) is null then
    v_permissions := array['dashboard'];
  end if;

  insert into profiles (id, org_id, name, email, role, permissions)
  values (
    new.id,
    v_org_id,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    new.email,
    v_role,
    v_permissions
  );

  return new;
end;
$$;
