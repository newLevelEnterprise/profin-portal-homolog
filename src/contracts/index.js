/**
 * Boundary validation.
 *
 * Everything that enters this system is untrusted until one of these functions
 * has looked at it: rows from Supabase (a column can be null, a joined relation
 * can be missing), payloads from Edge Functions, responses from an LLM,
 * form input.
 *
 * There is no server between the browser and the database, so
 * there is no other place where this could happen.
 *
 * Validators are plain functions of `unknown -> T | ValidationError`. No schema
 * library: nothing from node_modules reaches the browser in this project.
 */

/**
 * @template T
 * @typedef {{ ok: true, value: T } | { ok: false, error: string }} Result
 */

/**
 * @template T
 * @param {T} value
 * @returns {Result<T>}
 */
export function ok(value) {
  return { ok: true, value };
}

/**
 * @param {string} error
 * @returns {Result<never>}
 */
export function fail(error) {
  return { ok: false, error };
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A finite number, or null. Rejects NaN and Infinity, which is the whole point:
 * `Number(undefined)` is NaN and would otherwise flow into a balance and turn
 * the whole total into NaN silently.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
export function asFiniteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
export function asNonEmptyString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
export function asStringArray(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(/** @returns {item is string} */ (item) => typeof item === "string");
}
