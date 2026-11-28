import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Profix-admin-only: permanently deletes an organization and everything
// under it. Every table with an org_id column in this repo's migration
// history uses `ON DELETE CASCADE` (verified across all of them), so a
// single DELETE on organizations is enough — Postgres either cascades the
// whole tree atomically or, if some table outside this repo's migration
// history (provisioned elsewhere, e.g. pluggy_transactions) turns out not
// to cascade, blocks the entire delete with a foreign-key error and leaves
// everything untouched. No partial-delete state is possible either way.
//
// The confirmation that this was intentional (typing the org's exact name)
// happens client-side before this is ever called; org_name is re-checked
// here too so a stale/copy-pasted request can't slip through.
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  let callerId: string | undefined;

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) throw new Error("Unauthorized");

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) throw new Error("Unauthorized");
    callerId = user.id;

    const { data: caller } = await supabase
      .from("profiles")
      .select("is_profix_admin")
      .eq("id", user.id)
      .single();
    if (!caller?.is_profix_admin) throw new Error("Forbidden");

    const { org_id, org_name } = await req.json() as { org_id: string; org_name: string };
    if (!org_id || !org_name) throw new Error("org_id e org_name são obrigatórios");

    const { data: org, error: orgErr } = await supabase
      .from("organizations")
      .select("name")
      .eq("id", org_id)
      .single();
    if (orgErr || !org) throw new Error("Organização não encontrada");
    if (org.name !== org_name) {
      throw new Error("Nome da organização não confere — exclusão cancelada por segurança.");
    }

    const { error: deleteErr } = await supabase.from("organizations").delete().eq("id", org_id);
    if (deleteErr) throw new Error(deleteErr.message);

    // logs.org_id would itself be cascaded away instantly if set to the org
    // just deleted, so this is deliberately org_id: null with the identity
    // kept in metadata instead — the one record of the deletion that
    // survives it.
    await supabase.from("logs").insert({
      org_id: null,
      action: "delete-organization",
      user_id: callerId,
      status: "success",
      metadata: { deleted_org_id: org_id, deleted_org_name: org_name },
    });

    return new Response(
      JSON.stringify({ success: true }),
      { headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("delete-organization caught:", msg, "caller:", callerId);
    return new Response(
      JSON.stringify({ error: msg }),
      { status: 500, headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  }
});
