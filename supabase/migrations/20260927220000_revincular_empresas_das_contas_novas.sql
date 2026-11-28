-- Repete o backfill de 20260827000003 sobre as contas que chegaram depois dele.
--
-- Por que uma migration nova e não reexecutar a antiga: migration aplicada é
-- append-only. E por que repetir: aquela derivou tudo de
-- `pluggy_accounts.raw.taxNumber`, que é o titular real da conta, e rodou em
-- 27/08. Contas que só passaram a ter esse campo preenchido depois ficaram de
-- fora: sem empresa, sem vínculo de conexão e sem visão padrão.
--
-- Essa defasagem não é acidente deste caso, é a forma do problema: conta nova
-- entra a qualquer momento, e o backfill só enxerga o que existia quando
-- rodou. É por isso que o corpo abaixo é idêntico ao original em vez de uma
-- lista de CNPJs — ele continua correto para quem conectar amanhã, e pode ser
-- repetido de novo quando isso acontecer.
--
-- Nada aqui altera transação, saldo ou classificação. Só preenche colunas de
-- vínculo e cria a visão que cobre a organização inteira — que, por não
-- filtrar empresa nenhuma, mostra exatamente os mesmos totais de hoje.
--
-- Idempotente: pode reexecutar sem duplicar nada.

-- ── 1. Uma empresa por CNPJ distinto encontrado nas contas ──────────────────
--
-- Hoje isto não insere nada: as empresas que faltavam foram criadas à mão em
-- 27/09, com os mesmos CNPJs que sairiam daqui. Fica no arquivo porque a migration
-- precisa funcionar sozinha — quem rodar isto num banco restaurado de antes
-- daquele dia precisa das empresas, e a guarda impede duplicata.

with titulares as (
  select distinct
         a.org_id,
         regexp_replace(a.raw #>> '{taxNumber}', '\D', '', 'g') as cnpj
  from public.pluggy_accounts a
  where a.raw #>> '{taxNumber}' is not null
),
validos as (
  select org_id, cnpj from titulares where cnpj ~ '^\d{14}$'
),
contagem as (
  select org_id, count(*) as quantos from validos group by org_id
)
insert into public.companies (org_id, name, cnpj)
select v.org_id,
       case
         when c.quantos = 1 then o.name
         else o.name || ' — ' || substr(v.cnpj,1,2) || '.' || substr(v.cnpj,3,3) || '.' ||
              substr(v.cnpj,6,3) || '/' || substr(v.cnpj,9,4) || '-' || substr(v.cnpj,13,2)
       end,
       v.cnpj
from validos v
join contagem c on c.org_id = v.org_id
join public.organizations o on o.id = v.org_id
where not exists (
  select 1 from public.companies existente
  where existente.org_id = v.org_id and existente.cnpj = v.cnpj
);

-- ── 2. Vincular cada conexão à empresa do titular das suas contas ───────────
--
-- Só toca conexão com `company_id` nulo. Vínculo que alguém já corrigiu no
-- backoffice é decisão humana e não é sobrescrito por inferência.

with item_cnpj as (
  select a.org_id,
         a.pluggy_item_id,
         count(distinct regexp_replace(a.raw #>> '{taxNumber}', '\D', '', 'g')) as cnpjs,
         min(regexp_replace(a.raw #>> '{taxNumber}', '\D', '', 'g')) as cnpj
  from public.pluggy_accounts a
  where a.raw #>> '{taxNumber}' is not null
  group by a.org_id, a.pluggy_item_id
)
update public.pluggy_items i
   set company_id = c.id
  from item_cnpj ic
  join public.companies c on c.org_id = ic.org_id and c.cnpj = ic.cnpj
 where i.org_id = ic.org_id
   and i.pluggy_item_id = ic.pluggy_item_id
   and i.company_id is null
   -- Conexão cujas contas apontam para CNPJs diferentes não é vinculada
   -- automaticamente: seria um chute. Fica para revisão no backoffice.
   and ic.cnpjs = 1
   and ic.cnpj ~ '^\d{14}$';

-- ── 3. Documentos, só onde não há ambiguidade ───────────────────────────────

update public.documents d
   set company_id = c.id
  from public.companies c
 where c.org_id = d.org_id
   and d.company_id is null
   and (select count(*) from public.companies outras where outras.org_id = d.org_id) = 1;

-- ── 4. Visão padrão: a organização inteira ──────────────────────────────────
--
-- `is_all = true` não filtra por empresa nenhuma, então a tela continua
-- mostrando o que mostra hoje — inclusive as conexões que seguem sem vínculo,
-- que são a maioria: das 59 conexões em produção, só 6 têm conta com titular
-- detectável. As outras nunca sincronizaram contas.

insert into public.views (org_id, name, is_all, is_default)
select o.id, 'Organização inteira', true, true
from public.organizations o
where not exists (select 1 from public.views v where v.org_id = o.id and v.is_default);

-- ── 5. Uma visão por empresa, onde há mais de uma ───────────────────────────

with alvo as (
  select c.id as company_id, c.org_id, c.name
  from public.companies c
  where (select count(*) from public.companies outras where outras.org_id = c.org_id) > 1
    and not exists (select 1 from public.view_companies vc where vc.company_id = c.id)
),
nova_visao as (
  insert into public.views (org_id, name, is_all, is_default)
  select a.org_id, a.name, false, false
  from alvo a
  where not exists (
    select 1 from public.views v where v.org_id = a.org_id and v.name = a.name
  )
  returning id, org_id, name
)
insert into public.view_companies (view_id, company_id)
select nv.id, a.company_id
from nova_visao nv
join alvo a on a.org_id = nv.org_id and a.name = nv.name
on conflict do nothing;
