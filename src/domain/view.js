/**
 * Visões: recortes nomeados de uma ou mais empresas da organização.
 *
 * Uma organização pode ter contas de vários CNPJs, e isso é legítimo — a
 * apuração sobre o conjunto foi validada. O que a visão acrescenta é poder
 * olhar um subconjunto: só uma empresa, duas, ou todas.
 *
 * A regra que sustenta a migração inteira está em `viewCoversEverything`:
 * a visão que cobre tudo **não filtra nada**, nem sequer por lista de
 * empresas. É o que garante que os totais de hoje continuem idênticos
 * independentemente de quantas conexões já foram vinculadas a uma empresa.
 */

/**
 * @typedef {object} View
 * @property {string} id
 * @property {string} name
 * @property {boolean} [isDefault]
 * @property {boolean} [isAll]     recorte da organização inteira
 * @property {ReadonlyArray<string>} [companyIds]
 */

/**
 * Visão usada quando a organização ainda não tem nenhuma cadastrada.
 * Mostrar tudo é o comportamento de hoje, e é o único seguro por padrão.
 *
 * @type {View}
 */
export const ALL_COMPANIES_VIEW = Object.freeze({
  id: "__all__",
  name: "Organização inteira",
  isDefault: true,
  isAll: true,
  companyIds: Object.freeze([]),
});

/**
 * A visão que a tela deve usar.
 *
 * @param {ReadonlyArray<View> | null | undefined} views
 * @param {string | null | undefined} requestedId
 * @returns {View}
 */
export function resolveActiveView(views, requestedId) {
  const available = views || [];
  if (!available.length) return ALL_COMPANIES_VIEW;

  if (requestedId) {
    const requested = available.find((view) => view.id === requestedId);
    if (requested) return requested;
  }

  // Uma organização sem visão padrão marcada é cadastro incompleto, não
  // motivo para não mostrar nada.
  return available.find((view) => view.isDefault) || available[0] || ALL_COMPANIES_VIEW;
}

/**
 * @param {View | null | undefined} view
 * @returns {Set<string>}
 */
export function viewCompanyIdSet(view) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const id of view?.companyIds || []) {
    if (typeof id === "string" && id !== "") ids.add(id);
  }
  return ids;
}

/**
 * A visão abrange a organização inteira?
 *
 * Um recorte sem nenhuma empresa também conta como "tudo". Um recorte vazio
 * quase sempre é cadastro pela metade, e as duas saídas possíveis erram de
 * formas muito diferentes: mostrar a organização inteira é visivelmente
 * demais, enquanto mostrar tela vazia se parece com "não houve movimento no
 * período" — erro silencioso, do tipo que este projeto evita por princípio.
 *
 * @param {View | null | undefined} view
 * @returns {boolean}
 */
export function viewCoversEverything(view) {
  if (!view) return true;
  if (view.isAll) return true;
  return viewCompanyIdSet(view).size === 0;
}

/**
 * Aplica o recorte a uma lista de linhas.
 *
 * Linha sem empresa vinculada entra na visão de tudo — tirá-la mudaria os
 * totais que a organização vê hoje, que é exatamente o que não pode
 * acontecer. Num recorte específico ela fica de fora, porque não há como
 * atribuí-la a uma empresa.
 *
 * @template T
 * @param {ReadonlyArray<T> | null | undefined} rows
 * @param {View | null | undefined} view
 * @param {(row: T) => string | null | undefined} getCompanyId
 * @returns {T[]}
 */
export function filterByView(rows, view, getCompanyId) {
  const all = rows || [];
  if (viewCoversEverything(view)) return [...all];

  const allowed = viewCompanyIdSet(view);
  return all.filter((row) => {
    const companyId = getCompanyId(row);
    return typeof companyId === "string" && allowed.has(companyId);
  });
}

/**
 * A URL da página de conteúdo já com o recorte ativo.
 *
 * O recorte entra na própria URL do iframe, e não num postMessage depois do
 * carregamento, porque assim a página nasce no recorte certo — em vez de
 * renderizar num recorte e corrigir em seguida, piscando o número errado.
 *
 * @param {string | null | undefined} page caminho da página, podendo já ter query string
 * @param {string | null | undefined} viewId
 * @returns {string}
 */
export function pageUrlWithView(page, viewId) {
  const target = String(page || "");
  const [path = "", query = ""] = target.split("?");

  const params = new URLSearchParams(query);
  if (viewId) params.set("view", viewId);
  else params.delete("view");

  const rest = params.toString();
  return rest ? `${path}?${rest}` : path;
}

/**
 * Quais conexões entram no recorte — a única pergunta que o dashboard precisa
 * responder para respeitar uma visão.
 *
 * Devolve `null` quando o recorte cobre tudo, e `null` significa **não
 * filtrar**, não "filtrar por conjunto vazio". A diferença é o que garante que
 * a visão padrão devolva exatamente as mesmas linhas de hoje, inclusive as
 * conexões que ainda não foram vinculadas a uma empresa.
 *
 * @param {ReadonlyArray<{pluggy_item_id?: string | null, company_id?: string | null}> | null | undefined} items
 * @param {View | null | undefined} view
 * @returns {Set<string> | null}
 */
export function allowedPluggyItemIds(items, view) {
  if (viewCoversEverything(view)) return null;

  const companies = viewCompanyIdSet(view);
  /** @type {Set<string>} */
  const allowed = new Set();

  for (const item of items || []) {
    const itemId = item?.pluggy_item_id;
    if (typeof itemId !== "string" || itemId === "") continue;
    // Conexão sem empresa não entra num recorte específico: não há como
    // atribuí-la, e incluí-la por padrão colocaria dinheiro de origem
    // desconhecida dentro de um recorte que promete ser de uma empresa só.
    if (item.company_id && companies.has(item.company_id)) allowed.add(itemId);
  }

  return allowed;
}

/**
 * Aplica o recorte de conexões a qualquer lista cujas linhas apontem para uma
 * conexão. `null` devolve a lista como está — mesma referência de conteúdo,
 * nenhuma linha perdida.
 *
 * @template T
 * @param {ReadonlyArray<T> | null | undefined} rows
 * @param {Set<string> | null} allowed
 * @param {(row: T) => string | null | undefined} getPluggyItemId
 * @returns {T[]}
 */
export function filterByAllowedItems(rows, allowed, getPluggyItemId) {
  const all = rows || [];
  if (allowed === null) return [...all];
  return all.filter((row) => {
    const itemId = getPluggyItemId(row);
    return typeof itemId === "string" && allowed.has(itemId);
  });
}
