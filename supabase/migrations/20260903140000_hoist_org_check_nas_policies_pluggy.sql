-- Terceira e última parte da correção do timeout da Timbre.
--
-- 20260903133000 embrulhou `has_unrestricted_company_access()` numa subconsulta
-- escalar e resolveu metade do problema. A outra metade estava na frente do
-- meu nariz o tempo todo: `current_org_id()` e `is_profix_admin()`, que abrem
-- **todas** as policies deste banco, são `STABLE SECURITY DEFINER` também — a
-- mesma forma que o planejador não consegue fazer inline — e estão nuas.
--
-- Cada uma consulta `profiles`. Numa varredura de 22.278 linhas isso é até
-- 44.556 subconsultas para responder duas perguntas que não dependem de linha
-- nenhuma: qual é a organização do usuário, e se ele é admin da ProFix.
--
-- Medido na Timbre, com a policy de 20260903133000 já aplicada:
--
--   Filter: (... AND ((org_id = current_org_id()) OR is_profix_admin()))
--   Rows Removed by Filter: 22278
--   Execution Time ........ 1.880 ms
--
--   Filter: (((org_id = (InitPlan 1).col1) OR (InitPlan 2).col1) AND ...)
--   Execution Time ........    54 ms
--
-- E isso é só `select id`. A consulta que o dashboard faz de verdade traz 27
-- colunas, ordena por data e vem em 23 páginas disparadas em paralelo — é onde
-- 1,9 s por página vira o timeout de 8 s que o cliente via.
--
-- Só as quatro policies das tabelas Pluggy entram aqui, que são as que têm
-- volume.
--
-- Nenhuma expressão booleana muda. Só o momento em que é avaliada.

drop policy if exists "org members can view pluggy_transactions" on public.pluggy_transactions;
create policy "org members can view pluggy_transactions"
  on public.pluggy_transactions for select
  using (
    (org_id = (select public.current_org_id()) or (select public.is_profix_admin()))
    and (
      (select public.has_unrestricted_company_access())
      or public.can_access_item_company(org_id, pluggy_item_id)
    )
  );

drop policy if exists "org members can view pluggy_accounts" on public.pluggy_accounts;
create policy "org members can view pluggy_accounts"
  on public.pluggy_accounts for select
  using (
    (org_id = (select public.current_org_id()) or (select public.is_profix_admin()))
    and (
      (select public.has_unrestricted_company_access())
      or public.can_access_item_company(org_id, pluggy_item_id)
    )
  );

drop policy if exists "org members can view pluggy_items" on public.pluggy_items;
create policy "org members can view pluggy_items"
  on public.pluggy_items for select
  using (
    (org_id = (select public.current_org_id()) or (select public.is_profix_admin()))
    and (
      (select public.has_unrestricted_company_access())
      or public.can_access_company(company_id)
    )
  );

drop policy if exists "org members can write pluggy_items" on public.pluggy_items;
create policy "org members can write pluggy_items"
  on public.pluggy_items for all
  using (
    (org_id = (select public.current_org_id()) or (select public.is_profix_admin()))
    and (
      (select public.has_unrestricted_company_access())
      or public.can_access_company(company_id)
    )
  )
  with check (
    (org_id = (select public.current_org_id()) or (select public.is_profix_admin()))
    and (
      (select public.has_unrestricted_company_access())
      or public.can_access_company(company_id)
    )
  );
