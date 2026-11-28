/**
 * Two guards over the Edge Function inventory.
 *
 * 1. Every Edge Function the client invokes must have its source in this
 *    repository — or be on the list of functions maintained outside it
 *    (`erp-sync`).
 *
 * 2. Every function directory in the repository must be accounted for by the
 *    deploy pipeline: either it is in supabase/deployed-functions.txt (the CI
 *    publishes it) or it is explicitly listed here as versioned-but-not-
 *    deployed. Otherwise committing a function silently either publishes it or
 *    doesn't, and nobody can tell which from reading the diff.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = new URL("..", import.meta.url).pathname;

/** Funções mantidas fora deste repositório. */
const KNOWN_MISSING = new Set([
  // Chamada por `sync-integrations` para organizações com ERP integrado.
  "erp-sync",
]);

/**
 * Funções cujo código vive no repositório mas que o CI **não** publica.
 *
 * Este é o mecanismo que torna possível versionar uma função já publicada sem
 * republicá-la: baixa-se o código, commita-se, e o nome entra aqui. A partir
 * daí há histórico e revisão, e a versão no ar segue intocada até alguém
 * mover o nome para supabase/deployed-functions.txt de propósito.
 */
/** @type {Set<string>} */
const VERSIONED_NOT_DEPLOYED = new Set([]);

const INVOCATION = /(?:\.invoke|invokeEdgeFunctionDetailed)\(\s*["']([a-z0-9-]+)["']/g;

/** Diretórios sob supabase/functions/ que não são Edge Functions. */
const NOT_A_FUNCTION = new Set(["_shared"]);

/**
 * @param {string} root
 * @returns {string[]}
 */
function readDeployList(root) {
  const path = join(root, "supabase", "deployed-functions.txt");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/**
 * @param {string} root
 * @returns {string[]}
 */
function readFunctionDirs(root) {
  const base = join(root, "supabase", "functions");
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NOT_A_FUNCTION.has(entry.name))
    .map((entry) => entry.name)
    .sort();
}

/**
 * @param {string} [root]
 * @returns {{
 *   invoked: string[],
 *   undeclared: string[],
 *   recovered: string[],
 *   deployed: string[],
 *   unaccounted: string[],
 *   deployedWithoutSource: string[],
 * }}
 */
export function checkEdgeFunctions(root = REPO_ROOT) {
  /** @type {Set<string>} */
  const invoked = new Set();

  for (const file of readdirSync(root).filter((name) => name.endsWith(".js"))) {
    const source = readFileSync(join(root, file), "utf8");
    for (const match of source.matchAll(INVOCATION)) {
      if (match[1]) invoked.add(match[1]);
    }
  }

  /** @type {string[]} */
  const undeclared = [];
  /** @type {string[]} */
  const recovered = [];

  for (const name of invoked) {
    const hasSource = existsSync(join(root, "supabase", "functions", name, "index.ts"));
    if (hasSource && KNOWN_MISSING.has(name)) recovered.push(name);
    if (!hasSource && !KNOWN_MISSING.has(name)) undeclared.push(name);
  }

  const deployed = readDeployList(root);
  const deployedSet = new Set(deployed);
  const dirs = readFunctionDirs(root);

  const unaccounted = dirs.filter(
    (name) => !deployedSet.has(name) && !VERSIONED_NOT_DEPLOYED.has(name)
  );
  const deployedWithoutSource = deployed.filter((name) => !dirs.includes(name));

  return {
    invoked: [...invoked].sort(),
    undeclared: undeclared.sort(),
    recovered: recovered.sort(),
    deployed,
    unaccounted,
    deployedWithoutSource,
  };
}

// ── CLI ─────────────────────────────────────────────────────────────────────
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "")) {
  const { invoked, undeclared, recovered, deployed, unaccounted, deployedWithoutSource } =
    checkEdgeFunctions();

  let failed = false;

  if (undeclared.length) {
    console.error("Edge Functions invocadas pelo cliente sem código-fonte no repositório:\n");
    for (const name of undeclared) console.error(`  ✖ ${name}`);
    console.error(
      "\nCrie a função em supabase/functions/<nome>/index.ts.\n"
    );
    failed = true;
  }

  if (unaccounted.length) {
    console.error("Edge Functions no repositório que o pipeline de deploy ignora:\n");
    for (const name of unaccounted) console.error(`  ✖ ${name}`);
    console.error(
      "\nAdicione o nome a supabase/deployed-functions.txt (o CI passa a publicá-la)\n" +
        "ou a VERSIONED_NOT_DEPLOYED em scripts/check-edge-functions.mjs (fica só\n" +
        "versionada, sem publicar). Uma função nova precisa de uma escolha explícita.\n"
    );
    failed = true;
  }

  if (deployedWithoutSource.length) {
    console.error("supabase/deployed-functions.txt lista função sem código-fonte:\n");
    for (const name of deployedWithoutSource) console.error(`  ✖ ${name}`);
    console.error("\nO deploy falharia. Remova o nome da lista ou traga o código.\n");
    failed = true;
  }

  if (failed) process.exit(1);

  if (recovered.length) {
    console.log(
      `✔ ${recovered.join(", ")} agora tem código-fonte no repositório — ` +
        "mova esse nome de KNOWN_MISSING para VERSIONED_NOT_DEPLOYED em " +
        "scripts/check-edge-functions.mjs."
    );
  }

  console.log(
    `✔ ${invoked.length} Edge Functions invocadas; ` +
      `${deployed.length} publicadas pelo CI; ` +
      `${VERSIONED_NOT_DEPLOYED.size} versionadas sem publicar; ` +
      `${KNOWN_MISSING.size} mantidas fora do repositório.`
  );
}
