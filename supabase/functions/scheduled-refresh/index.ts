import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { classifyTransactions, getTransactionOrigin } from "../_shared/cashflow-classification.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

// This job deliberately does NOT sync connections. A pre-existing cron
// ('cfo4u-sync-integrations-hourly-weekdays') already calls sync-integrations
// every hour on weekdays, so pulling from Pluggy here would duplicate work
// that is already happening far more often than this runs. What was actually
// missing was the classification pass over what that sync brings in, which is
// all this does.

// Supabase Edge Functions are killed at roughly 150s of wall clock. This job
// fans out over every org, so it budgets its own time and stops cleanly
// rather than being cut off mid-flight: whatever it didn't reach this run is
// reported in the response and picked up by the next scheduled run (or by a
// user opening the dashboard, which still classifies on demand).
const TIME_BUDGET_MS = 120_000;

// Guards against a pathological org looping forever if classify-transactions
// somehow keeps reporting "more" without making progress.
const MAX_CLASSIFY_BATCHES = 40;

type OrgOutcome = {
  org_id: string;
  classify_batches: number;
  classified: number;
  cashflow_rows: number;
  error: string | null;
};

// Columns the cash-flow pass needs. `raw` is unavoidable here — the rules read
// paymentData and merchant out of it. Pulling it server-side once a day is
// exactly the point: the browser no longer has to.
const CASHFLOW_INPUT_COLUMNS =
  "id, pluggy_account_id, pluggy_item_id, date, description, amount, currency_code, type, category, category_id, ai_cashflow_type, nature_source, raw";

const CASHFLOW_PAGE_SIZE = 1000;
const CASHFLOW_WRITE_CHUNK = 500;

function timeLeft(startedAt: number): number {
  return TIME_BUDGET_MS - (Date.now() - startedAt);
}

// classify-transactions deliberately handles one bounded batch per call and
// reports remaining:"more" with a cursor, so that no single invocation risks
// the wall-clock limit. Drive it the same way the browser client does.
async function classifyOrg(
  supabaseUrl: string,
  serviceRoleKey: string,
  orgId: string,
  startedAt: number
): Promise<{ batches: number; classified: number }> {
  let cursor: string | null = null;
  let runId: string | null = null;
  let batches = 0;
  let classified = 0;

  while (batches < MAX_CLASSIFY_BATCHES) {
    if (timeLeft(startedAt) < 20_000) break;

    const res = await fetch(`${supabaseUrl}/functions/v1/classify-transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${serviceRoleKey}`,
        apikey: serviceRoleKey,
      },
      body: JSON.stringify({
        org_id: orgId,
        mode: "pending",
        cursor_id: cursor,
        run_id: runId,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`classify-transactions ${res.status}: ${body.slice(0, 300)}`);
    }

    const data = await res.json();
    batches += 1;
    classified +=
      (data?.cluster_matched || 0) +
      (data?.erp_classified || 0) +
      (data?.corrections_applied || 0);

    if (data?.remaining !== "more") break;

    // Carry the run id forward so every batch belongs to one logical run —
    // otherwise classify-transactions refuses to start a competing run.
    runId = data?.run_id ?? runId;
    cursor = data?.next_cursor ?? null;
    if (!cursor) break;
  }

  return { batches, classified };
}

// Recomputes the cash-flow classification for a whole org and persists it.
//
// This has to run over the org's entire history in one pass, not row by row:
// the internal-transfer rule works by pairing a debit in one imported account
// against the matching credit in another, so a transaction's verdict depends
// on the rest of the set. Classifying an arbitrary subset would mean pairs
// straddling the boundary go unmatched and both sides get counted as real
// movement — double-counting exactly what the rule exists to prevent.
// deno-lint-ignore no-explicit-any
async function recomputeCashflow(supabase: any, orgId: string): Promise<number> {
  const { data: accounts, error: accErr } = await supabase
    .from("pluggy_accounts")
    .select("*")
    .eq("org_id", orgId);
  if (accErr) throw accErr;

  const accountsById = new Map<string, unknown>();
  for (const account of accounts || []) {
    const key = account.pluggy_account_id || account.account_id || account.id;
    if (key) accountsById.set(String(key), account);
  }

  const transactions: Record<string, unknown>[] = [];
  for (let page = 0; ; page += 1) {
    const fromIndex = page * CASHFLOW_PAGE_SIZE;
    const { data, error } = await supabase
      .from("pluggy_transactions")
      .select(CASHFLOW_INPUT_COLUMNS)
      .eq("org_id", orgId)
      // Transactions Pluggy retracted are tombstoned rather than deleted (see
      // the deleted_at column) and must not reach the classifier: they are not
      // real movement, and the internal-transfer pairing heuristic would
      // happily match a tombstone against a live leg and then zero out the
      // wrong one, leaving the real transaction counted as ignored.
      .is("deleted_at", null)
      .order("date", { ascending: false })
      .order("id", { ascending: true })
      .range(fromIndex, fromIndex + CASHFLOW_PAGE_SIZE - 1);
    if (error) throw error;
    transactions.push(...(data || []));
    if (!data || data.length < CASHFLOW_PAGE_SIZE) break;
  }

  if (transactions.length === 0) return 0;

  const classified = classifyTransactions(transactions, accountsById);

  let written = 0;
  for (let i = 0; i < classified.length; i += CASHFLOW_WRITE_CHUNK) {
    // deno-lint-ignore no-explicit-any
    const chunk = classified.slice(i, i + CASHFLOW_WRITE_CHUNK).map((t: any) => {
      // Derived here too, from the same raw payload, so the client can stop
      // fetching `raw` for display as well as for classification.
      const origin = getTransactionOrigin(t);
      return {
        id: t.id,
        cashflow_ignore: !!t.cashflow_ignore,
        cashflow_ignore_reason: t.cashflow_ignore_reason ?? null,
        cashflow_type: t.cashflow_type ?? null,
        cashflow_effective_amount: Number(t.cashflow_effective_amount ?? 0),
        cashflow_source: t.cashflow_classification_source ?? null,
        counterparty_name: origin.name ?? null,
        counterparty_document: origin.document ?? null,
        counterparty_document_type: origin.documentType ?? null,
        payment_method_label: origin.method ?? null,
      };
    });

    const { data, error } = await supabase.rpc("apply_cashflow_classification", {
      p_org_id: orgId,
      p_rows: chunk,
    });
    if (error) throw error;
    written += Number(data || 0);
  }

  return written;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const startedAt = Date.now();
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  try {
    const bearer = (req.headers.get("Authorization") || "").replace("Bearer ", "").trim();
    if (!bearer) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    // Two ways in for the scheduler. The shared cron secret is the one the
    // cron actually uses, matching how the existing hourly sync job
    // authenticates — this project keeps the service role key out of Vault on
    // purpose, and adding it there just for this job would put the most
    // powerful credential it has somewhere it had deliberately avoided.
    // A direct service-role bearer is still accepted for manual curl testing,
    // since Edge Functions always have that key in their own environment.
    const cronSecret =
      Deno.env.get("SYNC_CRON_SECRET") || Deno.env.get("CRON_SECRET") || null;
    const providedCronSecret = req.headers.get("x-cron-secret");
    const isScheduler =
      bearer === serviceRoleKey ||
      (!!cronSecret && !!providedCronSecret && providedCronSecret === cronSecret);

    // A signed-in user can recompute their own org's cash-flow classification
    // on demand. Without this the figures would be wrong from the moment the
    // frontend starts trusting these columns until the next scheduled run —
    // and, more importantly, a user who spots a wrong number has no way to
    // act on it. Deliberately limited to the recompute: syncing connections
    // and the AI pass are heavier and already have their own controls.
    if (!isScheduler) {
      const { data: authData, error: authErr } = await supabase.auth.getUser(bearer);
      if (authErr || !authData?.user) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const body = await req.json().catch(() => ({}));
      const requestedOrgId = body?.org_id;
      if (!requestedOrgId) {
        return new Response(JSON.stringify({ error: "org_id is required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: profile } = await supabase
        .from("profiles")
        .select("org_id, is_profix_admin")
        .eq("id", authData.user.id)
        .single();
      if (!profile || (profile.org_id !== requestedOrgId && !profile.is_profix_admin)) {
        return new Response(JSON.stringify({ error: "Forbidden" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const rows = await recomputeCashflow(supabase, requestedOrgId);
      return new Response(
        JSON.stringify({ ok: true, scope: "cashflow_only", org_id: requestedOrgId, cashflow_rows: rows }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Orgs are discovered from their connections: an org with no Pluggy item
    // has no Open Finance transactions to classify.
    const { data: items, error: itemsErr } = await supabase
      .from("pluggy_items")
      .select("org_id")
      .not("org_id", "is", null);

    if (itemsErr) throw itemsErr;

    const orgIds: string[] = [...new Set((items || []).map((i: { org_id: string }) => i.org_id))];

    const outcomes: OrgOutcome[] = [];
    let orgsSkipped = 0;

    for (const orgId of orgIds) {
      if (timeLeft(startedAt) < 25_000) {
        orgsSkipped += 1;
        continue;
      }

      const outcome: OrgOutcome = {
        org_id: orgId,
        classify_batches: 0,
        classified: 0,
        cashflow_rows: 0,
        error: null,
      };

      // A failure here must not stop the orgs queued behind this one.
      try {
        const { batches, classified } = await classifyOrg(supabaseUrl, serviceRoleKey, orgId, startedAt);
        outcome.classify_batches = batches;
        outcome.classified = classified;
      } catch (err) {
        outcome.error = err instanceof Error ? err.message : String(err);
        console.error(`classification failed for org ${orgId}:`, err);
      }

      // Runs last and unconditionally: it reflects whatever is in the table
      // now, so it must not be skipped just because the AI pass above failed —
      // stale cash-flow flags are worse than partially stale nature/cluster
      // labels, since they decide whether money counts at all.
      try {
        outcome.cashflow_rows = await recomputeCashflow(supabase, orgId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        outcome.error = outcome.error ? `${outcome.error}; cashflow: ${msg}` : `cashflow: ${msg}`;
        console.error(`cashflow recompute failed for org ${orgId}:`, err);
      }

      outcomes.push(outcome);
    }

    const anyFailure = outcomes.some((o) => o.error);

    await supabase.from("logs").insert({
      org_id: null,
      action: "scheduled_refresh",
      user_id: null,
      status: anyFailure || orgsSkipped > 0 ? "partial" : "success",
      duration_ms: Date.now() - startedAt,
      metadata: {
        orgs_processed: outcomes.length,
        orgs_skipped_out_of_time: orgsSkipped,
        classified: outcomes.reduce((sum, o) => sum + o.classified, 0),
        cashflow_rows: outcomes.reduce((sum, o) => sum + o.cashflow_rows, 0),
        per_org: outcomes,
      },
    }).then(undefined, (e: Error) => console.warn("logs insert failed:", e));

    return new Response(
      JSON.stringify({
        ok: true,
        orgs_processed: outcomes.length,
        orgs_skipped_out_of_time: orgsSkipped,
        duration_ms: Date.now() - startedAt,
        outcomes,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("scheduled-refresh failed:", err);

    try {
      const supabase = createClient(supabaseUrl, serviceRoleKey);
      await supabase.from("logs").insert({
        org_id: null,
        action: "scheduled_refresh",
        user_id: null,
        status: "error",
        duration_ms: Date.now() - startedAt,
        metadata: { error: msg },
      });
    } catch (_) {
      // Logging the failure must never mask the failure itself.
    }

    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
