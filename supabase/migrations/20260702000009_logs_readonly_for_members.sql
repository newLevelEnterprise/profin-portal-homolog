-- The generic org-scoped policy loop in 002_content_and_admin.sql granted
-- org members INSERT/UPDATE/DELETE on `logs` (policy "org members can write
-- logs", created FOR ALL). That means any authenticated org member could
-- forge success/error rows or delete their own token-usage history — the
-- exact table the backoffice now uses to measure and cap token consumption.
--
-- Logs should only ever be written by edge functions via the service-role
-- key, which bypasses RLS entirely. Members should only be able to read
-- their own org's logs (already covered by "org members can view logs").
drop policy if exists "org members can write logs" on public.logs;
