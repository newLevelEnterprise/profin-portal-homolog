/**
 * Bank-connection health.
 *
 * A connection that quietly stops syncing is the most expensive failure this
 * platform has: nothing breaks visibly, every chart still renders and every
 * total still adds up — from data that stopped arriving days ago. The error
 * surfaces only when someone reconciles against a bank statement, which is how
 * a Santander connection sat broken for two weeks while R$143 mil of transfers
 * appeared to have vanished.
 *
 * Extracted from platform.js so the rules can be tested without a DOM. The
 * rendering stays there; only the decisions live here.
 */

/** @typedef {"error" | "warn"} Severity */

/**
 * @typedef {object} PluggyItem
 * @property {string} [status]
 * @property {string} [execution_status]
 * @property {string | null} [last_sync_at]
 * @property {string | null} [updated_at]
 * @property {string | null} [connector_name]
 */

/**
 * @typedef {object} Diagnosis
 * @property {Severity} severity
 * @property {string} label
 */

/**
 * The scheduled sync runs on weekdays, so a connection can legitimately go
 * quiet over a long weekend. Three days is late enough to mean something.
 */
export const CONNECTION_STALE_AFTER_HOURS = 72;

/**
 * A connection in one of these states is not broken — it is gone. It should be
 * left out of health counts entirely rather than reported as a problem the
 * user can fix.
 */
export const INACTIVE_PLUGGY_STATUSES = Object.freeze([
  "disconnected",
  "desconectado",
  "deleted",
  "removido",
  "revoked",
  "revogado",
  "error_disconnected",
]);

/**
 * @param {string | null | undefined} status
 * @returns {boolean}
 */
export function isActivePluggyItemStatus(status) {
  return !INACTIVE_PLUGGY_STATUSES.includes(String(status || "").toLowerCase());
}

/**
 * Human-readable age of the last successful sync.
 *
 * @param {string | null | undefined} isoDate
 * @param {number} [now] epoch millis; injectable so tests do not depend on the clock
 * @returns {string}
 */
export function formatConnectionAge(isoDate, now = Date.now()) {
  if (!isoDate) return "nunca sincronizada";

  const then = new Date(isoDate).getTime();
  if (!Number.isFinite(then)) return "data desconhecida";

  const hours = Math.floor((now - then) / 3_600_000);
  if (hours < 1) return "agora há pouco";
  if (hours < 24) return `há ${hours}h`;

  const days = Math.floor(hours / 24);
  return `há ${days} dia${days > 1 ? "s" : ""}`;
}

/**
 * What is wrong with a connection, or null when it is healthy.
 *
 * Order matters: an explicit error from the bank outranks staleness, because
 * "sem sincronizar há 5 dias" on a connection whose login was revoked points
 * the user at the wrong fix.
 *
 * @param {PluggyItem | null | undefined} item
 * @param {number} [now] epoch millis
 * @returns {Diagnosis | null}
 */
export function diagnosePluggyConnection(item, now = Date.now()) {
  const status = String(item?.status || "").toUpperCase();
  const execution = String(item?.execution_status || "").toUpperCase();

  if (status.includes("LOGIN_ERROR") || execution.includes("LOGIN_ERROR")) {
    return { severity: "error", label: "Erro de login" };
  }
  if (status === "ERROR" || execution === "ERROR") {
    return { severity: "error", label: "Erro na sincronização" };
  }
  if (status === "OUTDATED" || execution === "OUTDATED") {
    return { severity: "warn", label: "Dados desatualizados" };
  }
  if (status.includes("WAITING") || execution.includes("WAITING")) {
    return { severity: "warn", label: "Aguardando ação no banco" };
  }

  const lastSync = item?.last_sync_at || item?.updated_at;
  const ageHours = lastSync ? (now - new Date(lastSync).getTime()) / 3_600_000 : Infinity;

  // Written as a negated <= rather than > so that a NaN age (unparseable date)
  // is reported as stale instead of silently passing as healthy.
  if (!(ageHours <= CONNECTION_STALE_AFTER_HOURS)) {
    return { severity: "warn", label: `Sem sincronizar ${formatConnectionAge(lastSync, now)}` };
  }

  return null;
}

/**
 * @typedef {object} HealthSummary
 * @property {number} total       active connections considered
 * @property {number} healthy     connections with no diagnosis
 * @property {Array<{item: PluggyItem, diagnosis: Diagnosis}>} problems
 * @property {Severity | null} worst
 * @property {string | null} newestSync ISO date of the most recent sync, if any
 */

/**
 * Rolls a list of raw Pluggy items into what the sidebar panel needs.
 * Inactive connections are dropped first: they are not problems to solve.
 *
 * @param {ReadonlyArray<PluggyItem> | null | undefined} items
 * @param {number} [now] epoch millis
 * @returns {HealthSummary}
 */
export function summarizeConnectionHealth(items, now = Date.now()) {
  const active = (items || []).filter((item) => isActivePluggyItemStatus(item?.status));

  const problems = active
    .map((item) => ({ item, diagnosis: diagnosePluggyConnection(item, now) }))
    .filter(
      /** @returns {row is {item: PluggyItem, diagnosis: Diagnosis}} */
      (row) => row.diagnosis !== null
    );

  const newestSync =
    active
      .map((item) => item.last_sync_at || item.updated_at)
      .filter(/** @returns {value is string} */ (value) => typeof value === "string")
      .sort()
      .pop() ?? null;

  return {
    total: active.length,
    healthy: active.length - problems.length,
    problems,
    worst: problems.length
      ? problems.some((row) => row.diagnosis.severity === "error")
        ? "error"
        : "warn"
      : null,
    newestSync,
  };
}
