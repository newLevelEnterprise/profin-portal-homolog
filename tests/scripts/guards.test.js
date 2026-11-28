/**
 * The guards are the regression net for an architecture that has no compiler,
 * so they get tested like any other load-bearing code. Each case is built as a
 * throwaway directory shaped like the real repository.
 */
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { findCollisions } from "../../scripts/check-collisions.mjs";
import { checkIntegrity } from "../../scripts/check-integrity.mjs";

/** @type {string} */
let root;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "portal-guard-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** @param {string} name @param {string} contents */
const write = (name, contents) => {
  const path = join(root, name);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, contents);
};

/** @param {string[]} scripts */
const pageLoading = (...scripts) =>
  `<!DOCTYPE html><html><body>` +
  scripts.map((src) => `<script src="${src}"></script>`).join("") +
  `</body></html>`;

describe("findCollisions", () => {
  it("passes when each symbol is declared once", () => {
    write("shared.js", "function helper() { return 1; }\n");
    write("page.js", "function renderPage() { return helper(); }\n");
    write("index.html", pageLoading("shared.js", "page.js"));

    expect(findCollisions(root).collisions).toEqual([]);
  });

  // The exact bug this guard was written for.
  it("catches the same function declared in two scripts one page loads", () => {
    write("platform.js", "function isActivePluggyItemStatus(s) { return true; }\n");
    write("settings.js", "function isActivePluggyItemStatus(s) { return false; }\n");
    write("settings.html", pageLoading("platform.js", "settings.js"));

    const { collisions } = findCollisions(root);
    expect(collisions).toHaveLength(1);
    expect(collisions[0]).toMatchObject({
      page: "settings.html",
      symbol: "isActivePluggyItemStatus",
      first: "platform.js",
      second: "settings.js",
    });
  });

  // Most duplicates in this repo are of this kind and are not bugs today.
  it("allows the same name in two scripts no single page loads together", () => {
    write("backoffice.js", "function escapeHtml(v) { return v; }\n");
    write("script.js", "function escapeHtml(v) { return v; }\n");
    write("backoffice.html", pageLoading("backoffice.js"));
    write("index.html", pageLoading("script.js"));

    expect(findCollisions(root).collisions).toEqual([]);
  });

  it("ignores nested declarations — only globals collide", () => {
    write("a.js", "function outer() { const total = 1; return total; }\n");
    write("b.js", "function other() { const total = 2; return total; }\n");
    write("index.html", pageLoading("a.js", "b.js"));

    expect(findCollisions(root).collisions).toEqual([]);
  });

  it("catches colliding top-level constants, not just functions", () => {
    write("a.js", "const PALETTE = ['#000'];\n");
    write("b.js", "const PALETTE = ['#fff'];\n");
    write("index.html", pageLoading("a.js", "b.js"));

    expect(findCollisions(root).collisions[0]?.symbol).toBe("PALETTE");
  });

  it("does not flag a script listed twice on the same page", () => {
    write("a.js", "function helper() {}\n");
    write("index.html", pageLoading("a.js", "a.js"));

    expect(findCollisions(root).collisions).toEqual([]);
  });

  it("skips the vendored bundle and absolute URLs", () => {
    mkdirSync(join(root, "vendor"), { recursive: true });
    write("vendor/chart.umd.min.js", "function helper(){}\n");
    write("a.js", "function helper() {}\n");
    write("index.html", pageLoading("vendor/chart.umd.min.js", "https://cdn.example/x.js", "a.js"));

    expect(findCollisions(root).collisions).toEqual([]);
  });

  it("ignores the ?v= query when resolving a script path", () => {
    write("platform.js", "function shared() {}\n");
    write("page.js", "function shared() {}\n");
    write("index.html", pageLoading("platform.js?v=3", "page.js?v=20260827-1"));

    expect(findCollisions(root).collisions).toHaveLength(1);
  });
});

describe("checkIntegrity", () => {
  it("reports a script the page references but the repo does not have", () => {
    write("index.html", pageLoading("apagado.js?v=1"));

    expect(checkIntegrity(root).missing).toEqual(["index.html → apagado.js"]);
  });

  it("reports a missing stylesheet", () => {
    write("index.html", `<link rel="stylesheet" href="style.css?v=1">`);

    expect(checkIntegrity(root).missing).toEqual(["index.html → style.css"]);
  });

  it("passes when every reference resolves", () => {
    write("app.js", "");
    write("style.css", "");
    write("index.html", `<link rel="stylesheet" href="style.css?v=1">${pageLoading("app.js?v=1")}`);

    const result = checkIntegrity(root);
    expect(result.missing).toEqual([]);
    expect(result.unversioned).toEqual([]);
  });

  it("flags a script loaded without a cache-busting query", () => {
    write("app.js", "");
    write("index.html", pageLoading("app.js"));

    expect(checkIntegrity(root).unversioned).toEqual(["index.html → app.js"]);
  });

  it("leaves external and non-file references alone", () => {
    write("index.html",
      `<a href="https://exemplo.com">x</a><a href="#topo">y</a>` +
      `<a href="mailto:a@b.c">z</a>${pageLoading("https://cdn.example/x.js")}`);

    expect(checkIntegrity(root).missing).toEqual([]);
  });
});
