import { assertHomologIsolation } from "../_shared/homolog-guard.ts";
assertHomologIsolation();

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { safeAccessLink } from "../_shared/access-link.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Backs the "Links de acesso" panel on the Usuários screen. Two states, two
// links each:
//   - not yet confirmed: resend the confirmation email, or copy the
//     confirmation link to send manually (WhatsApp, etc.)
//   - already confirmed: send a password-reset email, or copy the
//     password-reset link
//
// admin.generateLink() only *generates* a link — it does not send anything
// (confirmed via the Supabase docs: "to be sent via a custom email
// provider"). The old invite-user fallback for "user already exists" called
// generateLink and returned success without ever notifying the target user,
// which likely explains at least one of the delivery reports this was built
// to fix. Every action here that claims to "send" actually calls a
// send-triggering API (inviteUserByEmail or resetPasswordForEmail); the
// "copy" actions are the only ones that use generateLink, and their
// responses make that distinction explicit to the caller.
//
// The copy actions return two links. `link` is GoTrue's own verify URL, which
// is spent by the first GET — and a WhatsApp preview or an email scanner makes
// that GET before the person does (on 08/10 one was spent 3.5 s after being
// generated). `safe_link` lands on the login page holding the token unspent and
// only verifies on a click. `link` stays for callers already in the field
//; `safe_link` is null if it cannot be built, and callers
// fall back to `link`.
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  let callerId: string | undefined;
  let logOrgId: string | null = null;
  let logAction = "user-access-links";
  let logMetadata: Record<string, unknown> = {};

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
      .select("is_profix_admin, role, org_id")
      .eq("id", user.id)
      .single();
    const isProfixAdmin = caller?.is_profix_admin === true;
    const isOrgAdmin = caller?.role === "Admin";
    if (!isProfixAdmin && !isOrgAdmin) throw new Error("Forbidden");

    const body = await req.json() as {
      action: "status" | "resend_confirmation" | "copy_confirmation_link" | "send_password_reset" | "copy_password_reset_link";
      org_id?: string;
      user_id?: string;
    };
    logAction = `user-access-links:${body.action}`;

    // O fallback precisa ser um endereço que exista. O anterior apontava para
    // um GitHub Pages que foi removido, então sem SITE_URL definido o link do
    // e-mail levava o usuário a um 404. Este domínio é o do CNAME do repositório.
    const siteUrl = Deno.env.get("SITE_URL") || "https://portal.profinlab.com.br/";

    // ── Bulk status for every profile in an org ─────────────────────────────
    if (body.action === "status") {
      const orgId = body.org_id;
      if (!orgId) throw new Error("org_id é obrigatório");
      if (!isProfixAdmin && caller?.org_id !== orgId) throw new Error("Forbidden");
      logOrgId = orgId;

      const { data: orgProfiles, error: profilesErr } = await supabase
        .from("profiles")
        .select("id")
        .eq("org_id", orgId);
      if (profilesErr) throw new Error(profilesErr.message);

      const orgIds = new Set((orgProfiles || []).map((p) => p.id));

      // No org-scoped filter on the admin API — list once (this project's
      // user count comfortably fits one page) and keep only this org's rows.
      const { data: listData, error: listErr } = await supabase.auth.admin.listUsers({ perPage: 1000 });
      if (listErr) throw new Error(listErr.message);

      const statuses = (listData?.users || [])
        .filter((u) => orgIds.has(u.id))
        .map((u) => ({
          id: u.id,
          email_confirmed_at: u.email_confirmed_at ?? null,
          last_sign_in_at: u.last_sign_in_at ?? null,
        }));

      return new Response(
        JSON.stringify({ success: true, statuses }),
        { headers: { ...corsHeaders, "content-type": "application/json" } }
      );
    }

    // ── Everything below acts on one target user ────────────────────────────
    const targetUserId = body.user_id;
    if (!targetUserId) throw new Error("user_id é obrigatório");

    const { data: target, error: targetErr } = await supabase
      .from("profiles")
      .select("email, name, role, permissions, org_id")
      .eq("id", targetUserId)
      .single();
    if (targetErr || !target) throw new Error("Usuário não encontrado");
    if (!isProfixAdmin && caller?.org_id !== target.org_id) throw new Error("Forbidden");

    logOrgId = target.org_id;
    logMetadata = { target_user_id: targetUserId, target_email: target.email };

    const { data: authUser, error: getUserErr } = await supabase.auth.admin.getUserById(targetUserId);
    if (getUserErr || !authUser?.user) throw new Error("Conta do usuário não encontrada no Auth");
    const isConfirmed = !!authUser.user.email_confirmed_at;

    if (body.action === "resend_confirmation") {
      if (isConfirmed) throw new Error("Este usuário já confirmou o e-mail. Use redefinição de senha.");

      // Keep the allowlist current in case role/permissions changed since
      // the original invite — handle_new_user() only reads this row.
      const { error: pendingErr } = await supabase.from("pending_invites").upsert({
        email: target.email,
        org_id: target.org_id,
        role: target.role,
        permissions: target.permissions,
        invited_by: callerId,
      });
      if (pendingErr) throw new Error("Falha ao registrar convite: " + pendingErr.message);

      const inviteData = { org_id: target.org_id, name: target.name, role: target.role, permissions: target.permissions };
      const { error: inviteErr } = await supabase.auth.admin.inviteUserByEmail(target.email, {
        redirectTo: siteUrl,
        data: inviteData,
      });

      if (inviteErr) {
        // Some GoTrue versions refuse to re-invite an existing-but-unconfirmed
        // user outright. Delete the stale unconfirmed account and its profile
        // (mirrors delete-user's "profile first" order) and invite fresh —
        // still ends in a real email send, not a silent no-op.
        console.error("resend_confirmation: inviteUserByEmail failed, retrying via delete+reinvite:", inviteErr.message);
        await supabase.from("profiles").delete().eq("id", targetUserId);
        await supabase.auth.admin.deleteUser(targetUserId);

        const { error: retryErr } = await supabase.auth.admin.inviteUserByEmail(target.email, {
          redirectTo: siteUrl,
          data: inviteData,
        });
        if (retryErr) throw new Error(retryErr.message);
      }

      await supabase.from("logs").insert({ org_id: logOrgId, action: logAction, user_id: callerId, status: "success", metadata: logMetadata });
      return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, "content-type": "application/json" } });
    }

    if (body.action === "copy_confirmation_link") {
      if (isConfirmed) throw new Error("Este usuário já confirmou o e-mail. Use redefinição de senha.");

      const { data: link, error: linkErr } = await supabase.auth.admin.generateLink({
        type: "invite",
        email: target.email,
        options: { redirectTo: siteUrl, data: { org_id: target.org_id, name: target.name, role: target.role, permissions: target.permissions } },
      });
      if (linkErr || !link) throw new Error(linkErr?.message || "Erro ao gerar link de confirmação");

      await supabase.from("logs").insert({ org_id: logOrgId, action: logAction, user_id: callerId, status: "success", metadata: logMetadata });
      return new Response(
        JSON.stringify({
          success: true,
          link: link.properties?.action_link,
          safe_link: safeAccessLink(siteUrl, link.properties?.hashed_token, "invite"),
        }),
        { headers: { ...corsHeaders, "content-type": "application/json" } }
      );
    }

    if (body.action === "send_password_reset") {
      if (!isConfirmed) throw new Error("Este usuário ainda não confirmou o e-mail. Use reenvio de confirmação.");

      // Uses the anon-keyed client, same as the login page's own "forgot
      // password" flow — resetPasswordForEmail is a public, unauthenticated
      // endpoint by design, not an admin API.
      const { error: resetErr } = await userClient.auth.resetPasswordForEmail(target.email, { redirectTo: siteUrl });
      if (resetErr) throw new Error(resetErr.message);

      await supabase.from("logs").insert({ org_id: logOrgId, action: logAction, user_id: callerId, status: "success", metadata: logMetadata });
      return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, "content-type": "application/json" } });
    }

    if (body.action === "copy_password_reset_link") {
      if (!isConfirmed) throw new Error("Este usuário ainda não confirmou o e-mail. Use reenvio de confirmação.");

      const { data: link, error: linkErr } = await supabase.auth.admin.generateLink({
        type: "recovery",
        email: target.email,
        options: { redirectTo: siteUrl },
      });
      if (linkErr || !link) throw new Error(linkErr?.message || "Erro ao gerar link de redefinição");

      await supabase.from("logs").insert({ org_id: logOrgId, action: logAction, user_id: callerId, status: "success", metadata: logMetadata });
      return new Response(
        JSON.stringify({
          success: true,
          link: link.properties?.action_link,
          safe_link: safeAccessLink(siteUrl, link.properties?.hashed_token, "recovery"),
        }),
        { headers: { ...corsHeaders, "content-type": "application/json" } }
      );
    }

    throw new Error("Ação inválida");
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("user-access-links caught:", msg);
    try {
      const supabase = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
      );
      await supabase.from("logs").insert({
        org_id: logOrgId, action: logAction, user_id: callerId ?? null,
        status: "error", error_text: msg, metadata: logMetadata,
      });
    } catch (_logErr) {
      // Best-effort — never let logging failure mask the real error response.
    }
    return new Response(
      JSON.stringify({ error: msg }),
      { status: 500, headers: { ...corsHeaders, "content-type": "application/json" } }
    );
  }
});
