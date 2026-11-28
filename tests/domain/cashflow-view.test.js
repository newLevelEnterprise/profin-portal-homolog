import { describe, expect, it } from "vitest";
import {
  MAX_BUCKETS,
  PAYROLL_DESCRIPTION,
  PAYROLL_GROUP,
  balancesAt,
  bucketKeyFor,
  bucketLabel,
  bucketsBetween,
  buildSeries,
  cleanBankDescription,
  cleanErpName,
  counterpartyGroups,
  defaultGranularity,
  maskCpf,
  natureBreakdown,
  summarize,
} from "../../src/domain/cashflow-view.js";

/** @param {{ amount: number }} t */
const amountOf = (t) => t.amount;

describe("intervalos", () => {
  it("semana começa na segunda e a chave é a segunda", () => {
    expect(bucketKeyFor("2026-10-19", "week")).toBe("2026-10-19"); // segunda
    expect(bucketKeyFor("2026-10-25", "week")).toBe("2026-10-19"); // domingo
    expect(bucketKeyFor("2026-10-01", "week")).toBe("2026-09-28");
    expect(bucketKeyFor("2026-10-01", "month")).toBe("2026-10");
    expect(bucketKeyFor("2026-10-01", "year")).toBe("2026");
  });

  it("recorta a primeira e a última semana nas bordas do período", () => {
    const weeks = bucketsBetween("2026-10-01", "2026-10-31", "week");
    expect(weeks[0]).toEqual({ key: "2026-09-28", from: "2026-10-01", to: "2026-10-04" });
    expect(weeks.at(-1)).toEqual({ key: "2026-10-26", from: "2026-10-26", to: "2026-10-31" });
    expect(weeks).toHaveLength(5);
  });

  it("mês de fevereiro e ano bissexto", () => {
    expect(bucketsBetween("2028-02-10", "2028-03-05", "month")).toEqual([
      { key: "2028-02", from: "2028-02-10", to: "2028-02-29" },
      { key: "2028-03", from: "2028-03-01", to: "2028-03-05" },
    ]);
  });

  it("período invertido não tem intervalo, e dias demais param no teto", () => {
    expect(bucketsBetween("2026-10-02", "2026-10-01", "day")).toEqual([]);
    expect(bucketsBetween("2020-01-01", "2026-12-31", "day")).toHaveLength(MAX_BUCKETS);
  });

  it("rótulos curtos", () => {
    expect(bucketLabel({ key: "2026-10-05", from: "2026-10-05", to: "2026-10-05" }, "day")).toBe("05/10");
    expect(bucketLabel({ key: "2026-09-28", from: "2026-10-01", to: "2026-10-04" }, "week")).toBe("01/10–04/10");
    expect(bucketLabel({ key: "2026-08", from: "2026-08-01", to: "2026-08-31" }, "month")).toBe("ago/26");
    expect(bucketLabel({ key: "2026", from: "2026-01-01", to: "2026-12-31" }, "year")).toBe("2026");
  });

  it("granularidade padrão acompanha o tamanho do período", () => {
    expect(defaultGranularity("2026-10-01", "2026-10-31")).toBe("day");
    expect(defaultGranularity("2026-08-01", "2026-10-31")).toBe("week");
    expect(defaultGranularity("2025-11-01", "2026-10-31")).toBe("month");
    expect(defaultGranularity("2023-01-01", "2026-10-31")).toBe("year");
  });
});

describe("saldo do banco", () => {
  const accounts = [
    { id: "cc", balance: 1000, isCash: true },
    { id: "card", balance: 500, isCash: false },
  ];
  const movements = [
    { accountId: "cc", date: "2026-10-10", amount: -200 },
    { accountId: "cc", date: "2026-10-20", amount: 300 },
    { accountId: "card", date: "2026-10-20", amount: 50 },
    { accountId: "outra", date: "2026-10-20", amount: 999 },
  ];

  it("anda para trás a partir do saldo atual, só nas contas de caixa", () => {
    expect([...balancesAt(accounts, movements, "2026-10-31")]).toEqual([["cc", 1000]]);
    expect(balancesAt(accounts, movements, "2026-10-15").get("cc")).toBe(700);
    expect(balancesAt(accounts, movements, "2026-10-09").get("cc")).toBe(900);
    // o movimento do próprio dia já está no saldo do fim do dia
    expect(balancesAt(accounts, movements, "2026-10-10").get("cc")).toBe(700);
  });

  it("saldo ilegível vale zero", () => {
    expect(balancesAt([{ id: "x", balance: "abc", isCash: true }], [], "2026-01-01").get("x")).toBe(0);
  });
});

describe("série do gráfico", () => {
  it("entradas e saídas efetivas por intervalo e o saldo no fim de cada um", () => {
    const transactions = [
      { date: "2026-10-01", amount: 100 },
      { date: "2026-10-01", amount: -40 },
      { date: "2026-10-03", amount: 0 }, // transferência ignorada
      { date: "2026-11-01", amount: 999 }, // fora do período
    ];
    const rows = buildSeries({
      transactions,
      accounts: [{ id: "cc", balance: 1000, isCash: true }],
      movements: [
        { accountId: "cc", date: "2026-10-01", amount: 100 },
        { accountId: "cc", date: "2026-10-01", amount: -40 },
        { accountId: "cc", date: "2026-10-03", amount: -500 },
        { accountId: "cc", date: "2026-11-01", amount: 999 },
      ],
      from: "2026-10-01",
      to: "2026-10-03",
      granularity: "day",
      amountOf,
    });
    expect(rows.map((r) => [r.key, r.entradas, r.saidas, r.saldo])).toEqual([
      ["2026-10-01", 100, 40, 501],
      ["2026-10-02", 0, 0, 501],
      ["2026-10-03", 0, 0, 1],
    ]);
  });
});

describe("resumo e natureza", () => {
  const transactions = [
    { amount: 100, cluster_label: "Clientes diversos" },
    { amount: 50, cluster_label: "clientes diversos" },
    { amount: -30, cluster_label: "Pessoal temporário" },
    { amount: -70, cluster_label: null },
    { amount: 0, cluster_label: "Transferências" },
  ];

  it("conta recebimentos e pagamentos", () => {
    expect(summarize(transactions, amountOf)).toEqual({ entradas: 150, saidas: 100, recebimentos: 2, pagamentos: 2 });
  });

  it("agrupa por lado e cluster, sem duplicar por maiúscula, maior primeiro", () => {
    const [entradas, saidas] = natureBreakdown(transactions, amountOf);
    expect(entradas).toMatchObject({ side: "entrada", total: 150, count: 2 });
    expect(entradas?.clusters.map((c) => [c.label, c.total, c.count])).toEqual([["Clientes diversos", 150, 2]]);
    expect(saidas?.clusters.map((c) => [c.label, c.total])).toEqual([["Sem classificação", 70], ["Pessoal temporário", 30]]);
  });
});

describe("contraparte", () => {
  it("tira o código do cadastro do nome do ERP", () => {
    expect(cleanErpName("FLASH TECNOLOGIA E INSTITUIÇÃO DE P 002258-F")).toBe("FLASH TECNOLOGIA E INSTITUIÇÃO DE P");
    expect(cleanErpName("COOPERATIVA CENTRAL AURORA ALIMENTO 027129-C")).toBe("COOPERATIVA CENTRAL AURORA ALIMENTO");
    expect(cleanErpName("BANCO SAFRA")).toBe("BANCO SAFRA");
    expect(cleanErpName(null)).toBe("");
  });

  it("mascara CPF e preserva CNPJ", () => {
    expect(maskCpf("PIX 123.456.789-01 FULANO")).toBe("PIX *** FULANO");
    expect(maskCpf("PIX 12345678901")).toBe("PIX ***");
    expect(maskCpf("TED 04.159.780/0001-78")).toBe("TED 04.159.780/0001-78");
    expect(maskCpf("TED 04159780000178")).toBe("TED 04159780000178");
  });

  const titles = new Map([
    ["lote", [
      { supplier: "AURORA 027129-C", amount: 60 },
      { supplier: "AURORA 027129-C", amount: 15 },
      { supplier: "IFOOD 027211-C", amount: 25 },
    ]],
    ["exato", [{ supplier: "FLASH 002258-F", amount: 200 }]],
  ]);
  const transactions = [
    { id: "lote", amount: -100, name: "PAG FORNEC" },
    { id: "exato", amount: -200, name: "TED" },
    { id: "folha", amount: -500, name: "123.456.789-01 JOAO", payroll: true },
    { id: "banco", amount: -10, name: "TARIFA" },
    { id: "banco2", amount: -5, name: "tarifa" },
    { id: "cpf", amount: -1, name: "PIX 123.456.789-01" },
    { id: "recebido", amount: 1000, name: "C&A" },
  ];
  const options = {
    amountOf,
    /** @param {any} t */ nameOf: (t) => t.name,
    /** @param {any} t */ isPayroll: (t) => t.payroll === true,
    /** @param {any} t */ titlesOf: (t) => titles.get(t.id),
  };

  it("folha agrupada, ERP por fornecedor, lote repartido e banco por nome", () => {
    const result = counterpartyGroups(transactions, { side: "saida", ...options });
    expect(result.groups.map((g) => [g.name, g.source, g.total, g.count])).toEqual([
      [PAYROLL_GROUP, "payroll", 500, 1],
      ["FLASH", "erp", 200, 1],
      ["AURORA", "erp", 75, 1],
      ["IFOOD", "erp", 25, 1],
      ["TARIFA", "bank", 15, 2],
      ["PIX ***", "bank", 1, 1],
    ]);
    expect(result.total).toBe(816);
    expect(result.top3Share).toBeCloseTo(775 / 816);
    expect(result.groups[2]?.items[0]).toMatchObject({ amount: 75, partial: true });
    expect(result.groups[1]?.items[0]).toMatchObject({ amount: 200, partial: false });
    // nada da folha expõe o funcionário
    expect(JSON.stringify(result.groups.map((g) => g.name))).not.toContain("JOAO");
  });

  it("lote repartido fecha ao centavo com o valor do banco", () => {
    const result = counterpartyGroups([{ id: "x", amount: -100, name: "" }], {
      side: "saida",
      ...options,
      titlesOf: () => [{ supplier: "A", amount: 1 }, { supplier: "B", amount: 1 }, { supplier: "C", amount: 1 }],
    });
    expect(result.groups.reduce((s, g) => s + g.total, 0)).toBeCloseTo(100, 10);
  });

  it("recebimentos olham só as entradas", () => {
    const result = counterpartyGroups(transactions, { side: "entrada", ...options });
    expect(result.groups.map((g) => [g.name, g.total])).toEqual([["C&A", 1000]]);
    expect(result.top3Share).toBe(1);
  });

  it("sem nome nenhum vira 'Sem identificação'", () => {
    const result = counterpartyGroups([{ amount: -3, name: "" }], { side: "saida", ...options, titlesOf: undefined });
    expect(result.groups[0]?.name).toBe("Sem identificação");
  });
});

describe("descrição do banco como nome", () => {
  it("tira documento, data e código, e mantém o CNPJ formatado", () => {
    expect(cleanBankDescription("DESC DP BAIXA 00043567")).toBe("DESC DP BAIXA");
    expect(cleanBankDescription("MOV TIT COB DISP 18/09S")).toBe("MOV TIT COB DISP");
    expect(cleanBankDescription("LIB ANTEC FORNECEDOR - DOCTO: 7423021")).toBe("LIB ANTEC FORNECEDOR");
    expect(cleanBankDescription("Ted Recebida 58160789000128")).toBe("Ted Recebida · CNPJ 58.160.789/0001-28");
    expect(cleanBankDescription("PIX 123.456.789-01 FULANO")).toBe("PIX *** FULANO");
    expect(cleanBankDescription("")).toBe("");
  });

  it("reconhece a folha do Bradesco e a do Itaú", () => {
    expect(PAYROLL_DESCRIPTION.test("Debito Pagamento De Salario PAGSAL: 18")).toBe(true);
    expect(PAYROLL_DESCRIPTION.test("SISPAG SALARIOS 0012")).toBe(true);
    expect(PAYROLL_DESCRIPTION.test("SISPAG FORNECEDORES PIX TRANSFERENCIA")).toBe(false);
  });
});
