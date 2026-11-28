/**
 * Fronteira das tabelas `companies`, `views` e `view_companies`.
 *
 * A empresa decide qual conexão entra em qual recorte, e a visão decide o que
 * a tela soma. Um CNPJ mal formado ou um id perdido aqui vira número errado
 * na demonstração — por isso valida na entrada, e não quando já virou total.
 */
import { isValidCnpj, normalizeCnpj } from "../domain/company.js";
import { asNonEmptyString, fail, isPlainObject, ok } from "./index.js";

/**
 * @typedef {object} CompanyRecord
 * @property {string} id
 * @property {string} orgId
 * @property {string} name
 * @property {string} cnpj  normalizado, 14 dígitos
 * @property {boolean} isActive
 */

/**
 * @param {unknown} row linha de `companies` como o supabase-js devolve
 * @returns {import("./index.js").Result<CompanyRecord>}
 */
export function parseCompany(row) {
  if (!isPlainObject(row)) return fail("empresa ausente ou em formato inesperado");

  const id = asNonEmptyString(row.id);
  if (!id) return fail("empresa sem id");

  const orgId = asNonEmptyString(row.org_id);
  if (!orgId) return fail("empresa sem organização vinculada");

  // O nome aparece no seletor de visão; sem ele o usuário escolhe às cegas.
  const name = asNonEmptyString(row.name);
  if (!name) return fail("empresa sem nome");

  const cnpj = normalizeCnpj(row.cnpj);
  if (!cnpj) return fail("empresa sem CNPJ com 14 dígitos");
  if (!isValidCnpj(cnpj)) return fail("CNPJ com dígito verificador inválido");

  return ok({
    id,
    orgId,
    name,
    cnpj,
    // A coluna tem default true no banco; ausência é o default, não "inativa".
    isActive: row.is_active !== false,
  });
}

/**
 * @typedef {object} ViewRecord
 * @property {string} id
 * @property {string} orgId
 * @property {string} name
 * @property {boolean} isDefault
 * @property {boolean} isAll
 * @property {string[]} companyIds
 */

/**
 * @param {unknown} row linha de `views`, com `view_companies` aninhada
 * @returns {import("./index.js").Result<ViewRecord>}
 */
export function parseView(row) {
  if (!isPlainObject(row)) return fail("visão ausente ou em formato inesperado");

  const id = asNonEmptyString(row.id);
  if (!id) return fail("visão sem id");

  const orgId = asNonEmptyString(row.org_id);
  if (!orgId) return fail("visão sem organização vinculada");

  const name = asNonEmptyString(row.name);
  if (!name) return fail("visão sem nome");

  /** @type {string[]} */
  const companyIds = [];
  const relation = Array.isArray(row.view_companies) ? row.view_companies : [];
  for (const entry of relation) {
    if (!isPlainObject(entry)) continue;
    const companyId = asNonEmptyString(entry.company_id);
    if (companyId) companyIds.push(companyId);
  }

  return ok({
    id,
    orgId,
    name,
    isDefault: row.is_default === true,
    isAll: row.is_all === true,
    companyIds,
  });
}
