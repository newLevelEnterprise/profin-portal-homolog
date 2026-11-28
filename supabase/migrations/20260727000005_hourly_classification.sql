-- ── Classification follows the sync, hourly ─────────────────────────────────
-- The pre-existing 'cfo4u-sync-integrations-hourly-weekdays' job pulls new
-- transactions every hour on weekdays. Classification ran twice a day, which
-- left a window of up to seven hours where freshly synced transactions had no
-- cash-flow verdict — and during that window a transfer between two of the
-- org's own accounts is counted on both sides, inflating entradas and saídas.
--
-- Running ten minutes past the hour puts it just behind each sync rather than
-- competing with it. The cost is small and self-limiting: classify-transactions
-- only processes rows still missing an axis, so on an hour with nothing new
-- there is nothing to do, and the cash-flow recompute is a single pass per org.

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise warning 'pg_cron is not installed — skipping schedule change.';
    return;
  end if;

  -- The two twice-daily jobs are replaced by one hourly job, so the old names
  -- have to go or they would keep firing alongside it.
  perform cron.unschedule('dashboard-refresh-morning')
    where exists (select 1 from cron.job where jobname = 'dashboard-refresh-morning');

  perform cron.unschedule('dashboard-refresh-afternoon')
    where exists (select 1 from cron.job where jobname = 'dashboard-refresh-afternoon');

  perform cron.unschedule('dashboard-refresh-hourly')
    where exists (select 1 from cron.job where jobname = 'dashboard-refresh-hourly');

  perform cron.schedule(
    'dashboard-refresh-hourly',
    '10 * * * 1-5',
    'select public.trigger_scheduled_refresh()'
  );
end;
$$;
