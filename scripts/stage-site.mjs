/**
 * Builds the directory that actually gets published to GitHub Pages.
 *
 * The deploy used to upload the repository root verbatim. That was harmless
 * while the repo held nothing but site files. It stopped being harmless the
 * moment the repo held internal documentation, which would have been served
 * at a public URL.
 *
 * The rule here is an allowlist, not a denylist. A new page or stylesheet is
 * published automatically because it matches a site extension; a new tooling
 * directory or config file is not published at all unless someone adds it
 * here on purpose. A denylist gets this backwards — it publishes anything
 * nobody remembered to exclude.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { extname, join } from "node:path";

const REPO_ROOT = new URL("..", import.meta.url).pathname;

/** Extensions that make up the site itself. */
const SITE_EXTENSIONS = new Set([".html", ".css", ".js", ".png", ".jpg", ".svg", ".ico", ".webmanifest"]);

/** Root files with no extension that still belong to the site. */
const SITE_FILES = new Set(["CNAME", ".nojekyll"]);

/** Directories copied whole. Everything else at the root is development-only. */
const SITE_DIRECTORIES = ["vendor"];

/**
 * A root .js that configures a tool rather than running in the browser.
 * @param {string} name
 */
const isToolConfig = (name) => name.endsWith(".config.js");

/**
 * @param {string} name
 * @returns {boolean}
 */
export function belongsInSite(name) {
  if (SITE_FILES.has(name)) return true;
  if (isToolConfig(name)) return false;
  return SITE_EXTENSIONS.has(extname(name).toLowerCase());
}

/**
 * @param {string} [root]
 * @param {string} [outDir]
 * @returns {string[]} everything copied, relative to outDir
 */
export function stageSite(root = REPO_ROOT, outDir = join(REPO_ROOT, "_site")) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  /** @type {string[]} */
  const staged = [];

  for (const entry of readdirSync(root)) {
    const source = join(root, entry);
    if (statSync(source).isDirectory()) continue;
    if (!belongsInSite(entry)) continue;

    cpSync(source, join(outDir, entry));
    staged.push(entry);
  }

  for (const directory of SITE_DIRECTORIES) {
    const source = join(root, directory);
    if (!existsSync(source)) continue;
    cpSync(source, join(outDir, directory), { recursive: true });
    for (const entry of readdirSync(source)) staged.push(`${directory}/${entry}`);
  }

  return staged.sort();
}

// ── CLI ─────────────────────────────────────────────────────────────────────
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "")) {
  const staged = stageSite();
  console.log(`✔ ${staged.length} arquivos montados em _site/:`);
  for (const entry of staged) console.log(`   ${entry}`);
}
