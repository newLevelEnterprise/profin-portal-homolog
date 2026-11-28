import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { planManualClusterRule } from "../../src/domain/manual-cluster-rule.js";

const ORG = "org-a";
const OTHER = "org-b";
const CNPJ = "12.345.678/0001-90";
const DIGITS = "12345678000190";
const OWN = "11222333000181";

/** @param {string} path @param {string} name */
function functionBody(path, name) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const start = source.search(new RegExp(`function ${name}\\(`));
  expect(start, `função ${name} não encontrada em ${path}`).toBeGreaterThan(-1);
  const open = source.indexOf("{", source.indexOf(")", start));
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i];
    if (char === "{") depth += 1;
    else if (char === "}" && (depth -= 1) === 0) return source.slice(open, i + 1);
  }
  throw new Error(`corpo de ${name} não fecha em ${path}`);
}

/** @param {string} body */
function essence(body) {
  return body.replace(/\/\/.*/g, "").replace(/,(\s*[)\]}])/g, "$1").replace(/\s+/g, " ").trim();
}

/**
 * @param {object} [overrides]
 * @param {unknown} [overrides.document]
 * @param {string} [overrides.clusterLabel]
 * @param {string} [overrides.clusterCategoryId]
 * @param {string} [overrides.orgId]
 * @param {string | null} [overrides.supplierName]
 * @param {Set<string>} [overrides.ownDocuments]
 * @param {Array<{ id: string, org_id?: string, cnpj?: string | null, supplier_name?: string | null }>} [overrides.existingRules]
 */
function plan(overrides = {}) {
  return planManualClusterRule({
    orgId: ORG,
    document: CNPJ,
    supplierName: "Fornecedor Exemplo",
    clusterCategoryId: "cat-servicos",
    clusterLabel: "Serviços de terceiros",
    ownDocuments: new Set([OWN]),
    existingRules: [],
    ...overrides,
  });
}

describe("classificação manual de um CNPJ novo", () => {
  it("cadastra o documento normalizado, o fornecedor e a classificação na organização", () => {
    const result = plan();
    expect(result.action).toBe("insert");
    expect(result.updates).toEqual([]);
    expect(result.insert).toEqual({
      org_id: ORG,
      supplier_name: "Fornecedor Exemplo",
      cnpj: DIGITS,
      cluster_label: "Serviços de terceiros",
      cluster_category_id: "cat-servicos",
    });
  });
});

describe("atualização de um CNPJ já cadastrado", () => {
  it("atualiza a mesma regra para a nova classificação e não cria outra", () => {
    const first = plan({
      existingRules: [{ id: "rule-1", org_id: ORG, cnpj: DIGITS, supplier_name: "Fornecedor Exemplo" }],
    });
    expect(first.action).toBe("update");
    expect(first.insert).toBeNull();
    expect(first.updates).toEqual([{
      id: "rule-1",
      org_id: ORG,
      supplier_name: "Fornecedor Exemplo",
      cnpj: DIGITS,
      cluster_label: "Serviços de terceiros",
      cluster_category_id: "cat-servicos",
    }]);

    const second = plan({
      clusterLabel: "Software",
      clusterCategoryId: "cat-software",
      existingRules: [{ id: "rule-1", org_id: ORG, cnpj: "12.345.678/0001-90", supplier_name: "Fornecedor Exemplo" }],
    });
    expect(second.insert).toBeNull();
    expect(second.updates).toHaveLength(1);
    expect(second.updates[0]).toMatchObject({ id: "rule-1", cluster_label: "Software", cluster_category_id: "cat-software" });
  });
});

describe("classificação manual sem documento", () => {
  it("não cria regra por nome, CPF curto ou documento vazio", () => {
    for (const document of [null, "", "sem documento", "123", "Fornecedor Exemplo"]) {
      const result = plan({ document, supplierName: "Fornecedor Exemplo" });
      expect(result).toMatchObject({ action: "skip", reason: "no_document", insert: null, updates: [] });
    }
  });
});

describe("documento da própria empresa", () => {
  it("não cria regra para o CNPJ da organização", () => {
    const result = plan({ document: OWN, supplierName: "A própria empresa" });
    expect(result).toMatchObject({ action: "skip", reason: "own_document", insert: null, updates: [] });
  });
});

describe("isolamento entre organizações", () => {
  it("ignora a regra de outra organização e cria a da organização da transação", () => {
    const result = plan({
      existingRules: [{ id: "rule-b", org_id: OTHER, cnpj: DIGITS, supplier_name: "Outra org" }],
    });
    expect(result.action).toBe("insert");
    expect(result.insert?.org_id).toBe(ORG);
    expect(result.updates).toEqual([]);
  });
});

describe("preservação das classificações históricas", () => {
  it("o plano só altera regras do DE/PARA e não aponta nenhum lançamento", () => {
    const result = plan({
      existingRules: [{ id: "rule-1", org_id: ORG, cnpj: DIGITS, supplier_name: "Fornecedor Exemplo" }],
    });
    expect(result.updates.every((row) => !("transaction_id" in row))).toBe(true);
    expect(result.insert).toBeNull();
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/pluggy_transactions|transaction_id/);
  });
});

describe("paridade com a função de correção", () => {
  it.each(["counterpartyDocument", "planManualClusterRule"])("%s é a mesma função nos dois lugares", (name) => {
    expect(essence(functionBody("../../supabase/functions/correct-transaction-classification/index.ts", name)))
      .toBe(essence(functionBody("../../src/domain/manual-cluster-rule.js", name)));
  });
});
