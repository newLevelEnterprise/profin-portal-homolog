/**
 * The staging script decides what reaches a public URL, so its allowlist is
 * tested as a security boundary rather than as a build detail.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { belongsInSite, stageSite } from "../../scripts/stage-site.mjs";

describe("belongsInSite", () => {
  it.each(["index.html", "style.css", "platform.js", "logo.png", "CNAME"])(
    "publishes %s",
    (name) => {
      expect(belongsInSite(name)).toBe(true);
    }
  );

  // Each of these would leak something: internal docs, the dependency list, or
  // the tooling configuration.
  it.each([
    "NOTAS.md",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "eslint.config.js",
    "vitest.config.js",
    "playwright.config.js",
    ".gitignore",
  ])("does not publish %s", (name) => {
    expect(belongsInSite(name)).toBe(false);
  });

  it("never publishes a tool config just because it ends in .js", () => {
    expect(belongsInSite("qualquer.config.js")).toBe(false);
  });
});

describe("stageSite", () => {
  /** @type {string} */
  let root;
  /** @type {string} */
  let out;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "portal-stage-"));
    out = join(root, "_site");

    writeFileSync(join(root, "index.html"), "<html></html>");
    writeFileSync(join(root, "style.css"), "body{}");
    writeFileSync(join(root, "platform.js"), "");
    writeFileSync(join(root, "CNAME"), "portal.exemplo.com.br");
    writeFileSync(join(root, "NOTAS.md"), "notas internas");
    writeFileSync(join(root, "package.json"), "{}");
    writeFileSync(join(root, "eslint.config.js"), "export default [];");

    mkdirSync(join(root, "vendor"));
    writeFileSync(join(root, "vendor", "chart.umd.min.js"), "");

    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs", "database.md"), "notas internas");

    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "domain.js"), "");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("stages exactly the site files", () => {
    expect(stageSite(root, out)).toEqual([
      "CNAME",
      "index.html",
      "platform.js",
      "style.css",
      "vendor/chart.umd.min.js",
    ]);
  });

  // The reason this script exists: internal documentation must never be
  // served publicly, and the old deploy would have done so.
  it("never stages docs/", () => {
    const staged = stageSite(root, out);
    expect(staged.some((entry) => entry.startsWith("docs"))).toBe(false);
  });

  it("never stages src/ or the tooling configuration", () => {
    const staged = stageSite(root, out);
    expect(staged).not.toContain("package.json");
    expect(staged).not.toContain("eslint.config.js");
    expect(staged).not.toContain("NOTAS.md");
    expect(staged.some((entry) => entry.startsWith("src"))).toBe(false);
  });

  it("keeps the vendored bundle, which the pages do load", () => {
    expect(stageSite(root, out)).toContain("vendor/chart.umd.min.js");
  });

  it("replaces a previous build instead of merging into it", () => {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "pagina-antiga.html"), "");

    expect(stageSite(root, out)).not.toContain("pagina-antiga.html");
  });
});
