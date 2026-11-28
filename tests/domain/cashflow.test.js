import { describe, expect, it } from "vitest";
import {
  countPendingClassification,
  effectiveAmount,
  isEffectiveTransaction,
  isPendingClassification,
  isSensitivePayrollTransaction,
  summarizeCashflow,
} from "../../src/domain/cashflow.js";

/**
 * @param {Partial<import("../../src/domain/cashflow.js").ClassifiedTransaction>} overrides
 */
const classified = (overrides = {}) => ({
  amount: 100,
  cashflow_computed_at: "2026-08-27T00:00:00Z",
  ...overrides,
});

describe("effectiveAmount", () => {
  it("is zero for a row the server chose to ignore", () => {
    expect(effectiveAmount(classified({ amount: -5000, cashflow_ignore: true }))).toBe(0);
  });

  it("prefers the server's computed amount over the raw one", () => {
    // One leg of an internal transfer: the raw amount moved, the cash did not.
    expect(
      effectiveAmount(classified({ amount: -5000, cashflow_effective_amount: 0 }))
    ).toBe(0);
  });

  it("falls back to the raw amount when the server has not computed one", () => {
    expect(effectiveAmount(classified({ amount: -250, cashflow_effective_amount: null }))).toBe(-250);
    expect(effectiveAmount({ amount: -250 })).toBe(-250);
  });

  it("coerces a numeric string, which is how Postgres numerics arrive", () => {
    expect(effectiveAmount(classified({ amount: "1234.56" }))).toBe(1234.56);
  });

  it("never returns NaN, which would poison every total downstream", () => {
    expect(effectiveAmount({ amount: undefined })).toBe(0);
    expect(effectiveAmount(null)).toBe(0);
  });
});

describe("isEffectiveTransaction", () => {
  it("excludes ignored rows and zero-value rows", () => {
    expect(isEffectiveTransaction(classified({ cashflow_ignore: true }))).toBe(false);
    expect(isEffectiveTransaction(classified({ amount: 0 }))).toBe(false);
    expect(isEffectiveTransaction(classified({ amount: -1 }))).toBe(true);
  });
});

describe("isPendingClassification", () => {
  it("is pending exactly when the server has not stamped the row", () => {
    expect(isPendingClassification({ amount: 1 })).toBe(true);
    expect(isPendingClassification(classified())).toBe(false);
  });

  it("counts pending rows across a set", () => {
    expect(
      countPendingClassification([classified(), { amount: 1 }, { amount: 2 }])
    ).toBe(2);
  });
});

describe("summarizeCashflow", () => {
  it("splits entradas and saídas and derives líquido from the two", () => {
    const totals = summarizeCashflow([
      classified({ amount: 1000 }),
      classified({ amount: 250 }),
      classified({ amount: -400 }),
    ]);
    expect(totals.entradas).toBe(1250);
    expect(totals.saidas).toBe(400);
    expect(totals.liquido).toBe(850);
  });

  it("leaves ignored rows out of the totals but counts them", () => {
    const totals = summarizeCashflow([
      classified({ amount: 1000 }),
      classified({ amount: -1000, cashflow_ignore: true }),
    ]);
    expect(totals.entradas).toBe(1000);
    expect(totals.saidas).toBe(0);
    expect(totals.ignoradas).toBe(1);
  });

  // The reason the pending banner exists: an internal transfer the scheduled
  // pass has not reached yet is counted on both sides, inflating both halves.
  it("counts unclassified rows as movement and reports how many there are", () => {
    const totals = summarizeCashflow([
      { amount: 5000 },
      { amount: -5000 },
    ]);
    expect(totals.entradas).toBe(5000);
    expect(totals.saidas).toBe(5000);
    expect(totals.liquido).toBe(0);
    expect(totals.pendentes).toBe(2);
  });

  it("returns zeros for an empty or missing set", () => {
    expect(summarizeCashflow([])).toEqual({
      entradas: 0, saidas: 0, liquido: 0, ignoradas: 0, pendentes: 0,
    });
    expect(() => summarizeCashflow(null)).not.toThrow();
  });
});

describe("isSensitivePayrollTransaction", () => {
  it("matches the bank's payroll batch description, case-insensitively", () => {
    expect(isSensitivePayrollTransaction({ description: "SISPAG SALARIOS" })).toBe(true);
    expect(isSensitivePayrollTransaction({ description: "pagto sispag salarios lote 3" })).toBe(true);
  });

  it("does not match an ordinary transfer", () => {
    expect(isSensitivePayrollTransaction({ description: "TED RECEBIDA" })).toBe(false);
    expect(isSensitivePayrollTransaction({ description: null })).toBe(false);
    expect(isSensitivePayrollTransaction(null)).toBe(false);
  });
});
