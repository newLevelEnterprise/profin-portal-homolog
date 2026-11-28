-- Backfill das empresas a partir do titular real de cada conta bancária.
--
-- pluggy_accounts.raw.taxNumber traz o CNPJ do titular da conta, preenchido em
-- 11 das 13 contas em produção. Derivar daí é melhor do que uma lista fixa de
-- CNPJs neste arquivo por dois motivos: o número vem do banco de dados e não
-- de inferência, e a migration continua correta se alguém conectar outra conta
-- antes dela rodar.
--
-- Nada aqui altera transação, saldo ou classificação. Só preenche as colunas
-- de vínculo criadas na migration anterior e cria a visão padrão de cada
-- organização — que cobre a organização inteira e, por isso, mostra
-- exatamente os mesmos totais de hoje.
--
-- Idempotente: pode reexecutar sem duplicar nada.

-- ── 1. Uma empresa por CNPJ distinto encontrado nas contas ──────────────────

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
       -- Organização de CNPJ único herda o nome da organização, que é como as
       -- pessoas já se referem a ela. Com mais de um, o nome fica provisório
       -- com o CNPJ formatado, para a ProFix renomear no backoffice — inventar
       -- razão social a partir de contraparte seria adivinhação.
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

-- Escrito como junção direta com guarda de contagem, e não com min(id) sobre
-- um group by: o Postgres não tem agregado min() para uuid.
update public.documents d
   set company_id = c.id
  from public.companies c
 where c.org_id = d.org_id
   and d.company_id is null
   and (select count(*) from public.companies outras where outras.org_id = d.org_id) = 1;

-- ── 4. Visão padrão: a organização inteira ──────────────────────────────────
--
-- is_all = true significa "não filtra por empresa nenhuma". É o que garante
-- que a tela continue mostrando exatamente o que mostra hoje, inclusive as
-- linhas que ainda não têm empresa vinculada.

insert into public.views (org_id, name, is_all, is_default)
select o.id, 'Organização inteira', true, true
from public.organizations o
where not exists (select 1 from public.views v where v.org_id = o.id and v.is_default);

-- ── 5. Uma visão por empresa, onde há mais de uma ───────────────────────────
--
-- A organização com vários CNPJs ganha o recorte individual de cada um já
-- pronto, que é o que ela não conseguia enxergar antes.
--
-- A visão e o vínculo são criados na mesma instrução, ligados pelo id devolvido
-- por RETURNING. Ligar por nome quebraria a idempotência: bastaria alguém
-- renomear a empresa no backoffice para a reexecução criar uma visão duplicada.
--
-- A guarda é "esta empresa ainda não está em nenhuma visão", que continua
-- verdadeira depois de qualquer renomeação.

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
