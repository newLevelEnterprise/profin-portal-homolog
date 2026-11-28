/**
 * Every asset an .html file references must exist in the repository.
 *
 * With no build step and no bundler, a renamed or deleted file produces a 404
 * in the browser and nothing anywhere else — no compile error, no failing
 * import. This is the check that would catch it.
 *
 * It also reports scripts loaded without a ?v= cache-busting query, because
 * the site is served straight from the repo root and a stale cached file is
 * indistinguishable from a deploy that did not happen.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = new URL("..", import.meta.url).pathname;

/**
 * @param {string} [root]
 * @returns {{ pages: string[], missing: string[], unversioned: string[] }}
 */
export function checkIntegrity(root = REPO_ROOT) {
  const pages = readdirSync(root).filter((file) => file.endsWith(".html"));

  /** @type {string[]} */
  const missing = [];
  /** @type {string[]} */
  const unversioned = [];

  for (const page of pages) {
    const source = readFileSync(join(root, page), "utf8");

    for (const match of source.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const reference = match[1];
      if (!reference) continue;
      if (/^(https?:|mailto:|#|data:|javascript:)/.test(reference)) continue;

      const [path, query] = reference.split("?");
      if (!path) continue;

      if (!existsSync(join(root, path))) {
        missing.push(`${page} → ${path}`);
        continue;
      }

      // Only our own scripts; vendor/ is version-pinned in its filename.
      if (path.endsWith(".js") && !path.startsWith("vendor/") && !query) {
        unversioned.push(`${page} → ${path}`);
      }
    }
  }

  return { pages, missing, unversioned };
}

// ── CLI ─────────────────────────────────────────────────────────────────────
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "")) {
  // An optional path lets CI check the staged _site/ — the copy that actually
  // ships — instead of the source tree the staging step was built from.
  const target = process.argv[2] ? join(process.cwd(), process.argv[2]) : undefined;
  const { pages, missing, unversioned } = checkIntegrity(target);

  if (missing.length) {
    console.error("Assets referenciados que não existem:\n");
    for (const item of missing) console.error(`  ✖ ${item}`);
    console.error("");
    process.exit(1);
  }

  if (unversioned.length) {
    console.warn("Scripts sem ?v= (o navegador pode servir uma versão em cache):\n");
    for (const item of unversioned) console.warn(`  ⚠ ${item}`);
    console.warn("");
  }

  console.log(`✔ ${pages.length} páginas verificadas — todos os assets existem.`);
}
