-- Acesso por empresa aplicado às tabelas Pluggy.
--
-- Restringir um usuário a algumas empresas é controle de acesso, não filtro
-- de tela: sem servidor de aplicação, quem aplica é a RLS. Sem
-- isto, um usuário restrito à empresa A leria as transações da empresa B
-- direto pela API REST com a chave anônima pública.
--
-- Esta migration precisa estar aplicada ANTES de existir qualquer tela que
-- crie linhas em profile_companies. Enquanto essa tabela está vazia,
-- can_access_company devolve true para todo mundo e isto é um no-op.
--
-- pluggy_accounts e pluggy_transactions não têm company_id: a empresa é
-- derivada pelo pluggy_item_id, para que as quatro Edge Functions da Pluggy
-- que gravam essas linhas — sem código-fonte neste repositório —
-- não precisem de alteração.
--
-- Custo medido sobre 20.438 transações vivas: 27 ms.
-- O planner resolve o subselect como hash join usando o índice único
-- (org_id, pluggy_item_id), que já existe.

create or replace function public.can_access_item_company(p_org_id uuid, p_pluggy_item_id text)
returns boolean
language sql stable security definer set search_path = public
as $$
  -- Conexão que não existe, ou que ainda não foi vinculada a uma empresa,
  -- devolve true: é o comportamento de hoje, e a fronteira de organização
  -- continua sendo aplicada pelo outro lado do predicado.
  select public.can_access_company((
    select i.company_id
    from public.pluggy_items i
    where i.org_id = p_org_id and i.pluggy_item_id = p_pluggy_item_id
    limit 1
  ));
$$;

-- ── pluggy_items e documents: têm company_id direto ─────────────────────────
--
-- O WITH CHECK ganha `or is_profix_admin()`, o que a policy anterior não tinha.
-- Sem isso o backoffice não funcionaria: o admin ProFix tem org_id próprio,
-- então current_org_id() devolve a organização DELE, e vincular uma conexão
-- da Timbre a uma empresa seria recusado para ele. É um alargamento
-- deliberado, e é o que a operação da plataforma exige.

drop policy if exists "org members can view pluggy_items" on public.pluggy_items;
create policy "org members can view pluggy_items" on public.pluggy_items
  for select using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_company(company_id)
  );

drop policy if exists "org members can write pluggy_items" on public.pluggy_items;
create policy "org members can write pluggy_items" on public.pluggy_items
  for all using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_company(company_id)
  )
  with check (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_company(company_id)
  );

drop policy if exists "org members can view documents" on public.documents;
create policy "org members can view documents" on public.documents
  for select using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_company(company_id)
  );

drop policy if exists "org members can write documents" on public.documents;
create policy "org members can write documents" on public.documents
  for all using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_company(company_id)
  )
  with check (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_company(company_id)
  );

-- ── pluggy_accounts e pluggy_transactions: empresa derivada ─────────────────

drop policy if exists "org members can view pluggy_accounts" on public.pluggy_accounts;
create policy "org members can view pluggy_accounts" on public.pluggy_accounts
  for select using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_item_company(org_id, pluggy_item_id)
  );

drop policy if exists "org members can write pluggy_accounts" on public.pluggy_accounts;
create policy "org members can write pluggy_accounts" on public.pluggy_accounts
  for all using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_item_company(org_id, pluggy_item_id)
  )
  with check (org_id = public.current_org_id());

drop policy if exists "org members can view pluggy_transactions" on public.pluggy_transactions;
create policy "org members can view pluggy_transactions" on public.pluggy_transactions
  for select using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_item_company(org_id, pluggy_item_id)
  );

drop policy if exists "org members can write pluggy_transactions" on public.pluggy_transactions;
create policy "org members can write pluggy_transactions" on public.pluggy_transactions
  for all using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and public.can_access_item_company(org_id, pluggy_item_id)
  )
  with check (org_id = public.current_org_id());
