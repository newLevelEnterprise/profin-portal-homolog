-- Faturamento: catálogo de planos, assinatura por organização, histórico de
-- cobranças e a fila de cadastros de auto-atendimento.
--
-- Por que cada tabela existe, e por que os dados ficam aqui e não no código:
--
-- `billing_plans`  — preço é regra de negócio, e regra de negócio tem uma
--                    implementação só. Se o preço estivesse
--                    no JS da página de cadastro e também na Edge Function que
--                    cria a assinatura no Asaas, um dia eles divergiriam e o
--                    cliente veria R$ 749 na tela e R$ 999 na fatura.
--
-- `org_subscriptions` — o que a organização assinou e em que estado está a
--                    cobrança. É o que decide se o portal libera ou bloqueia
--                    o acesso; o cliente lê, nunca escreve.
--
-- `org_invoices`   — espelho das cobranças do Asaas, para a tela de
--                    faturamento não depender de uma chamada à API do Asaas a
--                    cada carregamento (e continuar funcionando se o Asaas
--                    estiver fora do ar).
--
-- `signup_requests` — o cadastro em andamento, antes de existir organização e
--                    antes de existir usuário. Sem policy nenhuma: só a
--                    service-role key das Edge Functions toca aqui, porque a
--                    linha guarda o hash do código de verificação.
--
-- `asaas_webhook_events` — idempotência. O Asaas reentrega um evento que não
--                    respondeu 200, e provisionar a mesma organização duas
--                    vezes é o pior desfecho possível.
--
-- `billing_settings` — a régua de inadimplência (dias de carência, tentativas
--                    de cobrança) é decisão comercial, muda sem deploy.

-- ── Catálogo de planos ──────────────────────────────────────────────────────

create table if not exists public.billing_plans (
  code                 text primary key,
  name                 text not null,
  -- Dinheiro em centavos: `numeric` arredonda diferente do que o Asaas espera
  -- e `float` não representa 749,00 exatamente.
  monthly_cents        integer not null check (monthly_cents >= 0),
  bank_account_limit   integer,
  company_limit        integer,
  user_limit           integer,
  token_limit_monthly  integer,
  highlight            text,
  -- Faixa que não tem checkout: leva ao time comercial.
  contact_only         boolean not null default false,
  is_public            boolean not null default true,
  sort_order           integer not null default 0,
  created_at           timestamptz not null default now()
);

alter table public.billing_plans enable row level security;

-- Preço é informação pública: a página de cadastro é aberta e precisa ler o
-- catálogo antes de existir sessão. Só leitura, e só o que está publicado.
drop policy if exists "anyone can read public plans" on public.billing_plans;
create policy "anyone can read public plans"
  on public.billing_plans for select
  to anon, authenticated
  using (is_public);

-- ── Régua de inadimplência ──────────────────────────────────────────────────

create table if not exists public.billing_settings (
  id                        boolean primary key default true check (id),
  -- Dias entre o vencimento e o bloqueio do acesso.
  grace_days                integer not null default 7 check (grace_days >= 0),
  -- Quantas vezes o Asaas tenta o cartão antes de desistir.
  retry_attempts            integer not null default 4 check (retry_attempts >= 0),
  support_email             text not null default 'contato@profinlab.com.br',
  sales_email               text not null default 'comercial@profinlab.com.br',
  updated_at                timestamptz not null default now()
);

insert into public.billing_settings (id) values (true) on conflict (id) do nothing;

alter table public.billing_settings enable row level security;

drop policy if exists "authenticated can read billing settings" on public.billing_settings;
create policy "authenticated can read billing settings"
  on public.billing_settings for select
  to authenticated
  using (true);

-- ── Assinatura da organização ───────────────────────────────────────────────

create table if not exists public.org_subscriptions (
  org_id                 uuid primary key references public.organizations(id) on delete cascade,
  plan_code              text not null references public.billing_plans(code),
  -- 'trialing' existe para a organização criada pelo backoffice, que hoje não
  -- paga por aqui: ela não pode ser bloqueada por falta de assinatura.
  status                 text not null default 'trialing'
                         check (status in ('trialing','active','past_due','suspended','canceled')),
  asaas_customer_id      text,
  asaas_subscription_id  text,
  -- Até quando o acesso está pago. Null enquanto nenhuma cobrança foi confirmada.
  current_period_end     date,
  -- Vencimento da cobrança em aberto que colocou a assinatura em past_due.
  past_due_since         date,
  -- Quando o acesso foi efetivamente suspenso.
  suspended_at           timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create index if not exists org_subscriptions_asaas_subscription_idx
  on public.org_subscriptions (asaas_subscription_id);

alter table public.org_subscriptions enable row level security;

-- Todo membro da organização lê: o banner de atraso aparece para quem estiver
-- logado, não só para o Admin — quem usa o portal precisa saber por que ele
-- vai parar. Escrita é exclusiva da service role (webhook do Asaas).
drop policy if exists "org members can view their subscription" on public.org_subscriptions;
create policy "org members can view their subscription"
  on public.org_subscriptions for select
  to authenticated
  using (org_id = (select public.current_org_id()) or (select public.is_profix_admin()));

-- ── Histórico de cobranças ──────────────────────────────────────────────────

create table if not exists public.org_invoices (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references public.organizations(id) on delete cascade,
  asaas_payment_id    text not null unique,
  asaas_subscription_id text,
  value_cents         integer not null,
  due_date            date,
  paid_at             timestamptz,
  status              text not null,
  billing_type        text,
  invoice_url         text,
  receipt_url         text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists org_invoices_org_due_idx
  on public.org_invoices (org_id, due_date desc);

alter table public.org_invoices enable row level security;

-- Fatura tem valor pago e link de recibo: é do Admin, não de todo usuário.
drop policy if exists "org admins can view invoices" on public.org_invoices;
create policy "org admins can view invoices"
  on public.org_invoices for select
  to authenticated
  using (
    (select public.is_profix_admin())
    or (
      org_id = (select public.current_org_id())
      and (select exists (
        select 1 from public.profiles p where p.id = auth.uid() and p.role = 'Admin'
      ))
    )
  );

-- ── Cadastro em andamento ───────────────────────────────────────────────────

create table if not exists public.signup_requests (
  id                     uuid primary key default gen_random_uuid(),
  email                  text not null,
  responsible_name       text,
  phone                  text,
  company_name           text,
  cnpj                   text,
  plan_code              text references public.billing_plans(code),
  -- sha-256 do código de seis dígitos. O código em claro só existe no e-mail.
  otp_hash               text,
  otp_expires_at         timestamptz,
  otp_attempts           integer not null default 0,
  -- Contadores de envio: a funcao e publica, entao ela e um canhao de e-mail
  -- apontado para qualquer endereco que alguem digitar. Sem teto, um script
  -- manda mil mensagens em nome da ProFin Lab e queima a reputacao do dominio.
  otp_sent_count         integer not null default 0,
  otp_last_sent_at       timestamptz,
  email_verified_at      timestamptz,
  asaas_customer_id      text,
  asaas_subscription_id  text,
  asaas_payment_id       text,
  checkout_url           text,
  status                 text not null default 'started'
                         check (status in ('started','verified','awaiting_payment','provisioned','abandoned')),
  org_id                 uuid references public.organizations(id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

-- Um cadastro em andamento por endereco: retomar o cadastro atualiza a linha
-- em vez de criar uma segunda, senao duas assinaturas cobrariam o mesmo CNPJ.
create unique index if not exists signup_requests_email_key on public.signup_requests (lower(email));
create index if not exists signup_requests_payment_idx on public.signup_requests (asaas_payment_id);
create index if not exists signup_requests_subscription_idx on public.signup_requests (asaas_subscription_id);

alter table public.signup_requests enable row level security;
-- Sem policy de propósito: a linha guarda o hash do código de verificação e o
-- cadastro acontece sem sessão. Só a service-role key das Edge Functions lê ou
-- escreve aqui — mesmo padrão de `pending_invites` (20260705000001).

-- ── Idempotência do webhook ─────────────────────────────────────────────────

create table if not exists public.asaas_webhook_events (
  event_id      text primary key,
  event_type    text not null,
  payment_id    text,
  received_at   timestamptz not null default now(),
  payload       jsonb
);

alter table public.asaas_webhook_events enable row level security;
-- Sem policy: ledger interno, só service role.

-- ── Catálogo inicial ────────────────────────────────────────────────────────
--
-- Os limites que não são conta bancária ainda são estimativa: o número de
-- contas veio da definição comercial, o resto foi escalado junto. Ajustar aqui
-- não exige deploy — é uma linha de UPDATE.

insert into public.billing_plans
  (code, name, monthly_cents, bank_account_limit, company_limit, user_limit, token_limit_monthly, highlight, contact_only, sort_order)
values
  ('essencial',   'Essencial',    49900,  3,  1,  3,  1000000, null,          false, 1),
  ('grupo',       'Grupo',        74900, 10,  3,  8,  3000000, 'Recomendado', false, 2),
  ('enterprise',  'Enterprise',   99900, 25,  8, 20,  8000000, null,          false, 3),
  ('corporativo', 'Corporativo', 179900, 50, 20, 50, 20000000, null,          false, 4)
on conflict (code) do update set
  name                = excluded.name,
  monthly_cents       = excluded.monthly_cents,
  bank_account_limit  = excluded.bank_account_limit,
  company_limit       = excluded.company_limit,
  user_limit          = excluded.user_limit,
  token_limit_monthly = excluded.token_limit_monthly,
  highlight           = excluded.highlight,
  contact_only        = excluded.contact_only,
  sort_order          = excluded.sort_order;

-- ── Organizações que já existem ─────────────────────────────────────────────
--
-- Ninguém que já é cliente pode acordar bloqueado porque esta migration rodou.
-- Entram como 'trialing', que é o estado que o portal nunca bloqueia, e a
-- cobrança delas segue sendo tratada fora do portal até que alguém as migre
-- de propósito.
insert into public.org_subscriptions (org_id, plan_code, status)
select o.id, 'essencial', 'trialing'
from public.organizations o
where not exists (select 1 from public.org_subscriptions s where s.org_id = o.id)
on conflict (org_id) do nothing;

-- ── Provisionamento, em uma transação só ────────────────────────────────────
--
-- Criar organização, empresa, assinatura e convite são quatro escritas que
-- precisam acontecer juntas. Feitas do lado da Edge Function, uma falha no
-- meio deixaria uma organização sem empresa, ou pior: uma organização sem
-- convite, com o cliente pago e sem caminho de entrada.
--
-- O convite entra em `pending_invites`, que é exatamente o mesmo portão do
-- convite feito por um admin no backoffice (20260705000001). O cadastro por
-- auto-atendimento **não** abre um caminho de signup novo: ele só faz o
-- servidor emitir o convite depois que a cobrança foi confirmada.
--
-- Idempotente de propósito: o Asaas reentrega evento, e a segunda chamada
-- devolve a organização já criada em vez de criar outra.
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
    (org_id, plan_code, status, asaas_customer_id, asaas_subscription_id, current_period_end)
  values (
    v_org_id,
    v_plan.code,
    'active',
    v_request.asaas_customer_id,
    v_request.asaas_subscription_id,
    (current_date + interval '1 month')::date
  )
  on conflict (org_id) do update set
    plan_code             = excluded.plan_code,
    status                = excluded.status,
    asaas_customer_id     = excluded.asaas_customer_id,
    asaas_subscription_id = excluded.asaas_subscription_id,
    current_period_end    = excluded.current_period_end,
    updated_at            = now();

  -- Quem paga pelo cadastro entra como Admin da própria organização: é quem
  -- vai conectar os bancos e convidar o resto do time.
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

comment on function public.provision_org_from_signup(uuid) is
  'Cria organização, empresa, assinatura e convite a partir de um cadastro '
  'pago. Chamada só pelo webhook do Asaas, com a service role. Idempotente.';
