-- A organização de teste cadastrada no servidor passa a ver a customização
-- que a Timbre já tem: layout v1 da Visão Geral, aba Fluxo de caixa,
-- importação da base de pagamentos do ERP e o rótulo padrão das entradas.
--
-- Casada por nome, como as migrations da Timbre. No servidor essa organização
-- se chama "Clone de teste" (usuário teste.portal@newlevelenterprise.com).
-- Se ela não existir (banco local, staging), o bloco não faz nada.
--
-- As regras de fornecedor e a reclassificação de lançamentos da Timbre ficam
-- de fora. Aquilo é o plano de contas dela; aqui só se libera o acesso.

do $$
declare
  v_org_id uuid;
  v_max_order integer;
begin
  select id into v_org_id from public.organizations where name = 'Clone de teste' limit 1;
  if v_org_id is null then
    raise notice 'Org "Clone de teste" not found — skipping customization.';
    return;
  end if;

  update public.organizations
     set dashboard_layout = 'v1',
         cash_view_enabled = true,
         erp_payment_import_enabled = true,
         inflow_cluster_label = coalesce(inflow_cluster_label, 'Clientes diversos')
   where id = v_org_id;

  -- O rótulo "Clientes diversos" só vira categoria quando a linha existe.
  -- "Captações" é o par que a mesma customização usa para crédito de empréstimo.
  select coalesce(max(sort_order), 0) into v_max_order
    from public.cluster_categories
   where org_id = v_org_id;

  insert into public.cluster_categories (org_id, name, sort_order)
  select v_org_id, n.name, v_max_order + n.ord
    from (values ('Clientes diversos', 1), ('Captações', 2)) as n(name, ord)
   where not exists (
     select 1 from public.cluster_categories c
      where c.org_id = v_org_id and c.name = n.name
   );
end $$;
