import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

/**
 * Cadastro por auto-atendimento: verificação de e-mail, dados da empresa,
 * escolha do plano e checkout no Asaas.
 *
 * O que esta função **não** faz, de propósito: criar usuário, criar
 * organização ou conceder acesso. O cadastro é invite-only e
 * continua sendo — `handle_new_user()` recusa qualquer signup sem linha em
 * `pending_invites`, e quem escreve lá é o webhook do Asaas, depois do
 * pagamento confirmado. Até lá o que existe é uma linha em `signup_requests`,
 * que não dá acesso a nada.
 *
 * Isso é o ponto da separação: a página é pública, mas o caminho que concede
 * acesso continua passando por um processo do servidor, não pelo cliente.
 *
 * Ações (campo `action` no corpo):
 *   plans    → catálogo público de planos
 *   start    → registra o cadastro e manda o código de verificação
 *   verify   → confere o código
 *   checkout → cria cliente e assinatura no Asaas, devolve a URL de pagamento
 *   status   → consulta o andamento (a tela de "liberando acesso" faz polling)
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createSubscription, openInvoiceUrl, upsertCustomer } from "../_shared/asaas.ts";
import { signupReturnUrl } from "../_shared/signup-return.ts";
import { sendEmail, verificationCodeEmail } from "../_shared/email.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const OTP_TTL_MINUTES = 15;
const OTP_MAX_ATTEMPTS = 5;
/** Tetos de envio por endereço, para a função não virar um canhão de e-mail. */
const OTP_MAX_SENDS = 8;
const OTP_RESEND_COOLDOWN_SECONDS = 60;

const service = () =>
  createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "content-type": "application/json" },
  });
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  // Deliberadamente frouxo: validar e-mail por regex rejeita endereço válido.
  // Quem valida de verdade é o código que só chega em caixa que existe.
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed) ? trimmed : null;
}

/**
 * `ilike` trata `%` e `_` como curingas, e o formato de e-mail aceita os dois.
 * Sem escapar, `%@%` casaria com qualquer perfil da base e o cadastro viraria
 * um oráculo de "este endereço existe?".
 */
function likeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function onlyDigits(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

function text(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

/**
 * Código de seis dígitos vindo do gerador criptográfico, não de Math.random:
 * este código é a única prova de que quem preencheu o formulário controla a
 * caixa de e-mail.
 */
function generateOtp(): string {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0] % 1_000_000).padStart(6, "0");
}

/**
 * O hash leva um pepper do ambiente: sem ele, vazar a tabela seria vazar os
 * códigos, porque seis dígitos quebram por força bruta instantaneamente.
 */
async function hashOtp(code: string): Promise<string> {
  const pepper = Deno.env.get("SIGNUP_OTP_PEPPER") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const data = new TextEncoder().encode(`${pepper}:${code}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Comparação em tempo constante, para o erro não contar quantos dígitos bateram. */
function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function addDays(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabase = service();
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = typeof body.action === "string" ? body.action : "";

    // ── Catálogo ────────────────────────────────────────────────────────────
    if (action === "plans") {
      const { data, error } = await supabase
        .from("billing_plans")
        .select("code,name,monthly_cents,bank_account_limit,company_limit,user_limit,highlight,contact_only,sort_order")
        .eq("is_public", true)
        .order("sort_order");
      if (error) throw new Error(error.message);
      return json({ plans: data ?? [] });
    }

    // ── Início: grava o cadastro e manda o código ───────────────────────────
    if (action === "start") {
      const email = normalizeEmail(body.email);
      if (!email) return json({ error: "E-mail inválido" }, 400);

      // Quem já tem perfil não passa por aqui: criar uma segunda organização
      // para o mesmo endereço quebraria o vínculo um-usuário-uma-organização
      // que `profiles.org_id` assume.
      const { data: existingProfile } = await supabase
        .from("profiles")
        .select("id")
        .ilike("email", likeLiteral(email))
        .maybeSingle();
      if (existingProfile) return json({ alreadyRegistered: true });

      const { data: current } = await supabase
        .from("signup_requests")
        .select("id,status,otp_sent_count,otp_last_sent_at")
        .ilike("email", likeLiteral(email))
        .maybeSingle();

      if (current?.status === "provisioned") return json({ alreadyRegistered: true });

      if (current) {
        if ((current.otp_sent_count ?? 0) >= OTP_MAX_SENDS) {
          return json({ error: "Limite de envios atingido. Fale com o suporte." }, 429);
        }
        const last = current.otp_last_sent_at ? Date.parse(current.otp_last_sent_at) : 0;
        if (Date.now() - last < OTP_RESEND_COOLDOWN_SECONDS * 1000) {
          return json({ error: "Aguarde um minuto para pedir outro código." }, 429);
        }
      }

      const code = generateOtp();
      const row = {
        email,
        responsible_name: text(body.name),
        phone: onlyDigits(body.phone) || null,
        otp_hash: await hashOtp(code),
        otp_expires_at: new Date(Date.now() + OTP_TTL_MINUTES * 60_000).toISOString(),
        otp_attempts: 0,
        otp_sent_count: (current?.otp_sent_count ?? 0) + 1,
        otp_last_sent_at: new Date().toISOString(),
        status: "started",
        updated_at: new Date().toISOString(),
      };

      const { data: saved, error: saveError } = current
        ? await supabase.from("signup_requests").update(row).eq("id", current.id).select("id").single()
        : await supabase.from("signup_requests").insert(row).select("id").single();
      if (saveError) throw new Error(saveError.message);

      const message = verificationCodeEmail(code, OTP_TTL_MINUTES);

      try {
        await sendEmail({ to: email, ...message });
      } catch (sendError) {
        // A contabilidade de envio é desfeita quando o envio falha. Sem isto,
        // uma indisponibilidade do provedor de e-mail consome a cota do
        // endereço por códigos que nunca saíram: o usuário toma "aguarde um
        // minuto" por um código que não existe e, em OTP_MAX_SENDS falhas,
        // fica permanentemente impedido de se cadastrar. O código gravado
        // também some — guardar hash de código não entregue só serve para
        // vazar depois.
        await supabase
          .from("signup_requests")
          .update({
            otp_hash: null,
            otp_expires_at: null,
            otp_sent_count: current?.otp_sent_count ?? 0,
            otp_last_sent_at: current?.otp_last_sent_at ?? null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", saved.id);
        throw sendError;
      }

      return json({ requestId: saved.id, expiresInMinutes: OTP_TTL_MINUTES });
    }

    // ── Verificação do código ───────────────────────────────────────────────
    if (action === "verify") {
      const requestId = text(body.requestId, 64);
      const code = onlyDigits(body.code);
      if (!requestId || code.length !== 6) return json({ error: "Código inválido" }, 400);

      const { data: request } = await supabase
        .from("signup_requests")
        .select("id,otp_hash,otp_expires_at,otp_attempts,status")
        .eq("id", requestId)
        .maybeSingle();
      if (!request) return json({ error: "Cadastro não encontrado" }, 404);

      if ((request.otp_attempts ?? 0) >= OTP_MAX_ATTEMPTS) {
        return json({ error: "Muitas tentativas. Peça um novo código." }, 429);
      }
      if (!request.otp_expires_at || Date.parse(request.otp_expires_at) < Date.now()) {
        return json({ error: "Código expirado. Peça um novo." }, 400);
      }

      const matches = request.otp_hash
        ? constantTimeEquals(request.otp_hash, await hashOtp(code))
        : false;

      if (!matches) {
        await supabase
          .from("signup_requests")
          .update({ otp_attempts: (request.otp_attempts ?? 0) + 1, updated_at: new Date().toISOString() })
          .eq("id", requestId);
        return json({ error: "Código incorreto" }, 400);
      }

      // O hash some junto com a verificação: guardado depois de usado ele só
      // seria material de vazamento.
      await supabase
        .from("signup_requests")
        .update({
          email_verified_at: new Date().toISOString(),
          otp_hash: null,
          otp_expires_at: null,
          status: request.status === "provisioned" ? request.status : "verified",
          updated_at: new Date().toISOString(),
        })
        .eq("id", requestId);

      return json({ verified: true });
    }

    // ── Checkout ────────────────────────────────────────────────────────────
    if (action === "checkout") {
      const requestId = text(body.requestId, 64);
      const planCode = text(body.planCode, 40);
      const companyName = text(body.companyName, 120);
      const cnpj = onlyDigits(body.cnpj);
      const responsibleName = text(body.name, 120);
      const phone = onlyDigits(body.phone);

      if (!requestId || !planCode || !companyName) {
        return json({ error: "Dados do cadastro incompletos" }, 400);
      }

      const { data: request } = await supabase
        .from("signup_requests")
        .select("id,email,email_verified_at,status,asaas_customer_id,asaas_subscription_id,checkout_url")
        .eq("id", requestId)
        .maybeSingle();
      if (!request) return json({ error: "Cadastro não encontrado" }, 404);

      // O e-mail precisa estar confirmado antes de existir cobrança: é o que
      // garante que o recibo e o convite vão para quem realmente pediu.
      if (!request.email_verified_at) return json({ error: "Confirme o e-mail antes de pagar" }, 403);
      if (request.status === "provisioned") return json({ error: "Cadastro já concluído" }, 409);

      // O banco é a autoridade sobre o dígito verificador (20260827000004).
      const { data: cnpjOk } = await supabase.rpc("is_valid_cnpj", { value: cnpj });
      if (cnpjOk !== true) return json({ error: "CNPJ inválido" }, 400);

      const { data: existingCompany } = await supabase
        .from("companies")
        .select("id")
        .eq("cnpj", cnpj)
        .maybeSingle();
      if (existingCompany) {
        return json({ error: "Este CNPJ já está cadastrado no portal. Fale com o suporte." }, 409);
      }

      const { data: plan } = await supabase
        .from("billing_plans")
        .select("code,name,monthly_cents,contact_only,is_public")
        .eq("code", planCode)
        .maybeSingle();
      // Preço vem do banco, nunca do corpo da requisição: aceitar `value` do
      // cliente seria deixar qualquer um assinar o Corporativo por R$ 1,00.
      if (!plan || plan.is_public !== true || plan.contact_only === true) {
        return json({ error: "Plano indisponível" }, 400);
      }

      await supabase
        .from("signup_requests")
        .update({
          company_name: companyName,
          cnpj,
          plan_code: planCode,
          responsible_name: responsibleName,
          phone: phone || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", requestId);

      const customer = await upsertCustomer({
        name: companyName,
        email: request.email,
        cpfCnpj: cnpj,
        mobilePhone: phone || undefined,
        externalReference: `signup:${requestId}`,
      });

      // Retomar um cadastro abandonado reaproveita a assinatura: criar outra
      // deixaria duas cobranças mensais para o mesmo CNPJ.
      let subscriptionId = request.asaas_subscription_id ?? null;
      if (!subscriptionId) {
        // O mesmo default do webhook, para os dois concordarem sobre onde o
        // portal mora quando `SITE_URL` não está definida.
        const returnUrl = signupReturnUrl(
          Deno.env.get("SITE_URL") || "https://portal.profinlab.com.br/",
        );
        const subscription = await createSubscription({
          customer: customer.id,
          value: plan.monthly_cents / 100,
          // Primeira cobrança hoje: o acesso só é liberado quando ela é paga.
          nextDueDate: addDays(0),
          description: `Portal ProFin Lab — plano ${plan.name}`,
          externalReference: `signup:${requestId}`,
          ...(returnUrl ? { callback: { successUrl: returnUrl, autoRedirect: true } } : {}),
        });
        subscriptionId = subscription.id;
      }

      const invoice = await openInvoiceUrl(subscriptionId);
      if (!invoice) return json({ error: "Não foi possível abrir o pagamento. Tente novamente." }, 502);

      await supabase
        .from("signup_requests")
        .update({
          asaas_customer_id: customer.id,
          asaas_subscription_id: subscriptionId,
          asaas_payment_id: invoice.paymentId,
          checkout_url: invoice.url,
          status: "awaiting_payment",
          updated_at: new Date().toISOString(),
        })
        .eq("id", requestId);

      return json({ checkoutUrl: invoice.url, paymentId: invoice.paymentId });
    }

    // ── Andamento ───────────────────────────────────────────────────────────
    if (action === "status") {
      const requestId = text(body.requestId, 64);
      if (!requestId) return json({ error: "Cadastro não informado" }, 400);

      const { data: request } = await supabase
        .from("signup_requests")
        .select("status,email,company_name,plan_code,checkout_url")
        .eq("id", requestId)
        .maybeSingle();
      if (!request) return json({ error: "Cadastro não encontrado" }, 404);

      // Devolve o andamento, nunca o org_id: a linha é consultável só com o
      // identificador do cadastro, que não é credencial de nada.
      return json({
        status: request.status,
        email: request.email,
        companyName: request.company_name,
        planCode: request.plan_code,
        checkoutUrl: request.checkout_url,
      });
    }

    return json({ error: "Ação desconhecida" }, 400);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("signup:", message);
    return json({ error: message }, 500);
  }
});
