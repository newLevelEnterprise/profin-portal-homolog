-- Quem cobra esta organização: o portal ou a ProFin, por fora.
--
-- Os clientes que já usavam a plataforma antes do checkout existir pagam
-- boleto enviado manualmente. O portal não tem assinatura no Asaas para eles,
-- não recebe webhook, e portanto **não tem como saber se pagaram**. Sem uma
-- marca explícita, qualquer aviso de inadimplência que eles vissem seria o
-- portal afirmando um fato que não apurou — para cliente que está em dia.
--
-- Por que uma coluna nova e não mais um valor em `status`:
--
-- `status` é o ciclo de vida da cobrança **dentro do Asaas** — quem o escreve
-- é o webhook, e só ele. Cobrança por fora não tem ciclo de vida lá nenhum.
-- Fundir as duas coisas num campo só faria a informação de quem cobra sumir
-- assim que o status mudasse, e criaria a pergunta sem resposta "o que
-- acontece quando um evento do Asaas chega para uma organização marcada como
-- externa".
--
-- Separados, a regra fica dizível numa frase: **o modo decide se a régua de
-- inadimplência se aplica; o status descreve a cobrança quando ela se aplica.**
--
-- O default é `portal` de propósito. Organização nova nasce cobrada pelo
-- portal, e errar para esse lado aplica a régua indevidamente — o que é
-- visível e reclamável. O erro contrário desliga a cobrança em silêncio.

alter table public.org_subscriptions
  add column if not exists billing_mode text not null default 'portal'
  check (billing_mode in ('portal', 'external'));

comment on column public.org_subscriptions.billing_mode is
  'Quem cobra: `portal` (assinatura no Asaas) ou `external` (boleto enviado '
  'pela ProFin). `external` desliga a régua de inadimplência, porque o portal '
  'não recebe confirmação de pagamento. Ver 20260925090000.';

-- Toda organização que existe hoje sem assinatura no Asaas é, por definição,
-- cobrada por fora: foi criada pelo backoffice antes do checkout existir.
-- Marcá-las agora evita que elas passem a ver aviso de atraso no dia em que
-- alguém escrever um status nelas.
update public.org_subscriptions
   set billing_mode = 'external',
       updated_at = now()
 where asaas_subscription_id is null
   and billing_mode = 'portal';

-- O trigger que cria a assinatura de organização nova precisa parar de usar
-- 'trialing' como se fosse "não cobra". 'trialing' descreve um período de
-- teste; o que essas organizações são é cobradas por fora até alguém migrar.
create or replace function public.seed_org_subscription()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into org_subscriptions (org_id, plan_code, status, billing_mode)
  values (new.id, 'essencial', 'trialing', 'external')
  on conflict (org_id) do nothing;
  return new;
end;
$$;

comment on function public.seed_org_subscription() is
  'Cria a assinatura padrão de uma organização recém-criada, cobrada por fora '
  'até que alguém a migre para o checkout. Ver 20260925090000.';

-- ── O caminho do checkout precisa marcar `portal` explicitamente ────────────
--
-- Armadilha concreta, e o motivo desta parte existir: o trigger acima roda no
-- `insert into organizations` que acontece **dentro** de
-- provision_org_from_signup, e cria a linha como `external`. O upsert que vem
-- logo depois não tocava em billing_mode — então um cliente que acabou de
-- pagar pelo checkout ficaria marcado como cobrado por fora e jamais seria
-- bloqueado por inadimplência. Um cliente pagante nunca veria cobrança de
-- novo.
--
-- Quem chega pelo checkout é cobrado pelo portal, e isso passa a ser dito no
-- mesmo lugar que escreve o resto.
create or replace function public.provision_org_from_signup(p_request_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request  public.signup_requests;
  v_plan     public.billing_plans;
  v_org_id   uuid;
begin
  select * into v_request from signup_requests where id = p_request_id for update;
  if v_request is null then
    raise exception 'signup request % not found', p_request_id;
  end if;

  if v_request.org_id is not null then
    return v_request.org_id;
  end if;

  select * into v_plan from billing_plans where code = v_request.plan_code;
  if v_plan is null then
    raise exception 'plan % not found for signup %', v_request.plan_code, p_request_id;
  end if;

  insert into organizations (name, plan, status, token_limit_monthly)
  values (v_request.company_name, v_plan.name, 'ativa', v_plan.token_limit_monthly)
  returning id into v_org_id;

  insert into companies (org_id, name, cnpj)
  values (v_org_id, v_request.company_name, v_request.cnpj);

  insert into org_subscriptions
    (org_id, plan_code, status, billing_mode, asaas_customer_id, asaas_subscription_id, current_period_end)
  values (
    v_org_id,
    v_plan.code,
    'active',
    'portal',
    v_request.asaas_customer_id,
    v_request.asaas_subscription_id,
    (current_date + interval '1 month')::date
  )
  on conflict (org_id) do update set
    plan_code             = excluded.plan_code,
    status                = excluded.status,
    billing_mode          = excluded.billing_mode,
    asaas_customer_id     = excluded.asaas_customer_id,
    asaas_subscription_id = excluded.asaas_subscription_id,
    current_period_end    = excluded.current_period_end,
    updated_at            = now();

  insert into pending_invites (email, org_id, role, permissions)
  values (
    v_request.email,
    v_org_id,
    'Admin',
    array['dashboard','resultados','documentos','configuracoes','chat','conhecimento']
  )
  on conflict (email) do update set
    org_id      = excluded.org_id,
    role        = excluded.role,
    permissions = excluded.permissions;

  update signup_requests
     set org_id = v_org_id, status = 'provisioned', updated_at = now()
   where id = p_request_id;

  return v_org_id;
end;
$$;

revoke all on function public.provision_org_from_signup(uuid) from public, anon, authenticated;
grant execute on function public.provision_org_from_signup(uuid) to service_role;

-- ── Quem pode virar essa chave ─────────────────────────────────────────────
--
-- Marcar uma organização como cobrada por fora é decisão comercial da ProFix,
-- não do cliente, e precisa acontecer sem SQL — senão vira pedido de suporte
-- para o time de engenharia toda vez.
--
-- O cuidado está em abrir só isso. `status` continua sendo escrito por um
-- autor só, o webhook do Asaas: se um admin pudesse marcar
-- uma assinatura como `active` na mão, a regra de "estado de cobrança com um
-- autor" morreria, e com ela a garantia de que acesso liberado significa
-- pagamento confirmado.
--
-- Duas travas, em camadas diferentes:
--
--   grant de coluna  → limita QUAIS COLUNAS podem ser escritas
--   policy de RLS    → limita QUAIS LINHAS e POR QUEM
--
-- Sozinha, a policy não bastaria: `authenticated` tem grant de UPDATE na
-- tabela inteira por padrão do Supabase, então qualquer policy de update
-- abriria todas as colunas junto. Por isso o revoke vem antes.

revoke insert, update, delete, truncate on public.org_subscriptions from anon, authenticated;
grant update (billing_mode) on public.org_subscriptions to authenticated;

drop policy if exists "profix admins can set billing mode" on public.org_subscriptions;
create policy "profix admins can set billing mode"
  on public.org_subscriptions for update
  to authenticated
  using ((select public.is_profix_admin()))
  with check ((select public.is_profix_admin()));
