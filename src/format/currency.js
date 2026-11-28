/**
 * Money and percentage formatting, pt-BR.
 *
 * Formatting happens at render time only. Money is carried through the system
 * as Number; a formatted string never goes back into a calculation.
 */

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
 * Placeholder for a value that does not exist, as opposed to one that is zero.
 * R$ 0 and "no data" mean very different things on a financial statement.
 */
export const EMPTY = "—";

/**
 * @param {number | null | undefined} value
 * @param {{ cents?: boolean }} [options] cents are shown on transaction rows,
 *   omitted on statement totals where they only add noise
 * @returns {string}
 */
export function formatBRL(value, options = {}) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return EMPTY;
  const formatter = options.cents ? BRL_CENTS : BRL_WHOLE;
  return formatter.format(Number(value));
}

/**
 * Same as formatBRL but always carries an explicit sign, for deltas where
 * "+R$ 12" and "R$ 12" mean different things.
 *
 * @param {number | null | undefined} value
 * @param {{ cents?: boolean }} [options]
 * @returns {string}
 */
export function formatBRLSigned(value, options = {}) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return EMPTY;
  const number = Number(value);
  const formatted = formatBRL(Math.abs(number), options);
  if (number > 0) return `+${formatted}`;
  if (number < 0) return `-${formatted}`;
  return formatted;
}

/**
 * @param {number | null | undefined} ratio a proportion, so 0.153 renders "15,3%"
 * @param {number} [decimals]
 * @returns {string}
 */
export function formatPercent(ratio, decimals = 1) {
  if (ratio === null || ratio === undefined || !Number.isFinite(Number(ratio))) return EMPTY;
  return (Number(ratio) * 100).toFixed(decimals).replace(".", ",") + "%";
}

/**
 * Percentage change between two periods.
 *
 * Returns null when there is no meaningful answer: growth from zero is not
 * "infinite growth", and growth from a negative base flips sign in a way that
 * reads as the opposite of what happened. The caller decides what to show.
 *
 * @param {number | string | null | undefined} current
 * @param {number | string | null | undefined} previous
 * @returns {number | null}
 */
export function variationRatio(current, previous) {
  // Number(null) is 0, which is finite — coercing first would turn "no prior
  // period" into a -100% decline. Absence has to be rejected before coercion.
  if (current === null || current === undefined || current === "") return null;
  if (previous === null || previous === undefined || previous === "") return null;

  const to = Number(current);
  const from = Number(previous);
  if (!Number.isFinite(to) || !Number.isFinite(from)) return null;
  if (from === 0) return null;
  if (from < 0) return null;
  return (to - from) / from;
}
