import { describe, expect, it } from "vitest";
import {
  ALL_COMPANIES_VIEW,
  allowedPluggyItemIds,
  filterByAllowedItems,
  pageUrlWithView,
  filterByView,
  resolveActiveView,
  viewCompanyIdSet,
  viewCoversEverything,
} from "../../src/domain/view.js";

const visaoGrupo = { id: "v-grupo", name: "Grupo", isDefault: true, isAll: true, companyIds: [] };
const visaoTbrh = { id: "v-tbrh", name: "TBRH", isDefault: false, isAll: false, companyIds: ["c-tbrh"] };
const visaoDuas = { id: "v-duas", name: "Duas", isDefault: false, isAll: false, companyIds: ["c-tbrh", "c-tec"] };

const linhas = [
  { id: 1, company_id: "c-tbrh", amount: 100 },
  { id: 2, company_id: "c-tec", amount: 50 },
  { id: 3, company_id: "c-outra", amount: 25 },
  { id: 4, company_id: null, amount: 7 },
];

/** @param {{company_id: string | null}} row */
const getCompanyId = (row) => row.company_id;

describe("resolveActiveView", () => {
  it("devolve a visão pedida quando ela existe", () => {
    expect(resolveActiveView([visaoGrupo, visaoTbrh], "v-tbrh")).toBe(visaoTbrh);
  });

  it("cai na visão padrão quando a pedida não existe", () => {
    expect(resolveActiveView([visaoGrupo, visaoTbrh], "v-apagada")).toBe(visaoGrupo);
  });

  it("cai na visão padrão quando nenhuma foi pedida", () => {
    expect(resolveActiveView([visaoGrupo, visaoTbrh], null)).toBe(visaoGrupo);
  });

  // A organização que ainda não tem visão nenhuma precisa ver tudo, não nada.
  it("sem visões cadastradas, devolve a visão sintética de tudo", () => {
    expect(resolveActiveView([], "qualquer")).toBe(ALL_COMPANIES_VIEW);
    expect(resolveActiveView(null, null)).toBe(ALL_COMPANIES_VIEW);
  });

  it("sem visão marcada como padrão, usa a primeira em vez de não usar nenhuma", () => {
    expect(resolveActiveView([visaoTbrh, visaoDuas], null)).toBe(visaoTbrh);
  });
});

describe("viewCoversEverything", () => {
  it("reconhece a visão que não filtra nada", () => {
    expect(viewCoversEverything(visaoGrupo)).toBe(true);
    expect(viewCoversEverything(ALL_COMPANIES_VIEW)).toBe(true);
  });

  it("uma visão sem empresa nenhuma também é tudo, não nada", () => {
    // Um recorte vazio quase certamente é cadastro pela metade. Mostrar a
    // organização inteira é errado de forma visível; mostrar tela vazia
    // parece "não há movimento no período", que é errado em silêncio.
    expect(viewCoversEverything({ ...visaoTbrh, companyIds: [] })).toBe(true);
  });

  it("um recorte de verdade não é tudo", () => {
    expect(viewCoversEverything(visaoTbrh)).toBe(false);
  });
});

describe("filterByView", () => {
  // A garantia que sustenta a migração inteira.
  it("a visão de tudo devolve exatamente as mesmas linhas, sem filtrar nada", () => {
    expect(filterByView(linhas, visaoGrupo, getCompanyId)).toEqual(linhas);
    expect(filterByView(linhas, ALL_COMPANIES_VIEW, getCompanyId)).toEqual(linhas);
  });

  it("inclui linha sem empresa na visão de tudo — senão os totais de hoje mudam", () => {
    const resultado = filterByView(linhas, visaoGrupo, getCompanyId);
    expect(resultado.map((r) => r.id)).toContain(4);
  });

  it("um recorte devolve só as empresas dele", () => {
    expect(filterByView(linhas, visaoTbrh, getCompanyId).map((r) => r.id)).toEqual([1]);
    expect(filterByView(linhas, visaoDuas, getCompanyId).map((r) => r.id)).toEqual([1, 2]);
  });

  it("um recorte não inclui linha sem empresa, que não dá para atribuir", () => {
    expect(filterByView(linhas, visaoTbrh, getCompanyId).map((r) => r.id)).not.toContain(4);
  });

  it("não quebra com entrada vazia", () => {
    expect(filterByView(null, visaoTbrh, getCompanyId)).toEqual([]);
    expect(filterByView([], visaoTbrh, getCompanyId)).toEqual([]);
  });
});

describe("aditividade", () => {
  // Sem eliminação intercompanhia, a soma dos recortes tem que bater com o
  // conjunto. É a propriedade que permite conferir uma visão contra as outras.
  it("a soma dos recortes individuais é igual ao recorte das duas", () => {
    /** @param {ReadonlyArray<{amount: number}>} rows */
    const soma = (rows) => rows.reduce((total, row) => total + row.amount, 0);
    const tbrh = soma(filterByView(linhas, visaoTbrh, getCompanyId));
    const tec = soma(filterByView(linhas, { ...visaoTbrh, id: "x", companyIds: ["c-tec"] }, getCompanyId));
    const duas = soma(filterByView(linhas, visaoDuas, getCompanyId));
    expect(tbrh + tec).toBe(duas);
  });
});

describe("viewCompanyIdSet", () => {
  it("devolve o conjunto de ids do recorte", () => {
    expect([...viewCompanyIdSet(visaoDuas)].sort()).toEqual(["c-tbrh", "c-tec"]);
  });

  it("descarta id repetido e vazio", () => {
    // Tipagem diz string[]; o runtime se defende de qualquer forma, porque a
    // lista vem de uma relação aninhada do Supabase.
    const malformado = /** @type {any} */ (["c-tbrh", "c-tbrh", "", null]);
    const conjunto = viewCompanyIdSet({ ...visaoDuas, companyIds: malformado });
    expect([...conjunto]).toEqual(["c-tbrh"]);
  });
});

describe("pageUrlWithView", () => {
  it("acrescenta o recorte a uma página sem query", () => {
    expect(pageUrlWithView("dashboard.html", "v-1")).toBe("dashboard.html?view=v-1");
  });

  it("preserva a query que a página já tinha", () => {
    expect(pageUrlWithView("resultados.html?periodo=2026", "v-1"))
      .toBe("resultados.html?periodo=2026&view=v-1");
  });

  it("substitui um recorte anterior em vez de duplicar o parâmetro", () => {
    expect(pageUrlWithView("dashboard.html?view=v-antiga", "v-nova"))
      .toBe("dashboard.html?view=v-nova");
  });

  it("remove o recorte quando não há visão ativa", () => {
    expect(pageUrlWithView("dashboard.html?view=v-1", null)).toBe("dashboard.html");
    expect(pageUrlWithView("dashboard.html?view=v-1&x=2", null)).toBe("dashboard.html?x=2");
  });

  it("devolve a página intacta quando não há nada a acrescentar", () => {
    expect(pageUrlWithView("dashboard.html", null)).toBe("dashboard.html");
  });

  it("não quebra com entrada vazia", () => {
    expect(pageUrlWithView("", "v-1")).toBe("?view=v-1");
    expect(pageUrlWithView(null, null)).toBe("");
  });
});

describe("allowedPluggyItemIds", () => {
  /**
   * A função devolve null quando não há filtro, e null aqui é sinal, não
   * ausência de resposta — então o teste falha alto em vez de aceitar.
   *
   * @param {Set<string> | null} conjunto
   */
  const conjuntoDe = (conjunto) => {
    if (conjunto === null) throw new Error("esperava um conjunto, veio null");
    return conjunto;
  };

  const conexoes = [
    { pluggy_item_id: "item-tbrh", company_id: "c-tbrh" },
    { pluggy_item_id: "item-tec", company_id: "c-tec" },
    { pluggy_item_id: "item-sem-empresa", company_id: null },
  ];

  // A garantia que sustenta "os números de hoje não mudam".
  it("devolve null para a visão que cobre tudo — null é NÃO filtrar", () => {
    expect(allowedPluggyItemIds(conexoes, visaoGrupo)).toBeNull();
    expect(allowedPluggyItemIds(conexoes, ALL_COMPANIES_VIEW)).toBeNull();
    expect(allowedPluggyItemIds(conexoes, { ...visaoTbrh, companyIds: [] })).toBeNull();
  });

  it("devolve só as conexões das empresas do recorte", () => {
    expect([...conjuntoDe(allowedPluggyItemIds(conexoes, visaoTbrh))]).toEqual(["item-tbrh"]);
    expect([...conjuntoDe(allowedPluggyItemIds(conexoes, visaoDuas))].sort()).toEqual(["item-tbrh", "item-tec"]);
  });

  it("deixa conexão sem empresa fora de um recorte específico", () => {
    expect([...conjuntoDe(allowedPluggyItemIds(conexoes, visaoDuas))]).not.toContain("item-sem-empresa");
  });

  it("devolve conjunto vazio quando nenhuma conexão pertence ao recorte", () => {
    const vazio = allowedPluggyItemIds(conexoes, { ...visaoTbrh, companyIds: ["c-inexistente"] });
    expect(conjuntoDe(vazio).size).toBe(0);
  });

  it("não quebra sem conexões", () => {
    expect(conjuntoDe(allowedPluggyItemIds(null, visaoTbrh)).size).toBe(0);
  });
});

describe("filterByAllowedItems", () => {
  const linhas = [
    { id: 1, pluggy_item_id: "item-tbrh" },
    { id: 2, pluggy_item_id: "item-tec" },
    { id: 3, pluggy_item_id: null },
  ];
  /** @param {{pluggy_item_id: string | null}} row */
  const get = (row) => row.pluggy_item_id;

  it("null devolve tudo, inclusive linha sem conexão", () => {
    expect(filterByAllowedItems(linhas, null, get).map((r) => r.id)).toEqual([1, 2, 3]);
  });

  it("um conjunto devolve só o que pertence a ele", () => {
    expect(filterByAllowedItems(linhas, new Set(["item-tbrh"]), get).map((r) => r.id)).toEqual([1]);
  });

  it("conjunto vazio devolve nada — recorte sem conexão nenhuma", () => {
    expect(filterByAllowedItems(linhas, new Set(), get)).toEqual([]);
  });

  it("não quebra com entrada vazia", () => {
    expect(filterByAllowedItems(null, new Set(["x"]), get)).toEqual([]);
  });
});
