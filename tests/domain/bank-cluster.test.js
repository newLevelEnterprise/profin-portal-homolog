import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { counterpartyFromRaw, decideCluster, shouldConsultErp } from "../../src/domain/bank-cluster.js";

const CNPJ = "12345678000190";
const OWN = "11222333000181";
const PAYER = "99888777000166";

/** @param {string} label @param {string} [cnpj] @param {string} [appliesTo] @param {string} [categoryId] */
const rule = (label, cnpj = CNPJ, appliesTo = "saida", categoryId = "cat-1") => ({
  cnpj,
  cluster_label: label,
  cluster_category_id: categoryId,
  applies_to: appliesTo,
  supplier_name: "Fornecedor pelo nome",
});

/** @param {string | null} [receiver] @param {string | null} [payer] */
const raw = (receiver, payer) => ({
  paymentData: {
    receiver: receiver ? { name: "Fornecedor", documentNumber: { value: receiver } } : null,
    payer: payer ? { name: "Cliente", documentNumber: { value: payer } } : null,
  },
});

/**
 * @param {object} [overrides]
 */
function decide(overrides = {}) {
  return decideCluster({
    clusterSource: null,
    raw: raw(CNPJ, PAYER),
    direction: "saida",
    rules: [rule("Serviços de terceiros")],
    ownDocuments: new Set([OWN]),
    erpEnabled: false,
    erpCategory: null,
    erpCategoryId: null,
    ...overrides,
  });
}

describe("classificação dos lançamentos", () => {
  it("preserva a classificação manual", () => {
    const result = decide({ clusterSource: "manual", erpEnabled: true, erpCategory: "Folha" });
    expect(result).toMatchObject({ action: "keep", reason: "manual" });
  });

  it("aplica o DE/PARA quando o CPF/CNPJ da saída é o recebedor", () => {
    const result = decide();
    expect(result).toMatchObject({
      action: "rule",
      reason: "depara",
      cluster_label: "Serviços de terceiros",
      cluster_category_id: "cat-1",
      cluster_source: "rule",
    });
  });

  it("regra de saída não classifica uma entrada", () => {
    const result = decide({
      direction: "entrada",
      raw: raw(OWN, CNPJ),
      rules: [rule("Serviços de terceiros", CNPJ, "saida")],
    });
    expect(result.action).not.toBe("rule");
  });

  it("na entrada usa o pagador, não o recebedor", () => {
    const result = decide({
      direction: "entrada",
      raw: raw(OWN, PAYER),
      rules: [rule("Clientes", PAYER, "entrada", "cat-in")],
    });
    expect(result).toMatchObject({ action: "rule", cluster_label: "Clientes", cluster_source: "rule" });
  });

  it("não classifica pelo nome quando o documento não é o da regra", () => {
    const result = decide({
      raw: raw("00000000000191", PAYER),
      rules: [{ ...rule("Serviços de terceiros", CNPJ), supplier_name: "Fornecedor" }],
    });
    expect(result.action).not.toBe("rule");
  });

  it("usa o ERP quando o DE/PARA não encontra o documento e a organização tem base", () => {
    const result = decide({
      rules: [],
      erpEnabled: true,
      erpCategory: "Pessoal temporário",
      erpCategoryId: "cat-erp",
    });
    expect(result).toMatchObject({
      action: "erp",
      cluster_label: "Pessoal temporário",
      cluster_category_id: "cat-erp",
      cluster_source: "erp",
    });
  });

  it("não consulta o ERP quando a organização não tem a base", () => {
    const result = decide({ rules: [], erpEnabled: false, erpCategory: "Pessoal temporário" });
    expect(result).toMatchObject({ action: "pending", reason: "no_match", cluster_source: null, cluster_label: null });
  });

  it("sem CPF/CNPJ permanece pendente e não cria classificação", () => {
    const result = decide({ raw: { paymentData: { receiver: { name: "Só o nome" } } }, rules: [rule("Serviços de terceiros")] });
    expect(result).toMatchObject({ action: "pending", reason: "no_document", cluster_label: null, cluster_source: null });
  });

  it("ignora o documento da própria organização", () => {
    const result = decide({ raw: raw(OWN, PAYER), rules: [rule("Tarifas", OWN)] });
    expect(result).toMatchObject({ action: "pending", reason: "own_document", cluster_source: null });
  });

  it("não aplica regra quando o mesmo documento tem classificações diferentes", () => {
    const result = decide({
      rules: [rule("Serviços de terceiros"), rule("Software", CNPJ, "saida", "cat-2")],
      erpEnabled: true,
      erpCategory: "Folha",
    });
    expect(result).toMatchObject({ action: "pending", reason: "conflict", cluster_label: null, cluster_source: null });
  });

  it("não reclassifica transação histórica já classificada", () => {
    expect(decide({ clusterSource: "ai" })).toMatchObject({ action: "keep", reason: "historical" });
    expect(decide({ clusterSource: "rule" })).toMatchObject({ action: "keep", reason: "historical" });
    expect(decide({ clusterSource: "erp" })).toMatchObject({ action: "keep", reason: "historical" });
  });

  it("lançamento novo sem correspondência permanece pendente", () => {
    const result = decide({ rules: [], erpEnabled: true, erpCategory: null });
    expect(result).toMatchObject({ action: "pending", reason: "no_match", cluster_label: null, cluster_source: null });
  });

  it("não consulta o ERP em conflito nem sem a base ligada", () => {
    const conflict = decide({
      rules: [rule("Serviços de terceiros"), rule("Software", CNPJ, "saida", "cat-2")],
    });
    expect(shouldConsultErp(conflict, "saida", -10, "2026-01-01", true)).toBe(false);
    const open = decide({ rules: [] });
    expect(shouldConsultErp(open, "saida", -10, "2026-01-01", false)).toBe(false);
    expect(shouldConsultErp(open, "saida", -10, "2026-01-01", true)).toBe(true);
    expect(shouldConsultErp(open, "saida", 10, "2026-01-01", true)).toBe(false);
  });
});

describe("contraparte", () => {
  it("cartão sem paymentData usa o CNPJ do estabelecimento", () => {
    expect(counterpartyFromRaw({ merchant: { cnpj: "12.345.678/0001-90", businessName: "Loja" } }, "saida"))
      .toEqual({ document: CNPJ, name: "Loja" });
  });
});

describe("paridade com o classificador", () => {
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
  const essence = (body) => body.replace(/\/\/.*/g, "").replace(/,(\s*[)\]}])/g, "$1").replace(/\s+/g, " ").trim();

  it.each(["clusterDocument", "counterpartyFromRaw", "lookupDepara", "decideCluster", "shouldConsultErp", "pending"])(
    "%s é a mesma função nos dois lugares",
    (name) => {
      expect(essence(functionBody("../../supabase/functions/_shared/bank-cluster.ts", name)))
        .toBe(essence(functionBody("../../src/domain/bank-cluster.js", name)));
    },
  );
});
