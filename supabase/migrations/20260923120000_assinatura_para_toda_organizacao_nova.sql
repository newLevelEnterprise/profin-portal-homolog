-- Toda organização nasce com uma linha em `org_subscriptions`.
--
-- 20260923090000 preencheu as organizações que já existiam, mas deixou um
-- buraco: quem cria organização pelo backoffice faz um INSERT direto em
-- `organizations`, sem passar por lugar nenhum que saiba de faturamento. Uma
-- organização criada depois daquela migration nasceu sem assinatura.
--
-- Hoje isso não bloqueia ninguém: `billingAccess` trata assinatura ausente
-- como acesso liberado, de propósito. Mas a tela de Faturamento mostra "Sem
-- assinatura" e qualquer regra futura que assuma a linha existente quebra.
--
-- Por que um trigger e não uma linha no backoffice.js: porque existem dois
-- caminhos que criam organização (o backoffice e
-- `provision_org_from_signup`), e vai haver um terceiro. Um default de banco
-- vale para todos eles sem ninguém precisar lembrar.
--
-- O estado é 'trialing', que é o que o portal nunca bloqueia: organização
-- criada pela equipe ProFix não tem cobrança no Asaas, e não pode acordar
-- suspensa. Quando o cadastro por auto-atendimento provisiona, ele sobrescreve
-- com 'active' (o `on conflict (org_id) do update` em
-- provision_org_from_signup já faz isso).

create or replace function public.seed_org_subscription()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into org_subscriptions (org_id, plan_code, status)
  values (new.id, 'essencial', 'trialing')
  on conflict (org_id) do nothing;
  return new;
end;
$$;

comment on function public.seed_org_subscription() is
  'Cria a assinatura padrão de uma organização recém-criada. Ver 20260923120000.';

drop trigger if exists organizations_seed_subscription on public.organizations;
create trigger organizations_seed_subscription
  after insert on public.organizations
  for each row execute function public.seed_org_subscription();

-- Backfill de quem já nasceu no intervalo entre as duas migrations.
insert into public.org_subscriptions (org_id, plan_code, status)
select o.id, 'essencial', 'trialing'
from public.organizations o
where not exists (select 1 from public.org_subscriptions s where s.org_id = o.id)
on conflict (org_id) do nothing;
