import { describe, expect, it } from "vitest";

import { sortBanksByBalance } from "../../src/domain/bank-position.js";

/** @param {string} bankName @param {number} balance */
const banco = (bankName, balance) => ({ bankName, balance });

/** @param {ReadonlyArray<import("../../src/domain/bank-position.js").BankGroup> | null | undefined} lista */
const nomes = (lista) => sortBanksByBalance(lista).map((b) => b.bankName);

describe("sortBanksByBalance", () => {
  it("ordena do maior para o menor saldo", () => {
    expect(nomes([banco("Itaú", 4_000), banco("BTG", 28_000), banco("XP", 16_000)]))
      .toEqual(["BTG", "XP", "Itaú"]);
  });

  // A regressão que motivou este módulo: por valor absoluto, o negativo subia
  // ao topo de uma lista que existe para mostrar onde há caixa.
  it("põe saldo negativo abaixo do positivo, mesmo sendo maior em módulo", () => {
    expect(nomes([banco("Cheque especial", -500_000), banco("BTG", 400_000)]))
      .toEqual(["BTG", "Cheque especial"]);
  });

  it("ordena negativos entre si do menos para o mais negativo", () => {
    expect(nomes([banco("A", -900), banco("B", -100), banco("C", -500)]))
      .toEqual(["B", "C", "A"]);
  });

  it("desempata por nome, para a ordem não dançar entre renderizações", () => {
    expect(nomes([banco("Santander", 0), banco("Bradesco", 0), banco("Itaú", 0)]))
      .toEqual(["Bradesco", "Itaú", "Santander"]);
  });

  it("joga saldo ilegível para o fim em vez de embaralhar a lista", () => {
    const lista = [
      banco("Quebrado", Number.NaN),
      banco("BTG", 10),
      /** @type {any} */ ({ bankName: "SemSaldo" }),
      banco("XP", 20),
    ];
    expect(nomes(lista)).toEqual(["XP", "BTG", "Quebrado", "SemSaldo"]);
  });

  it("não modifica a lista recebida", () => {
    const original = [banco("A", 1), banco("B", 2)];
    const copia = [...original];
    sortBanksByBalance(original);
    expect(original).toEqual(copia);
  });

  it.each([
    ["nula", null],
    ["ausente", undefined],
    ["vazia", []],
  ])("devolve lista vazia quando a entrada é %s", (_caso, entrada) => {
    expect(sortBanksByBalance(entrada)).toEqual([]);
  });

  it("preserva os campos que não são saldo nem nome", () => {
    const [primeiro] = sortBanksByBalance([
      { bankName: "BTG", balance: 1, accounts: [1, 2], currency_code: "BRL" },
    ]);
    expect(primeiro).toMatchObject({ accounts: [1, 2], currency_code: "BRL" });
  });
});
