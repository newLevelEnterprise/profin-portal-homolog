import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

/**
 * Recebe os eventos de cobrança do Asaas.
 *
 * Esta é a única coisa no sistema que muda o estado de uma assinatura. Nem a
 * página de cadastro nem a tela de faturamento escrevem em `org_subscriptions`:
 * o cliente lê o resultado, como faz com a classificação de fluxo de caixa
 *. Se o estado da cobrança pudesse ser escrito de dois
 * lugares, um deles um dia liberaria acesso sem pagamento.
 *
 * Três coisas que esta função precisa acertar:
 *
 * 1. **Autenticação.** A rota é pública (o Asaas não manda JWT). Quem prova
 *    que o evento veio do Asaas é o header `asaas-access-token`, comparado com
 *    o token cadastrado no painel. Sem ele, qualquer um marcaria a própria
 *    assinatura como paga com um curl.
 *
 * 2. **Idempotência.** O Asaas reentrega o evento que não recebeu 200. Sem
 *    trava, a reentrega de um PAYMENT_CONFIRMED criaria uma segunda
 *    organização para o mesmo cadastro. A trava é a chave primária de
 *    `asaas_webhook_events`.
 *
 * 3. **Responder 200 para o que não interessa.** Evento não tratado que
 *    devolve erro entra na fila de reentrega do Asaas e ela acaba interrompida
 *    — e aí o evento que importa também para de chegar.
 *
 * ── Por que os dois ambientes chegam aqui, e só um age ─────────────────────
 *
 * Sandbox e produção são contas separadas no Asaas e cada uma pode apontar o
 * webhook para esta mesma URL. Os dois tokens são aceitos, e é o token que
 * diz de qual ambiente o evento veio — o corpo do evento não diz.
 *
 * Evento de um ambiente que não é o ativo (`ASAAS_ENV`) é registrado e
 * ignorado, com 200 para o Asaas não ficar reentregando. Isso não é excesso
 * de zelo: no sandbox o pagamento é com cartão de teste e sai de graça. Se o
 * webhook de sandbox provisionasse, qualquer pessoa que descobrisse esta URL
 * abriria uma organização com acesso real sem pagar nada.
 *
 * O efeito prático é que trocar de ambiente é trocar uma variável, e os dois
 * continuam registrados e auditáveis em `asaas_webhook_events`.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { asaasEnv, cardReference, webhookTokensByEnv } from "../_shared/asaas.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, asaas-access-token",
};

interface AsaasWebhookPayment {
  id: string;
  customer?: string;
  subscription?: string | null;
  value?: number | null;
  status?: string | null;
  dueDate?: string | null;
  billingType?: string | null;
  invoiceUrl?: string | null;
  transactionReceiptUrl?: string | null;
  externalReference?: string | null;
  paymentDate?: string | null;
  confirmedDate?: string | null;
}

interface AsaasWebhookBody {
  id?: string;
  event?: string;
  dateCreated?: string;
  payment?: AsaasWebhookPayment;
}

/** Eventos que significam "está pago". */
const PAID_EVENTS = new Set(["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED", "PAYMENT_ANTICIPATED"]);
/** Eventos que significam "venceu e não foi pago". */
const OVERDUE_EVENTS = new Set([
  "PAYMENT_OVERDUE",
  "PAYMENT_CREDIT_CARD_CAPTURE_REFUSED",
  "PAYMENT_DUNNING_REQUESTED",
]);
/** Eventos que tiram o dinheiro de volta depois de pago. */
const REVERSED_EVENTS = new Set([
  "PAYMENT_REFUNDED",
  "PAYMENT_PARTIALLY_REFUNDED",
  "PAYMENT_CHARGEBACK_REQUESTED",
  "PAYMENT_RECEIVED_IN_CASH_UNDONE",
]);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "content-type": "application/json" },
  });
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function toCents(value: number | null | undefined): number {
  // Vem em reais com centavos ("749.9"); arredondar depois de multiplicar
  // evita o 74989 que o ponto flutuante produziria.
  return Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : 0;
}

function isoDay(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match ? match[1] : null;
}

function addMonth(from: string | null): string {
  const base = from ? new Date(`${from}T00:00:00Z`) : new Date();
  const date = Number.isNaN(base.getTime()) ? new Date() : base;
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 10);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const knownTokens = webhookTokensByEnv();
  if (knownTokens.length === 0) {
    // Recusar é melhor que aceitar: sem token configurado, aceitar o evento
    // seria aceitar qualquer POST anônimo como ordem de liberar acesso.
    console.error("asaas-webhook: nenhum ASAAS_WEBHOOK_TOKEN_* configurado");
    return json({ error: "webhook não configurado" }, 500);
  }

  const receivedToken = req.headers.get("asaas-access-token") ?? "";

  // Compara contra todos os tokens antes de decidir, e não em curto-circuito:
  // sair no primeiro que bate faz o tempo de resposta contar quantos tokens
  // existem e qual casou.
  let sourceEnv: "production" | "sandbox" | null = null;
  for (const candidate of knownTokens) {
    if (constantTimeEquals(candidate.token, receivedToken)) sourceEnv = candidate.env;
  }

  if (!sourceEnv) {
    console.error("asaas-webhook: token inválido");
    return json({ error: "unauthorized" }, 401);
  }

  const activeEnv = asaasEnv();

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  try {
    const body = (await req.json()) as AsaasWebhookBody;
    const eventId = body.id;
    const eventType = body.event ?? "";
    const payment = body.payment;

    if (!eventId || !payment?.id) return json({ ignored: "evento sem identificador" });

    // Trava de idempotência. A chave primária faz o trabalho: se a linha já
    // existe, este evento já foi processado e a resposta é 200 sem efeito.
    const { error: ledgerError } = await supabase.from("asaas_webhook_events").insert({
      event_id: eventId,
      event_type: eventType,
      payment_id: payment.id,
      environment: sourceEnv,
      payload: body as unknown as Record<string, unknown>,
    });
    if (ledgerError) {
      if (ledgerError.code === "23505") return json({ duplicate: true });
      throw new Error(ledgerError.message);
    }

    // Evento do ambiente que não está ativo: fica registrado acima, para
    // auditoria e para o teste poder conferir que chegou, mas não muda estado
    // nenhum. 200 porque o Asaas não precisa reentregar — recebemos de fato.
    if (sourceEnv !== activeEnv) {
      return json({ received: true, ignored: "ambiente inativo", environment: sourceEnv, active: activeEnv });
    }

    // ── De qual organização (ou cadastro) é esta cobrança? ──────────────────
    const subscriptionId = payment.subscription ?? null;
    const externalReference = payment.externalReference ?? "";

    let orgId: string | null = null;
    let signupId: string | null = null;

    if (subscriptionId) {
      const { data: sub } = await supabase
        .from("org_subscriptions")
        .select("org_id")
        .eq("asaas_subscription_id", subscriptionId)
        .maybeSingle();
      orgId = sub?.org_id ?? null;
    }

    if (!orgId) {
      // Dois caminhos de propósito. `externalReference` é o vínculo que a
      // função de cadastro grava; o id da assinatura é a rede de segurança
      // para o caso de o Asaas não propagar a referência até a cobrança.
      const fromReference = externalReference.startsWith("signup:")
        ? externalReference.slice("signup:".length)
        : null;

      let signup: { id: string; org_id: string | null } | null = null;

      if (fromReference) {
        const { data } = await supabase
          .from("signup_requests")
          .select("id,org_id")
          .eq("id", fromReference)
          .maybeSingle();
        signup = data;
      }

      if (!signup && subscriptionId) {
        const { data } = await supabase
          .from("signup_requests")
          .select("id,org_id")
          .eq("asaas_subscription_id", subscriptionId)
          .maybeSingle();
        signup = data;
      }

      if (signup) {
        signupId = signup.id;
        orgId = signup.org_id ?? null;
      }
    }

    // ── Pago ────────────────────────────────────────────────────────────────
    if (PAID_EVENTS.has(eventType)) {
      // Primeiro pagamento de um cadastro: a organização nasce aqui, numa
      // transação só, e o convite é emitido pelo mesmo caminho de sempre.
      if (!orgId && signupId) {
        const { data: provisioned, error: provisionError } = await supabase.rpc(
          "provision_org_from_signup",
          { p_request_id: signupId },
        );
        if (provisionError) throw new Error(provisionError.message);
        orgId = typeof provisioned === "string" ? provisioned : null;

        if (orgId) {
          const { data: signup } = await supabase
            .from("signup_requests")
            .select("email,responsible_name")
            .eq("id", signupId)
            .maybeSingle();

          if (signup?.email) {
            // O convite já está gravado em `pending_invites` pela função de
            // provisionamento; isto aqui só dispara o e-mail com o link. Se
            // falhar, o cadastro continua provisionado e o admin consegue
            // reenviar pelo backoffice — por isso não derruba a resposta.
            const siteUrl = Deno.env.get("SITE_URL") || "https://portal.profinlab.com.br/";
            const { error: inviteError } = await supabase.auth.admin.inviteUserByEmail(
              signup.email,
              { redirectTo: siteUrl, data: { name: signup.responsible_name ?? undefined } },
            );
            if (inviteError) console.error("asaas-webhook invite:", inviteError.message);
          }
        }
      }

      if (orgId) {
        const card = cardReference(payment);

        await supabase
          .from("org_subscriptions")
          .update({
            status: "active",
            past_due_since: null,
            suspended_at: null,
            current_period_end: addMonth(isoDay(payment.dueDate)),
            // Pagamento confirmado no Asaas é a prova de que quem cobra é o
            // portal. É por aqui que uma organização que era cobrada por fora
            // passa a ser cobrada aqui, depois de o cliente cadastrar o
            // cartão — e é o webhook que vira essa chave, não o navegador,
            // porque estado de cobrança tem um autor só.
            billing_mode: "portal",
            // Um pagamento confirmado é também o fim de qualquer pedido de
            // saída: quem cancelou e voltou a pagar não deve continuar com
            // data de corte marcada.
            cancel_at_period_end: false,
            // Só bandeira e quatro últimos; `cardReference` recorta na entrada.
            // Nulo não apaga o que já havia: um Pix depois de um cartão não
            // deve fazer a referência sumir da tela.
            ...(card.brand ? { card_brand: card.brand } : {}),
            ...(card.last4 ? { card_last4: card.last4 } : {}),
            updated_at: new Date().toISOString(),
          })
          .eq("org_id", orgId);
      }
    }

    // ── Venceu sem pagamento ────────────────────────────────────────────────
    if (OVERDUE_EVENTS.has(eventType) && orgId) {
      // `past_due_since` só é escrito se ainda não houver um: a régua de
      // carência conta a partir do primeiro vencimento em aberto, não do
      // último evento de cobrança recusada.
      const { data: current } = await supabase
        .from("org_subscriptions")
        .select("past_due_since,status")
        .eq("org_id", orgId)
        .maybeSingle();

      if (current?.status !== "canceled") {
        await supabase
          .from("org_subscriptions")
          .update({
            status: "past_due",
            past_due_since: current?.past_due_since ?? isoDay(payment.dueDate) ?? new Date().toISOString().slice(0, 10),
            updated_at: new Date().toISOString(),
          })
          .eq("org_id", orgId);
      }
    }

    // ── Estorno e chargeback ────────────────────────────────────────────────
    if (REVERSED_EVENTS.has(eventType) && orgId) {
      await supabase
        .from("org_subscriptions")
        .update({
          status: "past_due",
          past_due_since: isoDay(payment.dueDate) ?? new Date().toISOString().slice(0, 10),
          updated_at: new Date().toISOString(),
        })
        .eq("org_id", orgId);
    }

    // ── Espelho da cobrança ─────────────────────────────────────────────────
    if (orgId) {
      await supabase.from("org_invoices").upsert(
        {
          org_id: orgId,
          asaas_payment_id: payment.id,
          asaas_subscription_id: subscriptionId,
          value_cents: toCents(payment.value),
          due_date: isoDay(payment.dueDate),
          paid_at: payment.confirmedDate ?? payment.paymentDate ?? null,
          status: payment.status ?? eventType,
          billing_type: payment.billingType ?? null,
          invoice_url: payment.invoiceUrl ?? null,
          receipt_url: payment.transactionReceiptUrl ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "asaas_payment_id" },
      );
    }

    return json({ received: true, orgId, event: eventType, environment: sourceEnv });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("asaas-webhook:", message);
    // 500 faz o Asaas reentregar. É o que se quer para uma falha de verdade:
    // o evento volta em vez de se perder.
    return json({ error: message }, 500);
  }
});
