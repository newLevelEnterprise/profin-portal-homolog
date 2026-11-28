-- Verificações do backfill de empresas e visões. Toda consulta abaixo devolve
-- uma linha com `ok` — qualquer `f` é falha.
\echo '== empresas derivadas do taxNumber das contas =='
select count(*) = 4 as ok, count(*) as encontrado, 4 as esperado from companies;

\echo '== a Timbre nasce com duas empresas =='
select count(*) = 2 as ok from companies
 where org_id = '11111111-1111-1111-1111-111111111111';

\echo '== toda organização tem exatamente uma visão padrão, e ela cobre tudo =='
select count(*) = (select count(*) from organizations) as ok
  from views where is_default and is_all;

\echo '== nenhuma conexão viva ficou sem empresa =='
select count(*) = 0 as ok from pluggy_items
 where status <> 'deleted' and company_id is null
   and exists (select 1 from pluggy_accounts a
                where a.pluggy_item_id = pluggy_items.pluggy_item_id
                  and a.raw #>> '{taxNumber}' is not null);

\echo '== nenhum vínculo atravessou organização =='
select count(*) = 0 as ok from pluggy_items i
  join companies c on c.id = i.company_id where c.org_id <> i.org_id;
select count(*) = 0 as ok from documents d
  join companies c on c.id = d.company_id where c.org_id <> d.org_id;

\echo '== organização sem CNPJ derivável não ganha empresa nem vínculo forçado =='
select count(*) = 0 as ok from companies
 where org_id = '44444444-4444-4444-4444-444444444444';
select count(*) = 0 as ok from documents
 where org_id = '44444444-4444-4444-4444-444444444444' and company_id is not null;
