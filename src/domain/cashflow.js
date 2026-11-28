/**
 * The cash-flow READ path.
 *
 * The rules that decide whether a transaction counts as real movement live in
 * supabase/functions/_shared/cashflow-classification.ts and run server-side on
 * a schedule. This module does not re-derive any of them — it
 * reads what the server persisted on the row.
 *
 * Do not add classification logic here. Two implementations of a rule that
 * decides whether money counts eventually disagree, and then the same account
 * shows different totals depending on which one produced them.
 */

/** @typedef {"FCO" | "FCI" | "FCF" | "IGNORAR"} CashflowType */

/**
 * @typedef {object} ClassifiedTransaction
 * @property {number | string | null} [amount]
 * @property {boolean} [cashflow_ignore]
 * @property {CashflowType | string} [cashflow_type]
 * @property {number | string | null} [cashflow_effective_amount]
 * @property {string | null} [cashflow_computed_at]
 * @property {string | null} [description]
 */

export const CASHFLOW_LABELS = Object.freeze({
  FCO: "Operacional (FCO)",
  FCI: "Investimento (FCI)",
  FCF: "Financiamento (FCF)",
  IGNORAR: "Ignorada",
});

/**
 * What the row actually contributes to the cash view.
 *
 * An ignored row contributes zero. A row the server has already processed
 * contributes its computed effective amount, which differs from `amount` when
 * the transaction is one leg of an internal transfer. A row not yet processed
 * falls back to its raw amount.
 *
 * @param {ClassifiedTransaction | null | undefined} transaction
 * @returns {number}
 */
export function effectiveAmount(transaction) {
  if (transaction?.cashflow_ignore) return 0;

  if (transaction?.cashflow_effective_amount !== undefined && transaction?.cashflow_effective_amount !== null) {
    return Number(transaction.cashflow_effective_amount || 0);
  }

  return Number(transaction?.amount || 0);
}

/**
 * @param {ClassifiedTransaction | null | undefined} transaction
 * @returns {boolean}
 */
export function isEffectiveTransaction(transaction) {
  return !transaction?.cashflow_ignore && effectiveAmount(transaction) !== 0;
}

/**
 * A row the scheduled pass has not reached yet.
 *
 * These are counted as normal movement — the same answer the dashboard gave
 * before server-side classification existed. That means an internal transfer
 * between two of the org's own accounts is currently counted on both sides,
 * inflating entradas and saídas. It has to be stated rather than left for
 * someone to discover by reconciling against the bank.
 *
 * @param {ClassifiedTransaction | null | undefined} transaction
 * @returns {boolean}
 */
export function isPendingClassification(transaction) {
  return !transaction?.cashflow_computed_at;
}

/**
 * @param {ReadonlyArray<ClassifiedTransaction> | null | undefined} transactions
 * @returns {number}
 */
export function countPendingClassification(transactions) {
  return (transactions || []).reduce((total, t) => total + (isPendingClassification(t) ? 1 : 0), 0);
}

/**
 * @typedef {object} CashflowTotals
 * @property {number} entradas
 * @property {number} saidas
 * @property {number} liquido
 * @property {number} ignoradas count of rows excluded by the server's rules
 * @property {number} pendentes count of rows not yet classified
 */

/**
 * Consolidated totals over a set of rows.
 *
 * `liquido` is computed as entradas − saídas rather than by summing signed
 * amounts, so a rounding difference between the two halves is impossible to
 * hide.
 *
 * @param {ReadonlyArray<ClassifiedTransaction> | null | undefined} transactions
 * @returns {CashflowTotals}
 */
export function summarizeCashflow(transactions) {
  let entradas = 0;
  let saidas = 0;
  let ignoradas = 0;
  let pendentes = 0;

  for (const transaction of transactions || []) {
    if (transaction?.cashflow_ignore) {
      ignoradas += 1;
      continue;
    }
    if (isPendingClassification(transaction)) pendentes += 1;

    const value = effectiveAmount(transaction);
    if (value > 0) entradas += value;
    else if (value < 0) saidas += Math.abs(value);
  }

  return { entradas, saidas, liquido: entradas - saidas, ignoradas, pendentes };
}

/**
 * Payroll-batch rows (the bank's automated salary disbursement) carry an
 * individual employee's CPF in the counterparty fields. Showing it would
 * expose a specific person's salary tied to their document, which nothing in
 * this product has a reason to display. There is no flag on the row, so it is
 * matched by the bank's own consistent description text.
 *
 * Any new place that renders a counterparty must go through this check.
 *
 * @param {ClassifiedTransaction | null | undefined} transaction
 * @returns {boolean}
 */
export function isSensitivePayrollTransaction(transaction) {
  return String(transaction?.description || "").toUpperCase().includes("SISPAG SALARIOS");
}
