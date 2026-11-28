/**
 * Decide o que o estado da cobrança faz com o acesso ao portal.
 *
 * Esta é a única implementação da régua de inadimplência no cliente. O estado
 * bruto (`active`, `past_due`, …) é escrito **só** pelo webhook do Asaas, que
 * roda com a service role; o navegador lê a linha e traduz aqui em "libera",
 * "avisa" ou "bloqueia". Não recalcule isso em outro arquivo.
 *
 * O viés é deliberado: na dúvida, libera. Um bloqueio indevido tira o cliente
 * de dentro dos próprios dados financeiros e custa muito mais caro do que um
 * dia a mais de acesso para quem está atrasado.
 */

/** Acesso normal. */
export const ACCESS_OK = /** @type {const} */ ("ok");
/** Atrasado, mas ainda dentro da carência: avisa e deixa entrar. */
export const ACCESS_WARNING = /** @type {const} */ ("warning");
/** Carência vencida ou assinatura encerrada: as telas ficam suspensas. */
export const ACCESS_BLOCKED = /** @type {const} */ ("blocked");

/**
 * @typedef {object} BillingAccess
 * @property {typeof ACCESS_OK | typeof ACCESS_WARNING | typeof ACCESS_BLOCKED} state
 * @property {string | null} blockOn  ISO yyyy-mm-dd, ou null quando não há data conhecida
 * @property {number | null} daysUntilBlock  dias inteiros que faltam; 0 significa hoje
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Converte yyyy-mm-dd em milissegundos UTC.
 *
 * Só aceita a forma ISO curta de propósito: `new Date("29/09/2026")` devolve
 * Invalid Date em alguns navegadores e uma data errada em outros, e uma data
 * de bloqueio errada bloqueia um cliente que está em dia.
 *
 * @param {string | null | undefined} isoDate
 * @returns {number | null}
 */
function utcMillis(isoDate) {
  if (typeof isoDate !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const [, year, month, day] = match;
  const millis = Date.UTC(Number(year), Number(month) - 1, Number(day));
  const back = new Date(millis);
  // Rejeita 2026-02-31, que o Date.UTC aceita e transforma em março.
  if (back.getUTCMonth() !== Number(month) - 1 || back.getUTCDate() !== Number(day)) return null;
  return millis;
}

/**
 * @param {number} millis
 * @returns {string} yyyy-mm-dd
 */
function isoDay(millis) {
  return new Date(millis).toISOString().slice(0, 10);
}

/**
 * A data em que o acesso é suspenso, dada a data de vencimento em aberto.
 *
 * @param {string | null | undefined} dueDate  yyyy-mm-dd
 * @param {number} graceDays
 * @returns {string | null}
 */
export function blockDateFor(dueDate, graceDays) {
  const due = utcMillis(dueDate);
  if (due === null) return null;
  const days = Number.isFinite(graceDays) && graceDays > 0 ? Math.floor(graceDays) : 0;
  return isoDay(due + days * DAY_MS);
}

/**
 * @param {import("../contracts/billing.js").SubscriptionRecord | null | undefined} subscription
 * @param {string} today  yyyy-mm-dd
 * @param {number} graceDays
 * @returns {BillingAccess}
 */
export function billingAccess(subscription, today, graceDays) {
  /** @type {BillingAccess} */
  const free = { state: ACCESS_OK, blockOn: null, daysUntilBlock: null };

  // Sem assinatura o portal não bloqueia nada: é o estado de toda organização
  // que existia antes do faturamento, e de qualquer uma criada pelo backoffice.
  if (!subscription) return free;

  // Cobrança fora do portal: o cliente paga boleto enviado pela ProFin, e o
  // portal não tem como saber se ele pagou — não existe assinatura no Asaas,
  // não chega webhook. Qualquer aviso de inadimplência aqui seria o portal
  // afirmando um fato que ele não apurou, para um cliente que está em dia.
  //
  // Por isso o modo tem precedência sobre o status: mesmo que alguma linha
  // tenha ficado com `past_due` de uma tentativa anterior, quem manda é quem
  // cobra.
  if (subscription.billingMode === "external") return free;

  // Pedido de saída: o Asaas já parou de cobrar, mas o mês foi pago e é do
  // cliente. O acesso vale até a data que já estava coberta — e não um dia a
  // mais: a carência de inadimplência é outra régua, para quem atrasou, e
  // somá-la aqui daria acesso que ninguém pagou.
  //
  // Sem data de fim, libera. Cortar por falta de informação tiraria o cliente
  // de dentro dos próprios dados financeiros, que é o erro caro deste arquivo.
  if (subscription.cancelAtPeriodEnd) {
    const endsOn = subscription.currentPeriodEnd;
    const endMillis = utcMillis(endsOn);
    const todayMillis = utcMillis(today);
    if (endMillis === null || todayMillis === null) return free;

    const daysUntilBlock = Math.max(0, Math.round((endMillis - todayMillis) / DAY_MS));
    return {
      state: todayMillis >= endMillis ? ACCESS_BLOCKED : ACCESS_OK,
      blockOn: endsOn,
      daysUntilBlock,
    };
  }

  const { status } = subscription;
  if (status === "active" || status === "trialing") return free;
  if (status === "suspended" || status === "canceled") {
    return { state: ACCESS_BLOCKED, blockOn: subscription.pastDueSince, daysUntilBlock: 0 };
  }
  if (status !== "past_due") return free;

  const blockOn = blockDateFor(subscription.pastDueSince, graceDays);
  if (blockOn === null) return { state: ACCESS_WARNING, blockOn: null, daysUntilBlock: null };

  const blockMillis = utcMillis(blockOn);
  const todayMillis = utcMillis(today);
  if (blockMillis === null || todayMillis === null) {
    return { state: ACCESS_WARNING, blockOn, daysUntilBlock: null };
  }

  const daysUntilBlock = Math.max(0, Math.round((blockMillis - todayMillis) / DAY_MS));
  return {
    state: todayMillis >= blockMillis ? ACCESS_BLOCKED : ACCESS_WARNING,
    blockOn,
    daysUntilBlock,
  };
}

const BRL_WHOLE = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const BRL_CENTS = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Preço de plano, que vem em centavos inteiros do banco.
 *
 * Não reaproveita formatBRL de src/format/currency.js porque aquele recebe
 * reais e este recebe centavos — converter no chamador é exatamente o tipo de
 * descuido que publica R$ 74.900 na página de preços.
 *
 * @param {number | null | undefined} cents
 * @returns {string}
 */
export function planPriceLabel(cents) {
  if (cents === null || cents === undefined || !Number.isFinite(Number(cents))) return "—";
  const value = Number(cents) / 100;
  return Number.isInteger(value) ? BRL_WHOLE.format(value) : BRL_CENTS.format(value);
}
