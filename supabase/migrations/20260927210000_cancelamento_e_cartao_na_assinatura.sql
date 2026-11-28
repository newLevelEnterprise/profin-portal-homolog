-- Três colunas novas em org_subscriptions: o pedido de saída e a referência
-- do cartão.
--
-- ── Por que `cancel_at_period_end` não é um valor de `status` ───────────────
--
-- `status` tem um autor só, o webhook do Asaas. Cancelar é
-- pedido do **cliente**, e acontece antes de o Asaas ter qualquer coisa a
-- dizer: a assinatura lá é encerrada na hora, mas o mês já foi pago e o acesso
-- segue até o fim dele.
--
-- Escrever 'canceled' em `status` no momento do pedido cortaria o acesso de
-- quem pagou — e ainda por cima daria ao `status` um segundo autor. Separados,
-- cada campo responde a uma pergunta diferente: `status` diz como está a
-- cobrança no Asaas, `cancel_at_period_end` diz que não haverá a próxima.
--
-- Quem escreve esta coluna é a Edge Function `billing`, a pedido de um Admin
-- da organização. Quem decide o que ela significa para o acesso é
-- `src/domain/billing.js` — e lá a data que vale é `current_period_end`, sem
-- somar a carência de inadimplência, que é régua de outra coisa.

alter table public.org_subscriptions
  add column if not exists cancel_at_period_end boolean not null default false;

comment on column public.org_subscriptions.cancel_at_period_end is
  'O cliente pediu para sair. A assinatura no Asaas já foi encerrada e não '
  'haverá próxima cobrança; o acesso vale até current_period_end. Escrita '
  'pela Edge Function billing, nunca pelo navegador. Ver 20260927210000.';

-- ── Bandeira e quatro últimos dígitos ──────────────────────────────────────
--
-- A regra é que dado de cartão não entra neste repositório, e isso
-- continua valendo para o que importa: número completo, CVV e validade nunca
-- passam por aqui — o cartão é digitado numa página hospedada do Asaas.
--
-- Bandeira e os quatro últimos são a exceção autorizada, e são exceção de
-- verdade: número truncado a quatro dígitos não é dado de portador protegido
-- e não traz o projeto para o escopo de PCI-DSS. Servem para uma coisa só —
-- o cliente reconhecer qual cartão está pagando antes de trocá-lo.
--
-- O `check` é a trava. Ele torna impossível guardar um número inteiro aqui
-- por descuido: a linha é recusada em vez de aceita em silêncio.

alter table public.org_subscriptions
  add column if not exists card_brand text,
  add column if not exists card_last4 text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.org_subscriptions'::regclass
       and conname = 'org_subscriptions_card_last4_check'
  ) then
    alter table public.org_subscriptions
      add constraint org_subscriptions_card_last4_check
      check (card_last4 is null or card_last4 ~ '^[0-9]{4}$');
  end if;
end $$;

comment on column public.org_subscriptions.card_last4 is
  'Os QUATRO últimos dígitos, nada além disso — o check recusa qualquer outra '
  'coisa. Existe para o cliente reconhecer o cartão. ';

-- ── Quem escreve o quê ─────────────────────────────────────────────────────
--
-- O grant de coluna de 20260925090000 abriu só `billing_mode` para
-- `authenticated`. As colunas novas nascem fora dele, e é onde devem ficar:
-- nenhuma delas é escrita pelo navegador. `cancel_at_period_end` sai da Edge
-- Function `billing`; bandeira e dígitos saem do webhook, com a service role.
--
-- Repetido aqui de propósito: `add column` não altera grants existentes, mas
-- deixar isso implícito é como a próxima coluna acaba escrevível sem querer.

revoke insert, update, delete, truncate on public.org_subscriptions from anon, authenticated;
grant update (billing_mode) on public.org_subscriptions to authenticated;
