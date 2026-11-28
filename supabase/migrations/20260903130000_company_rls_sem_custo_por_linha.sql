-- Tira a decisão de acesso por empresa de dentro do laço por linha.
--
-- 20260827000005 colocou `can_access_item_company(org_id, pluggy_item_id)` no
-- predicado das policies das tabelas Pluggy. O predicado está correto, mas o
-- custo não: `can_access_item_company` e `can_access_company` são
-- SECURITY DEFINER, e o planejador do Postgres **não faz inline de função
-- SECURITY DEFINER**. O que era para ser um join virou uma chamada de função
-- por linha, cada uma com até quatro subconsultas.
--
-- Medido na Timbre (22.278 transações vivas):
--
--   Bitmap Index Scan .....    2,4 ms   -- achar as linhas
--   Filter: can_access_item_company
--   Execution Time ........ 7.455 ms   -- a policy sozinha
--
-- O `statement_timeout` do role `authenticated` é 8 s. A leitura estourava o
-- limite e o PostgREST devolvia 500: nenhuma tela de Open Finance carregava
-- para a Timbre. Consulta via service role ignora RLS — por isso o problema
-- só aparecia para usuário de verdade.
--
-- A observação que resolve: das três razões que dão acesso a uma empresa, três
-- não dependem da linha nenhuma — ser ProFix admin, ser Admin da organização,
-- ou não ter nenhuma restrição por empresa. Só a quarta (ter a empresa na
-- lista de permissões) precisa olhar a linha.
--
-- Então a parte que não depende da linha vira uma função sem argumentos. Uma
-- função STABLE sem argumentos é avaliada **uma vez por consulta**, e o `or`
-- que vem depois nem chega a rodar quando ela devolve true. Para todo usuário
-- que não tem restrição por empresa — hoje, todos — o custo por linha some.
--
-- Equivalência lógica, para o registro:
--
--   can_access_company(t)  =  t is null OR U OR existe_permissao(t)
--   novo predicado         =  U OR can_access_item_company(...)
--                          =  U OR (t is null OR U OR existe_permissao(t))
--                          =  U OR t is null OR existe_permissao(t)
--
-- onde U = "acesso irrestrito". São o mesmo conjunto: ninguém ganha nem perde
-- visibilidade. O isolamento por organização segue no outro lado do `and`,
-- intocado.

-- ── A parte da decisão que não depende da linha ─────────────────────────────

create or replace function public.has_unrestricted_company_access()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_profix_admin()
    or exists (
      select 1 from profiles p
      where p.id = auth.uid() and p.role = 'Admin'
    )
    or not exists (
      select 1 from profile_companies pc
      where pc.profile_id = auth.uid()
    );
$$;

comment on function public.has_unrestricted_company_access() is
  'Acesso a todas as empresas da organização, por papel ou por ausência de '
  'restrição. Sem argumentos de propósito: assim o Postgres avalia uma vez '
  'por consulta em vez de uma vez por linha. Ver 20260903130000.';

revoke all on function public.has_unrestricted_company_access() from public;
grant execute on function public.has_unrestricted_company_access() to authenticated, service_role;

-- ── Policies reescritas com a saída rápida na frente ────────────────────────

drop policy if exists "org members can view pluggy_transactions" on public.pluggy_transactions;
create policy "org members can view pluggy_transactions"
  on public.pluggy_transactions for select
  using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and (
      public.has_unrestricted_company_access()
      or public.can_access_item_company(org_id, pluggy_item_id)
    )
  );

drop policy if exists "org members can view pluggy_accounts" on public.pluggy_accounts;
create policy "org members can view pluggy_accounts"
  on public.pluggy_accounts for select
  using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and (
      public.has_unrestricted_company_access()
      or public.can_access_item_company(org_id, pluggy_item_id)
    )
  );

drop policy if exists "org members can view pluggy_items" on public.pluggy_items;
create policy "org members can view pluggy_items"
  on public.pluggy_items for select
  using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and (
      public.has_unrestricted_company_access()
      or public.can_access_company(company_id)
    )
  );

drop policy if exists "org members can write pluggy_items" on public.pluggy_items;
create policy "org members can write pluggy_items"
  on public.pluggy_items for all
  using (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and (
      public.has_unrestricted_company_access()
      or public.can_access_company(company_id)
    )
  )
  with check (
    (org_id = public.current_org_id() or public.is_profix_admin())
    and (
      public.has_unrestricted_company_access()
      or public.can_access_company(company_id)
    )
  );
