import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** @param {string} path */
function source(path) {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

describe("isolamento da homologação", () => {
  it("o frontend não aponta para o projeto de produção", () => {
    const client = source("../supabase-client.js");
    expect(client).not.toMatch(/SUPABASE_URL = "https:\/\/xsdsfgvwwotxwibrsmnt/);
    expect(client).toContain("AMBIENTE DE HOMOLOGAÇÃO");
    expect(client).toContain("xsdsfgvwwotxwibrsmnt");
  });

  it("o deploy recusa o identificador de produção", () => {
    const workflow = source("../.github/workflows/deploy-supabase.yml");
    const guard = source("../scripts/assert-homolog-target.mjs");
    expect(workflow).toContain("HOMOLOG_SUPABASE_PROJECT_REF");
    expect(workflow).not.toContain("secrets.SUPABASE_PROJECT_REF");
    expect(guard).toContain("xsdsfgvwwotxwibrsmnt");
  });

  it("a configuração local não está vinculada à produção", () => {
    const config = source("../supabase/config.toml");
    expect(config).not.toContain('project_id = "xsdsfgvwwotxwibrsmnt"');
    expect(config).toContain("https://homolog.profinlab.com.br/");
    expect(config).toContain("enabled = false");
  });
});
