-- ── Align the scheduled refresh with this project's cron conventions ────────
-- Two corrections to 20260727000001, both found by inspecting what the project
-- already does rather than by assuming.
--
-- 1. It asked for a 'service_role_key' Vault secret that deliberately does not
--    exist here. The established pattern, used by the pre-existing
--    'cfo4u-sync-integrations-hourly-weekdays' job, is to authenticate with
--    the publishable key plus a shared 'x-cron-secret' header. Requiring a
--    service role key in Vault would put the most powerful credential this
--    project has somewhere it had been kept out of on purpose.
--
-- 2. The edge function no longer syncs Pluggy connections. That same hourly
--    job already calls sync-integrations every hour on weekdays, so syncing
--    here duplicated work happening 24x a day — and did it through
--    pluggy-sync-item, the per-connection manual path, rather than the
--    all-orgs one the scheduler uses. What was actually missing was the
--    classification pass over what the sync brings in, which is all this
--    function does now.

create or replace function public.trigger_scheduled_refresh()
returns void
language plpgsql
security definer
set search_path = public, extensions, vault
as $$
declare
  v_project_url  text;
  v_publishable  text;
  v_cron_secret  text;
  v_request_id   bigint;
begin
  select decrypted_secret into v_project_url
    from vault.decrypted_secrets where name = 'project_url' limit 1;

  select decrypted_secret into v_publishable
    from vault.decrypted_secrets where name = 'publishable_key' limit 1;

  select decrypted_secret into v_cron_secret
    from vault.decrypted_secrets where name = 'sync_cron_secret' limit 1;

  if v_project_url is null or v_publishable is null or v_cron_secret is null then
    raise warning 'trigger_scheduled_refresh: missing vault secrets (project_url/publishable_key/sync_cron_secret) — skipping run.';
    return;
  end if;

  -- Fire-and-forget: pg_net queues the request and returns immediately, so a
  -- successful call here says nothing about the outcome. Runs record
  -- themselves in public.logs with action='scheduled_refresh'; that is where
  -- results are read, and net._http_response holds the raw reply.
  select net.http_post(
    url     := v_project_url || '/functions/v1/scheduled-refresh',
    headers := jsonb_build_object(
      'Content-Type',   'application/json',
      'Authorization',  'Bearer ' || v_publishable,
      'x-cron-secret',  v_cron_secret
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000
  ) into v_request_id;
end;
$$;

revoke all on function public.trigger_scheduled_refresh() from public, anon, authenticated;
