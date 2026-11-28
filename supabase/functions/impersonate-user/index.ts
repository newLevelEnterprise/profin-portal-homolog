import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Profix-admin-only: generates a magic link that signs the caller in as
// another user, so a backoffice admin can see exactly what that user sees
// in the platform (their org's dashboard, access level, etc.) without
// needing their password. Strictly is_profix_admin (unlike invite-user,
// which also allows an org's own Admin) — this is a much more sensitive
// capability than inviting, so every use is logged to `logs` for audit.
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  let callerId: string | undefined;
  let targetOrgId: string | null = null;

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

    const { user_id } = await req.json() as { user_id: string };
    if (!user_id) throw new Error("user_id é obrigatório");

    const { data: target, error: targetErr } = await supabase
      .from("profiles")
      .select("email, org_id")
      .eq("id", user_id)
      .single();
    if (targetErr || !target) throw new Error("Usuário não encontrado");
    targetOrgId = target.org_id;

    // O fallback precisa ser um endereço que exista. O anterior apontava para
    // um GitHub Pages que foi removido, então sem SITE_URL definido o link do
    // e-mail levava o usuário a um 404. Este domínio é o do CNAME do repositório.
    const siteUrl = Deno.env.get("SITE_URL") || "https://portal.profinlab.com.br/";

    const { data: link, error: linkErr } = await supabase.auth.admin.generateLink({
      type: "magiclink",
      email: target.email,
      options: { redirectTo: siteUrl },
    });
    if (linkErr || !link) throw new Error(linkErr?.message || "Erro ao gerar link de acesso");

    await supabase.from("logs").insert({
      org_id: targetOrgId,
      action: "impersonate-user",
      user_id: callerId,
      status: "success",
      metadata: { target_user_id: user_id, target_email: target.email },
    });

    return new Response(
      JSON.stringify({ success: true, action_link: link.properties?.action_link }),
      { headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("impersonate-user caught:", msg);
    return new Response(
      JSON.stringify({ error: msg }),
      { status: 500, headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  }
});
