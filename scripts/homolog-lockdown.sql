-- Roda só no banco nexus-homolog, depois das migrations.
-- Não faz parte de supabase/migrations: o deploy de produção não pode aplicá-lo.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron ausente; nada a desligar.';
    return;
  end if;

  perform cron.unschedule(jobid)
  from cron.job
  where jobname in (
    'dashboard-refresh-hourly',
    'dashboard-refresh-morning',
    'dashboard-refresh-afternoon',
    'cfo4u-sync-integrations-hourly-weekdays'
  );
end;
$$;
