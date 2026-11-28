import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

/**
 * A tela de faturamento dentro de Configurações.
 *
 * Só Admin da organização (ou admin ProFix) chega aqui: a resposta traz valor
 * pago, vencimento e link de recibo, que não é assunto de todo usuário.
 *
 * O que esta função **não** faz: escrever em `org_subscriptions`. Quem muda o
 * estado da cobrança é o webhook do Asaas, sempre. Aqui a assinatura só muda
 * de plano — e mesmo isso é uma chamada ao Asaas, cujo efeito volta pelo
 * webhook.
 *
 * Nenhum dado de cartão passa por aqui. "Atualizar forma de pagamento" devolve
 * a URL da fatura hospedada no Asaas, e é lá que o cartão é digitado.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  cancelSubscription,
  createSubscription,
  openInvoiceUrl,
  updateSubscriptionValue,
  upsertCustomer,
} from "../_shared/asaas.ts";
import { signupReturnUrl } from "../_shared/signup-return.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "content-type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );

    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return json({ error: "Unauthorized" }, 401);

    const { data: caller } = await supabase
      .from("profiles")
      .select("org_id, role, is_profix_admin")
      .eq("id", user.id)
      .single();
    if (!caller) return json({ error: "Unauthorized" }, 401);

    const isProfixAdmin = caller.is_profix_admin === true;
    if (caller.role !== "Admin" && !isProfixAdmin) return json({ error: "Forbidden" }, 403);

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = typeof body.action === "string" ? body.action : "summary";

    // Um admin ProFix pode olhar outra organização; um Admin comum só a sua.
    const requestedOrg = typeof body.orgId === "string" ? body.orgId : null;
    const orgId = isProfixAdmin && requestedOrg ? requestedOrg : caller.org_id;
    if (!orgId) return json({ error: "Organização não encontrada" }, 404);

    // ── Resumo ──────────────────────────────────────────────────────────────
    if (action === "summary") {
      const [subscription, invoices, plans, settings, company] = await Promise.all([
        supabase.from("org_subscriptions").select("*").eq("org_id", orgId).maybeSingle(),
        supabase
          .from("org_invoices")
          .select("id,asaas_payment_id,value_cents,due_date,paid_at,status,billing_type,invoice_url,receipt_url")
          .eq("org_id", orgId)
          .order("due_date", { ascending: false })
          .limit(24),
        supabase
          .from("billing_plans")
          .select("code,name,monthly_cents,bank_account_limit,company_limit,user_limit,highlight,contact_only,sort_order")
          .eq("is_public", true)
          .order("sort_order"),
        supabase.from("billing_settings").select("grace_days,support_email,sales_email").eq("id", true).maybeSingle(),
        // Sem CNPJ não existe cliente no Asaas: ele é obrigatório na criação,
        // e é o mesmo documento que sai na nota fiscal. A tela precisa saber
        // disso **antes** de oferecer o cartão — hoje a maioria das
        // organizações criadas pelo backoffice não tem empresa cadastrada, e
        // oferecer um botão que só pode falhar é pior que não oferecer.
        supabase
          .from("companies")
          .select("cnpj")
          .eq("org_id", orgId)
          .not("cnpj", "is", null)
          .limit(1)
          .maybeSingle(),
      ]);

      return json({
        subscription: subscription.data ?? null,
        // Só o fato, nunca o documento: quem precisa do CNPJ é o servidor.
        hasCnpj: Boolean(company.data?.cnpj),
        invoices: invoices.data ?? [],
        plans: plans.data ?? [],
        settings: settings.data ?? { grace_days: 7 },
      });
    }

    // ── Trocar a forma de pagamento ─────────────────────────────────────────
    if (action === "payment-link") {
      const { data: subscription } = await supabase
        .from("org_subscriptions")
        .select("asaas_subscription_id")
        .eq("org_id", orgId)
        .maybeSingle();

      if (!subscription?.asaas_subscription_id) {
        return json({ error: "Esta organização não tem assinatura no Asaas." }, 404);
      }

      const invoice = await openInvoiceUrl(subscription.asaas_subscription_id);
      if (!invoice) return json({ error: "Nenhuma cobrança em aberto no momento." }, 404);
      return json({ url: invoice.url });
    }

    // ── Trocar de plano ─────────────────────────────────────────────────────
    if (action === "change-plan") {
      const planCode = typeof body.planCode === "string" ? body.planCode : "";

      const [{ data: plan }, { data: subscription }] = await Promise.all([
        supabase.from("billing_plans").select("*").eq("code", planCode).maybeSingle(),
        supabase.from("org_subscriptions").select("*").eq("org_id", orgId).maybeSingle(),
      ]);

      if (!plan || plan.is_public !== true || plan.contact_only === true) {
        return json({ error: "Plano indisponível" }, 400);
      }
      if (!subscription?.asaas_subscription_id) {
        return json({ error: "Esta organização não tem assinatura no Asaas." }, 404);
      }

      // Recusar a redução que deixaria a organização acima do próprio limite:
      // aceitar e depois desligar conexão bancária sozinho seria pior.
      const [{ count: accountCount }, { count: companyCount }] = await Promise.all([
        supabase.from("pluggy_accounts").select("id", { count: "exact", head: true }).eq("org_id", orgId),
        supabase.from("companies").select("id", { count: "exact", head: true }).eq("org_id", orgId),
      ]);

      if (plan.bank_account_limit !== null && (accountCount ?? 0) > plan.bank_account_limit) {
        return json(
          { error: `O plano ${plan.name} permite ${plan.bank_account_limit} contas e a organização tem ${accountCount}.` },
          409,
        );
      }
      if (plan.company_limit !== null && (companyCount ?? 0) > plan.company_limit) {
        return json(
          { error: `O plano ${plan.name} permite ${plan.company_limit} CNPJs e a organização tem ${companyCount}.` },
          409,
        );
      }

      await updateSubscriptionValue(
        subscription.asaas_subscription_id,
        plan.monthly_cents / 100,
        `Portal ProFin Lab — plano ${plan.name}`,
      );

      // O valor cobrado é decisão do Asaas a partir daqui; o que o portal
      // guarda é qual plano a organização escolheu, e o limite que vem dele.
      await supabase
        .from("org_subscriptions")
        .update({ plan_code: plan.code, updated_at: new Date().toISOString() })
        .eq("org_id", orgId);

      await supabase
        .from("organizations")
        .update({ plan: plan.name, token_limit_monthly: plan.token_limit_monthly })
        .eq("id", orgId);

      return json({ planCode: plan.code });
    }

    // ── Passar a pagar pelo portal ──────────────────────────────────────────
    //
    // Para quem entrou antes do checkout existir e paga boleto enviado à mão.
    // É o mesmo caminho do cadastro — cliente e assinatura no Asaas, página
    // hospedada para digitar o cartão — só que a organização já existe.
    //
    // O que esta ação **não** faz: marcar a organização como cobrada pelo
    // portal. Quem vira essa chave é o webhook, quando o primeiro pagamento
    // for confirmado. Até lá ela continua `external`, sem
    // régua de inadimplência — se o cliente desistir no meio do caminho,
    // nada mudou para ele.
    if (action === "start-card") {
      const [{ data: subscription }, { data: company }] = await Promise.all([
        supabase.from("org_subscriptions").select("*").eq("org_id", orgId).maybeSingle(),
        supabase.from("companies").select("name, cnpj").eq("org_id", orgId).order("created_at").limit(1).maybeSingle(),
      ]);

      if (!subscription) return json({ error: "Assinatura não encontrada" }, 404);
      if (!company?.cnpj) {
        return json({
          error: "Esta organização ainda não tem CNPJ cadastrado. O cadastro do CNPJ é feito pela equipe ProFin Lab; fale com o suporte e a cobrança no cartão fica liberada em seguida.",
        }, 409);
      }

      const { data: plan } = await supabase
        .from("billing_plans")
        .select("code, name, monthly_cents, contact_only")
        .eq("code", subscription.plan_code)
        .maybeSingle();
      if (!plan || plan.contact_only === true) {
        return json({ error: "Este plano é negociado com o time comercial." }, 409);
      }

      // Retomada: quem começou e não terminou volta para a mesma cobrança.
      // Criar outra assinatura deixaria duas cobranças mensais para o mesmo
      // CNPJ — o mesmo cuidado que o cadastro já toma.
      let subscriptionId: string | null = subscription.asaas_subscription_id ?? null;
      let customerId: string | null = subscription.asaas_customer_id ?? null;

      if (!subscriptionId) {
        const customer = await upsertCustomer({
          name: company.name ?? "",
          email: user.email ?? "",
          cpfCnpj: String(company.cnpj),
          externalReference: `org:${orgId}`,
        });
        customerId = customer.id;

        const returnUrl = signupReturnUrl(
          Deno.env.get("SITE_URL") || "https://portal.profinlab.com.br/",
        );
        const created = await createSubscription({
          customer: customer.id,
          value: plan.monthly_cents / 100,
          nextDueDate: new Date().toISOString().slice(0, 10),
          description: `Portal ProFin Lab — plano ${plan.name}`,
          externalReference: `org:${orgId}`,
          ...(returnUrl ? { callback: { successUrl: returnUrl, autoRedirect: true } } : {}),
        });
        subscriptionId = created.id;
      }

      const invoice = await openInvoiceUrl(subscriptionId);
      if (!invoice) return json({ error: "Não foi possível abrir o pagamento. Tente novamente." }, 502);

      // Os identificadores são gravados agora para o webhook conseguir
      // encontrar a organização quando o pagamento for confirmado. Nenhum
      // deles libera nada por si só.
      await supabase
        .from("org_subscriptions")
        .update({
          asaas_customer_id: customerId,
          asaas_subscription_id: subscriptionId,
          updated_at: new Date().toISOString(),
        })
        .eq("org_id", orgId);

      return json({ url: invoice.url, paymentId: invoice.paymentId });
    }

    // ── Cancelar ────────────────────────────────────────────────────────────
    //
    // Até o fim do período já pago: o Asaas para de cobrar agora, e o acesso
    // continua valendo até `current_period_end`. Quem decide o que isso faz
    // com as telas é src/domain/billing.js, que lê `cancel_at_period_end`.
    //
    // `status` não é tocado aqui de propósito. Ele descreve a cobrança no
    // Asaas e tem um autor só; escrever 'canceled' agora cortaria o acesso de
    // quem pagou o mês.
    if (action === "cancel") {
      const { data: subscription } = await supabase
        .from("org_subscriptions")
        .select("asaas_subscription_id, billing_mode, cancel_at_period_end")
        .eq("org_id", orgId)
        .maybeSingle();

      if (!subscription) return json({ error: "Assinatura não encontrada" }, 404);
      if (subscription.billing_mode === "external") {
        return json({ error: "A cobrança deste plano é feita por fora do portal. Fale com a ProFin Lab." }, 409);
      }
      if (!subscription.asaas_subscription_id) {
        return json({ error: "Não há assinatura ativa para cancelar." }, 409);
      }

      // Idempotente: cancelar duas vezes não é erro, e o Asaas recusaria a
      // segunda chamada. O cliente que clicou de novo não precisa ver isso.
      if (subscription.cancel_at_period_end !== true) {
        await cancelSubscription(subscription.asaas_subscription_id);

        await supabase
          .from("org_subscriptions")
          .update({ cancel_at_period_end: true, updated_at: new Date().toISOString() })
          .eq("org_id", orgId);
      }

      return json({ canceled: true });
    }

    return json({ error: "Ação desconhecida" }, 400);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("billing:", message);
    return json({ error: message }, 500);
  }
});
