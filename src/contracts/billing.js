/**
 * Fronteira das tabelas de faturamento e das respostas da Edge Function
 * `billing`.
 *
 * Duas razões para validar aqui em vez de confiar no formato:
 *
 * 1. `org_subscriptions.status` decide se o portal bloqueia o acesso. Um valor
 *    inesperado que passasse direto viraria `undefined` num `switch` e o
 *    resultado prático seria liberar ou bloquear por acidente.
 * 2. `invoice_url` e `receipt_url` vêm do Asaas e vão para um `href`. Um valor
 *    que não seja http(s) numa âncora é `javascript:` esperando acontecer.
 */
import { asFiniteNumber, asNonEmptyString, fail, isPlainObject, ok } from "./index.js";

/** Estados que o banco aceita em `org_subscriptions.status`. */
const SUBSCRIPTION_STATUSES = /** @type {const} */ ([
  "trialing",
  "active",
  "past_due",
  "suspended",
  "canceled",
]);

/**
 * @typedef {(typeof SUBSCRIPTION_STATUSES)[number]} SubscriptionStatus
 */

/**
 * Quem cobra esta organização. `portal` é a assinatura no Asaas; `external` é
 * o boleto que a ProFin envia por fora, de cliente anterior ao checkout.
 *
 * Coluna separada do status de propósito: `status` é o ciclo de vida da
 * cobrança **no Asaas**, e uma organização cobrada por fora não tem ciclo de
 * vida nenhum lá. Fundir os dois num campo só perderia a informação de quem
 * cobra assim que o status mudasse.
 */
const BILLING_MODES = /** @type {const} */ (["portal", "external"]);

/**
 * @typedef {(typeof BILLING_MODES)[number]} BillingMode
 */

/**
 * @typedef {object} PlanRecord
 * @property {string} code
 * @property {string} name
 * @property {number} monthlyCents
 * @property {number | null} bankAccountLimit
 * @property {number | null} companyLimit
 * @property {number | null} userLimit
 * @property {string | null} highlight
 * @property {boolean} contactOnly
 * @property {number} sortOrder
 */

/**
 * @typedef {object} SubscriptionRecord
 * @property {string} orgId
 * @property {string} planCode
 * @property {SubscriptionStatus} status
 * @property {BillingMode} billingMode
 * @property {string | null} asaasCustomerId
 * @property {string | null} asaasSubscriptionId
 * @property {string | null} currentPeriodEnd   yyyy-mm-dd
 * @property {string | null} pastDueSince       yyyy-mm-dd
 * @property {string | null} suspendedAt        ISO completo
 * @property {boolean} cancelAtPeriodEnd         saída pedida; vale até currentPeriodEnd
 * @property {string | null} cardBrand           bandeira, só para o cliente se reconhecer
 * @property {string | null} cardLast4           quatro últimos dígitos, nada além disso
 */

/**
 * @typedef {object} InvoiceRecord
 * @property {string} id
 * @property {string} asaasPaymentId
 * @property {number} valueCents
 * @property {string | null} dueDate
 * @property {string | null} paidAt
 * @property {string} status
 * @property {string | null} billingType
 * @property {string | null} invoiceUrl
 * @property {string | null} receiptUrl
 */

/**
 * Só deixa passar o que pode virar `href` sem abrir um caminho de execução.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function asHttpUrl(value) {
  const text = asNonEmptyString(value);
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Data no formato que o Postgres devolve para `date` (yyyy-mm-dd). Um
 * timestamptz completo também é aceito e cortado, porque a mesma coluna às
 * vezes chega de um join com hora.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function asIsoDay(value) {
  const text = asNonEmptyString(value);
  if (!text) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  return match ? /** @type {string} */ (match[1]) : null;
}

/**
 * @param {unknown} row linha de `billing_plans`
 * @returns {import("./index.js").Result<PlanRecord>}
 */
export function parsePlan(row) {
  if (!isPlainObject(row)) return fail("plano ausente ou em formato inesperado");

  const code = asNonEmptyString(row.code);
  if (!code) return fail("plano sem código");

  const name = asNonEmptyString(row.name);
  if (!name) return fail("plano sem nome");

  // Preço em centavos inteiros. Um plano com preço fracionário aqui viraria
  // um valor que o Asaas arredonda de um jeito e a tela de outro.
  const monthlyCents = asFiniteNumber(row.monthly_cents);
  if (monthlyCents === null || !Number.isInteger(monthlyCents) || monthlyCents < 0) {
    return fail(`plano ${code} com preço inválido`);
  }

  return ok({
    code,
    name,
    monthlyCents,
    bankAccountLimit: asFiniteNumber(row.bank_account_limit),
    companyLimit: asFiniteNumber(row.company_limit),
    userLimit: asFiniteNumber(row.user_limit),
    highlight: asNonEmptyString(row.highlight),
    contactOnly: row.contact_only === true,
    sortOrder: asFiniteNumber(row.sort_order) ?? 0,
  });
}

/**
 * Quatro dígitos, ou nada.
 *
 * O portal guarda bandeira e os quatro últimos do cartão só para o cliente
 * reconhecer qual usou. Validar o formato aqui é o que garante que
 * a exceção continua sendo o que foi autorizado: se um dia alguém gravar o
 * número inteiro na coluna, ele não chega à tela — vira `null`, e a seção de
 * pagamento passa a dizer apenas "cartão de crédito".
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function asCardLast4(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^[0-9]{4}$/.test(trimmed) ? trimmed : null;
}

/**
 * @param {unknown} row linha de `org_subscriptions`
 * @returns {import("./index.js").Result<SubscriptionRecord>}
 */
export function parseSubscription(row) {
  if (!isPlainObject(row)) return fail("assinatura ausente ou em formato inesperado");

  const orgId = asNonEmptyString(row.org_id);
  if (!orgId) return fail("assinatura sem organização");

  const planCode = asNonEmptyString(row.plan_code);
  if (!planCode) return fail("assinatura sem plano");

  const status = asNonEmptyString(row.status);
  if (!status || !SUBSCRIPTION_STATUSES.includes(/** @type {SubscriptionStatus} */ (status))) {
    // Falhar alto: um status desconhecido chegando aqui significa que o banco
    // mudou e o cliente não sabe. Melhor a tela dizer isso do que decidir
    // sozinha se bloqueia.
    return fail(`assinatura com status desconhecido: ${status ?? "vazio"}`);
  }

  const billingMode = asNonEmptyString(row.billing_mode);
  if (billingMode && !BILLING_MODES.includes(/** @type {BillingMode} */ (billingMode))) {
    return fail(`assinatura com modo de cobrança desconhecido: ${billingMode}`);
  }

  return ok({
    orgId,
    planCode,
    status: /** @type {SubscriptionStatus} */ (status),
    // Ausente vira `portal`: a coluna nasceu depois das primeiras linhas, e
    // tratar o desconhecido como cobrado pelo portal erra para o lado de
    // aplicar a régua, não de desligá-la sem querer.
    billingMode: /** @type {BillingMode} */ (billingMode ?? "portal"),
    asaasCustomerId: asNonEmptyString(row.asaas_customer_id),
    asaasSubscriptionId: asNonEmptyString(row.asaas_subscription_id),
    currentPeriodEnd: asIsoDay(row.current_period_end),
    pastDueSince: asIsoDay(row.past_due_since),
    suspendedAt: asNonEmptyString(row.suspended_at),
    cancelAtPeriodEnd: row.cancel_at_period_end === true,
    cardBrand: asNonEmptyString(row.card_brand),
    cardLast4: asCardLast4(row.card_last4),
  });
}

/**
 * @param {unknown} row linha de `org_invoices`
 * @returns {import("./index.js").Result<InvoiceRecord>}
 */
export function parseInvoice(row) {
  if (!isPlainObject(row)) return fail("cobrança ausente ou em formato inesperado");

  const id = asNonEmptyString(row.id);
  if (!id) return fail("cobrança sem id");

  const asaasPaymentId = asNonEmptyString(row.asaas_payment_id);
  if (!asaasPaymentId) return fail("cobrança sem identificador no Asaas");

  const valueCents = asFiniteNumber(row.value_cents);
  if (valueCents === null) return fail("cobrança sem valor");

  const status = asNonEmptyString(row.status);
  if (!status) return fail("cobrança sem situação");

  return ok({
    id,
    asaasPaymentId,
    valueCents,
    dueDate: asIsoDay(row.due_date),
    paidAt: asNonEmptyString(row.paid_at),
    status,
    billingType: asNonEmptyString(row.billing_type),
    invoiceUrl: asHttpUrl(row.invoice_url),
    receiptUrl: asHttpUrl(row.receipt_url),
  });
}

/**
 * Lista de planos vinda do banco, já ordenada e sem as linhas quebradas.
 *
 * Um plano inválido é descartado em vez de derrubar a página inteira: preço de
 * quatro planos na tela vale mais que uma tela em branco por causa do quinto.
 *
 * @param {unknown} rows
 * @returns {{ plans: PlanRecord[], errors: string[] }}
 */
export function parsePlans(rows) {
  if (!Array.isArray(rows)) return { plans: [], errors: ["catálogo de planos em formato inesperado"] };

  /** @type {PlanRecord[]} */
  const plans = [];
  /** @type {string[]} */
  const errors = [];

  for (const row of rows) {
    const parsed = parsePlan(row);
    if (parsed.ok) plans.push(parsed.value);
    else errors.push(parsed.error);
  }

  plans.sort((a, b) => a.sortOrder - b.sortOrder || a.monthlyCents - b.monthlyCents);
  return { plans, errors };
}
