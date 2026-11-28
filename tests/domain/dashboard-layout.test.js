import { describe, expect, it } from "vitest";

import {
  LAYOUT_CURRENT,
  LAYOUT_LEGACY,
  cardOrderFor,
  needsReorder,
} from "../../src/domain/dashboard-layout.js";

describe("cardOrderFor", () => {
  it("põe a posição por banco logo abaixo dos números grandes", () => {
    expect(cardOrderFor(LAYOUT_CURRENT)).toEqual([
      "p0CardBanco",
      "p0CardNatureza",
      "p0CardCluster",
    ]);
  });

  it("mantém a ordem antiga para quem está no layout congelado", () => {
    expect(cardOrderFor(LAYOUT_LEGACY)).toEqual([
      "p0CardCluster",
      "p0CardNatureza",
      "p0CardBanco",
    ]);
  });

  // O viés é deliberado: sem valor conhecido, mostra a tela nova. Errar para
  // esse lado é visível e alguém reclama; congelar a tela de todos em silêncio
  // por causa de uma coluna nula não seria.
  it.each([
    ["ausente", undefined],
    ["nulo", null],
    ["vazio", ""],
    ["desconhecido", "v99"],
    ["número", 1],
  ])("usa a ordem atual quando o layout é %s", (_caso, valor) => {
    expect(cardOrderFor(valor)).toEqual(cardOrderFor(LAYOUT_CURRENT));
  });

  it("não devolve card repetido nem perde nenhum", () => {
    for (const layout of [LAYOUT_CURRENT, LAYOUT_LEGACY]) {
      const ordem = cardOrderFor(layout);
      expect(ordem).toHaveLength(3);
      expect(new Set(ordem).size).toBe(3);
    }
  });

  it("as duas ordens contêm exatamente os mesmos cards", () => {
    expect([...cardOrderFor(LAYOUT_CURRENT)].sort()).toEqual(
      [...cardOrderFor(LAYOUT_LEGACY)].sort(),
    );
  });
});

describe("needsReorder", () => {
  // O caso comum não toca no DOM: o HTML já nasce na ordem atual.
  it("não reordena no layout atual", () => {
    expect(needsReorder(LAYOUT_CURRENT)).toBe(false);
    expect(needsReorder(null)).toBe(false);
    expect(needsReorder(undefined)).toBe(false);
  });

  it("reordena só no layout congelado", () => {
    expect(needsReorder(LAYOUT_LEGACY)).toBe(true);
  });
});
