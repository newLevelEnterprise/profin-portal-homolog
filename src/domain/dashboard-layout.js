/**
 * Em que ordem os cards de topo da tela principal aparecem.
 *
 * A ordem não é gosto: ela responde "qual é a primeira pergunta de quem abre o
 * portal". Para quem liga os bancos e quer conferir a vida, a primeira é
 * *quanto eu tenho e onde está* — daí a posição por banco logo abaixo dos
 * números grandes, antes de qualquer análise. Natureza e cluster são o segundo
 * e o terceiro nível de leitura.
 *
 * `v1` é a ordem que existia antes disso, preservada para quem já se
 * acostumou com ela. É dado na linha da organização, não uma condição no meio
 * do código: ligar ou desligar é um `update`, não um deploy.
 */

/** Ordem atual: confere o saldo, depois separa, depois analisa. */
export const LAYOUT_CURRENT = /** @type {const} */ ("v2");
/** Ordem anterior, mantida para quem já aprovou a tela como estava. */
export const LAYOUT_LEGACY = /** @type {const} */ ("v1");

/**
 * Ids dos cards que trocam de lugar, na ordem em que o HTML os traz.
 * O resto da página (gráficos, transações, projeção) não é tocado.
 */
const CARDS = /** @type {const} */ (["p0CardBanco", "p0CardNatureza", "p0CardCluster"]);

/**
 * @typedef {typeof LAYOUT_CURRENT | typeof LAYOUT_LEGACY} DashboardLayout
 */

/**
 * @param {unknown} layout valor de `organizations.dashboard_layout`
 * @returns {readonly string[]} ids dos cards, de cima para baixo
 */
export function cardOrderFor(layout) {
  // Qualquer coisa que não seja explicitamente o layout antigo recebe o atual.
  // Errar para esse lado mostra a tela nova a quem não pediu, o que é visível e
  // reclamável; o contrário congela a tela de todo mundo em silêncio.
  if (layout === LAYOUT_LEGACY) return ["p0CardCluster", "p0CardNatureza", "p0CardBanco"];
  return CARDS;
}

/**
 * A ordem precisa ser reescrita no DOM, ou o HTML já está certo?
 *
 * Existe para a página não mexer em nó nenhum no caso comum — só a exceção
 * paga o custo de reordenar.
 *
 * @param {unknown} layout
 * @returns {boolean}
 */
export function needsReorder(layout) {
  return layout === LAYOUT_LEGACY;
}
