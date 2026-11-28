-- Correção da correção: envolver a checagem de acesso numa subconsulta escalar.
--
-- 20260903130000 moveu a parte da decisão que não depende da linha para
-- `has_unrestricted_company_access()`, sem argumentos, esperando que o Postgres
-- a avaliasse uma vez por consulta. Isso estava errado sobre o mecanismo.
--
-- STABLE garante que a função devolve o mesmo valor dentro de uma consulta —
-- **não** obriga o planejador a chamá-la uma vez só. Uma chamada de função nua
-- no `where` continua sendo avaliada por linha. O que vira InitPlan é uma
-- **subconsulta escalar**: `(select f())`.
--
-- Medido na Timbre (22.278 transações vivas), com a policy já em produção:
--
--   Filter: (has_unrestricted_company_access() OR can_access_item_company(...))
--   Execution Time ........ 2.501 ms      -- por linha, sem InitPlan
--
--   Filter: ((InitPlan 1).col1 OR can_access_item_company(...))
--   InitPlan 1 -> Result (actual time=1.256..1.257 rows=1 loops=1)
--   Execution Time ........    24 ms      -- uma vez, com a subconsulta
--
-- O `loops=1` é a diferença. 2,5 s já não estourava o statement_timeout de 8 s,
-- então as telas voltaram — mas com essa folga o problema volta assim que o
-- volume crescer. 24 ms tira a policy da conta de vez.
--
-- Nada muda em quem enxerga o quê: é a mesma expressão booleana, só avaliada
-- em outro momento do plano.

drop policy if exists "org members can view pluggy_transactions" on public.pluggy_transactions;
create policy "org members can view pluggy_transactions"
  on public.pluggy_transactions for select
  using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and (
      (select public.has_unrestricted_company_access())
      or public.can_access_item_company(org_id, pluggy_item_id)
    )
  );

drop policy if exists "org members can view pluggy_accounts" on public.pluggy_accounts;
create policy "org members can view pluggy_accounts"
  on public.pluggy_accounts for select
  using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and (
      (select public.has_unrestricted_company_access())
      or public.can_access_item_company(org_id, pluggy_item_id)
    )
  );

drop policy if exists "org members can view pluggy_items" on public.pluggy_items;
create policy "org members can view pluggy_items"
  on public.pluggy_items for select
  using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and (
      (select public.has_unrestricted_company_access())
      or public.can_access_company(company_id)
    )
  );

drop policy if exists "org members can write pluggy_items" on public.pluggy_items;
create policy "org members can write pluggy_items"
  on public.pluggy_items for all
  using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and (
      (select public.has_unrestricted_company_access())
      or public.can_access_company(company_id)
    )
  )
  with check (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and (
      (select public.has_unrestricted_company_access())
      or public.can_access_company(company_id)
    )
  );
