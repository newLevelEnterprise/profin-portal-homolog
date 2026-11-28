import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function singleLine(text: string, key: string): string {
  const m = text.match(new RegExp(`^${key}:\\s*(.+)$`, "m"));
  return m ? m[1].trim() : "";
}

type KVMap = Record<string, { atual: number; anterior: number }>;

function parseBlock(text: string, blockName: string): KVMap {
  const m = text.match(
    new RegExp(`^${blockName}:\\s*\\n([\\s\\S]*?)(?=\\n[A-ZÇÃÁÉÍÓÚ]+[A-Z_]*:|\\s*$)`, "m")
  );
  if (!m) return {};
  const result: KVMap = {};
  for (const line of m[1].split("\n")) {
    const lm = line.match(/^[-•]\s+(.+?):\s*([\d,.]+)\s*\|\s*([\d,.]+)/);
    if (lm) {
      const parse = (s: string) => parseFloat(s.replace(/\./g, "").replace(",", ".")) || 0;
      result[lm[1].trim()] = { atual: parse(lm[2]), anterior: parse(lm[3]) };
    }
  }
  return result;
}

function parseBullets(text: string, blockName: string): string[] {
  const m = text.match(
    new RegExp(`^${blockName}:\\s*\\n([\\s\\S]*?)(?=\\n[A-ZÇÃÁÉÍÓÚ]+[A-Z_]*:|\\s*$)`, "m")
  );
  if (!m) return [];
  return m[1]
    .split("\n")
    .map((l) => l.replace(/^[-•]\s*/, "").trim())
    .filter(Boolean);
}

function v(obj: KVMap, key: string, period: "atual" | "anterior" = "atual"): number {
  return obj[key]?.[period] ?? 0;
}

function safeDivide(a: number, b: number): number | null {
  return b !== 0 ? a / b : null;
}

function computeIndicadores(balanco: KVMap, dre: KVMap) {
  const atCirc  = v(balanco, "Ativo Circulante");
  const passCirc = v(balanco, "Passivo Circulante");
  const estoques = v(balanco, "Estoques");
  const caixa    = v(balanco, "Caixa e Equivalentes");
  const ativoTotal = v(balanco, "Ativo Total");
  const pl       = v(balanco, "Patrimônio Líquido");
  const passTotal = v(balanco, "Passivo Total");
  const empCP    = v(balanco, "Empréstimos CP");
  const empLP    = v(balanco, "Empréstimos LP");
  const contasRec = v(balanco, "Contas a Receber");
  const fornec   = v(balanco, "Fornecedores");

  const recBruta = v(dre, "Receita Bruta");
  const recLiq   = v(dre, "Receita Líquida");
  const lucroBruto = v(dre, "Lucro Bruto");
  const ebitda   = v(dre, "EBITDA");
  const ebit     = v(dre, "EBIT");
  const lucroLiq = v(dre, "Lucro Líquido");
  const despFin  = Math.abs(v(dre, "Despesas Financeiras"));
  const cmv      = Math.abs(v(dre, "CMV/CPV"));

  const dividaBruta  = empCP + empLP;
  const dividaLiquida = dividaBruta - caixa;

  const ind: Record<string, number | null> = {
    liquidez_corrente:      safeDivide(atCirc, passCirc),
    liquidez_seca:          safeDivide(atCirc - estoques, passCirc),
    liquidez_imediata:      safeDivide(caixa, passCirc),
    capital_giro_liquido:   atCirc - passCirc,
    endividamento_geral:    safeDivide(passTotal, ativoTotal),
    composicao_endividamento: safeDivide(passCirc, passTotal),
    divida_bruta:           dividaBruta,
    divida_liquida:         dividaLiquida,
    divida_liquida_ebitda:  safeDivide(dividaLiquida, ebitda),
    margem_bruta:           safeDivide(lucroBruto, recLiq),
    margem_ebitda:          safeDivide(ebitda, recLiq),
    margem_ebit:            safeDivide(ebit, recLiq),
    margem_liquida:         safeDivide(lucroLiq, recLiq),
    roe:                    safeDivide(lucroLiq, pl),
    roa:                    safeDivide(lucroLiq, ativoTotal),
    cobertura_juros:        safeDivide(ebit, despFin),
    pmr:                    recBruta ? safeDivide(contasRec, recBruta / 365) : null,
    pmp:                    cmv      ? safeDivide(fornec, cmv / 365)         : null,
    pme:                    cmv      ? safeDivide(estoques, cmv / 365)       : null,
  };

  const pmr = ind.pmr ?? 0;
  const pmp = ind.pmp ?? 0;
  const pme = ind.pme ?? 0;
  if (ind.pmr !== null && ind.pmp !== null && ind.pme !== null) {
    ind.ciclo_operacional = pmr + pme;
    ind.ciclo_caixa       = pmr + pme - pmp;
  }

  return ind;
}

// Pulls a JSON value out of an LLM response that's supposed to be "JSON
// only" but often isn't quite: markdown ```json fences, or a stray leading/
// trailing sentence. Tries a plain parse first, then the fenced-block body,
// then the outermost {...}/[...] substring, in that order. Returns null only
// if none of those parse.
function extractJson(text: string): unknown {
  const candidates: string[] = [text.trim()];

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) candidates.push(fenced[1].trim());

  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try next candidate
    }
  }
  return null;
}

function parseBalancoDRE(text: string) {
  const balanco    = parseBlock(text, "BALANCO");
  const dre        = parseBlock(text, "DRE");
  const periodo    = singleLine(text, "PERIODO");
  const periodo_anterior = singleLine(text, "PERIODO_ANTERIOR");
  const moeda      = singleLine(text, "MOEDA") || "BRL";
  const observacoes = parseBullets(text, "OBSERVACOES");
  const limitacoes  = parseBullets(text, "LIMITACOES");
  const assinatura  = singleLine(text, "ASSINATURA");
  const indicadores = computeIndicadores(balanco, dre);

  return { periodo, periodo_anterior, moeda, balanco, dre, indicadores, observacoes, limitacoes, assinatura };
}

// ── System prompts ────────────────────────────────────────────────────────────

const PROMPT_BALANCO_DRE = `Você é um agente especializado em extração de dados de demonstrações financeiras.
Extraia os dados do documento e retorne EXATAMENTE neste formato (valores numéricos sem formatação, ex: 13474704):

PERIODO: [data do balanço atual]
PERIODO_ANTERIOR: [data do balanço anterior]
MOEDA: BRL

BALANCO:
- Ativo Total: valor_atual | valor_anterior
- Ativo Circulante: valor_atual | valor_anterior
- Caixa e Equivalentes: valor_atual | valor_anterior
- Contas a Receber: valor_atual | valor_anterior
- Estoques: valor_atual | valor_anterior
- Ativo Não Circulante: valor_atual | valor_anterior
- Passivo Total: valor_atual | valor_anterior
- Passivo Circulante: valor_atual | valor_anterior
- Fornecedores: valor_atual | valor_anterior
- Empréstimos CP: valor_atual | valor_anterior
- Passivo Não Circulante: valor_atual | valor_anterior
- Empréstimos LP: valor_atual | valor_anterior
- Patrimônio Líquido: valor_atual | valor_anterior

DRE:
- Receita Bruta: valor_atual | valor_anterior
- Deduções: valor_atual | valor_anterior
- Receita Líquida: valor_atual | valor_anterior
- CMV/CPV: valor_atual | valor_anterior
- Lucro Bruto: valor_atual | valor_anterior
- Despesas Operacionais: valor_atual | valor_anterior
- EBITDA: valor_atual | valor_anterior
- Depreciação: valor_atual | valor_anterior
- EBIT: valor_atual | valor_anterior
- Resultado Financeiro: valor_atual | valor_anterior
- Despesas Financeiras: valor_atual | valor_anterior
- EBT: valor_atual | valor_anterior
- IR/CSLL: valor_atual | valor_anterior
- Lucro Líquido: valor_atual | valor_anterior

OBSERVACOES:
- [observação sobre os dados]

LIMITACOES:
- [limitação ou dado não encontrado no documento]

ASSINATURA: Agente Leitor Balanço & DRE

Use 0 para valores não encontrados. Não adicione texto fora deste formato.`;

const PROMPT_GENERICO = `Você é um assistente financeiro especializado. Analise o documento enviado e retorne:

1. **Resumo**: descrição objetiva do que é o documento e seu conteúdo principal
2. **Dados-chave**: os números, datas e informações mais relevantes encontrados
3. **Pontos de atenção**: itens que merecem atenção da gestão financeira
4. **Recomendações**: ações sugeridas com base no conteúdo

Responda em português, de forma clara e profissional.`;

// ── Main handler ──────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  let document_id: string | undefined;
  let _userId: string | undefined;
  let _orgId: string | undefined;
  const _startAt = Date.now();

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) throw new Error("No authorization header");

    const body = await req.json();
    document_id = body.document_id;
    if (!document_id) throw new Error("document_id is required");

    // Verify caller is authenticated and has access to this document
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) throw new Error("Unauthorized");
    _userId = user.id;

    // Fetch document (service role bypasses RLS — we already verified auth above)
    const { data: doc, error: docErr } = await supabase
      .from("documents")
      .select("*")
      .eq("id", document_id)
      .single();
    if (docErr || !doc) throw new Error("Document not found");
    _orgId = doc.org_id;

    // Verify the caller belongs to this document's org (or is a Profix admin) —
    // without this, any authenticated user could trigger analysis on any
    // document_id regardless of which org it belongs to.
    const { data: callerProfile } = await supabase
      .from("profiles")
      .select("org_id, is_profix_admin")
      .eq("id", user.id)
      .single();
    if (!callerProfile || (callerProfile.org_id !== doc.org_id && !callerProfile.is_profix_admin)) {
      throw new Error("Forbidden");
    }

    // Create analysis record (processando)
    const { data: analysis, error: analysisErr } = await supabase
      .from("document_analyses")
      .insert({ document_id: doc.id, org_id: doc.org_id, status: "processando", tipo: doc.type })
      .select()
      .single();
    if (analysisErr) throw new Error("Failed to create analysis: " + analysisErr.message);

    // Load agent config for this document type (falls back to generic if not found)
    const { data: agentCfg } = await supabase
      .from("document_type_agents")
      .select("prompt_system, model, max_tokens, response_format")
      .eq("doc_type", doc.type)
      .maybeSingle();

    const systemPrompt   = agentCfg?.prompt_system  ?? PROMPT_GENERICO;
    const agentModel     = agentCfg?.model           ?? "claude-opus-4-8";
    const agentMaxTokens = agentCfg?.max_tokens      ?? 4096;
    const responseFormat = agentCfg?.response_format ?? "structured_text";

    // isFinancial = uses the structured_text Balanço/DRE parser
    const isFinancial = responseFormat === "structured_text" &&
      (doc.type === "Balanço" || doc.type === "Balancete" || doc.type === "DRE");

    const userContent: unknown[] = [];

    if (doc.file_path) {
      const { data: fileBlob, error: fileErr } = await supabase.storage
        .from("documents")
        .download(doc.file_path);
      if (fileErr) throw new Error("Failed to download file: " + fileErr.message);

      const bytes = new Uint8Array(await fileBlob.arrayBuffer());
      const base64 = uint8ToBase64(bytes);
      const mediaType = doc.file_type || "application/pdf";

      userContent.push({
        type: "document",
        source: { type: "base64", media_type: mediaType, data: base64 },
      });
    }

    // The period the user declared when uploading is authoritative — it's the
    // only reliable signal of how many months the document actually covers.
    // Without it the model infers a period from the PDF and always assumes a
    // single month, silently mis-attributing a multi-month balancete.
    const periodoContexto = doc.periodo_inicio
      ? (doc.periodo_fim && doc.periodo_fim !== doc.periodo_inicio
          ? `\n\nPERÍODO DECLARADO PELO USUÁRIO: ${doc.periodo_inicio} até ${doc.periodo_fim}. ` +
            `ATENÇÃO: este documento cobre MAIS DE UM MÊS. Os valores de movimento representam o ` +
            `ACUMULADO de todo esse intervalo, não de um único mês. Use exatamente esse intervalo ` +
            `como período, não tente inferir outro a partir do documento.`
          : `\n\nPERÍODO DECLARADO PELO USUÁRIO: ${doc.periodo_inicio} (mês único). ` +
            `Use exatamente esse período, não tente inferir outro a partir do documento.`)
      : "";

    userContent.push({
      type: "text",
      text: (doc.file_path
        ? `Analise este documento. Contexto adicional: ${doc.description || doc.name}`
        : `Analise com base nesta descrição: "${doc.description}". Tipo: ${doc.type}. Nome: ${doc.name}.`)
        + periodoContexto,
    });

    // Call Anthropic Messages API
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY not configured");

    const claudeRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: agentModel,
        max_tokens: agentMaxTokens,
        system: systemPrompt,
        messages: [{ role: "user", content: userContent }],
      }),
    });

    if (!claudeRes.ok) {
      const errText = await claudeRes.text();
      throw new Error(`Claude API error ${claudeRes.status}: ${errText}`);
    }

    const claudeJson = await claudeRes.json();
    const rawText: string = claudeJson.content?.[0]?.text ?? "";
    const claudeSessionId: string = claudeJson.id ?? "";

    if (claudeJson.stop_reason === "max_tokens") {
      // The response got cut off mid-generation — for JSON-format agents this
      // almost always means truncated, unparseable JSON (a large balancete
      // with many contas can outgrow max_tokens). extractJson() below can't
      // rescue a genuinely truncated response, so at least make that
      // diagnosable instead of it looking identical to a markdown-fence miss.
      console.warn(`analyze-document: response truncated at max_tokens for document ${document_id} (doc_type=${doc.type}, max_tokens=${agentMaxTokens})`);
    }

    // Parse structured data
    let parsed: Record<string, unknown> = {};
    if (isFinancial) {
      parsed = parseBalancoDRE(rawText);
    } else if (responseFormat === "json") {
      // JSON-format agents (e.g. Balancete): store parsed JSON in raw_json field.
      // Claude reliably wraps JSON in ```json fences (or adds a stray sentence
      // before/after it) even when the prompt says "JSON only" — a bare
      // JSON.parse(rawText) fails on that and silently degrades the UI to a
      // raw-text dump, so extract the actual JSON body before parsing.
      const jsonData = extractJson(rawText);
      if (jsonData !== null) {
        parsed = { raw_json: jsonData };
      } else {
        parsed = { raw_json: null };
        console.warn("Failed to parse JSON response from agent:", rawText.slice(0, 500));
      }
    }

    // Persist analysis
    await supabase
      .from("document_analyses")
      .update({
        ...parsed,
        raw_text: rawText,
        claude_session_id: claudeSessionId,
        status: "concluido",
        updated_at: new Date().toISOString(),
      })
      .eq("id", analysis.id);

    await supabase
      .from("documents")
      .update({ status: "concluido" })
      .eq("id", document_id);

    if (doc.type === "Balancete" && parsed.raw_json) {
      // Chain straight into classify-document instead of relying on
      // documents.js's client-side polling to *observe* the processando ->
      // concluido transition and fire it from there — that silently misses
      // classification whenever the tab isn't actively watching (closed,
      // refreshed, backgrounded, or several reanalyses queued back to
      // back). Forward the same caller JWT classify-document expects for
      // its own org-membership check; fire-and-forget so this request
      // isn't held up waiting on it.
      fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/classify-document`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: authHeader },
        body: JSON.stringify({ document_id }),
      }).catch((e) => console.warn("Failed to auto-trigger classify-document:", e));
    }

    const tokensUsed = (claudeJson.usage?.input_tokens ?? 0) + (claudeJson.usage?.output_tokens ?? 0);
    await supabase.from("logs").insert({
      org_id: _orgId, action: "analyze-document", user_id: _userId,
      status: "success", duration_ms: Date.now() - _startAt,
      tokens_used: tokensUsed, metadata: { document_id, doc_type: doc.type },
    }).then(({ error }) => { if (error) console.error("logs insert failed:", error); });

    return new Response(
      JSON.stringify({ ok: true, analysis_id: analysis.id }),
      { headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("analyze-document error:", message);

    const isAuthError = message === "Unauthorized" || message === "Forbidden";

    if (document_id && !isAuthError) {
      await supabase.from("documents").update({ status: "erro" }).eq("id", document_id);
      await supabase
        .from("document_analyses")
        .update({ status: "erro", error_message: message, updated_at: new Date().toISOString() })
        .eq("document_id", document_id)
        .eq("status", "processando");
    }

    await supabase.from("logs").insert({
      org_id: _orgId ?? null, action: "analyze-document", user_id: _userId ?? null,
      status: "error", duration_ms: Date.now() - _startAt, error_text: message,
      metadata: { document_id },
    }).then(({ error }) => { if (error) console.error("logs insert failed:", error); });

    return new Response(
      JSON.stringify({ error: message }),
      { status: isAuthError ? 403 : 500, headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  }
});
