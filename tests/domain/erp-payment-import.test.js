import { describe, expect, it } from "vitest";
import {
  detectErpColumns,
  erpAmount,
  erpDateToIso,
  erpParsePaymentRows,
  readExpenseCategoryMap,
} from "../../src/domain/erp-payment-import.js";

// Recorte fiel da aba "pgto" da Timbre: relatório de títulos à esquerda,
// tabela despesa → natureza à direita (colunas 21 e 22), cabeçalho na linha 6.
const HEADER = [
  "Título", "Cliente/Fornecedor ", "Centro Custo", "Despesa ", "Grupo Despesa ", "Dt.Emissão", "Dt.Vencto",
  "Dt.Baixa", "Banco", "Valor", "Histórico Título", "CNPJ",
];
/** @param {number} length @param {Record<number, unknown>} cells */
const row = (length, cells) => Array.from({ length }, (_, i) => cells[i] ?? null);
const SHEET = [
  row(24, { 0: "Empresa: 001-000 TIMBRE", 21: "001002-LIQUIDO DE PAGAMENTO - TEMPORARIOS", 22: "Pessoal temporário", 23: 0 }),
  row(24, { 21: "005035-HONORARIOS CONTABEIS", 22: "Assessorias", 23: 0 }),
  row(24, { 0: "Competência :  01/2026 a 07/2026" }),
  [...HEADER, ...row(12, {})],
  row(24, {
    0: "000648 - 005", 1: "ESCRITORIO CONTABIL BARALDI SS LTDA 000435-F", 3: "005035-HONORARIOS CONTABEIS", 4: "0-",
    7: 46034, 8: 341, 9: 638.17, 10: "ASSESSORIA CONTÁBIL 10/2025", 11: "13.579.246/0001-01",
  }),
  row(24, { 0: "000700 - 001", 1: "CEVA LOGISTICS", 3: "001002-LIQUIDO DE PAGAMENTO - TEMPORARIOS", 7: 46035, 8: 33, 9: 1200 }),
  row(24, { 0: "000700 - 001", 1: "CEVA LOGISTICS", 3: "001002-LIQUIDO DE PAGAMENTO - TEMPORARIOS", 7: 46035, 8: 33, 9: 1200 }),
  row(24, { 0: "000900 - 001", 1: "X", 3: "999999-DESPESA NOVA", 7: 46035, 8: 237, 9: 10 }),
  row(24, {}),
];

describe("erpDateToIso", () => {
  it("converte número de série do Excel sem cair no dia anterior", () => {
    expect(erpDateToIso(46034)).toBe("2026-01-12");
  });
  it("data com hora continua no mesmo dia, e meia-noite gravada pela planilha não volta um dia", () => {
    expect(erpDateToIso(46299.6)).toBe("2026-10-04");
    expect(erpDateToIso(46299.99967592592)).toBe("2026-10-05");
  });
  it("aceita dd/mm/aaaa", () => {
    expect(erpDateToIso("31/07/2026")).toBe("2026-07-31");
  });
  it("devolve null para o que não é data", () => {
    expect(erpDateToIso("Dt.Baixa")).toBeNull();
    expect(erpDateToIso(12)).toBeNull();
  });
});

describe("erpAmount", () => {
  it("lê número e texto em formato brasileiro", () => {
    expect(erpAmount(638.17)).toBe(638.17);
    expect(erpAmount("1.234,56")).toBe(1234.56);
    expect(erpAmount("R$ 10,00")).toBe(10);
    expect(erpAmount("")).toBeNull();
  });
});

describe("detectErpColumns", () => {
  it("acha as colunas pelo nome, não pela posição", () => {
    expect(detectErpColumns(HEADER)).toMatchObject({ paidOn: 7, bank: 8, amount: 9, expense: 3, title: 0, supplier: 1, document: 11, history: 10 });
  });
  it("não confunde 'Grupo Despesa' com a despesa", () => {
    expect(detectErpColumns(HEADER)?.expense).toBe(3);
  });
  it("devolve null quando falta banco, valor ou data de baixa", () => {
    expect(detectErpColumns(["Título", "Despesa", "Valor"])).toBeNull();
  });
});

describe("readExpenseCategoryMap", () => {
  it("lê a tabela despesa → natureza à direita do relatório", () => {
    const map = readExpenseCategoryMap(SHEET, 12);
    expect(map.get("005035-HONORARIOS CONTABEIS")).toBe("Assessorias");
    expect(map.get("001002")).toBe("Pessoal temporário");
  });
});

describe("erpParsePaymentRows", () => {
  const result = erpParsePaymentRows(SHEET);

  it("lê os títulos com a natureza vinda da tabela da própria aba", () => {
    expect(result?.titles[0]).toEqual({
      bank_code: 341,
      paid_on: "2026-01-12",
      amount: 638.17,
      supplier: "ESCRITORIO CONTABIL BARALDI SS LTDA 000435-F",
      supplier_document: "13.579.246/0001-01",
      expense: "005035-HONORARIOS CONTABEIS",
      category: "Assessorias",
      history: "ASSESSORIA CONTÁBIL 10/2025",
      title_ref: "000648 - 005",
      row_key: "000648 - 005|ESCRITORIO CONTABIL BARALDI SS LTDA 000435-F|005035-HONORARIOS CONTABEIS|2026-01-12|341|638.17#1",
    });
  });

  it("mantém títulos idênticos como duas linhas, com chaves diferentes", () => {
    const ceva = (result?.titles ?? []).filter((t) => t.supplier === "CEVA LOGISTICS");
    expect(ceva.map((t) => t.row_key.slice(-2))).toEqual(["#1", "#2"]);
    expect(ceva.every((t) => t.category === "Pessoal temporário")).toBe(true);
  });

  it("conta os títulos cuja despesa não está na tabela", () => {
    expect(result?.stats).toMatchObject({ rows: 4, withoutCategory: 1 });
  });

  it("devolve null para aba sem o relatório", () => {
    expect(erpParsePaymentRows([["Saldo", 1], ["Total", 2]])).toBeNull();
  });
});

describe("erpTemplateRows", () => {
  it("gera um modelo que a própria importação lê, pelos dois jeitos de informar a natureza", async () => {
    const { erpTemplateRows } = await import("../../src/domain/erp-payment-import.js");
    const { pagamentos, naturezas } = erpTemplateRows(["Assessorias", "Pessoal temporário", "Despesas financeiras"]);
    const parsed = erpParsePaymentRows(pagamentos);
    expect(parsed?.titles.map((t) => [t.bank_code, t.paid_on, t.amount, t.category])).toEqual([
      [341, "2026-10-05", 1500, "Assessorias"],
      [33, "2026-10-06", 2350.75, "Pessoal temporário"],
      [237, "2026-10-07", 980.4, "Despesas financeiras"],
    ]);
    expect(parsed?.stats.withoutCategory).toBe(0);
    expect(naturezas.slice(1).map((r) => r[0])).toEqual(["Assessorias", "Pessoal temporário", "Despesas financeiras"]);
  });

  it("usa nomes genéricos quando a organização ainda não tem naturezas", async () => {
    const { erpTemplateRows } = await import("../../src/domain/erp-payment-import.js");
    const parsed = erpParsePaymentRows(erpTemplateRows([]).pagamentos);
    expect(parsed?.titles.map((t) => t.category)).toEqual(["Assessorias", "Pessoal temporário", "Despesas financeiras"]);
  });
});
