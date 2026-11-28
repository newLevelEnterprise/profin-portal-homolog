import { describe, expect, it } from "vitest";
import {
  checkPeriodIssues,
  periodIndex,
  periodLabel,
  periodMonths,
} from "../../src/domain/period.js";

describe("periodIndex", () => {
  it("orders months across a year boundary", () => {
    expect(periodIndex("12/2025")).toBeLessThan(/** @type {number} */ (periodIndex("01/2026")));
  });

  it("puts consecutive months exactly one apart", () => {
    const january = /** @type {number} */ (periodIndex("01/2026"));
    const february = /** @type {number} */ (periodIndex("02/2026"));
    expect(february - january).toBe(1);
  });

  it.each([null, undefined, "", "2026", "13/2026", "00/2026", "abril/2026"])(
    "returns null for %s instead of a misleading number",
    (input) => {
      expect(periodIndex(input)).toBeNull();
    }
  );
});

describe("periodLabel", () => {
  it("abbreviates a single month", () => {
    expect(periodLabel("03/2026")).toBe("Mar/26");
  });

  it("shows a range, so a quarter is not mistaken for a month", () => {
    expect(periodLabel("01/2026", "03/2026")).toBe("Jan/26–Mar/26");
  });

  it("collapses a range whose end equals its start", () => {
    expect(periodLabel("01/2026", "01/2026")).toBe("Jan/26");
  });

  it("falls back to the raw value rather than rendering nothing", () => {
    expect(periodLabel("lixo")).toBe("lixo");
    expect(periodLabel(null)).toBe("—");
  });
});

describe("periodMonths", () => {
  it("counts a single month as one", () => {
    expect(periodMonths({ period: "05/2026" })).toBe(1);
  });

  it("counts a quarter as three", () => {
    expect(periodMonths({ period: "01/2026", periodEnd: "03/2026" })).toBe(3);
  });

  it("never returns less than one, even if the range is inverted", () => {
    expect(periodMonths({ period: "06/2026", periodEnd: "01/2026" })).toBe(1);
  });
});

// These are the checks that keep a DRE from adding up and being wrong.
describe("checkPeriodIssues", () => {
  it("says nothing about a clean, contiguous sequence", () => {
    expect(
      checkPeriodIssues([
        { period: "01/2026" },
        { period: "02/2026" },
        { period: "03/2026" },
      ])
    ).toEqual([]);
  });

  it("detects the same period uploaded twice", () => {
    const warnings = checkPeriodIssues([{ period: "01/2026" }, { period: "01/2026" }]);
    expect(warnings).toEqual(["Período duplicado: Jan/26"]);
  });

  it("detects an overlap and names the double-counting", () => {
    const warnings = checkPeriodIssues([
      { period: "01/2026", periodEnd: "03/2026" },
      { period: "03/2026", periodEnd: "05/2026" },
    ]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("Períodos sobrepostos");
    expect(warnings[0]).toContain("contados duas vezes");
  });

  it("detects a gap and says how many months are missing", () => {
    const warnings = checkPeriodIssues([{ period: "01/2026" }, { period: "04/2026" }]);
    expect(warnings).toEqual(["Faltam 2 mês(es) entre Jan/26 e Abr/26."]);
  });

  it("accepts ranges that meet end to start with no gap", () => {
    expect(
      checkPeriodIssues([
        { period: "01/2026", periodEnd: "03/2026" },
        { period: "04/2026", periodEnd: "06/2026" },
      ])
    ).toEqual([]);
  });

  it("ignores projections, which are expected to sit beyond the real data", () => {
    expect(
      checkPeriodIssues([
        { period: "01/2026" },
        { period: "09/2026", isProjection: true },
      ])
    ).toEqual([]);
  });

  it("sorts before comparing, so upload order does not matter", () => {
    const outOfOrder = checkPeriodIssues([{ period: "04/2026" }, { period: "01/2026" }]);
    const inOrder = checkPeriodIssues([{ period: "01/2026" }, { period: "04/2026" }]);
    expect(outOfOrder).toEqual(inOrder);
  });

  it("skips unparseable periods instead of reporting a phantom gap", () => {
    expect(
      checkPeriodIssues([{ period: "01/2026" }, { period: "lixo" }, { period: "02/2026" }])
    ).toEqual([]);
  });

  it("handles an empty set", () => {
    expect(checkPeriodIssues([])).toEqual([]);
  });
});

// Com mais de uma empresa na organização, balancetes de empresas diferentes
// cobrindo o mesmo mês não são duplicidade — são dois documentos legítimos.
// Sem separar por empresa, a checagem bloquearia upload correto.
describe("checkPeriodIssues por empresa", () => {
  it("não acusa duplicidade entre empresas diferentes no mesmo mês", () => {
    expect(
      checkPeriodIssues([
        { period: "01/2026", companyId: "c-tbrh" },
        { period: "01/2026", companyId: "c-tec" },
      ])
    ).toEqual([]);
  });

  it("continua acusando duplicidade dentro da mesma empresa", () => {
    const avisos = checkPeriodIssues([
      { period: "01/2026", companyId: "c-tbrh" },
      { period: "01/2026", companyId: "c-tbrh" },
    ]);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toContain("Período duplicado");
  });

  it("nomeia a empresa no aviso quando há mais de uma", () => {
    const avisos = checkPeriodIssues([
      { period: "01/2026", companyId: "c-tbrh", companyName: "TBRH" },
      { period: "04/2026", companyId: "c-tbrh", companyName: "TBRH" },
      { period: "01/2026", companyId: "c-tec", companyName: "Timbre Tecnologia" },
    ]);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toContain("TBRH");
    expect(avisos[0]).toContain("Faltam 2 mês(es)");
  });

  it("não nomeia a empresa quando só existe uma — ruído desnecessário", () => {
    const avisos = checkPeriodIssues([
      { period: "01/2026", companyId: "c-tbrh", companyName: "TBRH" },
      { period: "04/2026", companyId: "c-tbrh", companyName: "TBRH" },
    ]);
    expect(avisos[0]).not.toContain("TBRH");
  });

  it("detecta lacuna em cada empresa separadamente", () => {
    const avisos = checkPeriodIssues([
      { period: "01/2026", companyId: "a", companyName: "A" },
      { period: "03/2026", companyId: "a", companyName: "A" },
      { period: "01/2026", companyId: "b", companyName: "B" },
      { period: "05/2026", companyId: "b", companyName: "B" },
    ]);
    expect(avisos).toHaveLength(2);
    expect(avisos.some((a) => a.includes("A"))).toBe(true);
    expect(avisos.some((a) => a.includes("B"))).toBe(true);
  });

  it("linhas sem empresa continuam sendo comparadas entre si", () => {
    const avisos = checkPeriodIssues([{ period: "01/2026" }, { period: "01/2026" }]);
    expect(avisos).toEqual(["Período duplicado: Jan/26"]);
  });
});
