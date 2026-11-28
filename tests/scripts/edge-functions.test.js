import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkEdgeFunctions } from "../../scripts/check-edge-functions.mjs";

/** @type {string} */
let root;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "portal-edge-"));
  mkdirSync(join(root, "supabase", "functions"), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** @param {string} name */
const withSource = (name) => {
  mkdirSync(join(root, "supabase", "functions", name), { recursive: true });
  writeFileSync(join(root, "supabase", "functions", name, "index.ts"), "export default {};");
};

/** @param {string} contents */
const clientFile = (contents) => writeFileSync(join(root, "settings.js"), contents);

/** @param {string[]} names */
const deployList = (names) =>
  writeFileSync(
    join(root, "supabase", "deployed-functions.txt"),
    ["# comentário ignorado", "", ...names].join("\n") + "\n"
  );

describe("checkEdgeFunctions", () => {
  it("passes when every invoked function has source", () => {
    withSource("invite-user");
    clientFile('supabaseClient.functions.invoke("invite-user", { body: {} });');

    const result = checkEdgeFunctions(root);
    expect(result.invoked).toEqual(["invite-user"]);
    expect(result.undeclared).toEqual([]);
  });

  it("finds invocations through both call styles used in this codebase", () => {
    withSource("invite-user");
    withSource("sync-report");
    clientFile(
      'await supabaseClient.functions.invoke("invite-user", {});\n' +
        'await invokeEdgeFunctionDetailed("sync-report", {});\n'
    );

    expect(checkEdgeFunctions(root).invoked).toEqual(["invite-user", "sync-report"]);
  });

  // The whole point: the four Pluggy functions are tolerated, a fifth is not.
  it("tolerates the documented unversioned functions", () => {
    clientFile('await invokeEdgeFunctionDetailed("erp-sync", {});');

    expect(checkEdgeFunctions(root).undeclared).toEqual([]);
  });

  it("fails a new function invoked with no source in the repo", () => {
    clientFile('await supabaseClient.functions.invoke("nova-funcao", {});');

    expect(checkEdgeFunctions(root).undeclared).toEqual(["nova-funcao"]);
  });

  it("reports a tolerated function once its source arrives, so the list can shrink", () => {
    withSource("erp-sync");
    clientFile('await invokeEdgeFunctionDetailed("erp-sync", {});');

    const result = checkEdgeFunctions(root);
    expect(result.recovered).toEqual(["erp-sync"]);
    expect(result.undeclared).toEqual([]);
  });

  it("ignores a function nobody invokes", () => {
    withSource("orfa");
    clientFile("// nada aqui");

    expect(checkEdgeFunctions(root).invoked).toEqual([]);
  });
});

describe("checkEdgeFunctions — inventário de deploy", () => {
  it("aceita uma função que está no repositório e na lista de deploy", () => {
    withSource("invite-user");
    deployList(["invite-user"]);
    clientFile("// nada aqui");

    const result = checkEdgeFunctions(root);
    expect(result.deployed).toEqual(["invite-user"]);
    expect(result.unaccounted).toEqual([]);
    expect(result.deployedWithoutSource).toEqual([]);
  });

  // O guard que torna seguro commitar uma função sem publicá-la: se ninguém
  // decidiu nada sobre ela, o build para e obriga a decisão.
  it("acusa função no repositório que ninguém decidiu publicar ou não", () => {
    withSource("invite-user");
    withSource("pluggy-sync-item");
    deployList(["invite-user"]);
    clientFile("// nada aqui");

    expect(checkEdgeFunctions(root).unaccounted).toEqual(["pluggy-sync-item"]);
  });

  it("ignora _shared, que não é uma Edge Function", () => {
    withSource("invite-user");
    mkdirSync(join(root, "supabase", "functions", "_shared"), { recursive: true });
    deployList(["invite-user"]);
    clientFile("// nada aqui");

    expect(checkEdgeFunctions(root).unaccounted).toEqual([]);
  });

  it("acusa nome na lista de deploy sem código-fonte, que faria o deploy falhar", () => {
    deployList(["funcao-que-nao-existe"]);
    clientFile("// nada aqui");

    expect(checkEdgeFunctions(root).deployedWithoutSource).toEqual(["funcao-que-nao-existe"]);
  });
});
