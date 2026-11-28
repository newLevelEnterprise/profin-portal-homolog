import { describe, expect, it } from "vitest";
import { paginate } from "../../src/domain/pagination.js";

const items = Array.from({ length: 120 }, (_, i) => i + 1);

describe("paginate", () => {
  it("recorta 50 por página", () => {
    expect(paginate(items, 1, 50)).toMatchObject({ page: 1, totalPages: 3, total: 120, start: 1, end: 50 });
    expect(paginate(items, 3, 50).pageItems).toEqual(items.slice(100));
    expect(paginate(items, 3, 50)).toMatchObject({ start: 101, end: 120 });
  });

  it("ajusta a página quando a lista encolhe", () => {
    expect(paginate(items, 9, 50).page).toBe(3);
    expect(paginate(items, 0, 50).page).toBe(1);
    expect(paginate(items, Number.NaN, 50).page).toBe(1);
  });

  it("lista vazia tem uma página, sem itens", () => {
    expect(paginate([], 4, 50)).toEqual({ pageItems: [], page: 1, totalPages: 1, total: 0, start: 0, end: 0 });
  });

  it("tamanho de página inválido vira 1", () => {
    expect(paginate([1, 2], 2, 0)).toMatchObject({ pageItems: [2], totalPages: 2 });
  });
});
