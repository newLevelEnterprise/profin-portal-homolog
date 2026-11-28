import { describe, expect, it } from "vitest";
import { findExactSubset, matchErpPayments } from "../../supabase/functions/_shared/erp-payment-match.ts";

/** @param {Partial<import("../../supabase/functions/_shared/erp-payment-match.ts").ErpTitle>} t */
const title = (t) => ({ id: "t", bank_code: 341, paid_on: "2026-08-10", amount: 100, category: "Pessoal temporário", ...t });
/** @param {Partial<import("../../supabase/functions/_shared/erp-payment-match.ts").BankOutflow>} o */
const outflow = (o) => ({ id: "o", bank_code: 341, date: "2026-08-10", amount: -100, description: "SISPAG", ...o });

describe("findExactSubset", () => {
  it("acha os itens que somam exatamente o alvo", () => {
    const values = [100, 250, 150, 999];
    const picked = findExactSubset(500, values);
    expect((picked ?? []).map((i) => values[i] ?? 0).sort((a, b) => a - b)).toEqual([100, 150, 250]);
  });

  it("não aceita um item sozinho como lote", () => {
    expect(findExactSubset(500, [500, 1])).toBeNull();
  });

  it("devolve null quando nada soma o alvo", () => {
    expect(findExactSubset(7, [2, 4])).toBeNull();
  });
});

describe("matchErpPayments", () => {
  it("casa 1:1 por banco, valor e data, herdando a natureza do título", () => {
    const result = matchErpPayments(
      [outflow({ id: "o1", amount: -638.17, date: "2026-08-11" })],
      [title({ id: "t1", amount: 638.17, paid_on: "2026-08-10", category: "Assessorias" })]
    );
    expect(result).toEqual([{ transaction_id: "o1", category: "Assessorias", kind: "exact", title_ids: ["t1"] }]);
  });

  it("não casa título de outro banco nem fora da janela de 3 dias", () => {
    const result = matchErpPayments(
      [outflow({ id: "o1", amount: -50, bank_code: 341 }), outflow({ id: "o2", amount: -60, date: "2026-08-20" })],
      [title({ id: "t1", amount: 50, bank_code: 237 }), title({ id: "t2", amount: 60, paid_on: "2026-08-10" })]
    );
    expect(result.filter((m) => m.kind === "exact")).toEqual([]);
  });

  it("usa cada título uma vez só e prefere a data mais próxima", () => {
    const result = matchErpPayments(
      [outflow({ id: "o1", date: "2026-08-12" }), outflow({ id: "o2", date: "2026-08-10" })],
      [title({ id: "t-dia10", paid_on: "2026-08-10" }), title({ id: "t-dia12", paid_on: "2026-08-12" })]
    );
    const byTx = Object.fromEntries(result.map((m) => [m.transaction_id, m.title_ids[0]]));
    expect(byTx).toEqual({ o1: "t-dia12", o2: "t-dia10" });
  });

  it("casa um débito em lote com os títulos que somam o valor", () => {
    const result = matchErpPayments(
      [outflow({ id: "lote", amount: -3000 })],
      [
        title({ id: "a", amount: 1500, category: "Pessoal terceiros" }),
        title({ id: "b", amount: 1000, category: "Pessoal terceiros" }),
        title({ id: "c", amount: 500, category: "Pessoal temporário" }),
      ]
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ kind: "batch", category: "Pessoal terceiros" });
    expect([...(result[0]?.title_ids ?? [])].sort()).toEqual(["a", "b", "c"]);
  });

  it("aloca pelo saldo de títulos do mesmo banco e dia quando não há par", () => {
    const result = matchErpPayments(
      [outflow({ id: "pix", amount: -800 })],
      [title({ id: "x", amount: 700, category: "Pessoal terceiros" }), title({ id: "y", amount: 300, category: "Pessoal interno" })]
    );
    expect(result).toEqual([{ transaction_id: "pix", category: "Pessoal terceiros", kind: "same_day", title_ids: [] }]);
  });

  it("não aloca quando os títulos que sobraram não explicam o débito", () => {
    const result = matchErpPayments([outflow({ id: "grande", amount: -300000 })], [title({ id: "x", amount: 2000 })]);
    expect(result).toEqual([]);
  });

  it("não dá natureza de folha para operação do banco", () => {
    const result = matchErpPayments(
      [outflow({ id: "juros", amount: -500, description: "JUROS LIMITE DA CONTA" })],
      [title({ id: "x", amount: 900 })],
      { bankOperationPattern: /JUROS/i }
    );
    expect(result).toEqual([]);
  });

  it("não usa transferência entre contas como alocação, mas a casa 1:1", () => {
    const transfer = "Transferências entre contas";
    const result = matchErpPayments(
      [outflow({ id: "t1", amount: -5000 }), outflow({ id: "outro", amount: -100 })],
      [title({ id: "tt", amount: 5000, category: transfer }), title({ id: "sobra", amount: 9000, category: transfer })],
      { transferCategory: transfer }
    );
    expect(result).toEqual([{ transaction_id: "t1", category: transfer, kind: "exact", title_ids: ["tt"] }]);
  });

  it("transferência ignorada no caixa casa 1:1, mas não entra em lote nem em alocação", () => {
    const result = matchErpPayments(
      [
        outflow({ id: "transf", amount: -2000, allocatable: false }),
        outflow({ id: "pix", amount: -900 }),
      ],
      [title({ id: "a", amount: 1200 }), title({ id: "b", amount: 800 })]
    );
    expect(result).toEqual([{ transaction_id: "pix", category: "Pessoal temporário", kind: "same_day", title_ids: [] }]);
  });

  it("ignora entradas e títulos sem natureza", () => {
    const result = matchErpPayments(
      [outflow({ id: "entrada", amount: 100 })],
      [title({ id: "t", amount: 100, category: null })]
    );
    expect(result).toEqual([]);
  });
});

describe("bankCodeFromTransferNumber", () => {
  it("lê o código COMPE do transferNumber da Pluggy", async () => {
    const { bankCodeFromTransferNumber } = await import("../../supabase/functions/_shared/erp-payment-match.ts");
    expect(bankCodeFromTransferNumber("341/0757/00048173-4")).toBe(341);
    expect(bankCodeFromTransferNumber("033/0243/13001610-9")).toBe(33);
    expect(bankCodeFromTransferNumber(null)).toBeNull();
    expect(bankCodeFromTransferNumber("sem banco")).toBeNull();
  });
});

describe("operação de banco no lote", () => {
  it("um IOF igual à soma de títulos não casa como lote", () => {
    const result = matchErpPayments(
      [outflow({ id: "iof", amount: -3111.44, description: "Iof Imposto Operacoes Financeiras" })],
      [title({ id: "a", amount: 2000 }), title({ id: "b", amount: 1111.44 })],
      { bankOperationPattern: /IOF/i }
    );
    expect(result).toEqual([]);
  });
});

describe("canonicalCategoryNames", () => {
  it("usa a categoria existente sem diferenciar maiúscula e espaço, e funde as novas", async () => {
    const { canonicalCategoryNames } = await import("../../supabase/functions/_shared/erp-payment-match.ts");
    const map = canonicalCategoryNames(
      ["Gastos Diretoria", "seguros", "Seguros", " Pessoal  temporário ", "Nova natureza"],
      ["Gastos diretoria", "Pessoal temporário"]
    );
    expect(map.get("Gastos Diretoria")).toBe("Gastos diretoria");
    expect(map.get(" Pessoal  temporário ")).toBe("Pessoal temporário");
    expect(map.get("seguros")).toBe(map.get("Seguros"));
    expect(map.get("Nova natureza")).toBe("Nova natureza");
  });
});
