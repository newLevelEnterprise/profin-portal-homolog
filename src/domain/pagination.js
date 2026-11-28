/**
 * Recorte de uma lista em páginas.
 *
 * A lista de transações do Open Finance desenhava todas as linhas de uma vez —
 * na Timbre são milhares por mês, e a tabela ficava lenta para abrir. A página
 * pedida é ajustada para o intervalo válido, porque ela sobrevive a uma troca
 * de filtro que encolhe a lista (estar na página 9 de uma lista que agora tem
 * 3 páginas deve mostrar a 3, não uma tabela vazia).
 *
 * Espelhado em openfinance-dashboard.js (`ofPaginate`).
 */

/**
 * @template T
 * @param {ReadonlyArray<T>} items
 * @param {number} page  1-based
 * @param {number} pageSize
 * @returns {{ pageItems: T[], page: number, totalPages: number, total: number, start: number, end: number }}
 *   start/end são as posições (1-based) do primeiro e do último item da página; 0 quando a lista está vazia
 */
export function paginate(items, page, pageSize) {
  const size = Math.max(1, Math.floor(pageSize) || 1);
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
  const from = (current - 1) * size;
  const pageItems = items.slice(from, from + size);
  return {
    pageItems,
    page: current,
    totalPages,
    total,
    start: total ? from + 1 : 0,
    end: from + pageItems.length,
  };
}
