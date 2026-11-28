/**
 * Guards the one hazard that comes with having no module system.
 *
 * The root .js files are loaded as classic <script> tags, so every top-level
 * function and const is a global. Two files can therefore define the same name,
 * and whichever page loads both silently gets the one that loaded last.
 *
 * That is not hypothetical: isActivePluggyItemStatus was defined in both
 * platform.js and settings.js, and settings.html loads both. The two bodies
 * happened to agree, so nothing was broken — they would have diverged on the
 * first edit to either one.
 *
 *
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = new URL("..", import.meta.url).pathname;

/** Top-level declarations only: column 0, which is what lands on `window`. */
const DECLARATION = /^(?:async\s+)?(?:function|const|let|var)\s+([A-Za-z0-9_$]+)/gm;

/**
 * @param {string} root
 * @param {string} file
 * @returns {Set<string>}
 */
function topLevelNames(root, file) {
  const source = readFileSync(join(root, file), "utf8");
  /** @type {Set<string>} */
  const names = new Set();
  for (const match of source.matchAll(DECLARATION)) {
    const name = match[1];
    if (name) names.add(name);
  }
  return names;
}

/**
 * Scripts a page loads, in document order, ignoring absolute URLs and the
 * vendored Chart.js bundle (minified, and not ours to rename).
 *
 * @param {string} root
 * @param {string} html
 * @returns {string[]}
 */
function scriptsLoadedBy(root, html) {
  const source = readFileSync(join(root, html), "utf8");
  /** @type {string[]} */
  const found = [];
  for (const match of source.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    const raw = match[1];
    if (!raw) continue;
    const src = raw.split("?")[0];
    if (!src || /^https?:/.test(src) || src.startsWith("vendor/")) continue;
    found.push(src);
  }
  return found;
}

/**
 * @typedef {object} Collision
 * @property {string} page
 * @property {string} symbol
 * @property {string} first  file that declares it first
 * @property {string} second file that redeclares it and wins
 */

/**
 * Every symbol declared by two different scripts loaded by the same page.
 *
 * @param {string} [root] directory to scan; defaults to the repository root
 * @returns {{ pages: string[], collisions: Collision[] }}
 */
export function findCollisions(root = REPO_ROOT) {
  const pages = readdirSync(root).filter((file) => file.endsWith(".html"));

  /** @type {Collision[]} */
  const collisions = [];

  for (const page of pages) {
    /** @type {Map<string, string>} first file to declare each name */
    const owner = new Map();

    for (const script of scriptsLoadedBy(root, page)) {
      for (const symbol of topLevelNames(root, script)) {
        const first = owner.get(symbol);
        if (first && first !== script) collisions.push({ page, symbol, first, second: script });
        else owner.set(symbol, script);
      }
    }
  }

  return { pages, collisions };
}

// ── CLI ─────────────────────────────────────────────────────────────────────
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "")) {
  const { pages, collisions } = findCollisions();

  if (collisions.length) {
    console.error("Colisão de símbolos no escopo global:\n");
    for (const c of collisions) {
      console.error(
        `  ✖ ${c.page}: "${c.symbol}" está definido em ${c.first} e em ${c.second}. ` +
          `${c.second} carrega depois, então a definição dele vence em silêncio.`
      );
    }
    console.error(
      "\nMova a definição compartilhada para platform.js e declare-a uma única vez,\n" +
        "ou renomeie a cópia local com o prefixo da página.\n"
    );
    process.exit(1);
  }

  console.log(`✔ ${pages.length} páginas verificadas — nenhuma colisão de símbolo global.`);
}
