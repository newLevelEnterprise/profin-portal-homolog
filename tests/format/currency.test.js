import { describe, expect, it } from "vitest";
import {
  EMPTY,
  formatBRL,
  formatBRLSigned,
  formatPercent,
  variationRatio,
} from "../../src/format/currency.js";

/**
 * Intl separates "R$" from the number with U+00A0, not a plain space. Written
 * as an escape so the difference is visible in the source instead of being an
 * invisible character someone later "fixes".
 *
 * @param {string} value
 * @returns {string}
 */
const plain = (value) => value.replace(/\u00A0/g, " ");

describe("formatBRL", () => {
  it("formats in pt-BR with no cents by default", () => {
    expect(plain(formatBRL(1234567))).toBe("R$ 1.234.567");
  });

  it("shows cents when asked, for transaction-level values", () => {
    expect(plain(formatBRL(1234.5, { cents: true }))).toBe("R$ 1.234,50");
  });

  it("distinguishes zero from absent — they mean different things on a statement", () => {
    expect(plain(formatBRL(0))).toBe("R$ 0");
    expect(formatBRL(null)).toBe(EMPTY);
    expect(formatBRL(undefined)).toBe(EMPTY);
  });

  it("renders the placeholder instead of NaN, which would reach the screen", () => {
    expect(formatBRL(Number.NaN)).toBe(EMPTY);
    expect(formatBRL(Number.POSITIVE_INFINITY)).toBe(EMPTY);
  });

  it("keeps the sign on negative values", () => {
    expect(plain(formatBRL(-500))).toContain("500");
    expect(formatBRL(-500)).toMatch(/-/);
  });
});

describe("formatBRLSigned", () => {
  it("marks a positive delta explicitly", () => {
    expect(plain(formatBRLSigned(1200))).toBe("+R$ 1.200");
  });

  it("marks a negative delta with a single minus, not two", () => {
    expect(plain(formatBRLSigned(-1200))).toBe("-R$ 1.200");
  });

  it("leaves zero unsigned", () => {
    expect(plain(formatBRLSigned(0))).toBe("R$ 0");
  });
});

describe("formatPercent", () => {
  it("uses a comma, as pt-BR does", () => {
    expect(formatPercent(0.153)).toBe("15,3%");
  });

  it("honours the requested precision", () => {
    expect(formatPercent(0.153, 2)).toBe("15,30%");
    expect(formatPercent(0.153, 0)).toBe("15%");
  });

  it("returns the placeholder for absent values", () => {
    expect(formatPercent(null)).toBe(EMPTY);
    expect(formatPercent(Number.NaN)).toBe(EMPTY);
  });
});

describe("variationRatio", () => {
  it("computes ordinary growth and decline", () => {
    expect(variationRatio(150, 100)).toBeCloseTo(0.5);
    expect(variationRatio(80, 100)).toBeCloseTo(-0.2);
  });

  // Growing from zero is not "infinite growth", and growth from a negative
  // base flips sign in a way that reads as the opposite of what happened.
  // Both return null so the caller decides what to show.
  it("refuses to invent a percentage from a zero base", () => {
    expect(variationRatio(500, 0)).toBeNull();
  });

  it("refuses to compute growth from a negative base", () => {
    expect(variationRatio(100, -50)).toBeNull();
  });

  it("returns null for non-numeric input", () => {
    expect(variationRatio(null, 100)).toBeNull();
    expect(variationRatio(100, undefined)).toBeNull();
  });
});
