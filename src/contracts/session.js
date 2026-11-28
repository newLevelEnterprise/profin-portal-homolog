/**
 * The `profiles` row that becomes the user's session.
 *
 * Every access decision in the product reads from this object, so a wrong shape
 * here is an authorization bug, not a rendering glitch. Two fields in
 * particular are routinely null in real data and must not be assumed:
 * `permissions` (null for a profile created before the column existed) and the
 * joined `organizations` relation (null when the org row was removed).
 *
 * Mirrors the select in platform.js: requireOrgSession().
 */
import { asNonEmptyString, asStringArray, fail, isPlainObject, ok } from "./index.js";

/**
 * @typedef {object} OrgSession
 * @property {string} id
 * @property {string | null} email
 * @property {string | null} name
 * @property {string | null} role
 * @property {string[]} permissions
 * @property {string} orgId
 * @property {string | null} orgName
 * @property {boolean} isProFixAdmin
 */

/**
 * @param {string} authUserId
 * @param {unknown} row the `profiles` row as returned by supabase-js
 * @returns {import("./index.js").Result<OrgSession>}
 */
export function parseOrgSession(authUserId, row) {
  if (!isPlainObject(row)) return fail("perfil ausente ou em formato inesperado");

  const orgId = asNonEmptyString(row.org_id);
  if (!orgId) {
    // A profile with no organization cannot be scoped by RLS to anything, so
    // there is no safe way to render an org-scoped page for it.
    return fail("perfil sem organização vinculada");
  }

  const organizations = isPlainObject(row.organizations) ? row.organizations : null;

  return ok({
    id: authUserId,
    email: asNonEmptyString(row.email),
    name: asNonEmptyString(row.name),
    role: asNonEmptyString(row.role),
    permissions: asStringArray(row.permissions),
    orgId,
    orgName: organizations ? asNonEmptyString(organizations.name) : null,
    isProFixAdmin: row.is_profix_admin === true,
  });
}

/**
 * Whether a session may see a page.
 *
 * This is interface filtering, not access control — the database enforces
 * access through Row Level Security. Hiding a link protects
 * nothing on its own.
 *
 * @param {OrgSession | null | undefined} session
 * @param {{ permission?: string, adminOnly?: boolean }} page
 * @returns {boolean}
 */
export function canSeePage(session, page) {
  if (!session) return false;
  if (page.adminOnly) return session.isProFixAdmin;
  if (!page.permission) return true;
  return session.isProFixAdmin || session.permissions.includes(page.permission);
}
