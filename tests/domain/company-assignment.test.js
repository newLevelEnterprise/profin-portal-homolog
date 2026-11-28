import { describe, expect, it } from "vitest";
import { describeAssignments, holderCnpjByItem } from "../../src/domain/company-assignment.js";

const empresas = [
  { id: "c-tbrh", cnpj: "04159780000178", name: "TBRH" },
  { id: "c-tec", cnpj: "01315540000127", name: "Timbre Tecnologia" },
];

const contas = [
  { pluggy_item_id: "item-tbrh", raw: { taxNumber: "04.159.780/0001-78" } },
  { pluggy_item_id: "item-tbrh", raw: { taxNumber: "04.159.780/0001-78" } },
  { pluggy_item_id: "item-tec", raw: { taxNumber: "01.315.540/0001-27" } },
  { pluggy_item_id: "item-cartao", raw: {} },
];

describe("holderCnpjByItem", () => {
  it("extrai o titular de cada conexão a partir do taxNumber", () => {
    const mapa = holderCnpjByItem(contas);
    expect(mapa.get("item-tbrh")).toBe("04159780000178");
    expect(mapa.get("item-tec")).toBe("01315540000127");
  });

  it("ignora conta sem taxNumber — cartão de crédito não traz o campo", () => {
    expect(holderCnpjByItem(contas).has("item-cartao")).toBe(false);
  });

  // Uma conexão cujas contas apontam para titulares diferentes não pode ser
  // resolvida sozinha; chutar uma delas rerotearia dado em silêncio.
  it("não escolhe titular quando as contas da conexão discordam", () => {
    const mapa = holderCnpjByItem([
      { pluggy_item_id: "item-x", raw: { taxNumber: "04.159.780/0001-78" } },
      { pluggy_item_id: "item-x", raw: { taxNumber: "01.315.540/0001-27" } },
    ]);
    expect(mapa.has("item-x")).toBe(false);
  });

  it("não quebra com entrada vazia ou malformada", () => {
    expect(holderCnpjByItem(null).size).toBe(0);
    expect(holderCnpjByItem([{ pluggy_item_id: "a", raw: null }]).size).toBe(0);
    expect(holderCnpjByItem([{ pluggy_item_id: "a", raw: { taxNumber: "123" } }]).size).toBe(0);
  });
});

describe("describeAssignments", () => {
  /**
   * Devolve a primeira linha, falhando alto se não houver — com
   * noUncheckedIndexedAccess, desestruturar direto deixa tudo `possibly
   * undefined` e polui cada asserção.
   *
   * @param {ReadonlyArray<import("../../src/domain/company-assignment.js").Assignment>} linhas
   */
  const primeira = (linhas) => {
    const linha = linhas[0];
    if (!linha) throw new Error("esperava ao menos uma linha");
    return linha;
  };

  /** @param {ReadonlyArray<{id: string, pluggy_item_id: string, company_id?: string | null}>} items */
  const dado = (items) => describeAssignments(items, contas, empresas);

  it("marca como correto o vínculo que bate com o titular", () => {
    const linha = primeira(dado([{ id: "1", pluggy_item_id: "item-tbrh", company_id: "c-tbrh" }]));
    expect(linha.status).toBe("ok");
    expect(linha.holderCnpj).toBe("04159780000178");
    expect(linha.suggestedCompanyId).toBe("c-tbrh");
  });

  // O caso que justifica esta função existir.
  it("marca como divergente o vínculo que contraria o titular da conta", () => {
    const linha = primeira(dado([{ id: "1", pluggy_item_id: "item-tbrh", company_id: "c-tec" }]));
    expect(linha.status).toBe("divergent");
    expect(linha.suggestedCompanyId).toBe("c-tbrh");
  });

  it("sugere a empresa para conexão ainda sem vínculo", () => {
    const linha = primeira(dado([{ id: "1", pluggy_item_id: "item-tec", company_id: null }]));
    expect(linha.status).toBe("unassigned");
    expect(linha.suggestedCompanyId).toBe("c-tec");
  });

  it("não sugere nada quando o titular não corresponde a empresa cadastrada", () => {
    const linha = primeira(describeAssignments(
      [{ id: "1", pluggy_item_id: "item-tbrh", company_id: null }],
      contas,
      [{ id: "c-outra", cnpj: "11222333000181", name: "Outra" }]
    ));
    expect(linha.status).toBe("unassigned");
    expect(linha.suggestedCompanyId).toBeNull();
  });

  // Sem titular detectável não dá para afirmar divergência — dizer que está
  // errado sem ter como saber seria pior do que não dizer nada.
  it("não acusa divergência quando o titular é desconhecido", () => {
    const linha = primeira(dado([{ id: "1", pluggy_item_id: "item-cartao", company_id: "c-tec" }]));
    expect(linha.status).toBe("ok");
    expect(linha.holderCnpj).toBeNull();
  });

  it("marca sem titular e sem vínculo como pendente de decisão", () => {
    const linha = primeira(dado([{ id: "1", pluggy_item_id: "item-cartao", company_id: null }]));
    expect(linha.status).toBe("unassigned");
    expect(linha.suggestedCompanyId).toBeNull();
  });

  it("preserva a ordem e não altera as conexões recebidas", () => {
    const items = [
      { id: "1", pluggy_item_id: "item-tbrh", company_id: "c-tbrh" },
      { id: "2", pluggy_item_id: "item-tec", company_id: null },
    ];
    const antes = JSON.stringify(items);
    const linhas = dado(items);
    expect(linhas.map((l) => l.itemId)).toEqual(["1", "2"]);
    expect(JSON.stringify(items)).toBe(antes);
  });

  it("não quebra sem conexões", () => {
    expect(describeAssignments(null, contas, empresas)).toEqual([]);
  });
});
