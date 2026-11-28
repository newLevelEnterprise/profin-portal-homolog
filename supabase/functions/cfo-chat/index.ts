import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// ── Formatting helpers ────────────────────────────────────────────────────────

function fmtBRL(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "N/D";
  return "R$ " + Math.round(n).toLocaleString("pt-BR");
}

function fmtPct(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "N/D";
  return (n * 100).toFixed(1) + "%";
}

function fmtX(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "N/D";
  return n.toFixed(2) + "x";
}

function fmtDias(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "N/D";
  return Math.round(n) + " dias";
}

// ── Build system prompt with org financial context ────────────────────────────

type AgentConfig = {
  agent_name?: string | null;
  tone?: string | null;
  language?: string | null;
  auto_insights?: boolean | null;
  proactive_alerts?: boolean | null;
};

function buildSystemPrompt(
  org: Record<string, string>,
  analyses: Record<string, unknown>[],
  cfg: AgentConfig
): string {
  const orgName   = (org?.name as string) || "a organização";
  const agentName = cfg.agent_name || "CFO Copiloto";
  const tone      = cfg.tone || "Direto e executivo";
  const language  = cfg.language || "Português (Brasil)";

  let prompt = `Você é o **${agentName}** da empresa **${orgName}** — um assistente financeiro especializado com acesso exclusivo aos dados desta organização.

Tom de voz configurado: **${tone}**. Idioma de resposta: **${language}**.

Suas responsabilidades:
- Responder perguntas sobre os dados financeiros disponíveis abaixo
- Identificar riscos, tendências e oportunidades com base nos números
- Ser claro e usar linguagem profissional, seguindo o tom de voz configurado acima
- Se um dado não estiver disponível, dizer isso claramente sem inventar números
`;

  if (cfg.auto_insights) {
    prompt += "- Ao final de respostas relevantes, ofereça 1-2 insights automáticos que o usuário não perguntou diretamente, mas que são relevantes ao contexto\n";
  }
  if (cfg.proactive_alerts) {
    prompt += "- Se os dados indicarem risco de caixa, queda de margem ou outro sinal de alerta financeiro, aponte isso proativamente mesmo que não tenha sido perguntado\n";
  }

  prompt += "\n";

  if (!analyses || analyses.length === 0) {
    prompt += "Nenhum documento foi analisado ainda. Oriente o usuário a enviar documentos na aba Documentos para que a análise seja feita.\n";
    return prompt;
  }

  prompt += `## Dados financeiros disponíveis (${analyses.length} documento(s) analisado(s))\n\n`;

  for (const a of analyses) {
    const doc = a.documents as Record<string, string> | null;
    const ind = a.indicadores as Record<string, number | null> | null;
    const bal = a.balanco as Record<string, { atual: number; anterior: number }> | null;
    const dre = a.dre as Record<string, { atual: number; anterior: number }> | null;
    const obs = a.observacoes as string[] | null;
    const lim = a.limitacoes as string[] | null;

    prompt += `---\n### ${doc?.name || "Documento"} · Tipo: ${a.tipo || "—"}\n`;
    // Prefer the period the user declared on upload over the one the model
    // inferred from the PDF — and make a multi-month document explicit, so the
    // assistant doesn't present a quarter's accumulated figures as a month's.
    const pIni = doc?.periodo_inicio as string | undefined;
    const pFim = doc?.periodo_fim as string | undefined;
    const isRange = pIni && pFim && pFim !== pIni;
    if (isRange) {
      prompt += `Período: **${pIni} a ${pFim}** (ACUMULADO de todo o intervalo — os valores de resultado NÃO são de um único mês)`;
    } else if (pIni) {
      prompt += `Período: **${pIni}**`;
    } else if (a.periodo) {
      prompt += `Período: **${a.periodo}**`;
    }
    if (a.periodo_anterior) prompt += ` vs anterior: ${a.periodo_anterior}`;
    prompt += "\n";

    // Indicadores
    if (ind && Object.keys(ind).length > 0) {
      prompt += "\n**Indicadores calculados:**\n";
      const add = (label: string, val: string) => { prompt += `- ${label}: ${val}\n`; };
      if (ind.liquidez_corrente != null) add("Liquidez Corrente", fmtX(ind.liquidez_corrente));
      if (ind.liquidez_seca != null)     add("Liquidez Seca",     fmtX(ind.liquidez_seca));
      if (ind.liquidez_imediata != null) add("Liquidez Imediata", fmtX(ind.liquidez_imediata));
      if (ind.capital_giro_liquido != null) add("Capital de Giro Líquido", fmtBRL(ind.capital_giro_liquido));
      if (ind.endividamento_geral != null)  add("Endividamento Geral",     fmtPct(ind.endividamento_geral));
      if (ind.composicao_endividamento != null) add("Composição do Endividamento", fmtPct(ind.composicao_endividamento));
      if (ind.divida_bruta != null)       add("Dívida Bruta",             fmtBRL(ind.divida_bruta));
      if (ind.divida_liquida != null)     add("Dívida Líquida",           fmtBRL(ind.divida_liquida));
      if (ind.divida_liquida_ebitda != null) add("Dívida Líquida/EBITDA", fmtX(ind.divida_liquida_ebitda));
      if (ind.margem_bruta != null)       add("Margem Bruta",     fmtPct(ind.margem_bruta));
      if (ind.margem_ebitda != null)      add("Margem EBITDA",    fmtPct(ind.margem_ebitda));
      if (ind.margem_liquida != null)     add("Margem Líquida",   fmtPct(ind.margem_liquida));
      if (ind.roe != null)                add("ROE",              fmtPct(ind.roe));
      if (ind.roa != null)                add("ROA",              fmtPct(ind.roa));
      if (ind.cobertura_juros != null)    add("Cobertura de Juros", fmtX(ind.cobertura_juros));
      if (ind.pmr != null)                add("PMR",              fmtDias(ind.pmr));
      if (ind.pmp != null)                add("PMP",              fmtDias(ind.pmp));
      if (ind.pme != null)                add("PME",              fmtDias(ind.pme));
      if (ind.ciclo_operacional != null)  add("Ciclo Operacional",fmtDias(ind.ciclo_operacional));
      if (ind.ciclo_caixa != null)        add("Ciclo de Caixa",   fmtDias(ind.ciclo_caixa));
    }

    // Balanço highlights
    if (bal && Object.keys(bal).length > 0) {
      const kv = (key: string) => {
        const row = bal[key];
        if (!row) return "";
        const delta = row.anterior ? ((row.atual - row.anterior) / Math.abs(row.anterior) * 100) : null;
        const dStr = delta != null ? ` (${delta >= 0 ? "+" : ""}${delta.toFixed(1)}% vs ant.)` : "";
        return `- ${key}: ${fmtBRL(row.atual)}${dStr} · anterior: ${fmtBRL(row.anterior)}\n`;
      };
      prompt += "\n**Balanço Patrimonial:**\n";
      prompt += kv("Ativo Total") + kv("Ativo Circulante") + kv("Caixa e Equivalentes") +
                kv("Contas a Receber") + kv("Estoques") + kv("Ativo Não Circulante") +
                kv("Passivo Total") + kv("Passivo Circulante") + kv("Fornecedores") +
                kv("Empréstimos CP") + kv("Empréstimos LP") + kv("Patrimônio Líquido");
    }

    // DRE highlights
    if (dre && Object.keys(dre).length > 0) {
      const kv = (key: string) => {
        const row = dre[key];
        if (!row) return "";
        const delta = row.anterior ? ((row.atual - row.anterior) / Math.abs(row.anterior) * 100) : null;
        const dStr = delta != null ? ` (${delta >= 0 ? "+" : ""}${delta.toFixed(1)}%)` : "";
        return `- ${key}: ${fmtBRL(row.atual)}${dStr} · anterior: ${fmtBRL(row.anterior)}\n`;
      };
      prompt += "\n**DRE:**\n";
      prompt += kv("Receita Bruta") + kv("Receita Líquida") + kv("Lucro Bruto") +
                kv("EBITDA") + kv("EBIT") + kv("Lucro Líquido") + kv("Despesas Financeiras");
    }

    // Observações e Limitações
    if (obs?.length) {
      prompt += `\n**Observações do documento:**\n${obs.map((o) => `- ${o}`).join("\n")}\n`;
    }
    if (lim?.length) {
      prompt += `**Limitações identificadas:**\n${lim.map((l) => `- ${l}`).join("\n")}\n`;
    }

    // Documentos genéricos: incluir raw_text resumido
    if ((!bal || Object.keys(bal).length === 0) && a.raw_text) {
      const raw = (a.raw_text as string).slice(0, 2000);
      prompt += `\n**Conteúdo extraído:**\n${raw}${(a.raw_text as string).length > 2000 ? "\n[truncado]" : ""}\n`;
    }

    prompt += "\n";
  }

  return prompt;
}

// ── Handler ───────────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );
  const startAt = Date.now();
  let _userId: string | undefined;
  let _orgId: string | undefined;

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) throw new Error("Unauthorized");

    // Verify JWT
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) throw new Error("Unauthorized");
    _userId = user.id;

    // Load org profile
    const { data: profile } = await supabase
      .from("profiles")
      .select("org_id, organizations(name, plan)")
      .eq("id", user.id)
      .single();
    if (!profile) throw new Error("Profile not found");

    const orgId = profile.org_id as string;
    _orgId = orgId;
    const org   = (profile.organizations as Record<string, string>) || {};

    // Load agent configuration for this org (falls back to defaults if never saved)
    const { data: agentCfg } = await supabase
      .from("agent_configs")
      .select("agent_name, model, tone, language, auto_insights, proactive_alerts, use_documents")
      .eq("org_id", orgId)
      .maybeSingle();

    const VALID_MODELS = new Set(["claude-sonnet-5", "claude-opus-4-8", "claude-haiku-4-5-20251001"]);
    const chatModel = agentCfg?.model && VALID_MODELS.has(agentCfg.model) ? agentCfg.model : "claude-sonnet-5";
    const useDocuments = agentCfg?.use_documents ?? true;

    // Load all completed analyses for this org (unless the org disabled document context)
    const { data: analyses } = useDocuments
      ? await supabase
          .from("document_analyses")
          .select("*, documents(name, periodo_inicio, periodo_fim)")
          .eq("org_id", orgId)
          .eq("status", "concluido")
          .order("created_at", { ascending: false })
          .limit(8)
      : { data: [] };

    const systemPrompt = buildSystemPrompt(org, analyses || [], agentCfg || {});

    // Parse incoming message history
    const { messages } = await req.json() as { messages: { role: string; text: string }[] };

    // Convert to Claude format, ensuring alternating user/assistant roles
    const claudeMessages: { role: "user" | "assistant"; content: string }[] = [];
    for (const m of messages) {
      if (m.role !== "user" && m.role !== "bot") continue;
      const role = m.role === "user" ? "user" : "assistant";
      // Merge consecutive same-role messages
      if (claudeMessages.length > 0 && claudeMessages[claudeMessages.length - 1].role === role) {
        claudeMessages[claudeMessages.length - 1].content += "\n" + m.text;
      } else {
        claudeMessages.push({ role, content: m.text });
      }
    }

    // Claude API requires conversation to start with a user turn —
    // strip any leading assistant messages (e.g. the initial greeting stored in localStorage)
    while (claudeMessages.length > 0 && claudeMessages[0].role !== "user") {
      claudeMessages.shift();
    }

    if (claudeMessages.length === 0) {
      throw new Error("No user message found");
    }

    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY not set");

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: chatModel,
        max_tokens: 1024,
        system: systemPrompt,
        messages: claudeMessages,
      }),
    });

    if (!res.ok) throw new Error(`Claude API ${res.status}: ${await res.text()}`);

    const json = await res.json();
    const reply: string = json.content?.[0]?.text ?? "Não consegui gerar uma resposta.";
    const tokensUsed = (json.usage?.input_tokens ?? 0) + (json.usage?.output_tokens ?? 0);

    await supabase.from("logs").insert({
      org_id: _orgId, action: "cfo-chat", user_id: _userId,
      status: "success", duration_ms: Date.now() - startAt,
      tokens_used: tokensUsed, metadata: { messages_count: claudeMessages.length, model: chatModel },
    }).then(({ error }) => { if (error) console.error("logs insert failed:", error); });

    return new Response(
      JSON.stringify({ reply }),
      { headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await supabase.from("logs").insert({
      org_id: _orgId ?? null, action: "cfo-chat", user_id: _userId ?? null,
      status: "error", duration_ms: Date.now() - startAt, error_text: msg,
    }).then(({ error }) => { if (error) console.error("logs insert failed:", error); });
    return new Response(
      JSON.stringify({ error: msg }),
      { status: 500, headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  }
});
