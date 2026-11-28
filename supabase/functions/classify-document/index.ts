import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { computeSynthetic, computeDFCAnalytic, loadOrSeedSchemaNodes } from "../_shared/financial-schema.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MODEL = "claude-sonnet-5";

// classify-document has saldo_final/saldo_anterior for each Balanço account
// from the SAME document — convert to the two flat maps computeDFCAnalytic
// expects (current position vs. prior position).
function computeDFC(
  dreValues: Record<string, number | null>,
  balValues: Record<string, { saldo_final: number | null; saldo_anterior: number | null }>
): Record<string, number | null> {
  const currBAL: Record<string, number | null> = {};
  const prevBAL: Record<string, number | null> = {};
  for (const [name, v] of Object.entries(balValues)) {
    currBAL[name] = v?.saldo_final ?? null;
    prevBAL[name] = v?.saldo_anterior ?? null;
  }
  return computeDFCAnalytic(dreValues, currBAL, prevBAL);
}

// ── Main handler ──────────────────────────────────────────────────────────────
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const startedAt = Date.now();
  let orgId: string | null = null;
  let documentId: string | null = null;

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("Unauthorized");

    const { data: { user }, error: authErr } = await supabase.auth.getUser(
      authHeader.replace("Bearer ", "")
    );
    if (authErr || !user) throw new Error("Unauthorized");

    const body = await req.json();
    documentId = body.document_id;
    if (!documentId) throw new Error("document_id is required");

    // Load document + analysis
    const { data: doc, error: docErr } = await supabase
      .from("documents")
      .select("id, org_id, type, name, status, periodo_inicio, periodo_fim")
      .eq("id", documentId)
      .single();
    if (docErr || !doc) throw new Error("Document not found");
    orgId = doc.org_id;

    // Verify the caller belongs to this document's org (or is a Profix admin) —
    // without this, any authenticated user could trigger classification on any
    // document_id regardless of which org it belongs to.
    const { data: callerProfile } = await supabase
      .from("profiles")
      .select("org_id, is_profix_admin")
      .eq("id", user.id)
      .single();
    if (!callerProfile || (callerProfile.org_id !== doc.org_id && !callerProfile.is_profix_admin)) {
      throw new Error("Forbidden");
    }

    const { data: analysis, error: anaErr } = await supabase
      .from("document_analyses")
      .select("id, raw_json")
      .eq("document_id", documentId)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    if (anaErr || !analysis?.raw_json?.contas) {
      throw new Error("No extracted data found. Run extraction first.");
    }

    const contas: Array<{
      codigo?: string;
      descricao: string;
      nivel: number;
      tipo: string;
      saldo_anterior: number | null;
      saldo_final: number | null;
      debitos?: number | null;
      creditos?: number | null;
    }> = analysis.raw_json.contas;

    // ── Mark classification as in-progress ───────────────────────────────────
    await supabase.from("document_classifications").upsert({
      document_id: documentId,
      org_id: orgId,
      status: "processando",
      updated_at: new Date().toISOString(),
    }, { onConflict: "document_id" });

    // ── Load or seed schema nodes ─────────────────────────────────────────────
    const schemaNodes = await loadOrSeedSchemaNodes(supabase, orgId);
    if (!schemaNodes || schemaNodes.length === 0) throw new Error("No schema nodes available");

    // ── Build Claude classification prompt ────────────────────────────────────
    const dreAnalytic  = schemaNodes.filter((n: { statement: string; node_type: string }) => n.statement === "dre"     && n.node_type === "analytic");
    const balAnalytic  = schemaNodes.filter((n: { statement: string; node_type: string }) => n.statement === "balanco" && n.node_type === "analytic");

    const balanceteList = contas.map((c) => {
      const mv = (c.saldo_final ?? 0) - (c.saldo_anterior ?? 0);
      return `- [${c.tipo}] Nível ${c.nivel} | ${c.codigo || "—"} | ${c.descricao} | Ant: ${c.saldo_anterior ?? 0} | Final: ${c.saldo_final ?? 0} | Movimento: ${mv}`;
    }).join("\n");

    const dreNodesList = dreAnalytic.map((n: { name: string; description?: string; examples?: string }) =>
      `  • "${n.name}": ${n.description || ""}${n.examples ? ` (ex: ${n.examples})` : ""}`
    ).join("\n");

    const balNodesList = balAnalytic.map((n: { name: string; description?: string }) =>
      `  • "${n.name}": ${n.description || ""}`
    ).join("\n");

    const systemPrompt = `Você é um contador especializado em análise de balancetes brasileiros (planos de contas NBC TG).
Sua tarefa é classificar as contas de um balancete nas subcontas configuradas do sistema.

REGRAS:
- Para DRE: use o MOVIMENTO do período coberto pelo balancete (saldo_final - saldo_anterior), que pode abranger um ou mais meses conforme informado. Contas de resultado S (sintético) podem ser usadas se agrupar corretamente.
- Para Balanço: use o saldo_final como posição patrimonial. Retorne também o saldo_anterior para cálculo do DFC.
- Agrupe várias contas quando necessário (soma os valores).
- Valores podem ser positivos ou negativos conforme a natureza da conta.
- Custos e despesas são normalmente positivos em valor absoluto (representam saídas).
- Se não houver conta correspondente, retorne null para aquele nó.
- Leia todos os níveis do balancete, priorizando contas sintéticas (S) de nível mais alto.`;

    // Same reasoning as analyze-document: the user-declared period is the only
    // reliable statement of how many months this balancete covers. The prompt
    // used to say "movimento mensal" unconditionally, which is wrong whenever
    // the upload spans a range.
    const isRange = doc.periodo_fim && doc.periodo_fim !== doc.periodo_inicio;
    const periodoLabel = doc.periodo_inicio
      ? (isRange ? `${doc.periodo_inicio} até ${doc.periodo_fim}` : doc.periodo_inicio)
      : null;
    const periodoBloco = periodoLabel
      ? `\nPERÍODO DO BALANCETE: ${periodoLabel}${isRange
          ? " — ATENÇÃO: cobre MAIS DE UM MÊS, portanto o movimento apurado é o ACUMULADO de todo o intervalo, não de um único mês."
          : " (mês único)."}\n`
      : "";

    const userPrompt = `BALANCETE:
${balanceteList}
${periodoBloco}
SUBCONTAS DRE (retorne o movimento ${isRange ? "acumulado do período" : "do período"} de cada uma):
${dreNodesList}

SUBCONTAS BALANÇO (retorne saldo_final e saldo_anterior de cada uma):
${balNodesList}

Classifique as contas do balancete nas subcontas acima.`;

    // ── Call Claude ───────────────────────────────────────────────────────────
    const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY")!;

    const classifyTool = {
      name: "classify_financial_data",
      description: "Classifica as contas do balancete nas subcontas do sistema financeiro",
      input_schema: {
        type: "object",
        properties: {
          dre_values: {
            type: "object",
            description: "Valores DRE analíticos: chave = nome da subconta, valor = movimento do período coberto pelo balancete (número ou null)",
            additionalProperties: { type: ["number", "null"] },
          },
          balanco_values: {
            type: "object",
            description: "Valores de Balanço analíticos: chave = nome da subconta",
            additionalProperties: {
              type: "object",
              properties: {
                saldo_final:    { type: ["number", "null"] },
                saldo_anterior: { type: ["number", "null"] },
              },
            },
          },
        },
        required: ["dre_values", "balanco_values"],
      },
    };

    const claudeRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": anthropicKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 4096,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
        tools: [classifyTool],
        tool_choice: { type: "tool", name: "classify_financial_data" },
      }),
    });

    if (!claudeRes.ok) {
      const errText = await claudeRes.text();
      throw new Error(`Claude API error ${claudeRes.status}: ${errText}`);
    }

    const claudeData = await claudeRes.json();
    const toolUse = claudeData.content?.find((c: { type: string }) => c.type === "tool_use");
    if (!toolUse) throw new Error("Claude did not return classification");

    const { dre_values, balanco_values } = toolUse.input as {
      dre_values: Record<string, number | null>;
      balanco_values: Record<string, { saldo_final: number | null; saldo_anterior: number | null }>;
    };

    const tokensUsed = (claudeData.usage?.input_tokens ?? 0) + (claudeData.usage?.output_tokens ?? 0);

    // ── Build classified_values ───────────────────────────────────────────────
    // Start with AI-classified analytic DRE values
    const allDRE: Record<string, number | null> = { ...dre_values };

    // Compute DRE synthetic nodes
    const dreNodes = schemaNodes.filter((n: { statement: string }) => n.statement === "dre");
    computeSynthetic(dreNodes, allDRE);

    // Extract Balanço final balances + keep anterior for DFC
    const allBAL: Record<string, number | null> = {};
    for (const [name, vals] of Object.entries(balanco_values)) {
      allBAL[name] = vals?.saldo_final ?? null;
    }

    // Compute Balanço synthetic nodes
    const balNodes = schemaNodes.filter((n: { statement: string }) => n.statement === "balanco");
    computeSynthetic(balNodes, allBAL);

    // Compute DFC analytic from balance sheet deltas
    const dfcAnalytic = computeDFC(allDRE, balanco_values);

    // Build DFC values: start with computed analytic, then run synthetic formulas
    // The DFC synthetic formulas may reference "[Lucro Líquido]" from DRE
    const allDFC: Record<string, number | null> = { ...dfcAnalytic };
    const mergedForFormula: Record<string, number | null> = { ...allDRE, ...allBAL, ...allDFC };
    const dfcNodes = schemaNodes.filter((n: { statement: string }) => n.statement === "dfc");
    // Compute DFC synthetics using the merged pool
    const dfcSynthValues: Record<string, number | null> = { ...mergedForFormula };
    computeSynthetic(dfcNodes, dfcSynthValues);
    // Extract back only DFC synthetic values
    for (const n of dfcNodes.filter((n: { node_type: string }) => n.node_type === "synthetic")) {
      allDFC[n.name] = dfcSynthValues[n.name] ?? null;
    }

    const classified_values = {
      dre: allDRE,
      balanco: allBAL,
      balanco_anterior: Object.fromEntries(
        Object.entries(balanco_values).map(([k, v]) => [k, v?.saldo_anterior ?? null])
      ),
      dfc: allDFC,
    };

    // ── Upsert classification ─────────────────────────────────────────────────
    const { error: upsertErr } = await supabase
      .from("document_classifications")
      .upsert({
        document_id: documentId,
        org_id: orgId,
        classified_values,
        status: "concluido",
        error_message: null,
        updated_at: new Date().toISOString(),
      }, { onConflict: "document_id" });

    if (upsertErr) throw new Error("Failed to save classification: " + upsertErr.message);

    // ── Log ───────────────────────────────────────────────────────────────────
    await supabase.from("logs").insert({
      org_id: orgId,
      action: "classify_document",
      user_id: user.id,
      status: "success",
      duration_ms: Date.now() - startedAt,
      tokens_used: tokensUsed,
      metadata: { document_id: documentId, document_name: doc.name },
    }).then(undefined, (e: Error) => console.warn("log insert failed:", e));

    return new Response(JSON.stringify({ ok: true, document_id: documentId }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("classify-document error:", msg);

    const isAuthError = msg === "Unauthorized" || msg === "Forbidden";

    if (orgId && documentId) {
      const supabase = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
      );

      if (!isAuthError) {
        await supabase.from("document_classifications").upsert({
          document_id: documentId,
          org_id: orgId,
          status: "erro",
          error_message: msg,
          updated_at: new Date().toISOString(),
        }, { onConflict: "document_id" }).then(undefined, () => {});
      }

      await supabase.from("logs").insert({
        org_id: orgId,
        action: "classify_document",
        status: "error",
        duration_ms: Date.now() - startedAt,
        error_text: msg,
        metadata: { document_id: documentId },
      }).then(({ error }: { error: unknown }) => { if (error) console.error("logs insert failed:", error); });
    }

    return new Response(JSON.stringify({ error: msg }), {
      status: isAuthError ? 403 : 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
