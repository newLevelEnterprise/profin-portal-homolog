import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  describeClusterImport,
  detectClusterColumns,
  normalizeClusterDocument,
  parseClusterSheet,
  planClusterImport,
} from "../../src/domain/cluster-import.js";

const CNPJ = "13.579.246/0001-01";
const CNPJ_DIGITS = "13579246000101";
const CPF = "123.456.789-09";
const CPF_DIGITS = "12345678909";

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

describe("normalizeClusterDocument", () => {
  it("tira pontuação de CNPJ e de CPF", () => {
    expect(normalizeClusterDocument(CNPJ)).toBe(CNPJ_DIGITS);
    expect(normalizeClusterDocument(CPF)).toBe(CPF_DIGITS);
    expect(normalizeClusterDocument(" 13.579.246/0001-01 ")).toBe(CNPJ_DIGITS);
  });

  it("rejeita vazio, tamanho errado e documento só com zeros", () => {
    expect(normalizeClusterDocument("")).toBeNull();
    expect(normalizeClusterDocument(null)).toBeNull();
    expect(normalizeClusterDocument("123")).toBeNull();
    expect(normalizeClusterDocument("abc")).toBeNull();
    expect(normalizeClusterDocument("00.000.000/0000-00")).toBeNull();
  });
});

describe("detectClusterColumns", () => {
  it("reconhece a planilha de referência, com CNPJ/CPF e Natureza despesa", () => {
    expect(detectClusterColumns(["Cliente/Fornecedor", "CNPJ/CPF", "Natureza despesa"])).toEqual({
      supplier: 0,
      document: 1,
      classification: 2,
    });
  });

  it("reconhece coluna só CPF, só CNPJ, e Histórico quando não há Natureza", () => {
    expect(detectClusterColumns(["Fornecedor", "CPF", "Histórico"]).document).toBe(1);
    expect(detectClusterColumns(["Fornecedor", "CNPJ", "Cluster"]).document).toBe(1);
    expect(detectClusterColumns(["Fornecedor", "CNPJ", "Histórico"]).classification).toBe(2);
  });

  it("prefere Natureza despesa mesmo quando Histórico vem antes", () => {
    expect(detectClusterColumns(["Cliente", "CNPJ/CPF", "Histórico", "Natureza despesa"]).classification).toBe(3);
  });
});

describe("parseClusterSheet", () => {
  const header = ["Cliente/Fornecedor", "CNPJ/CPF", "Natureza despesa"];

  it("importação inicial lê fornecedor, documento normalizado e classificação", () => {
    const parsed = parseClusterSheet([
      ["relatório interno"],
      header,
      ["Escritório Contábil", CNPJ, "Assessorias"],
      ["Autônomo", CPF, "Pessoal autônomos"],
    ]);
    expect(parsed.ok).toBe(true);
    expect(parsed.entries).toEqual([
      { line: 3, supplier: "Escritório Contábil", document: CNPJ_DIGITS, classification: "Assessorias" },
      { line: 4, supplier: "Autônomo", document: CPF_DIGITS, classification: "Pessoal autônomos" },
    ]);
    expect(parsed.invalid).toEqual([]);
  });

  it("separa documentos inválidos e não os trata como regra", () => {
    const parsed = parseClusterSheet([
      header,
      ["Sem documento", "", "Aluguel"],
      ["Curto", "123", "Aluguel"],
      ["Texto", "não informado", "Aluguel"],
      ["Válido", CNPJ, "Energia"],
    ]);
    expect(parsed.entries.map((entry) => entry.document)).toEqual([CNPJ_DIGITS]);
    expect(parsed.invalid.map((item) => item.line)).toEqual([2, 3, 4]);
  });

  it("recusa arquivo sem as colunas do DE/PARA", () => {
    const parsed = parseClusterSheet([["Nome", "Valor"]]);
    expect(parsed.ok).toBe(false);
    expect(parsed.entries).toEqual([]);
  });
});

describe("planClusterImport", () => {
  /**
   * @param {string} document
   * @param {string} classification
   * @param {number} [line]
   * @param {string} [supplier]
   */
  const entry = (document, classification, line = 2, supplier = "Fornecedor") => ({
    line,
    supplier,
    document,
    classification,
  });

  it("arquivo repetido não cria outra regra, mesmo se o cadastro já tiver a mesma linha duas vezes", () => {
    const plan = planClusterImport(
      [entry(CNPJ_DIGITS, "Assessorias"), entry(CNPJ_DIGITS, "Assessorias", 3)],
      [{ id: "rule-1", cnpj: CNPJ, cluster_label: "Assessorias" }]
    );
    expect(plan.inserts).toEqual([]);
    expect(plan.updates).toEqual([]);
    expect(plan.unchanged).toEqual([{ document: CNPJ_DIGITS, cluster_label: "Assessorias" }]);
    expect(plan.conflicts).toEqual([]);

    const duplicated = planClusterImport(
      [entry(CNPJ_DIGITS, "Assessorias")],
      [
        { id: "rule-1", cnpj: CNPJ_DIGITS, cluster_label: "Assessorias" },
        { id: "rule-2", cnpj: CNPJ_DIGITS, cluster_label: "Assessorias" },
      ]
    );
    expect(duplicated.inserts).toEqual([]);
    expect(duplicated.updates).toEqual([]);
    expect(duplicated.unchanged).toHaveLength(1);
  });

  it("documento já cadastrado atualiza a classificação em vez de inserir outra regra", () => {
    const plan = planClusterImport(
      [entry(CNPJ_DIGITS, "Energia elétrica", 2, "Companhia de Energia")],
      [{ id: "rule-1", cnpj: "13.579.246/0001-01", cluster_label: "Assessorias" }]
    );
    expect(plan.inserts).toEqual([]);
    expect(plan.updates).toEqual([{
      id: "rule-1",
      supplier_name: "Companhia de Energia",
      cnpj: CNPJ_DIGITS,
      cluster_label: "Energia elétrica",
    }]);
  });

  it("documento novo entra uma vez, mesmo repetido na planilha com a mesma classificação", () => {
    const plan = planClusterImport(
      [entry(CPF_DIGITS, "Pessoal autônomos", 2, "Ana"), entry(CPF_DIGITS, "Pessoal autônomos", 5, "Ana")],
      []
    );
    expect(plan.inserts).toEqual([{
      supplier_name: "Ana",
      cnpj: CPF_DIGITS,
      cluster_label: "Pessoal autônomos",
    }]);
  });

  it("impede substituição quando a planilha traz duas classificações para o mesmo documento", () => {
    const plan = planClusterImport(
      [entry(CNPJ_DIGITS, "Assessorias", 2), entry(CNPJ_DIGITS, "Energia elétrica", 4)],
      [{ id: "rule-1", cnpj: CNPJ_DIGITS, cluster_label: "Assessorias" }]
    );
    expect(plan.inserts).toEqual([]);
    expect(plan.updates).toEqual([]);
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0]?.classifications).toEqual(["Assessorias", "Energia elétrica"]);
    expect(plan.conflicts[0]?.lines).toEqual([2, 4]);
  });

  it("não escolhe lado quando o cadastro já tem duas classificações para o documento", () => {
    const plan = planClusterImport(
      [entry(CNPJ_DIGITS, "Assessorias")],
      [
        { id: "a", cnpj: CNPJ_DIGITS, cluster_label: "Assessorias" },
        { id: "b", cnpj: CNPJ_DIGITS, cluster_label: "Energia elétrica" },
      ]
    );
    expect(plan.updates).toEqual([]);
    expect(plan.inserts).toEqual([]);
    expect(plan.conflicts[0]?.reason).toMatch(/cadastro já tem mais de uma/);
  });

  it("uma linha sem conflito segue mesmo quando outra linha da planilha conflita", () => {
    const plan = planClusterImport(
      [entry(CNPJ_DIGITS, "Assessorias", 2), entry(CNPJ_DIGITS, "Energia", 3), entry(CPF_DIGITS, "Aluguel", 4, "Ana")],
      []
    );
    expect(plan.conflicts.map((item) => item.document)).toEqual([CNPJ_DIGITS]);
    expect(plan.inserts).toEqual([{ supplier_name: "Ana", cnpj: CPF_DIGITS, cluster_label: "Aluguel" }]);
  });
});

describe("describeClusterImport", () => {
  it("mostra inválidos e conflitos para o usuário", () => {
    const text = describeClusterImport(
      {
        inserts: [],
        updates: [],
        unchanged: [],
        conflicts: [{
          document: CNPJ_DIGITS,
          lines: [2, 4],
          classifications: ["Assessorias", "Energia elétrica"],
          reason: "O mesmo documento aparece com classificações diferentes na planilha.",
        }],
      },
      [{ line: 5, document: "123", reason: "CPF/CNPJ ausente ou com quantidade de dígitos diferente de 11 ou 14." }]
    );
    expect(text).toMatch(/0 regra\(s\) nova\(s\)/);
    expect(text).toMatch(/linha 5 \(123\)/);
    expect(text).toMatch(/13\.579\.246\/0001-01: Assessorias \/ Energia elétrica/);
    expect(text).toMatch(/nenhuma classificação foi substituída/i);
  });
});

describe("paridade com settings.js", () => {
  it.each([
    "clusterCellText",
    "normalizeClusterDocument",
    "clusterClassificationKey",
    "detectClusterColumns",
    "parseClusterSheet",
    "planClusterImport",
    "formatClusterDocument",
    "describeClusterImport",
  ])("%s é a mesma função na tela e no módulo testado", (name) => {
    expect(essence(functionBody("../../settings.js", name)))
      .toBe(essence(functionBody("../../src/domain/cluster-import.js", name)));
  });
});
