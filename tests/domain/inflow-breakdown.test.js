import { describe, expect, it } from "vitest";
import { groupInflowsByLabel } from "../../src/domain/inflow-breakdown.js";

/** @param {{ cluster_label?: string | null, amount: number }} t */
const amountOf = (t) => t.amount;

describe("groupInflowsByLabel", () => {
  it("devolve null quando toda entrada ainda é 'Entrada' (organização sem configuração)", () => {
    expect(groupInflowsByLabel([{ cluster_label: "Entrada", amount: 10 }, { cluster_label: null, amount: 5 }], amountOf)).toBeNull();
    expect(groupInflowsByLabel([], amountOf)).toBeNull();
  });

  it("agrupa por cluster com prefixo, do maior para o menor", () => {
    const result = groupInflowsByLabel(
      [
        { cluster_label: "Captações", amount: 1000 },
        { cluster_label: "Clientes diversos", amount: 700 },
        { cluster_label: "Clientes diversos", amount: 900 },
      ],
      amountOf
    );
    expect(result?.map((g) => [g.label, g.cluster, g.count, g.total])).toEqual([
      ["Entradas › Clientes diversos", "Clientes diversos", 2, 1600],
      ["Entradas › Captações", "Captações", 1, 1000],
    ]);
  });

  it("mantém entradas ainda sem rótulo novo como 'Entrada' durante a reclassificação", () => {
    const result = groupInflowsByLabel(
      [{ cluster_label: "Clientes diversos", amount: 1 }, { cluster_label: "Entrada", amount: 2 }],
      amountOf
    );
    expect(result?.map((g) => g.cluster)).toEqual(["Entrada", "Clientes diversos"]);
  });
});
