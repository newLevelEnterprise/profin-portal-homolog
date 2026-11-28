// Shared by classify-document and project-financial — the only place that
// should define how synthetic schema nodes are computed. If you change this
// logic, both functions pick it up on next deploy; there is no second copy
// to forget.

export type SchemaNode = {
  name: string;
  statement: "dre" | "balanco" | "dfc";
  node_type: "analytic" | "synthetic";
  formula?: string | null;
  semantic_key?: string | null;
};

// ── Formula evaluator ─────────────────────────────────────────────────────────
// Formulas reference other node names in brackets, e.g. "[Receita Bruta]-[Deduções da Receita]".
// A referenced value that's null/missing is treated as 0 (see caller notes on why
// that's correct for sum-style aggregation formulas).
export function evalFormula(formula: string, values: Record<string, number | null>): number | null {
  try {
    const expr = formula.replace(/\[([^\]]+)\]/g, (_: string, name: string) => {
      const v = values[name];
      return v != null ? String(v) : "0";
    });
    // Only allow safe arithmetic characters
    if (!/^[\d\s+\-*/().]+$/.test(expr)) return null;
    return new Function("return (" + expr + ")")();
  } catch {
    return null;
  }
}

// ── Compute synthetic nodes from formulas ─────────────────────────────────────
// Multiple passes handle formulas that reference other synthetic nodes
// (e.g. EBIT references EBITDA, which itself is synthetic).
export function computeSynthetic(
  nodes: Array<{ name: string; node_type: string; formula?: string | null }>,
  allValues: Record<string, number | null>
): void {
  const synthNodes = nodes.filter((n) => n.node_type === "synthetic" && n.formula);
  for (let pass = 0; pass < 3; pass++) {
    for (const n of synthNodes) {
      if (allValues[n.name] == null && n.formula) {
        const v = evalFormula(n.formula, allValues);
        if (v != null && isFinite(v)) allValues[n.name] = v;
      }
    }
  }
}

// ── DFC analytic values derived from two point-in-time balance snapshots ─────
// currBAL/prevBAL are flat maps of node name -> balance at that point in time.
// classify-document has saldo_final/saldo_anterior for the SAME balancete and
// converts to two flat maps before calling this; project-financial already
// carries flat balances period-to-period.
export function computeDFCAnalytic(
  currDRE: Record<string, number | null>,
  currBAL: Record<string, number | null>,
  prevBAL: Record<string, number | null> | undefined
): Record<string, number | null> {
  const dfc: Record<string, number | null> = {};

  dfc["Ajustes Não-Caixa"] = currDRE["Depreciação e Amortização"] ?? null;

  const wcAccounts = [
    { name: "Contas a Receber",         sign: -1 }, // increase = cash out
    { name: "Estoques",                  sign: -1 },
    { name: "Outros Ativo Circulante",   sign: -1 },
    { name: "Fornecedores",             sign: 1  }, // increase = cash in (delay payment)
    { name: "Obrigações Fiscais",        sign: 1  },
    { name: "Outros Passivo Circulante", sign: 1  },
  ];
  let capGiro: number | null = null;
  for (const acc of wcAccounts) {
    const curr = currBAL[acc.name];
    const prev = prevBAL?.[acc.name];
    if (curr != null && prev != null) {
      capGiro = (capGiro ?? 0) + (curr - prev) * acc.sign;
    }
  }
  dfc["Variação Capital de Giro"] = capGiro;

  const ancCurr = currBAL["Ativo Não Circulante"];
  const ancPrev = prevBAL?.["Ativo Não Circulante"];
  dfc["Caixa de Investimentos"] = (ancCurr != null && ancPrev != null) ? -(ancCurr - ancPrev) : null;

  const pncCurr = currBAL["Passivo Não Circulante"];
  const pncPrev = prevBAL?.["Passivo Não Circulante"];
  const plCurr  = currBAL["Patrimônio Líquido"];
  const plPrev  = prevBAL?.["Patrimônio Líquido"];
  let fin: number | null = null;
  if (pncCurr != null && pncPrev != null) fin = (fin ?? 0) + (pncCurr - pncPrev);
  if (plCurr != null && plPrev != null) {
    const ll = currDRE["Lucro Líquido"] ?? 0;
    fin = (fin ?? 0) + ((plCurr - plPrev) - ll);
  }
  dfc["Caixa de Financiamentos"] = fin;

  dfc["Caixa Inicial"] = prevBAL?.["Caixa e Equivalentes"] ?? null;

  return dfc;
}

// ── Load an org's schema nodes, seeding from the single DB-side default list
// (public.get_default_schema_nodes()) if the org has none yet. This is the
// only place either edge function needs to reach for defaults — the list
// itself lives in Postgres so it isn't duplicated in TS or in settings.js.
export async function loadOrSeedSchemaNodes(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  orgId: string
): Promise<SchemaNode[]> {
  const { data: existing } = await supabase
    .from("financial_schema_nodes")
    .select("*")
    .eq("org_id", orgId)
    .order("statement")
    .order("sort_order");

  if (existing && existing.length > 0) return existing;

  const { data: defaults, error: rpcErr } = await supabase.rpc("get_default_schema_nodes");
  if (rpcErr || !defaults) {
    throw new Error("Failed to load default schema nodes: " + (rpcErr?.message ?? "no data"));
  }

  const toInsert = (defaults as SchemaNode[]).map((n) => ({ ...n, org_id: orgId }));
  const { data: inserted, error: insertErr } = await supabase
    .from("financial_schema_nodes")
    .insert(toInsert)
    .select("*");
  if (insertErr) throw new Error("Failed to seed schema nodes: " + insertErr.message);

  return inserted || [];
}
