-- ── Twice-daily scheduled refresh ────────────────────────────────────────────
-- Runs the Open Finance sync + transaction classification at 08:00 and 16:00
-- America/Sao_Paulo, Monday to Friday, so the dashboard is already up to date
-- when people open it instead of paying for a cold fetch on arrival.
--
-- Cron expressions here are UTC, which is how pg_cron interprets them
-- regardless of the session timezone. Brazil has had no DST since 2019, so
-- America/Sao_Paulo is a fixed UTC-3 and the mapping is stable year-round:
--   08:00 BRT -> 11:00 UTC
--   16:00 BRT -> 19:00 UTC
-- If Brazil ever reinstates DST these two lines are what needs revisiting.

-- pg_cron and pg_net are both Supabase-provided but not enabled by default on
-- every project. Enabling them is wrapped so a project without them available
-- gets a loud warning rather than a failed migration that blocks every other
-- deploy behind it.
do $$
begin
  create extension if not exists pg_cron with schema extensions;
exception when others then
  raise warning 'Could not enable pg_cron (%). The scheduled refresh will NOT run until this is enabled.', sqlerrm;
end;
$$;

do $$
begin
  create extension if not exists pg_net with schema extensions;
exception when others then
  raise warning 'Could not enable pg_net (%). The scheduled refresh will NOT run until this is enabled.', sqlerrm;
end;
$$;

-- Reads its own credentials from Vault rather than having them written into
-- migration history. Two secrets are required, and the job is a deliberate
-- no-op until both exist:
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('<service-role-key>',        'service_role_key');
create or replace function public.trigger_scheduled_refresh()
returns void
language plpgsql
security definer
set search_path = public, extensions, vault
as $$
declare
  v_project_url text;
  v_service_key text;
  v_request_id  bigint;
begin
  select decrypted_secret into v_project_url
    from vault.decrypted_secrets where name = 'project_url' limit 1;

  select decrypted_secret into v_service_key
    from vault.decrypted_secrets where name = 'service_role_key' limit 1;

  if v_project_url is null or v_service_key is null then
    raise warning 'trigger_scheduled_refresh: missing vault secrets project_url/service_role_key — skipping run.';
    return;
  end if;

  -- Fire-and-forget: pg_net queues the request and returns immediately. The
  -- edge function budgets its own wall clock and writes a row to public.logs
  -- with action='scheduled_refresh', which is where a run's outcome is
  -- inspected — not here, since this call cannot see the response.
  select net.http_post(
    url     := v_project_url || '/functions/v1/scheduled-refresh',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || v_service_key,
      'apikey',        v_service_key
    ),
    body    := '{}'::jsonb
  ) into v_request_id;
end;
$$;

revoke all on function public.trigger_scheduled_refresh() from public, anon, authenticated;

-- Re-registering the jobs is made idempotent by unscheduling first, so this
-- migration can be re-applied without stacking duplicate schedules.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise warning 'pg_cron is not installed — skipping schedule registration.';
    return;
  end if;

  perform cron.unschedule('dashboard-refresh-morning')
    where exists (select 1 from cron.job where jobname = 'dashboard-refresh-morning');

  perform cron.unschedule('dashboard-refresh-afternoon')
    where exists (select 1 from cron.job where jobname = 'dashboard-refresh-afternoon');

  perform cron.schedule(
    'dashboard-refresh-morning',
    '0 11 * * 1-5',
    'select public.trigger_scheduled_refresh()'
  );

  perform cron.schedule(
    'dashboard-refresh-afternoon',
    '0 19 * * 1-5',
    'select public.trigger_scheduled_refresh()'
  );
end;
$$;
