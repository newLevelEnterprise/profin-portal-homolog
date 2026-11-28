/**
 * Accounting periods, in "MM/YYYY" form.
 *
 * A balancete can cover a range of months, not just one. That created two
 * failure modes that are invisible without an explicit check: two documents
 * whose ranges overlap double-count the shared months, and a gap between
 * ranges means months are silently missing from the consolidated view. Both
 * produce a DRE that adds up and is wrong.
 *
 * Extracted from resultados.js.
 */

const MONTH_ABBREVIATIONS = Object.freeze([
  "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
  "Jul", "Ago", "Set", "Out", "Nov", "Dez",
]);

/**
 * @typedef {object} PeriodRow
 * @property {string} period            start month, "MM/YYYY"
 * @property {string | null} [periodEnd] end month when the document covers a range
 * @property {boolean} [isProjection]   projections are excluded from coverage checks
 * @property {string | null} [companyId]   which company the balancete belongs to
 * @property {string | null} [companyName] shown in the warning when the org has several
 */

/**
 * Absolute month index, so ranges compare as plain intervals.
 * Returns null for anything unparseable rather than a misleading number.
 *
 * @param {string | null | undefined} period
 * @returns {number | null}
 */
export function periodIndex(period) {
  const [month, year] = String(period || "").split("/");
  if (!month || !year) return null;

  const monthNumber = Number.parseInt(month, 10);
  const yearNumber = Number.parseInt(year, 10);
  if (!Number.isFinite(monthNumber) || !Number.isFinite(yearNumber)) return null;
  if (monthNumber < 1 || monthNumber > 12) return null;

  return yearNumber * 12 + monthNumber;
}

/**
 * Label for a period or range. A balancete spanning several months used to be
 * labelled with just its first month, so a quarter's movement looked like a
 * single month's — showing the range makes that visible.
 *
 * @param {string | null | undefined} start
 * @param {string | null | undefined} [end]
 * @returns {string}
 */
export function periodLabel(start, end) {
  /** @param {string | null | undefined} value */
  const short = (value) => {
    const [month, year] = String(value || "").split("/");
    if (!month || !year) return null;
    return (MONTH_ABBREVIATIONS[Number.parseInt(month, 10) - 1] || month) + "/" + year.slice(2);
  };

  const from = short(start);
  if (!from) return start || "—";

  const to = end && end !== start ? short(end) : null;
  return to ? `${from}–${to}` : from;
}

/**
 * How many months a row covers — 1 unless the balancete declared a range.
 *
 * @param {PeriodRow} row
 * @returns {number}
 */
export function periodMonths(row) {
  const start = periodIndex(row.period);
  const end = periodIndex(row.periodEnd || row.period);
  if (start === null || end === null) return 1;
  return Math.max(1, end - start + 1);
}

/**
 * Coverage problems across a set of documents: duplicates, overlaps and gaps.
 * Projections are ignored — they are expected to sit beyond the real data.
 *
 * Coverage is per company. An organization can hold more than one CNPJ, and
 * two companies filing a balancete for the same month is normal, not a
 * duplicate — checking them together would block a legitimate upload. Rows
 * with no company are compared among themselves, which is exactly the
 * previous behaviour for an organization with a single company.
 *
 * @param {ReadonlyArray<PeriodRow>} rows
 * @returns {string[]} warnings in pt-BR, ready to show
 */
export function checkPeriodIssues(rows) {
  /** @type {Map<string, PeriodRow[]>} */
  const byCompany = new Map();
  for (const row of rows || []) {
    const key = row.companyId ?? "";
    const group = byCompany.get(key);
    if (group) group.push(row);
    else byCompany.set(key, [row]);
  }

  // Nomear a empresa em cada aviso só ajuda quando há mais de uma; numa
  // organização de CNPJ único vira ruído em toda linha.
  const nameWarnings = byCompany.size > 1;

  /** @type {string[]} */
  const warnings = [];
  for (const group of byCompany.values()) {
    const label = nameWarnings ? asNonEmptyName(group) : null;
    for (const warning of checkOnePeriodSet(group)) {
      warnings.push(label ? `${label}: ${warning}` : warning);
    }
  }
  return warnings;
}

/**
 * @param {ReadonlyArray<PeriodRow>} group
 * @returns {string | null}
 */
function asNonEmptyName(group) {
  for (const row of group) {
    const name = row.companyName;
    if (typeof name === "string" && name.trim() !== "") return name.trim();
  }
  return null;
}

/**
 * The original single-company check, unchanged.
 *
 * @param {ReadonlyArray<PeriodRow>} rows
 * @returns {string[]}
 */
function checkOnePeriodSet(rows) {
  /** @type {string[]} */
  const warnings = [];

  const real = (rows || [])
    .filter((row) => !row.isProjection && periodIndex(row.period) !== null)
    .map((row) => ({
      start: /** @type {number} */ (periodIndex(row.period)),
      end: /** @type {number} */ (periodIndex(row.periodEnd || row.period) ?? periodIndex(row.period)),
      label: periodLabel(row.period, row.periodEnd),
    }))
    .sort((a, b) => a.start - b.start);

  for (let i = 1; i < real.length; i++) {
    const current = real[i];
    const previous = real[i - 1];
    if (!current || !previous) continue;

    if (current.start <= previous.end) {
      warnings.push(
        current.start === previous.start && current.end === previous.end
          ? `Período duplicado: ${current.label}`
          : `Períodos sobrepostos: ${previous.label} e ${current.label} — os meses em comum são contados duas vezes.`
      );
    } else if (current.start > previous.end + 1) {
      const missing = current.start - previous.end - 1;
      warnings.push(`Faltam ${missing} mês(es) entre ${previous.label} e ${current.label}.`);
    }
  }

  return warnings;
}
