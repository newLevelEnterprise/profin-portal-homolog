import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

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

    const { data: caller } = await supabase
      .from("profiles")
      .select("is_profix_admin")
      .eq("id", user.id)
      .single();
    if (!caller?.is_profix_admin) throw new Error("Forbidden");

    const { user_id } = await req.json() as { user_id: string };
    if (!user_id) throw new Error("user_id é obrigatório");
    if (user_id === user.id) throw new Error("Não é possível excluir o próprio usuário");

    // Remove profile first to avoid orphaned rows blocking re-invite
    await supabase.from("profiles").delete().eq("id", user_id);

    const { error: deleteErr } = await supabase.auth.admin.deleteUser(user_id);
    if (deleteErr) throw deleteErr;

    return new Response(
      JSON.stringify({ success: true }),
      { headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(
      JSON.stringify({ error: msg }),
      { status: 500, headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  }
});
