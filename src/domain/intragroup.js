/**
 * Rotulagem de transferências dentro da organização.
 *
 * Hoje nada na tela indica quando uma organização opera mais de um CNPJ, nem
 * quando o dinheiro apenas circulou entre empresas do mesmo grupo. Este
 * módulo responde a essa pergunta a partir de dado que já está persistido na
 * linha (`counterparty_document`, preenchido em 98,1% das transações da Timbre).
 *
 * É **só rotulagem**. Nada aqui altera `cashflow_ignore`,
 * `cashflow_effective_amount` ou qualquer valor: a classificação de fluxo de
 * caixa continua sendo responsabilidade única de
 * supabase/functions/_shared/cashflow-classification.ts, e os
 * números apurados não mudam. O que muda é o texto que o usuário lê.
 */
import { isSensitivePayrollTransaction } from "./cashflow.js";
import { normalizeCnpj } from "./company.js";

/**
 * @typedef {"same_company" | "intragroup" | "group" | "external" | "unknown"} CounterpartyScope
 */

/** @type {Record<CounterpartyScope, string | null>} */
const LABELS = {
  same_company: "Transferência entre contas da mesma empresa",
  intragroup: "Transferência entre empresas do grupo",
  // A conexão ainda não foi vinculada a uma empresa: dá para afirmar que a
  // contraparte é do grupo, mas não de que lado. Dizer "entre empresas"
  // seria mentira quando na verdade é a própria.
  group: "Movimentação entre contas do grupo",
  external: null,
  unknown: null,
};

/**
 * Onde está a contraparte desta transação em relação à organização.
 *
 * @param {{ counterparty_document?: string | null } | null | undefined} transaction
 * @param {Map<string, { id: string }>} companiesByCnpjIndex
 * @param {string | null | undefined} ownCompanyId empresa da conta em que a transação caiu
 * @returns {CounterpartyScope}
 */
export function counterpartyScope(transaction, companiesByCnpjIndex, ownCompanyId) {
  const raw = transaction?.counterparty_document;
  // Sem documento é "não sei"; com documento que não é CNPJ — um CPF, por
  // exemplo — é certeza de que não é empresa da organização, porque toda
  // empresa aqui tem CNPJ. Tratar os dois como o mesmo caso apagaria essa
  // certeza e deixaria pagamento a pessoa física parecendo indefinido.
  if (raw === null || raw === undefined || String(raw).trim() === "") return "unknown";

  const document = normalizeCnpj(raw);
  if (!document) return "external";

  const counterparty = companiesByCnpjIndex?.get(document);
  if (!counterparty) return "external";

  if (!ownCompanyId) return "group";

  return counterparty.id === ownCompanyId ? "same_company" : "intragroup";
}

/**
 * Texto para a tela, ou null quando não há nada a acrescentar ao que já é
 * exibido hoje.
 *
 * @param {CounterpartyScope} scope
 * @returns {string | null}
 */
export function counterpartyScopeLabel(scope) {
  return LABELS[scope] ?? null;
}

/**
 * A transação circulou dentro da organização, em qualquer configuração.
 * Útil para contar ou destacar sem precisar distinguir os casos.
 *
 * @param {CounterpartyScope} scope
 * @returns {boolean}
 */
export function isWithinOrganization(scope) {
  return scope === "same_company" || scope === "intragroup" || scope === "group";
}

/**
 * O que a célula de contraparte pode mostrar.
 *
 * Existe para deixar a precedência da máscara de folha de pagamento em código
 * testado, e não em quem lembrar de checá-la na hora de renderizar. Essas
 * linhas carregam o CPF de um funcionário; nada — nem o selo de grupo — pode
 * aparecer no lugar do "Dado oculto".
 *
 * @param {{ counterparty_document?: string | null, description?: string | null } | null | undefined} transaction
 * @param {Map<string, { id: string }>} companiesByCnpjIndex
 * @param {string | null | undefined} ownCompanyId
 * @returns {"masked" | CounterpartyScope}
 */
export function counterpartyDisplayScope(transaction, companiesByCnpjIndex, ownCompanyId) {
  if (isSensitivePayrollTransaction(transaction)) return "masked";
  return counterpartyScope(transaction, companiesByCnpjIndex, ownCompanyId);
}
