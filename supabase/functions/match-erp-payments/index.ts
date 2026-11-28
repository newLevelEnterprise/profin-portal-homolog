import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

// Classifies an org's bank outflows from the ERP payment titles it imported
// (Configurações › Classificação › Base de pagamentos do ERP). One call covers
// one date window — the caller walks the period window by window — because
// matching a whole year at once doesn't fit the Edge Function CPU budget.
//
// Body: { from: "YYYY-MM-DD", to: "YYYY-MM-DD", org_id?: uuid }
//   org_id is only honored for ProFix admins; everyone else acts on their own
//   org. The window may be at most 31 days.
// Response: { ok, from, to, outflows, titles, matched: { exact, batch, same_day }, written }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  BANK_OPERATION_PATTERN,
  bankCodeFromTransferNumber,
  canonicalCategoryNames,
  matchErpPayments,
  type BankOutflow,
  type ErpTitle,
} from "../_shared/erp-payment-match.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_WINDOW_DAYS = 31;
const TITLE_MARGIN_DAYS = 4; // titles can settle a few days off the bank date
const PAGE = 1000;
const WRITE_CHUNK = 500;
const TRANSFER_CATEGORY = "Transferências entre contas";

function shiftDay(day: string, offset: number): string {
  return new Date(Date.parse(day + "T00:00:00Z") + offset * 86_400_000).toISOString().slice(0, 10);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

// PostgREST caps a response at 1000 rows; a busy month of Itaú payroll is
// several thousand, so every read here pages until a short page comes back.
// deno-lint-ignore no-explicit-any
async function readAll<T>(build: (from: number, to: number) => any): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await build(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return rows;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);
    const { data: { user }, error: authErr } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));
    if (authErr || !user) return json({ error: "Unauthorized" }, 401);

    const body = (await req.json().catch(() => ({}))) as { from?: unknown; to?: unknown; org_id?: unknown };
    const from = typeof body.from === "string" && DAY_RE.test(body.from) ? body.from : null;
    const to = typeof body.to === "string" && DAY_RE.test(body.to) ? body.to : null;
    if (!from || !to || from > to) return json({ error: "Informe from e to no formato AAAA-MM-DD" }, 400);
    const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (span > MAX_WINDOW_DAYS) return json({ error: `Janela máxima de ${MAX_WINDOW_DAYS} dias` }, 400);

    const { data: profile } = await supabase
      .from("profiles").select("org_id, role, is_profix_admin").eq("id", user.id).single();
    if (!profile) return json({ error: "Forbidden" }, 403);
    const orgId = profile.is_profix_admin && typeof body.org_id === "string" ? body.org_id : profile.org_id;
    if (!profile.is_profix_admin && !["Admin", "Financeiro"].includes(profile.role)) {
      return json({ error: "Apenas Admin ou Financeiro podem classificar pela base do ERP" }, 403);
    }

    const { data: org } = await supabase
      .from("organizations").select("id, erp_payment_import_enabled").eq("id", orgId).single();
    if (!org?.erp_payment_import_enabled) {
      return json({ error: "A importação da base de pagamentos não está ligada para esta organização" }, 403);
    }

    // ── Bank of each account, from Pluggy's transferNumber ──────────────────
    const accounts = await readAll<{ pluggy_account_id: string; raw: { bankData?: { transferNumber?: unknown } } | null }>(
      (a, b) => supabase.from("pluggy_accounts").select("pluggy_account_id, raw").eq("org_id", orgId).range(a, b)
    );
    const bankByAccount = new Map(accounts.map((a) => [a.pluggy_account_id, bankCodeFromTransferNumber(a.raw?.bankData?.transferNumber)]));

    // ── Outflows still open to classification in the window ────────────────
    // 'manual' is a person's decision and 'erp' is already done; everything
    // else (never classified, rule, AI) is fair game.
    const txRows = await readAll<{ id: string; pluggy_account_id: string; date: string; amount: number; description: string | null; cashflow_ignore: boolean | null }>(
      (a, b) => supabase
        .from("pluggy_transactions")
        .select("id, pluggy_account_id, date, amount, description, cashflow_ignore")
        .eq("org_id", orgId)
        .is("deleted_at", null)
        .lt("amount", 0)
        .gte("date", from)
        .lte("date", to)
        .or("cluster_source.is.null,cluster_source.in.(rule,ai)")
        .order("id")
        .range(a, b)
    );
    const outflows: BankOutflow[] = txRows.map((t) => ({
      id: t.id,
      bank_code: bankByAccount.get(t.pluggy_account_id) ?? null,
      date: t.date,
      amount: Number(t.amount),
      description: t.description,
      allocatable: !t.cashflow_ignore,
    }));

    const titleRows = await readAll<{ id: string; bank_code: number | null; paid_on: string; amount: number; category: string | null }>(
      (a, b) => supabase
        .from("erp_payment_titles")
        .select("id, bank_code, paid_on, amount, category")
        .eq("org_id", orgId)
        .is("matched_transaction_id", null)
        .not("category", "is", null)
        .gte("paid_on", shiftDay(from, -TITLE_MARGIN_DAYS))
        .lte("paid_on", shiftDay(to, TITLE_MARGIN_DAYS))
        .order("id")
        .range(a, b)
    );
    const titles: ErpTitle[] = titleRows.map((t) => ({ ...t, amount: Number(t.amount) }));

    const matches = matchErpPayments(outflows, titles, {
      bankOperationPattern: BANK_OPERATION_PATTERN,
      transferCategory: TRANSFER_CATEGORY,
    });

    // ── Categories: reuse the org's own; create the ones the ERP introduces ─
    const { data: cats } = await supabase.from("cluster_categories").select("id, name, sort_order").eq("org_id", orgId);
    const categoryIdByName = new Map<string, string>((cats ?? []).map((c: { id: string; name: string }) => [c.name, c.id]));
    const canonical = canonicalCategoryNames(matches.map((m) => m.category), categoryIdByName.keys());
    for (const m of matches) m.category = canonical.get(m.category) ?? m.category;
    const missing = [...new Set(matches.map((m) => m.category))].filter((name) => !categoryIdByName.has(name));
    if (missing.length) {
      const maxOrder = (cats ?? []).reduce((m: number, c: { sort_order: number | null }) => Math.max(m, c.sort_order ?? 0), 0);
      const { data: inserted, error: insErr } = await supabase
        .from("cluster_categories")
        .insert(missing.map((name, i) => ({ org_id: orgId, name, sort_order: maxOrder + i + 1 })))
        .select("id, name");
      if (insErr) throw new Error("Falha ao criar categorias: " + insErr.message);
      for (const c of inserted ?? []) categoryIdByName.set(c.name, c.id);
    }

    let written = 0;
    for (let i = 0; i < matches.length; i += WRITE_CHUNK) {
      const items = matches.slice(i, i + WRITE_CHUNK).map((m) => ({ ...m, category_id: categoryIdByName.get(m.category) ?? null }));
      const { data: count, error: rpcErr } = await supabase.rpc("apply_erp_matches", { p_org_id: orgId, p_items: items });
      if (rpcErr) throw new Error("Falha ao gravar o casamento: " + rpcErr.message);
      written += Number(count ?? 0);
    }

    const byKind = { exact: 0, batch: 0, same_day: 0 };
    for (const m of matches) byKind[m.kind]++;

    return json({ ok: true, from, to, outflows: outflows.length, titles: titles.length, matched: byKind, written });
  } catch (err) {
    console.error("match-erp-payments failed:", err);
    return json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
