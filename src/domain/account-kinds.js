/**
 * Que tipo de conta cada linha de `pluggy_accounts` é — e, a partir disso, o
 * que entra no caixa.
 *
 * A Pluggy manda `type` e `subtype` em toda conta (`BANK/CHECKING_ACCOUNT`,
 * `BANK/SAVINGS_ACCOUNT`, `CREDIT/CREDIT_CARD`) e o portal ignorava os dois:
 * agrupava por banco e somava tudo. O efeito era um número errado na tela —
 * a fatura aberta do cartão entrava como se fosse dinheiro em conta, e com o
 * sinal invertido, porque a Pluggy devolve dívida de cartão como saldo
 * positivo. Uma compra de R$ 100 no cartão aparecia como R$ 100 a *mais* de
 * caixa.
 *
 * Investimento não aparece aqui de propósito: ele não é uma conta na Pluggy, é
 * outro recurso (`GET /investments`, produto `INVESTMENTS`). `accountKind`
 * nunca vai devolver "investimento" porque `/accounts` nunca traz um.
 *
 * ## O que esta regra NÃO faz
 *
 * Ela decide se o **saldo** conta como caixa. Não decide se uma **transação**
 * conta no fluxo — isso é de
 * `supabase/functions/_shared/cashflow-classification.ts`, e só de lá
 *. As compras do cartão continuam em Entradas/Saídas: a regra do
 * servidor ignora o pagamento da fatura justamente porque a compra já foi
 * contada. Tirar as duas apagaria o dinheiro que saiu.
 *
 * Consequência aceita: numa linha de banco, `inicial + entradas + saídas` não
 * fecha com o consolidado quando há cartão, porque a compra sai do caixa só
 * quando a fatura é paga. Antes também não fechava — fechava errado, com o
 * sinal trocado.
 */

/** Conta corrente: o caixa propriamente dito. */
export const KIND_CHECKING = /** @type {const} */ ("checking");
/** Poupança: dinheiro disponível, rotulado à parte por ser aplicação. */
export const KIND_SAVINGS = /** @type {const} */ ("savings");
/** Cartão de crédito: o saldo é fatura em aberto, ou seja, dívida. */
export const KIND_CREDIT_CARD = /** @type {const} */ ("credit_card");
/** Subtipo que a Pluggy passou a mandar e este arquivo ainda não conhece. */
export const KIND_OTHER = /** @type {const} */ ("other");

/**
 * @typedef {object} AccountLike
 * @property {string} [type]
 * @property {string} [subtype]
 * @property {string} [name]
 * @property {string} [marketing_name]
 * @property {string} [number]
 * @property {number | string} [balance]
 */

/** @param {unknown} value */
function normalize(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * É cartão de crédito?
 *
 * **Esta decisão tem que bater com `ofIsCreditCardAccount` de
 * `supabase/functions/_shared/cashflow-classification.ts`**, que usa o mesmo
 * teste para a regra de pagamento de fatura. Se as duas divergirem, a mesma
 * conta vira cartão para uma regra e conta comum para a outra, e os totais
 * passam a depender de quem somou. O corpo abaixo é o de lá, sem alteração —
 * o navegador não consegue importar um arquivo Deno/TS, então
 * a cópia é inevitável; a divergência não é.
 *
 * O teste por nome existe porque alguns conectores não preenchem `subtype`.
 * Verifiquei contra as 22 contas em produção em 04/10: nenhuma conta de saldo
 * casa por nome, só os cartões, e esses casam pelo `type`.
 *
 * @param {AccountLike | null | undefined} account
 * @returns {boolean}
 */
export function isCreditCardAccount(account) {
  if (!account) return false;

  const type = normalize(account.type);
  const subtype = normalize(account.subtype);
  const name = normalize(
    `${account.name || ""} ${account.marketing_name || ""} ${account.number || ""}`,
  );

  return (
    type.includes("credit") ||
    subtype.includes("credit") ||
    type.includes("cartao") ||
    subtype.includes("cartao") ||
    name.includes("cartao") ||
    name.includes("credito") ||
    name.includes("credit card")
  );
}

/**
 * @param {AccountLike | null | undefined} account
 * @returns {typeof KIND_CHECKING | typeof KIND_SAVINGS | typeof KIND_CREDIT_CARD | typeof KIND_OTHER}
 */
export function accountKind(account) {
  if (isCreditCardAccount(account)) return KIND_CREDIT_CARD;

  const subtype = normalize(account?.subtype);

  if (subtype === "checking_account") return KIND_CHECKING;
  if (subtype === "savings_account") return KIND_SAVINGS;

  // Subtipo desconhecido não é tratado como corrente: o rótulo fica genérico,
  // mas o saldo continua no caixa. O viés é deliberado — somar a mais é visível
  // e alguém reclama; deixar de somar esconderia dinheiro em silêncio.
  return KIND_OTHER;
}

/** @param {number | string | null | undefined} value */
function finiteBalance(value) {
  const parsed = Number(value);

  // Saldo ilegível vale zero em vez de virar `NaN`: `NaN` contamina a soma e
  // derruba o número inteiro da tela, quando o estrago real é de uma linha.
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Quanto dessas contas é dinheiro disponível — corrente, poupança e o que não
 * soubermos classificar; cartão, não.
 *
 * @param {ReadonlyArray<AccountLike> | null | undefined} accounts
 * @returns {number}
 */
export function cashBalance(accounts) {
  return (accounts || []).reduce(
    (sum, account) => (isCreditCardAccount(account) ? sum : sum + finiteBalance(account?.balance)),
    0,
  );
}

/**
 * A fatura em aberto somada dos cartões. Vai para a tela como dívida, nunca
 * dentro do caixa.
 *
 * @param {ReadonlyArray<AccountLike> | null | undefined} accounts
 * @returns {number}
 */
export function openInvoiceBalance(accounts) {
  return (accounts || []).reduce(
    (sum, account) => (isCreditCardAccount(account) ? sum + finiteBalance(account?.balance) : sum),
    0,
  );
}

/** Rótulos de UI em pt-BR. */
const LABELS = {
  [KIND_CHECKING]: ["conta corrente", "contas correntes"],
  [KIND_SAVINGS]: ["poupança", "poupanças"],
  [KIND_OTHER]: ["conta", "contas"],
};

/** A ordem de leitura na tela, do mais líquido para o menos identificado. */
const DESCRIBE_ORDER = [KIND_CHECKING, KIND_SAVINGS, KIND_OTHER];

/**
 * Como descrever as contas de saldo de um banco: "1 conta corrente,
 * 2 poupanças". É o que separa poupança de corrente na tela, que antes
 * apareciam só como "3 conta(s)".
 *
 * @param {ReadonlyArray<AccountLike> | null | undefined} accounts
 * @returns {string} vazio quando não há conta nenhuma
 */
export function describeCashAccounts(accounts) {
  const counts = new Map();

  for (const account of accounts || []) {
    const kind = accountKind(account);
    if (kind === KIND_CREDIT_CARD) continue;
    counts.set(kind, (counts.get(kind) || 0) + 1);
  }

  const parts = DESCRIBE_ORDER.filter((kind) => counts.get(kind)).map((kind) => {
    const count = counts.get(kind);
    const [singular, plural] = LABELS[kind];
    return `${count} ${count === 1 ? singular : plural}`;
  });

  if (parts.length) return parts.join(", ");

  // Banco onde só o cartão foi importado continua na tabela — as compras dele
  // estão em Saídas —, mas não tem saldo. Dizer "0 contas" pareceria defeito.
  return (accounts || []).length ? "só cartão" : "";
}
