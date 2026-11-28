import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { computeSynthetic, computeDFCAnalytic, loadOrSeedSchemaNodes } from "../_shared/financial-schema.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const CLAUDE_MODEL = "claude-sonnet-5";

function parsePeriod(p: string): number {
  const [mm, yyyy] = (p || "").split("/");
  if (!mm || !yyyy) return 0;
  return parseInt(yyyy, 10) * 12 + parseInt(mm, 10);
}

function getRemainingPeriodsOfYear(lastPeriod: string): string[] {
  const [mStr, yStr] = lastPeriod.split("/");
  let m = parseInt(mStr, 10);
  let y = parseInt(yStr, 10);
  const endYear = new Date().getFullYear();
  const result: string[] = [];
  m++;
  if (m > 12) { m = 1; y++; }
  while (y < endYear || (y === endYear && m <= 12)) {
    result.push(`${String(m).padStart(2, "0")}/${y}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return result;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabaseAdmin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );
  const _startAt = Date.now();
  let _userId: string | undefined;
  let _orgId: string | undefined;

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });
    }
    _userId = user.id;

    const { orgId, growthRate = 5 } = await req.json();
    _orgId = orgId;
    if (!orgId) return new Response(JSON.stringify({ error: "orgId required" }), { status: 400, headers: corsHeaders });

    const { data: profile } = await supabase
      .from("profiles")
      .select("org_id")
      .eq("id", user.id)
      .eq("org_id", orgId)
      .single();
    if (!profile) return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: corsHeaders });

    // ── Load or seed schema nodes ────────────────────────────────────────────
    const schemaNodes = await loadOrSeedSchemaNodes(supabaseAdmin, orgId);
    if (!schemaNodes || schemaNodes.length === 0) {
      return new Response(JSON.stringify({ error: "Nenhuma estrutura de resultados configurada." }), { status: 422, headers: corsHeaders });
    }

    // ── Load classified real periods (mês a mês) ─────────────────────────────
    const { data: classRows, error: classErr } = await supabaseAdmin
      .from("document_classifications")
      .select("classified_values, documents(periodo_inicio, periodo_fim)")
      .eq("org_id", orgId)
      .eq("status", "concluido");

    if (classErr || !classRows || classRows.length === 0) {
      return new Response(
        JSON.stringify({ error: "Nenhum balancete classificado disponível. Rode a classificação IA em Documentos primeiro." }),
        { status: 422, headers: corsHeaders }
      );
    }

    // A balancete may legitimately cover a RANGE (periodo_inicio..periodo_fim),
    // in which case its values are the accumulated movement for the whole
    // interval — not one month. `months` lets the prompt below state that
    // explicitly and give a monthly-average equivalent, instead of silently
    // presenting a quarter's figures as if they were a single month.
    const realPeriods = classRows
      .map((r: any) => {
        const periodo = r.documents?.periodo_inicio;
        const periodoFim = r.documents?.periodo_fim || periodo;
        const months = periodo && periodoFim
          ? Math.max(1, parsePeriod(periodoFim) - parsePeriod(periodo) + 1)
          : 1;
        return { periodo, periodoFim, months, cv: r.classified_values };
      })
      .filter((r: any) => r.periodo && r.cv)
      .sort((a: any, b: any) => parsePeriod(a.periodo) - parsePeriod(b.periodo));

    if (realPeriods.length === 0) {
      return new Response(
        JSON.stringify({ error: "Nenhum balancete classificado com período válido." }),
        { status: 422, headers: corsHeaders }
      );
    }

    // Project from the last month actually COVERED by real data, not from the
    // last document's start month — a balancete covering Jan..Mar would
    // otherwise make the projection start at Feb and overwrite two months of
    // real history with forecast. Max over every end date, since documents
    // aren't guaranteed to be non-overlapping or sorted by end.
    const lastPeriod = realPeriods.reduce(
      (latest: string, rp: any) => (parsePeriod(rp.periodoFim) > parsePeriod(latest) ? rp.periodoFim : latest),
      realPeriods[0].periodoFim
    );
    const nextPeriods = getRemainingPeriodsOfYear(lastPeriod);

    if (nextPeriods.length === 0) {
      return new Response(
        JSON.stringify({ error: "Todos os meses do ano já possuem balancete. Nada a projetar." }),
        { status: 422, headers: corsHeaders }
      );
    }

    const dreAnalytic = schemaNodes.filter((n: any) => n.statement === "dre" && n.node_type === "analytic");
    const balAnalytic = schemaNodes.filter((n: any) => n.statement === "balanco" && n.node_type === "analytic");

    // ── Build historical trend (mês a mês) for Claude ────────────────────────
    const historyText = realPeriods.map((rp: any) => {
      // For a multi-month block the DRE figures are cumulative, so also give
      // the monthly average — that's the comparable basis for a month-over-
      // month growth trend. Balance-sheet figures are point-in-time positions
      // and must NOT be averaged.
      const avg = (v: unknown) =>
        typeof v === "number" && rp.months > 1 ? ` (média mensal ${(v / rp.months).toFixed(2)})` : "";
      const dreVals = dreAnalytic
        .map((n: any) => {
          const v = rp.cv?.dre?.[n.name];
          return `${n.name}: ${v ?? "N/D"}${avg(v)}`;
        })
        .join(", ");
      const balVals = balAnalytic.map((n: any) => `${n.name}: ${rp.cv?.balanco?.[n.name] ?? "N/D"}`).join(", ");
      const label = rp.months > 1
        ? `${rp.periodo}..${rp.periodoFim} (ACUMULADO de ${rp.months} meses)`
        : rp.periodo;
      return `${label} — DRE: {${dreVals}} | Balanço: {${balVals}}`;
    }).join("\n");

    const hasMultiMonth = realPeriods.some((rp: any) => rp.months > 1);
    const multiMonthNote = hasMultiMonth
      ? `\n\nATENÇÃO: alguns períodos do histórico são BLOCOS ACUMULADOS de vários meses (marcados como "ACUMULADO de N meses"). ` +
        `Para esses, os valores de DRE somam o intervalo inteiro — use a "média mensal" indicada como base mensal comparável ao derivar a tendência. ` +
        `Os valores de Balanço são posições em data e NÃO devem ser divididos. As projeções que você retornar devem ser sempre MENSAIS.`
      : "";

    const dreNodesList = dreAnalytic.map((n: any) => `  • "${n.name}"${n.description ? ": " + n.description : ""}`).join("\n");
    const balNodesList = balAnalytic.map((n: any) => `  • "${n.name}"${n.description ? ": " + n.description : ""}`).join("\n");

    const prompt = `Você é um CFO experiente projetando os resultados financeiros futuros de uma empresa com base no histórico real abaixo.

HISTÓRICO REAL (já classificado):
${historyText}${multiMonthNote}

PREMISSA DE CRESCIMENTO: ${growthRate}% de crescimento MENSAL COMPOSTO na receita, a partir do último mês real (${lastPeriod}). Custos e despesas devem acompanhar proporcionalmente, com variações realistas mês a mês — reflita sazonalidade e tendências visíveis no histórico quando existirem.

PERÍODOS A PROJETAR (nesta ordem, um após o outro): ${nextPeriods.join(", ")}

REGRA CRÍTICA: cada período deve ter valores DIFERENTES dos demais, aplicando o crescimento composto mês a mês (o mês N+1 cresce em cima do mês N projetado, não do último mês real repetidamente). NUNCA repita os mesmos números em dois meses.

Projete usando exatamente estas subcontas (não invente outras):

DRE (contas analíticas — informe o MOVIMENTO do mês):
${dreNodesList}

BALANÇO (contas analíticas — informe o SALDO/posição ao final do mês, não o movimento):
${balNodesList}`;

    const projTool = {
      name: "save_financial_projections",
      description: "Salva as projeções financeiras mês a mês nas subcontas configuradas do sistema.",
      input_schema: {
        type: "object",
        properties: {
          projecoes: {
            type: "array",
            description: "Uma entrada por período projetado, na ordem solicitada",
            items: {
              type: "object",
              required: ["periodo", "dre_values", "balanco_values"],
              properties: {
                periodo: { type: "string", description: "MM/YYYY" },
                dre_values: {
                  type: "object",
                  description: "Movimento mensal de cada subconta analítica de DRE",
                  additionalProperties: { type: ["number", "null"] },
                },
                balanco_values: {
                  type: "object",
                  description: "Saldo (posição) ao final do mês de cada subconta analítica de Balanço",
                  additionalProperties: { type: ["number", "null"] },
                },
              },
            },
          },
        },
        required: ["projecoes"],
      },
    };

    const claudeRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        max_tokens: 8192,
        tools: [projTool],
        tool_choice: { type: "tool", name: "save_financial_projections" },
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!claudeRes.ok) {
      const err = await claudeRes.text();
      return new Response(JSON.stringify({ error: "Claude error: " + err }), { status: 502, headers: corsHeaders });
    }

    const claudeData = await claudeRes.json();
    const toolBlock = claudeData.content?.find((b: any) => b.type === "tool_use" && b.name === "save_financial_projections");
    if (!toolBlock) {
      return new Response(
        JSON.stringify({ error: "A IA não retornou a estrutura esperada de projeção." }),
        { status: 502, headers: corsHeaders }
      );
    }
    const parsed = toolBlock.input;
    const projecoes: any[] = parsed.projecoes ?? [];
    const byPeriod = Object.fromEntries(projecoes.map((p: any) => [p.periodo, p]));

    const dreNodes = schemaNodes.filter((n: any) => n.statement === "dre");
    const balNodes = schemaNodes.filter((n: any) => n.statement === "balanco");
    const dfcNodes = schemaNodes.filter((n: any) => n.statement === "dfc");

    let prevBAL: Record<string, number | null> = realPeriods[realPeriods.length - 1].cv?.balanco || {};
    const upserts: any[] = [];

    for (const periodo of nextPeriods) {
      const p = byPeriod[periodo];
      if (!p) continue;

      const allDRE: Record<string, number | null> = { ...(p.dre_values || {}) };
      computeSynthetic(dreNodes, allDRE);

      const allBAL: Record<string, number | null> = { ...(p.balanco_values || {}) };
      computeSynthetic(balNodes, allBAL);

      const dfcAnalytic = computeDFCAnalytic(allDRE, allBAL, prevBAL);
      const dfcMerged: Record<string, number | null> = { ...allDRE, ...allBAL, ...dfcAnalytic };
      computeSynthetic(dfcNodes, dfcMerged);
      const allDFC: Record<string, number | null> = {};
      for (const n of dfcNodes) allDFC[n.name] = dfcMerged[n.name] ?? null;

      upserts.push({
        org_id: orgId,
        periodo,
        source: `Projeção IA — crescimento ${growthRate}%/mês`,
        dre: allDRE,
        balanco: allBAL,
        dfc: allDFC,
        raw_json: parsed,
      });

      prevBAL = allBAL;
    }

    if (upserts.length === 0) {
      return new Response(
        JSON.stringify({ error: "A IA não retornou projeções para os períodos solicitados." }),
        { status: 502, headers: corsHeaders }
      );
    }

    const { error: upsertError } = await supabaseAdmin
      .from("financial_projections")
      .upsert(upserts, { onConflict: "org_id,periodo" });
    if (upsertError) {
      return new Response(
        JSON.stringify({ error: "Erro ao salvar projeção: " + upsertError.message }),
        { status: 500, headers: corsHeaders }
      );
    }

    const tokensUsed = (claudeData.usage?.input_tokens ?? 0) + (claudeData.usage?.output_tokens ?? 0);
    await supabaseAdmin.from("logs").insert({
      org_id: orgId, action: "project-financial", user_id: _userId,
      status: "success", duration_ms: Date.now() - _startAt,
      tokens_used: tokensUsed, metadata: { periods: nextPeriods, growthRate },
    }).then(({ error }) => { if (error) console.error("logs insert failed:", error); });

    return new Response(
      JSON.stringify({ ok: true, periods: nextPeriods }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch (err: any) {
    await supabaseAdmin.from("logs").insert({
      org_id: _orgId ?? null, action: "project-financial", user_id: _userId ?? null,
      status: "error", duration_ms: Date.now() - _startAt, error_text: err.message,
    }).then(({ error }) => { if (error) console.error("logs insert failed:", error); });
    return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: corsHeaders });
  }
});
