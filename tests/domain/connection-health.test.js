import { describe, expect, it } from "vitest";
import {
  CONNECTION_STALE_AFTER_HOURS,
  diagnosePluggyConnection,
  formatConnectionAge,
  isActivePluggyItemStatus,
  summarizeConnectionHealth,
} from "../../src/domain/connection-health.js";

/** Fixed clock so nothing here depends on when the suite runs. */
const NOW = new Date("2026-08-27T12:00:00Z").getTime();

/** @param {number} hours */
const hoursAgo = (hours) => new Date(NOW - hours * 3_600_000).toISOString();

describe("isActivePluggyItemStatus", () => {
  it.each([
    "disconnected", "DISCONNECTED", "desconectado", "deleted", "removido",
    "revoked", "revogado", "error_disconnected",
  ])("treats %s as inactive regardless of case", (status) => {
    expect(isActivePluggyItemStatus(status)).toBe(false);
  });

  it.each(["UPDATED", "updating", "LOGIN_ERROR", "OUTDATED", "WAITING_USER_INPUT"])(
    "keeps %s active — a broken connection is still a connection to fix",
    (status) => {
      expect(isActivePluggyItemStatus(status)).toBe(true);
    }
  );

  it("treats a missing status as active rather than hiding the connection", () => {
    expect(isActivePluggyItemStatus(null)).toBe(true);
    expect(isActivePluggyItemStatus(undefined)).toBe(true);
    expect(isActivePluggyItemStatus("")).toBe(true);
  });
});

describe("formatConnectionAge", () => {
  it("distinguishes never-synced from unknown", () => {
    expect(formatConnectionAge(null, NOW)).toBe("nunca sincronizada");
    expect(formatConnectionAge("não é uma data", NOW)).toBe("data desconhecida");
  });

  it("reports hours below a day and days above", () => {
    expect(formatConnectionAge(hoursAgo(0.5), NOW)).toBe("agora há pouco");
    expect(formatConnectionAge(hoursAgo(5), NOW)).toBe("há 5h");
    expect(formatConnectionAge(hoursAgo(23), NOW)).toBe("há 23h");
    expect(formatConnectionAge(hoursAgo(24), NOW)).toBe("há 1 dia");
    expect(formatConnectionAge(hoursAgo(72), NOW)).toBe("há 3 dias");
  });
});

describe("diagnosePluggyConnection", () => {
  it("returns null for a connection that synced recently", () => {
    expect(
      diagnosePluggyConnection({ status: "UPDATED", last_sync_at: hoursAgo(2) }, NOW)
    ).toBeNull();
  });

  it("reports a login error ahead of staleness, so the user is pointed at the real fix", () => {
    const diagnosis = diagnosePluggyConnection(
      { status: "LOGIN_ERROR", last_sync_at: hoursAgo(200) },
      NOW
    );
    expect(diagnosis).toEqual({ severity: "error", label: "Erro de login" });
  });

  it.each([
    [{ status: "ERROR" }, "error", "Erro na sincronização"],
    [{ status: "OUTDATED" }, "warn", "Dados desatualizados"],
    [{ status: "WAITING_USER_INPUT" }, "warn", "Aguardando ação no banco"],
    [{ execution_status: "LOGIN_ERROR" }, "error", "Erro de login"],
  ])("maps %o to %s", (item, severity, label) => {
    expect(diagnosePluggyConnection({ ...item, last_sync_at: hoursAgo(1) }, NOW)).toEqual({
      severity,
      label,
    });
  });

  it("tolerates a long weekend but flags anything past the stale threshold", () => {
    const stillFine = diagnosePluggyConnection(
      { status: "UPDATED", last_sync_at: hoursAgo(CONNECTION_STALE_AFTER_HOURS - 1) },
      NOW
    );
    expect(stillFine).toBeNull();

    const stale = diagnosePluggyConnection(
      { status: "UPDATED", last_sync_at: hoursAgo(CONNECTION_STALE_AFTER_HOURS + 1) },
      NOW
    );
    expect(stale?.severity).toBe("warn");
    expect(stale?.label).toContain("Sem sincronizar");
  });

  it("falls back to updated_at when there is no last_sync_at", () => {
    expect(
      diagnosePluggyConnection({ status: "UPDATED", updated_at: hoursAgo(1) }, NOW)
    ).toBeNull();
  });

  // The failure this whole panel exists to prevent: a connection that never
  // reports an error and simply stops delivering data.
  it("flags a connection that never synced at all", () => {
    const diagnosis = diagnosePluggyConnection({ status: "UPDATED" }, NOW);
    expect(diagnosis).toEqual({ severity: "warn", label: "Sem sincronizar nunca sincronizada" });
  });

  it("treats an unparseable sync date as stale, never as healthy", () => {
    const diagnosis = diagnosePluggyConnection(
      { status: "UPDATED", last_sync_at: "quinta-feira" },
      NOW
    );
    expect(diagnosis?.severity).toBe("warn");
  });
});

describe("summarizeConnectionHealth", () => {
  it("excludes disconnected items from every count", () => {
    const summary = summarizeConnectionHealth(
      [
        { status: "UPDATED", last_sync_at: hoursAgo(1) },
        { status: "deleted", last_sync_at: hoursAgo(500) },
      ],
      NOW
    );
    expect(summary.total).toBe(1);
    expect(summary.healthy).toBe(1);
    expect(summary.problems).toHaveLength(0);
    expect(summary.worst).toBeNull();
  });

  it("escalates to error when any single connection is in error", () => {
    const summary = summarizeConnectionHealth(
      [
        { status: "UPDATED", last_sync_at: hoursAgo(1) },
        { status: "OUTDATED", last_sync_at: hoursAgo(1) },
        { status: "LOGIN_ERROR", last_sync_at: hoursAgo(1) },
      ],
      NOW
    );
    expect(summary.total).toBe(3);
    expect(summary.healthy).toBe(1);
    expect(summary.problems).toHaveLength(2);
    expect(summary.worst).toBe("error");
  });

  it("reports the most recent sync across all connections", () => {
    const summary = summarizeConnectionHealth(
      [
        { status: "UPDATED", last_sync_at: hoursAgo(10) },
        { status: "UPDATED", last_sync_at: hoursAgo(2) },
      ],
      NOW
    );
    expect(summary.newestSync).toBe(hoursAgo(2));
  });

  it("handles an org with no connections at all", () => {
    const summary = summarizeConnectionHealth([], NOW);
    expect(summary).toEqual({
      total: 0,
      healthy: 0,
      problems: [],
      worst: null,
      newestSync: null,
    });
  });

  it("does not throw on null input", () => {
    expect(() => summarizeConnectionHealth(null, NOW)).not.toThrow();
  });
});
