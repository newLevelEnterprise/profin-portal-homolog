import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** @param {string} path */
function source(path) {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

const classifier = source("../../supabase/functions/classify-transactions/index.ts");
const clustering = source("../../supabase/functions/_shared/nature-clustering.ts");
const cashflow = source("../../supabase/functions/_shared/cashflow-classification.ts");
const manual = source("../../supabase/functions/correct-transaction-classification/index.ts");
const balancete = source("../../supabase/functions/analyze-document/index.ts");
const balanceteClassify = source("../../supabase/functions/classify-document/index.ts");

describe("classificação bancária sem IA", () => {
  it("não chama a Anthropic nem monta prompt de transação", () => {
    expect(classifier).not.toContain("api.anthropic.com");
    expect(classifier).not.toContain("ANTHROPIC_API_KEY");
    expect(classifier).not.toContain("classifyInChunks");
    expect(classifier).not.toContain("claude-sonnet");
    expect(clustering).not.toContain("formatCounterpartyForPrompt");
    expect(clustering).not.toContain("loadOrSeedNatureCategories");
  });

  it("mantém manual, DE/PARA, ERP e pendente", () => {
    expect(classifier).toContain("decideCluster");
    expect(classifier).toContain("shouldConsultErp");
    expect(classifier).toContain("apply_erp_matches");
    expect(classifier).toContain('cluster_source: "rule"');
    expect(classifier).toContain('.is("cluster_source", null)');
    expect(classifier).not.toContain('nature_source: "ai"');
  });

  it("não reescreve natureza ou tipo de caixa já gravados", () => {
    expect(classifier).toContain("tx.nature_source == null && tx.ai_cashflow_type == null");
  });

  it("a classificação manual continua atualizando o DE/PARA", () => {
    expect(manual).toContain("planManualClusterRule");
    expect(manual).toContain('patch.cluster_source = "manual"');
  });

  it("o fluxo de caixa conserva o critério que lê o histórico", () => {
    expect(cashflow).toContain("transaction.ai_cashflow_type");
    expect(cashflow).toContain("ofClassifyTransactionByKeywords");
  });

  it("a IA do balancete permanece", () => {
    expect(balancete).toContain("api.anthropic.com");
    expect(balancete).toContain("ANTHROPIC_API_KEY");
    expect(balanceteClassify).toContain("api.anthropic.com");
    expect(balanceteClassify).toContain("ANTHROPIC_API_KEY");
  });
});
