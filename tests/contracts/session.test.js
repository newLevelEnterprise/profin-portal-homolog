import { describe, expect, it } from "vitest";
import { canSeePage, parseOrgSession } from "../../src/contracts/session.js";

const AUTH_ID = "8f1c1f2e-0000-4000-8000-000000000001";

/** The shape platform.js actually selects from `profiles`. */
const profileRow = (overrides = {}) => ({
  org_id: "org-1",
  name: "Ana",
  email: "ana@empresa.com.br",
  role: "admin",
  permissions: ["dashboard", "resultados"],
  is_profix_admin: false,
  organizations: { name: "Empresa X", plan: "pro", status: "ativo" },
  ...overrides,
});

describe("parseOrgSession", () => {
  it("maps a complete row to a session", () => {
    const result = parseOrgSession(AUTH_ID, profileRow());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      id: AUTH_ID,
      email: "ana@empresa.com.br",
      name: "Ana",
      role: "admin",
      permissions: ["dashboard", "resultados"],
      orgId: "org-1",
      orgName: "Empresa X",
      isProFixAdmin: false,
    });
  });

  // Both of these are routine in real data and both used to be assumed present.
  it("treats a null permissions column as no permissions, not as a crash", () => {
    const result = parseOrgSession(AUTH_ID, profileRow({ permissions: null }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.permissions).toEqual([]);
  });

  it("survives a missing organizations relation", () => {
    const result = parseOrgSession(AUTH_ID, profileRow({ organizations: null }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.orgName).toBeNull();
  });

  it("drops non-string entries from permissions instead of trusting the array", () => {
    const result = parseOrgSession(AUTH_ID, profileRow({ permissions: ["dashboard", 42, null] }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.permissions).toEqual(["dashboard"]);
  });

  it("rejects a profile with no organization — RLS cannot scope it to anything", () => {
    const result = parseOrgSession(AUTH_ID, profileRow({ org_id: null }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("organização");
  });

  it.each([null, undefined, "texto", 42, []])("rejects %s as a profile row", (row) => {
    expect(parseOrgSession(AUTH_ID, row).ok).toBe(false);
  });

  it("only accepts a literal true for the admin flag", () => {
    for (const value of ["true", 1, "sim", {}]) {
      const result = parseOrgSession(AUTH_ID, profileRow({ is_profix_admin: value }));
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value.isProFixAdmin).toBe(false);
    }
  });
});

describe("canSeePage", () => {
  const session = (overrides = {}) => {
    const result = parseOrgSession(AUTH_ID, profileRow(overrides));
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  it("grants a page whose permission the user has", () => {
    expect(canSeePage(session(), { permission: "dashboard" })).toBe(true);
  });

  it("denies a page whose permission the user lacks", () => {
    expect(canSeePage(session(), { permission: "configuracoes" })).toBe(false);
  });

  it("denies admin-only pages to a regular user", () => {
    expect(canSeePage(session(), { adminOnly: true })).toBe(false);
  });

  it("grants admin-only pages to a ProFix admin", () => {
    expect(canSeePage(session({ is_profix_admin: true }), { adminOnly: true })).toBe(true);
  });

  it("lets a ProFix admin through a permission gate", () => {
    expect(
      canSeePage(session({ is_profix_admin: true, permissions: [] }), { permission: "resultados" })
    ).toBe(true);
  });

  it("denies everything without a session", () => {
    expect(canSeePage(null, { permission: "dashboard" })).toBe(false);
    expect(canSeePage(undefined, { adminOnly: true })).toBe(false);
  });
});
