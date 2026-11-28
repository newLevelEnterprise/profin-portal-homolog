import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** @param {string} path */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const client = read("../supabase-client.js");
const workflow = read("../.github/workflows/deploy-supabase.yml");
const guard = read("./assert-homolog-target.mjs");
const config = read("../supabase/config.toml");

const checks = [
  [!/SUPABASE_URL = "https:\/\/xsdsfgvwwotxwibrsmnt/.test(client), "url de producao no client"],
  [client.includes("AMBIENTE DE HOMOLOGAÇÃO"), "faixa"],
  [client.includes("xsdsfgvwwotxwibrsmnt"), "bloqueio do ref"],
  [workflow.includes("HOMOLOG_SUPABASE_PROJECT_REF"), "secret de homologacao"],
  [!workflow.includes("secrets.SUPABASE_PROJECT_REF"), "secret de producao"],
  [guard.includes("xsdsfgvwwotxwibrsmnt"), "guard do ref"],
  [!config.includes('project_id = "xsdsfgvwwotxwibrsmnt"'), "project_id"],
  [config.includes("https://homolog.profinlab.com.br/"), "site_url"],
  [config.includes("enabled = false"), "smtp desligado"],
];

let failed = 0;
for (const [ok, name] of checks) {
  console.log(`${ok ? "ok" : "FALHOU"} ${name}`);
  if (!ok) failed += 1;
}

const assertScript = fileURLToPath(new URL("./assert-homolog-target.mjs", import.meta.url));
const prod = spawnSync(process.execPath, [assertScript, "xsdsfgvwwotxwibrsmnt"], { encoding: "utf8" });
const good = spawnSync(process.execPath, [assertScript, "abcdefghijabcdefghij"], { encoding: "utf8" });
console.log(`${prod.status === 1 ? "ok" : "FALHOU"} recusa producao`);
console.log(`${good.status === 0 ? "ok" : "FALHOU"} aceita outro ref`);
if (prod.status !== 1 || good.status !== 0) failed += 1;
if (failed) process.exit(1);
