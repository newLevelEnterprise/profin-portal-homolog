/**
 * Detalhamento das entradas por cluster no gráfico "Distribuição por cluster".
 *
 * Por padrão o servidor marca toda entrada com o cluster "Entrada", e o
 * gráfico mostra uma linha fixa "Entradas" sem nada por baixo. Uma organização
 * que configurou `organizations.inflow_cluster_label` (ver 20261015150000)
 * recebe entradas com cluster de verdade — "Clientes diversos", "Captações" —,
 * e aí clicar em "Entradas" deve abrir esses clusters, como clicar num cluster
 * pai abre os filhos.
 *
 * Quando todas as entradas ainda são "Entrada", devolve null: a tela fica
 * exatamente como sempre foi para quem não configurou nada.
 *
 * O rótulo do filho leva o prefixo "Entradas › " porque o mesmo nome pode ser
 * cluster de saída (a recompra de duplicata é saída em "Clientes diversos"), e
 * o gráfico indexa as transações pelo rótulo.
 *
 * Espelhado em openfinance-dashboard.js (`ofGroupInflowsByLabel`).
 */

export const LEGACY_INFLOW_LABEL = "Entrada";
export const INFLOW_CHILD_PREFIX = "Entradas › ";

/**
 * @template {{ cluster_label?: string | null }} T
 * @param {ReadonlyArray<T>} inflows
 * @param {(t: T) => number} amountOf  valor efetivo da transação
 * @returns {Array<{ label: string, cluster: string, transactions: T[], count: number, total: number }> | null}
 */
export function groupInflowsByLabel(inflows, amountOf) {
  /** @type {Map<string, T[]>} */
  const byCluster = new Map();
  for (const t of inflows) {
    const cluster = (t.cluster_label ?? "").trim() || LEGACY_INFLOW_LABEL;
    const list = byCluster.get(cluster) ?? [];
    list.push(t);
    byCluster.set(cluster, list);
  }
  if (byCluster.size === 0) return null;
  if (byCluster.size === 1 && byCluster.has(LEGACY_INFLOW_LABEL)) return null;

  return [...byCluster.entries()]
    .map(([cluster, transactions]) => ({
      label: INFLOW_CHILD_PREFIX + cluster,
      cluster,
      transactions,
      count: transactions.length,
      total: transactions.reduce((sum, t) => sum + Math.abs(amountOf(t)), 0),
    }))
    .sort((a, b) => b.total - a.total);
}
