// Matches bank outflows (Pluggy) to the payment titles a client exported from
// its ERP, so the client's own expense category ("natureza") can be carried
// onto the bank line. Pure on purpose: the Edge Function feeds it one month at
// a time and persists what comes back, and the tests drive it directly.
//
// Why three passes, in this order: an ERP title and a bank line are the same
// money only when bank, amount and date agree, so the exact 1:1 match is the
// only one that is evidence. Banks also debit a whole payroll as one line
// while the ERP keeps one title per worker — the batch pass recovers those by
// finding which titles sum to the debit. What is left gets the category that
// the still-unmatched titles of the same bank and day point to; it is an
// allocation, not evidence, and is labeled as such so nobody mistakes it for a
// match.

export type ErpTitle = {
  id: string;
  bank_code: number | null;
  paid_on: string; // YYYY-MM-DD
  amount: number; // positive, as the ERP exports it
  category: string | null;
};

export type BankOutflow = {
  id: string;
  bank_code: number | null;
  date: string; // YYYY-MM-DD, São Paulo local date
  amount: number; // negative
  description: string | null;
  // False for lines the cash-flow rules already ignore (transfers between the
  // org's own accounts). They may still match a title 1:1, but must not take
  // part in batch or same-day allocation: a R$ 2 mi transfer would otherwise
  // swallow a whole day of payroll titles and leave the real Pix unlabeled.
  allocatable?: boolean;
};

export type ErpMatchKind = "exact" | "batch" | "same_day";

export type ErpMatch = {
  transaction_id: string;
  category: string;
  kind: ErpMatchKind;
  title_ids: string[];
};

export type ErpMatchOptions = {
  // Bank-side operations (interest, fees, loan installments) never have an ERP
  // payment title; the same-day allocation must not hand them a payroll
  // category just because payroll was paid that day.
  bankOperationPattern?: RegExp;
  // Category the client uses for moves between its own accounts. Titles in it
  // are still matched 1:1 (so they are consumed), but never used as the
  // allocation for an unexplained debit.
  transferCategory?: string;
  batchWork?: number;
};

const MAX_EXACT_DAYS = 3;
const MAX_BATCH_DAYS = 1;
const MAX_SAME_DAY_DAYS = 2;
const BATCH_POOL_LIMIT = 40;
const BATCH_STATE_LIMIT = 40_000;
const MIN_BATCH_AMOUNT_CENTS = 100_000; // R$ 1.000: below that, batches are noise
// Total subset-sum work allowed per call. Batches are the big debits, and they
// are tried largest first, so the budget runs out on the small ones — the ones
// that were never batches to begin with. Keeps a month inside the Edge
// Function CPU limit.
const DEFAULT_BATCH_WORK = 1_500_000;

const toCents = (value: number): number => Math.round(Math.abs(value) * 100);

function dayDiff(a: string, b: string): number {
  return Math.abs((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86_400_000);
}

function shiftDay(day: string, offset: number): string {
  const d = new Date(Date.parse(day + "T00:00:00Z") + offset * 86_400_000);
  return d.toISOString().slice(0, 10);
}

// Subset-sum over cents, bounded so a busy payroll day can't stall the
// function: returns the indexes of >= 2 items that add up exactly to target.
// Each reachable sum keeps only a pointer to the sum it came from, so a step
// costs one map entry instead of a copied list.
export function findExactSubset(
  target: number,
  values: number[],
  budget: { remaining: number } = { remaining: Number.POSITIVE_INFINITY }
): number[] | null {
  const order = values
    .map((value, index) => ({ value, index }))
    .filter((item) => item.value > 0 && item.value < target)
    .sort((a, b) => b.value - a.value)
    .slice(0, BATCH_POOL_LIMIT);
  if (order.length < 2) return null;
  if (order.reduce((sum, item) => sum + item.value, 0) < target) return null;

  // sum -> [previous sum, index added to reach it, how many items so far]
  const reach = new Map<number, [number, number, number]>([[0, [-1, -1, 0]]]);
  for (const { value: step, index: idx } of order) {
    const frontier = [...reach.entries()];
    budget.remaining -= frontier.length;
    if (budget.remaining < 0) return null;
    for (const [sum, [, , count]] of frontier) {
      const next = sum + step;
      if (next > target || reach.has(next)) continue;
      reach.set(next, [sum, idx, count + 1]);
      if (next === target && count + 1 >= 2) {
        const picked: number[] = [];
        let cursor = next;
        while (cursor !== 0) {
          const [prev, added] = reach.get(cursor) as [number, number, number];
          picked.push(added);
          cursor = prev;
        }
        return picked;
      }
    }
    if (reach.size > BATCH_STATE_LIMIT) return null;
  }
  return null;
}

export function matchErpPayments(
  outflows: BankOutflow[],
  titles: ErpTitle[],
  options: ErpMatchOptions = {}
): ErpMatch[] {
  const transferCategory = options.transferCategory ?? null;
  const usable = titles.filter((t) => t.category && t.amount > 0);
  const used = new Set<string>();
  const matched = new Map<string, ErpMatch>();
  const pending = () => outflows.filter((o) => !matched.has(o.id) && o.amount < 0);

  // ── 1) exact: same bank, same amount, closest date within 3 days
  const byKey = new Map<string, ErpTitle[]>();
  for (const t of usable) {
    const key = `${t.bank_code}|${toCents(t.amount)}`;
    const list = byKey.get(key) ?? [];
    list.push(t);
    byKey.set(key, list);
  }
  for (let tol = 0; tol <= MAX_EXACT_DAYS; tol++) {
    for (const o of pending()) {
      const candidates = byKey.get(`${o.bank_code}|${toCents(o.amount)}`) ?? [];
      const title = candidates.find((t) => !used.has(t.id) && dayDiff(t.paid_on, o.date) <= tol);
      if (!title) continue;
      used.add(title.id);
      matched.set(o.id, { transaction_id: o.id, category: title.category as string, kind: "exact", title_ids: [title.id] });
    }
  }

  // ── 2) batch: one bank debit = several titles of the same bank, ±1 day
  const freeByBankDay = new Map<string, ErpTitle[]>();
  for (const t of usable) {
    if (used.has(t.id)) continue;
    const key = `${t.bank_code}|${t.paid_on}`;
    const list = freeByBankDay.get(key) ?? [];
    list.push(t);
    freeByBankDay.set(key, list);
  }
  const largestFirst = (a: BankOutflow, b: BankOutflow) => a.amount - b.amount;
  const work = { remaining: options.batchWork ?? DEFAULT_BATCH_WORK };
  const allocatable = (o: BankOutflow) => o.allocatable !== false;
  // Bank-side operations never pay ERP titles: a debit that happens to equal
  // the sum of a few titles is a coincidence, not a batch (an IOF once matched
  // eight meal-voucher titles).
  const isBankOperation = (o: BankOutflow) =>
    options.bankOperationPattern ? options.bankOperationPattern.test(o.description ?? "") : false;
  for (const o of pending().filter((x) => allocatable(x) && !isBankOperation(x) && toCents(x.amount) >= MIN_BATCH_AMOUNT_CENTS).sort(largestFirst)) {
    for (let tol = 0; tol <= MAX_BATCH_DAYS; tol++) {
      const pool: ErpTitle[] = [];
      for (let k = -tol; k <= tol; k++) {
        for (const t of freeByBankDay.get(`${o.bank_code}|${shiftDay(o.date, k)}`) ?? []) {
          if (!used.has(t.id)) pool.push(t);
        }
      }
      if (pool.length < 2) continue;
      if (work.remaining <= 0) break;
      const subset = findExactSubset(toCents(o.amount), pool.map((t) => toCents(t.amount)), work);
      if (!subset) continue;
      const picked = subset.map((i) => pool[i]).filter((t): t is ErpTitle => t !== undefined);
      picked.forEach((t) => used.add(t.id));
      const weight = new Map<string, number>();
      for (const t of picked) weight.set(t.category as string, (weight.get(t.category as string) ?? 0) + t.amount);
      const heaviest = [...weight.entries()].sort((a, b) => b[1] - a[1])[0];
      if (!heaviest) continue;
      const [category] = heaviest;
      matched.set(o.id, { transaction_id: o.id, category, kind: "batch", title_ids: picked.map((t) => t.id) });
      break;
    }
  }

  // ── 3) same_day: allocate from the leftover titles of the same bank/day
  const budget = new Map<string, Map<string, number>>();
  for (const t of usable) {
    if (used.has(t.id) || t.category === transferCategory) continue;
    const key = `${t.bank_code}|${t.paid_on}`;
    const byCategory = budget.get(key) ?? new Map<string, number>();
    byCategory.set(t.category as string, (byCategory.get(t.category as string) ?? 0) + t.amount);
    budget.set(key, byCategory);
  }
  for (const o of pending().filter(allocatable).sort(largestFirst)) {
    if (options.bankOperationPattern && options.bankOperationPattern.test(o.description ?? "")) continue;
    const need = Math.abs(o.amount);
    for (let tol = 0; tol <= MAX_SAME_DAY_DAYS; tol++) {
      const keys: string[] = [];
      for (let k = -tol; k <= tol; k++) keys.push(`${o.bank_code}|${shiftDay(o.date, k)}`);
      const totals = new Map<string, number>();
      for (const key of keys) {
        for (const [cat, value] of budget.get(key) ?? []) totals.set(cat, (totals.get(cat) ?? 0) + value);
      }
      const best = [...totals.entries()].sort((a, b) => b[1] - a[1])[0];
      // Only allocate when the leftover titles could plausibly have paid it:
      // a R$ 300k debit on a day with R$ 2k of unmatched titles is something
      // else, and guessing would hide it.
      if (!best || best[1] < need * 0.5) continue;
      const [category] = best;
      let rest = need;
      for (const key of keys) {
        const byCategory = budget.get(key);
        const available = byCategory?.get(category) ?? 0;
        if (!byCategory || available <= 0) continue;
        const take = Math.min(rest, available);
        byCategory.set(category, available - take);
        rest -= take;
      }
      matched.set(o.id, { transaction_id: o.id, category, kind: "same_day", title_ids: [] });
      break;
    }
  }

  return [...matched.values()];
}

// The ERP spells some categories with different casing ("Gastos Diretoria",
// "seguros"); creating one category per spelling splits a total in two. Maps
// each name to the org's existing category regardless of case and spacing,
// and folds new names that differ only in case into one.
export function canonicalCategoryNames(names: Iterable<string>, existing: Iterable<string>): Map<string, string> {
  const key = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  const byKey = new Map<string, string>();
  for (const name of existing) if (!byKey.has(key(name))) byKey.set(key(name), name);
  const out = new Map<string, string>();
  for (const name of names) {
    const k = key(name);
    if (!byKey.has(k)) byKey.set(k, name.replace(/\s+/g, " ").trim());
    out.set(name, byKey.get(k) as string);
  }
  return out;
}

// Bank-side operations: interest, fees, IOF, loan installments, discounted
// receivables bought back. None of them has an ERP payment title, so the
// same-day allocation must never hand them a category.
export const BANK_OPERATION_PATTERN =
  /JUROS|IOF|TARIFA|MENSALIDADE|PACOTE PJ|TAR CUSTAS|DESC DP BAIXA|BX TIT|PARCELA GIRO|LIQUIDACAO DE EMPRESTIMO|PREST\.? DE EMPREST/i;

// Pluggy's bankData.transferNumber is "<bank>/<branch>/<account>" (e.g.
// "341/0757/00048173-4"); the leading COMPE code is what the ERP export
// carries in its "Banco" column. Credit cards have no transferNumber.
export function bankCodeFromTransferNumber(transferNumber: unknown): number | null {
  if (typeof transferNumber !== "string") return null;
  const match = transferNumber.trim().match(/^(\d{1,3})\//);
  return match ? Number(match[1]) : null;
}
