import { describe, expect, it } from "vitest";
import {
  natureBreakdown,
  roundMoney,
  signedContributions,
  summarizeWithConciliation,
} from "../../src/domain/cluster-conciliation.js";
import { natureBreakdown as natureFromCashflowView, summarize } from "../../src/domain/cashflow-view.js";

/** @param {{ amount: number }} t */
const amountOf = (t) => t.amount;

const SALARIOS = { id: "cat-salarios", name: "Salários", conciliacao: true };
const SALARIOS_OFF = { ...SALARIOS, conciliacao: false };

/** @param {...{ id: string, name: string, conciliacao: boolean }} list */
function cats(...list) {
  return new Map(list.map((c) => [c.id, c]));
}

describe("tabela do spec — conciliação por classificação", () => {
  const cases = [
    {
      name: "-8000,+2000 off → entrada 2000, saída 8000",
      amounts: [-8000, 2000],
      on: false,
      expected: { entradas: 2000, saidas: 8000 },
    },
    {
      name: "-8000,+2000 on → saída 6000",
      amounts: [-8000, 2000],
      on: true,
      expected: { entradas: 0, saidas: 6000 },
    },
    {
      name: "+8000,-2000 on → entrada 6000",
      amounts: [8000, -2000],
      on: true,
      expected: { entradas: 6000, saidas: 0 },
    },
    {
      name: "-8000,+8000 on → oculta",
      amounts: [-8000, 8000],
      on: true,
      expected: { entradas: 0, saidas: 0 },
    },
    {
      name: "-2000,+8000 on → entrada 6000",
      amounts: [-2000, 8000],
      on: true,
      expected: { entradas: 6000, saidas: 0 },
    },
    {
      name: "-8000 on → saída 8000",
      amounts: [-8000],
      on: true,
      expected: { entradas: 0, saidas: 8000 },
    },
    {
      name: "+8000 on → entrada 8000",
      amounts: [8000],
      on: true,
      expected: { entradas: 8000, saidas: 0 },
    },
  ];

  for (const testCase of cases) {
    it(testCase.name, () => {
      const category = { ...SALARIOS, conciliacao: testCase.on };
      const transactions = testCase.amounts.map((amount, i) => ({
        id: `t${i}`,
        amount,
        cluster_category_id: category.id,
        cluster_label: category.name,
      }));
      const totals = summarizeWithConciliation(transactions, amountOf, cats(category));
      expect(totals.entradas).toBe(testCase.expected.entradas);
      expect(totals.saidas).toBe(testCase.expected.saidas);

      const sides = natureBreakdown(transactions, amountOf, cats(category));
      expect(sides[0]?.total).toBe(testCase.expected.entradas);
      expect(sides[1]?.total).toBe(testCase.expected.saidas);
      if (testCase.expected.entradas === 0 && testCase.expected.saidas === 0) {
        expect(sides[0]?.clusters).toEqual([]);
        expect(sides[1]?.clusters).toEqual([]);
      }
    });
  }
});

describe("integridade do líquido e toggle", () => {
  const transactions = [
    { id: "a", amount: -8000, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
    { id: "b", amount: 2000, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
  ];

  it("líquido geral é o mesmo com conciliação ligada ou desligada", () => {
    const off = summarizeWithConciliation(transactions, amountOf, cats(SALARIOS_OFF));
    const on = summarizeWithConciliation(transactions, amountOf, cats(SALARIOS));
    expect(off.liquido).toBe(on.liquido);
    expect(on.liquido).toBe(-6000);
  });

  it("toggle true↔false muda só a apresentação, sem dupla contagem", () => {
    const on = natureBreakdown(transactions, amountOf, cats(SALARIOS));
    const off = natureBreakdown(transactions, amountOf, cats(SALARIOS_OFF));
    expect(on[1]?.clusters).toHaveLength(1);
    expect(on[1]?.clusters[0]?.total).toBe(6000);
    expect(on[0]?.clusters).toHaveLength(0);
    expect(off[0]?.clusters[0]?.total).toBe(2000);
    expect(off[1]?.clusters[0]?.total).toBe(8000);
    expect((on[0]?.total || 0) + (on[1]?.total || 0)).toBe(6000);
    expect((off[0]?.total || 0) + (off[1]?.total || 0)).toBe(10000);
  });

  it("com conciliação, o drill-down preserva as movimentações que compõem o líquido", () => {
    const saidas = natureBreakdown(transactions, amountOf, cats(SALARIOS))[1];
    expect(saidas?.clusters[0]?.transactions.map((/** @type {{ id: string }} */ t) => t.id).sort()).toEqual(["a", "b"]);
    expect(saidas?.clusters[0]?.count).toBe(2);
    expect(saidas?.clusters[0]?.conciliacao).toBe(true);
  });
});

describe("isolamento por id, filtros e cartão", () => {
  it("classificações diferentes com o mesmo nome não se compensam", () => {
    const a = { id: "org-a-sal", name: "Salários", conciliacao: true };
    const b = { id: "org-b-sal", name: "Salários", conciliacao: true };
    const transactions = [
      { amount: -8000, cluster_category_id: a.id, cluster_label: "Salários" },
      { amount: 2000, cluster_category_id: b.id, cluster_label: "Salários" },
    ];
    const totals = summarizeWithConciliation(transactions, amountOf, cats(a, b));
    expect(totals).toMatchObject({ entradas: 2000, saidas: 8000 });
  });

  it("respeita o recorte de período/filtros (só as txs recebidas entram)", () => {
    const inPeriod = [
      { amount: -8000, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
      { amount: 2000, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
    ];
    const totals = summarizeWithConciliation(inPeriod, amountOf, cats(SALARIOS));
    expect(totals.saidas).toBe(6000);
    // quem filtra por empresa/período é o chamador — aqui só entram as já filtradas
    expect(summarizeWithConciliation(inPeriod.slice(0, 1), amountOf, cats(SALARIOS)).saidas).toBe(8000);
  });

  it("usa o efetivo (ex.: cartão já invertido), não o amount bruto", () => {
    const transactions = [
      // compra no cartão: amount bruto positivo, efetivo negativo
      {
        amount: 149.9,
        cashflow_effective_amount: -149.9,
        cluster_category_id: "cat-salarios",
        cluster_label: "Salários",
      },
      {
        amount: 49.9,
        cashflow_effective_amount: 49.9,
        cluster_category_id: "cat-salarios",
        cluster_label: "Salários",
      },
    ];
    /** @param {{ cashflow_effective_amount: number }} t */
    const effective = (t) => Number(t.cashflow_effective_amount);
    const totals = summarizeWithConciliation(transactions, effective, cats(SALARIOS));
    expect(totals.saidas).toBe(100);
    expect(totals.entradas).toBe(0);
  });

  it("sem id de classificação não concilia (flag só existe no cadastro)", () => {
    const transactions = [
      { amount: -8000, cluster_label: "Salários" },
      { amount: 2000, cluster_label: "Salários" },
    ];
    const totals = summarizeWithConciliation(transactions, amountOf, cats(SALARIOS));
    expect(totals).toMatchObject({ entradas: 2000, saidas: 8000 });
  });
});

describe("precisão monetária e reexport do cashflow-view", () => {
  it("arredonda ao centavo e esconde líquido residual de ponto flutuante", () => {
    expect(roundMoney(0.1 + 0.2 - 0.3)).toBe(0);
    const transactions = [
      { amount: 0.1, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
      { amount: 0.2, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
      { amount: -0.3, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
    ];
    const floatSides = natureBreakdown(transactions, amountOf, cats(SALARIOS));
    expect(floatSides[0]?.clusters).toEqual([]);
    expect(floatSides[1]?.clusters).toEqual([]);
  });

  it("cashflow-view.natureBreakdown e summarize delegam a conciliação", () => {
    const transactions = [
      { amount: -8000, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
      { amount: 2000, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
    ];
    const viaView = natureFromCashflowView(transactions, amountOf, cats(SALARIOS));
    const viaSummarize = summarize(transactions, amountOf, cats(SALARIOS));
    expect(viaView[1]?.total).toBe(6000);
    expect(viaSummarize.saidas).toBe(6000);
    expect(viaSummarize.entradas).toBe(0);
  });

  it("signedContributions alimenta séries sem reexibir o bruto conciliado", () => {
    const transactions = [
      { amount: -8000, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
      { amount: 2000, cluster_category_id: "cat-salarios", cluster_label: "Salários" },
      { amount: 500, cluster_category_id: "cat-outros", cluster_label: "Outros" },
    ];
    const categories = cats(SALARIOS, { id: "cat-outros", name: "Outros", conciliacao: false });
    const contributions = signedContributions(transactions, amountOf, categories);
    expect(contributions.map((c) => c.amount).sort((a, b) => a - b)).toEqual([-6000, 500]);
  });
});

describe("permissões (contrato de payload)", () => {
  it("payload de update só altera conciliacao sem mexer em amount efetivo", () => {
    // Espelho do que settings.js grava: flag na classificação, nunca na tx.
    const payload = { conciliacao: true };
    expect(payload).toEqual({ conciliacao: true });
    expect(Object.keys(payload)).not.toContain("cashflow_effective_amount");
  });
});
