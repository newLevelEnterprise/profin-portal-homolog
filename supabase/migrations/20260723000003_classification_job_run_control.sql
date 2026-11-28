-- Adds run ownership + cancellation to classification_jobs. Without this,
-- nothing stopped two classify-transactions runs from firing for the same
-- org at once (e.g. two tabs, or "Continuar" clicked while a fresh run was
-- also started) and stepping on each other's cursor, and there was no way
-- to stop a run that was already in flight.
--
-- run_id identifies one logical run across all its batches — the client
-- generates it once per fresh run (or reuses an existing job's run_id when
-- resuming), and classify-transactions refuses to start a *different*
-- run_id for the same org while one is genuinely active (status='running'
-- and updated recently), and checks its own run_id's status before doing
-- any work each batch so a "Parar" click (which flips status to
-- 'cancelled') is honored by the in-flight loop within one batch.

alter table classification_jobs add column if not exists run_id uuid;

alter table classification_jobs drop constraint if exists classification_jobs_status_check;
alter table classification_jobs add constraint classification_jobs_status_check
  check (status in ('running', 'done', 'cancelled'));
