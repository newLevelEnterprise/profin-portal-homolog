import { describe, expect, it } from "vitest";
import {
  LEGACY_INFLOW_CLUSTER,
  isErpClassified,
  resolveInflowCluster,
  rulesFor,
} from "../../supabase/functions/_shared/nature-clustering.ts";

/** @param {Partial<import("../../supabase/functions/_shared/nature-clustering.ts").DirectedClusterRule>} r */
const rule = (r) => ({
  id: "r", supplier_name: "x", cnpj: null, historico_hint: null, cluster_category_id: null, cluster_label: "X", ...r,
});

describe("rulesFor", () => {
  it("trata regra sem applies_to como regra de saída, como sempre foi usada", () => {
    const legacy = rule({ id: "antiga" });
    delete legacy.applies_to;
    const rules = [legacy, rule({ id: "e", applies_to: "entrada" }), rule({ id: "s", applies_to: "saida" })];
    expect(rulesFor(rules, "saida").map((r) => r.id)).toEqual(["antiga", "s"]);
    expect(rulesFor(rules, "entrada").map((r) => r.id)).toEqual(["e"]);
  });
});

describe("resolveInflowCluster", () => {
  const categories = new Map([["Clientes diversos", "cat-clientes"], ["Captações", "cat-captacoes"]]);
  const loanRule = rule({ supplier_name: "CREDITO EMPRESTIMO", cluster_label: "Captações", applies_to: "entrada" });

  it("organização sem rótulo de entrada recebe exatamente o comportamento histórico", () => {
    for (const label of [null, undefined, "", "   "]) {
      expect(resolveInflowCluster({ description: "CREDITO EMPRESTIMO SIEMP" }, label, [loanRule], categories))
        .toEqual({ cluster_category_id: null, cluster_label: "Entrada", cluster_source: "manual" });
    }
    expect(LEGACY_INFLOW_CLUSTER).toEqual({ cluster_category_id: null, cluster_label: "Entrada", cluster_source: "manual" });
  });

  it("aplica a regra de entrada quando ela casa", () => {
    expect(resolveInflowCluster({ description: "CREDITO EMPRESTIMO SIEMP" }, "Clientes diversos", [loanRule], categories))
      .toEqual({ cluster_category_id: "cat-captacoes", cluster_label: "Captações", cluster_source: "rule" });
  });

  it("sem regra, usa o rótulo padrão da organização", () => {
    expect(resolveInflowCluster({ description: "TED RECEBIDA C&A" }, "Clientes diversos", [loanRule], categories))
      .toEqual({ cluster_category_id: "cat-clientes", cluster_label: "Clientes diversos", cluster_source: "manual" });
  });
});

describe("isErpClassified", () => {
  it("só reconhece a origem erp", () => {
    expect(isErpClassified({ cluster_source: "erp" })).toBe(true);
    for (const source of [null, undefined, "rule", "ai", "manual"]) {
      expect(isErpClassified({ cluster_source: source })).toBe(false);
    }
  });
});

describe("documentos da própria organização", () => {
  it("reconhece o CNPJ de uma empresa da organização em qualquer formato", async () => {
    const { ownDocuments, isOwnDocument } = await import("../../supabase/functions/_shared/nature-clustering.ts");
    const own = ownDocuments([{ cnpj: "04159780000178" }, { cnpj: "01.315.540/0001-27" }, { cnpj: null }]);
    expect(isOwnDocument("04.159.780/0001-78", own)).toBe(true);
    expect(isOwnDocument("01315540000127", own)).toBe(true);
    expect(isOwnDocument("13.579.246/0001-01", own)).toBe(false);
    expect(isOwnDocument(null, own)).toBe(false);
    expect(ownDocuments(null).size).toBe(0);
  });
});
