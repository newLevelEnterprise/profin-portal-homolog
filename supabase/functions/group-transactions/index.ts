import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Merges several same-day transactions into one displayed row per day —
// e.g. multiple individual payroll PIX payments on the same date into a
// single "SISPAG SALARIOS" line. Purely a display-layer grouping: the
// underlying rows and amounts are never modified beyond tagging them with a
// shared group_id/group_label, so every sum elsewhere (KPIs, DFC, cluster
// distribution) that reads the individual rows stays correct.
function mostCommonDescription(descriptions: (string | null)[]): string {
  const counts = new Map<string, number>();
  for (const d of descriptions) {
    if (!d) continue;
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [d, count] of counts) {
    if (count > bestCount) { best = d; bestCount = count; }
  }
  return best ?? descriptions.find((d) => d) ?? "Transações agrupadas";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("Unauthorized");
    const { data: { user }, error: authErr } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));
    if (authErr || !user) throw new Error("Unauthorized");

    const body = await req.json();
    const action: "group" | "ungroup" = body.action === "ungroup" ? "ungroup" : "group";

    const { data: callerProfile } = await supabase
      .from("profiles").select("org_id, is_profix_admin").eq("id", user.id).single();
    if (!callerProfile) throw new Error("Forbidden");

    if (action === "ungroup") {
      const { group_id } = body as { group_id: string };
      if (!group_id) throw new Error("group_id is required");

      // Scope the update to the caller's org (or Profix admin) by matching
      // org_id explicitly, rather than trusting group_id alone — a stray
      // group_id from another org must not be clearable by this caller.
      let ungroupQuery = supabase.from("pluggy_transactions").update({ group_id: null, group_label: null }).eq("group_id", group_id);
      if (!callerProfile.is_profix_admin) {
        ungroupQuery = ungroupQuery.eq("org_id", callerProfile.org_id);
      }
      const { error: ungroupErr } = await ungroupQuery;
      if (ungroupErr) throw new Error("Falha ao desagrupar: " + ungroupErr.message);

      return new Response(JSON.stringify({ ok: true, action: "ungroup" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { transaction_ids } = body as { transaction_ids: string[] };
    if (!Array.isArray(transaction_ids) || transaction_ids.length < 2) {
      throw new Error("Selecione ao menos duas transações para agrupar");
    }

    const { data: transactions, error: txErr } = await supabase
      .from("pluggy_transactions")
      .select("id, org_id, date, description")
      .in("id", transaction_ids);
    if (txErr) throw new Error("Falha ao carregar transações: " + txErr.message);
    if (!transactions?.length) throw new Error("Nenhuma transação encontrada");

    const orgIds = new Set(transactions.map((t) => t.org_id));
    if (orgIds.size > 1) throw new Error("Todas as transações devem ser da mesma organização");
    const [txOrgId] = orgIds;
    if (txOrgId !== callerProfile.org_id && !callerProfile.is_profix_admin) throw new Error("Forbidden");

    // "A única regra é criar uma única transação por dia caso tenha seleção
    // de mais de um dia" — split the selection by date and group each day
    // independently instead of merging across days.
    const byDate = new Map<string, typeof transactions>();
    for (const tx of transactions) {
      const key = String(tx.date);
      const list = byDate.get(key) ?? [];
      list.push(tx);
      byDate.set(key, list);
    }

    let groupsCreated = 0;
    let transactionsGrouped = 0;
    let skippedSingle = 0;

    for (const [, dayTransactions] of byDate) {
      if (dayTransactions.length < 2) {
        skippedSingle += dayTransactions.length;
        continue;
      }

      const groupId = crypto.randomUUID();
      const groupLabel = mostCommonDescription(dayTransactions.map((t) => t.description));
      const ids = dayTransactions.map((t) => t.id);

      const { error: updateErr } = await supabase
        .from("pluggy_transactions")
        .update({ group_id: groupId, group_label: groupLabel })
        .in("id", ids);
      if (updateErr) throw new Error("Falha ao agrupar: " + updateErr.message);

      groupsCreated++;
      transactionsGrouped += ids.length;
    }

    return new Response(JSON.stringify({
      ok: true, action: "group", groups_created: groupsCreated,
      transactions_grouped: transactionsGrouped, skipped_single: skippedSingle,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("group-transactions error:", msg);
    const isAuthError = msg === "Unauthorized" || msg === "Forbidden";
    return new Response(JSON.stringify({ error: msg }), {
      status: isAuthError ? 403 : 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
