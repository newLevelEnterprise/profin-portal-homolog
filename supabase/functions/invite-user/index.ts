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

    // Verify caller is a profix admin
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) throw new Error("Unauthorized");

    const { data: caller } = await supabase
      .from("profiles")
      .select("is_profix_admin, role, org_id")
      .eq("id", user.id)
      .single();

    const isProfixAdmin = caller?.is_profix_admin === true;
    const isOrgAdmin = caller?.role === "Admin";
    if (!isProfixAdmin && !isOrgAdmin) throw new Error("Forbidden");

    const { email, name, role, permissions, org_id } = await req.json() as {
      email: string;
      name?: string;
      role?: string;
      permissions?: string[];
      org_id: string;
    };

    if (!email || !org_id) throw new Error("email e org_id são obrigatórios");

    // Org admins can only invite into their own org
    if (!isProfixAdmin && caller?.org_id !== org_id) throw new Error("Forbidden");

    const { data: org, error: orgErr } = await supabase
      .from("organizations")
      .select("name")
      .eq("id", org_id)
      .single();
    if (orgErr || !org) throw new Error("Organização não encontrada");

    // O fallback precisa ser um endereço que exista. O anterior apontava para
    // um GitHub Pages que foi removido, então sem SITE_URL definido o link do
    // e-mail levava o usuário a um 404. Este domínio é o do CNAME do repositório.
    const siteUrl = Deno.env.get("SITE_URL") || "https://portal.profinlab.com.br/";

    const inviteData = {
      org_id,
      org_name: org.name,
      name: name || email.split("@")[0],
      role: role || "Viewer",
      permissions: permissions || ["dashboard"],
    };

    // Record the intended org_id/role/permissions in the service-role-only
    // allowlist that handle_new_user() trusts — this is what stops a direct
    // signUp() call (using the public anon key) from self-assigning an
    // arbitrary org_id/role instead of what was actually authorized above.
    const { error: pendingErr } = await supabase.from("pending_invites").upsert({
      email,
      org_id,
      role: role || "Viewer",
      permissions: permissions || ["dashboard"],
      invited_by: user.id,
    });
    if (pendingErr) throw new Error("Failed to record invite: " + pendingErr.message);

    // Try invite first; if user already exists Supabase returns an error — handle gracefully
    const { data, error: inviteErr } = await supabase.auth.admin.inviteUserByEmail(email, {
      redirectTo: siteUrl,
      data: inviteData,
    });

    if (inviteErr) {
      console.error("inviteUserByEmail error:", inviteErr.message, JSON.stringify(inviteErr));

      // User already exists — look them up and generate a fresh magic link instead
      const { data: { users }, error: listErr } = await supabase.auth.admin.listUsers();
      if (listErr) {
        console.error("listUsers error:", listErr.message);
        throw new Error(inviteErr.message);
      }

      const existing = users.find((u) => u.email === email);
      if (!existing) throw new Error(inviteErr.message);

      // Update metadata so org/role/permissions are current
      await supabase.auth.admin.updateUserById(existing.id, { user_metadata: inviteData });

      const { error: linkErr } = await supabase.auth.admin.generateLink({
        type: "magiclink",
        email,
        options: { redirectTo: siteUrl },
      });

      if (linkErr) {
        console.error("generateLink error:", linkErr.message, JSON.stringify(linkErr));
        throw new Error(linkErr.message || "Erro ao gerar link de acesso");
      }

      return new Response(
        JSON.stringify({ success: true, user_id: existing.id }),
        { headers: { ...corsHeaders, "content-type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ success: true, user_id: data.user?.id }),
      { headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : JSON.stringify(err);
    console.error("invite-user caught:", msg);
    return new Response(
      JSON.stringify({ error: msg }),
      { status: 500, headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  }
});
