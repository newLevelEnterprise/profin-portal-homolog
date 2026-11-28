-- Versiona as policies de RLS que já vigoram em produção para as tabelas
-- Pluggy, que até aqui existiam apenas no banco.
--
-- Contexto: a revisão de arquitetura de 2026-08-27 apontou que
-- pluggy_items, pluggy_accounts e pluggy_transactions — que guardam o extrato
-- bancário completo dos clientes — não tinham nenhum `enable row level
-- security` nem `create policy` em nenhum arquivo deste repositório. A
-- verificação contra o banco real (pg_class.relrowsecurity + pg_policies)
-- mostrou que RLS está habilitado e as policies existem: o isolamento entre
-- organizações está correto. O que faltava era o versionamento.
--
-- Esta migration é intencionalmente um NO-OP em produção. Ela reproduz
-- exatamente o que já está aplicado, para que:
--   1. o isolamento passe a ser revisável num pull request;
--   2. um ambiente novo (`supabase db reset`) nasça com as mesmas regras em
--      vez de nascer sem nenhuma;
--   3. uma alteração futura nessas policies apareça como diff.
--
--
--
-- As tabelas em si ainda não têm DDL versionado (esse é o passo seguinte, e
-- precisa vir de um pg_dump, não de engenharia reversa). Por isso cada bloco
-- é guardado por to_regclass: num ambiente onde a tabela ainda não exista,
-- esta migration não falha — apenas não faz nada.

do $$
begin
  if to_regclass('public.pluggy_items') is not null then
    alter table public.pluggy_items enable row level security;

    drop policy if exists "org members can view pluggy_items" on public.pluggy_items;
    create policy "org members can view pluggy_items"
      on public.pluggy_items
      for select
      using (org_id = public.current_org_id() or public.is_profix_admin());

    -- Escrita é necessária aqui: ao concluir o Pluggy Connect, o navegador
    -- grava o item recém-conectado (settings.js, onSuccess). O with_check sem
    -- is_profix_admin() é deliberado — impede gravar em outra organização
    -- mesmo para quem enxerga todas.
    drop policy if exists "org members can write pluggy_items" on public.pluggy_items;
    create policy "org members can write pluggy_items"
      on public.pluggy_items
      for all
      using (org_id = public.current_org_id() or public.is_profix_admin())
      with check (org_id = public.current_org_id());
  end if;
end;
$$;

do $$
begin
  if to_regclass('public.pluggy_accounts') is not null then
    alter table public.pluggy_accounts enable row level security;

    drop policy if exists "org members can view pluggy_accounts" on public.pluggy_accounts;
    create policy "org members can view pluggy_accounts"
      on public.pluggy_accounts
      for select
      using (org_id = public.current_org_id() or public.is_profix_admin());

    drop policy if exists "org members can write pluggy_accounts" on public.pluggy_accounts;
    create policy "org members can write pluggy_accounts"
      on public.pluggy_accounts
      for all
      using (org_id = public.current_org_id() or public.is_profix_admin())
      with check (org_id = public.current_org_id());
  end if;
end;
$$;

do $$
begin
  if to_regclass('public.pluggy_transactions') is not null then
    alter table public.pluggy_transactions enable row level security;

    drop policy if exists "org members can view pluggy_transactions" on public.pluggy_transactions;
    create policy "org members can view pluggy_transactions"
      on public.pluggy_transactions
      for select
      using (org_id = public.current_org_id() or public.is_profix_admin());

    drop policy if exists "org members can write pluggy_transactions" on public.pluggy_transactions;
    create policy "org members can write pluggy_transactions"
      on public.pluggy_transactions
      for all
      using (org_id = public.current_org_id() or public.is_profix_admin())
      with check (org_id = public.current_org_id());
  end if;
end;
$$;

-- integration_sync_runs fica de fora de propósito: é gravada e lida pela
-- sincronização no servidor.
