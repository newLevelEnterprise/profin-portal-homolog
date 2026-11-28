-- Verificações do acesso por empresa. Toda consulta devolve `ok` — `f` é falha.
--
-- Precisa do cenário montado em README.md (papel `authenticated`, perfis e uma
-- linha em profile_companies restringindo um usuário).
--
-- Cada bloco é uma transação explícita de propósito: `set local role` fora de
-- transação não tem efeito nenhum, e o arquivo passaria a rodar como
-- superusuário — que ignora RLS. Um teste de RLS que roda como superusuário
-- não testa nada e ainda por cima passa.

\echo '== usuário SEM restrição vê todas as transações da organização =='
begin;
  set local role authenticated;
  select set_config('teste.uid','aaaaaaaa-0000-0000-0000-000000000002',true) is not null as _;
  select count(*) = 3 as ok, count(*) as viu from pluggy_transactions;
commit;

\echo '== usuário RESTRITO a uma empresa não vê as transações da outra =='
begin;
  set local role authenticated;
  select set_config('teste.uid','aaaaaaaa-0000-0000-0000-000000000003',true) is not null as _;
  select count(*) = 2 as ok, count(*) as viu from pluggy_transactions;
  select count(*) = 0 as ok from pluggy_transactions where pluggy_item_id = 'item-tec';
  select count(*) = 3 as ok, count(*) as viu from pluggy_accounts;
  select count(*) = 1 as ok, count(*) as viu from companies;
commit;

\echo '== admin da organização continua vendo tudo =='
begin;
  set local role authenticated;
  select set_config('teste.uid','aaaaaaaa-0000-0000-0000-000000000001',true) is not null as _;
  select count(*) = 3 as ok from pluggy_transactions;
  select count(*) = 2 as ok from companies;
commit;

\echo '== o banco recusa CNPJ com dígito verificador inválido =='
select public.is_valid_cnpj('04159780000178') as ok;
select public.is_valid_cnpj('04159780000179') = false as ok;
select public.is_valid_cnpj('00000000000000') = false as ok;
