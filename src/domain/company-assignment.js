/**
 * Vínculo entre conexão bancária e empresa.
 *
 * O titular real de cada conta vem em `pluggy_accounts.raw.taxNumber`, que é
 * o mesmo campo usado pelo backfill. Comparar o vínculo gravado com esse
 * titular é o que permite apontar um cadastro errado: uma conexão apontada
 * para a empresa errada não dá erro nenhum — ela só faz o dinheiro aparecer
 * no recorte errado, em silêncio.
 */
import { normalizeCnpj } from "./company.js";

/**
 * @typedef {"ok" | "divergent" | "unassigned"} AssignmentStatus
 */

/**
 * @typedef {object} Assignment
 * @property {string} itemId
 * @property {string} pluggyItemId
 * @property {string | null} holderCnpj          titular real, quando detectável
 * @property {string | null} assignedCompanyId   o que está gravado hoje
 * @property {string | null} suggestedCompanyId  empresa cujo CNPJ é o titular
 * @property {AssignmentStatus} status
 */

/**
 * Titular de cada conexão, a partir das contas que ela trouxe.
 *
 * Conexão cujas contas apontam titulares diferentes fica de fora: escolher
 * uma delas seria chute, e o chute aqui reroteia dado.
 *
 * @param {ReadonlyArray<{pluggy_item_id?: string, raw?: {taxNumber?: unknown} | null}> | null | undefined} accounts
 * @returns {Map<string, string>}
 */
export function holderCnpjByItem(accounts) {
  /** @type {Map<string, Set<string>>} */
  const found = new Map();

  for (const account of accounts || []) {
    const itemId = account?.pluggy_item_id;
    if (typeof itemId !== "string" || itemId === "") continue;

    const cnpj = normalizeCnpj(account?.raw?.taxNumber);
    if (!cnpj) continue;

    const set = found.get(itemId);
    if (set) set.add(cnpj);
    else found.set(itemId, new Set([cnpj]));
  }

  /** @type {Map<string, string>} */
  const holders = new Map();
  for (const [itemId, cnpjs] of found) {
    if (cnpjs.size !== 1) continue;
    const [only] = cnpjs;
    if (only) holders.set(itemId, only);
  }
  return holders;
}

/**
 * O estado do vínculo de cada conexão, para a tela de revisão.
 *
 * @param {ReadonlyArray<{id: string, pluggy_item_id: string, company_id?: string | null}> | null | undefined} items
 * @param {ReadonlyArray<{pluggy_item_id?: string, raw?: {taxNumber?: unknown} | null}> | null | undefined} accounts
 * @param {ReadonlyArray<{id: string, cnpj: string, name?: string}> | null | undefined} companies
 * @returns {Assignment[]}
 */
export function describeAssignments(items, accounts, companies) {
  const holders = holderCnpjByItem(accounts);

  /** @type {Map<string, string>} CNPJ normalizado → id da empresa */
  const companyByCnpj = new Map();
  for (const company of companies || []) {
    const cnpj = normalizeCnpj(company?.cnpj);
    if (cnpj) companyByCnpj.set(cnpj, company.id);
  }

  return (items || []).map((item) => {
    const holderCnpj = holders.get(item.pluggy_item_id) ?? null;
    const suggestedCompanyId = holderCnpj ? companyByCnpj.get(holderCnpj) ?? null : null;
    const assignedCompanyId = item.company_id ?? null;

    /** @type {AssignmentStatus} */
    let status;
    if (!assignedCompanyId) {
      status = "unassigned";
    } else if (suggestedCompanyId && suggestedCompanyId !== assignedCompanyId) {
      // Só é divergência quando dá para saber qual seria o certo. Sem titular
      // detectável, afirmar que está errado seria opinião, não constatação.
      status = "divergent";
    } else {
      status = "ok";
    }

    return {
      itemId: item.id,
      pluggyItemId: item.pluggy_item_id,
      holderCnpj,
      assignedCompanyId,
      suggestedCompanyId,
      status,
    };
  });
}
