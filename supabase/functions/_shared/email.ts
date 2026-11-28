/**
 * Envio de e-mail transacional a partir de uma Edge Function.
 *
 * Por que isto existe: os e-mails de convite saem pelo SMTP configurado no
 * Supabase Auth, que a função não enxerga — aquele canal só atende os
 * templates do próprio Auth. O código de verificação do cadastro é enviado
 * antes de existir qualquer usuário, então precisa de um caminho próprio.
 *
 * Dois backends, escolhidos por variável de ambiente, nesta ordem:
 *
 *   RESEND_API_KEY  → API HTTPS da Resend.
 *   SMTP_HOST/...   → SMTP direto, para reaproveitar a conta que já manda os
 *                     convites sem contratar mais um fornecedor.
 *
 * Nenhum dos dois configurado é erro explícito, e não silêncio: um cadastro
 * que não recebe o código trava sem deixar rastro.
 */
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Remetente no domínio verificado na Resend, `newlevelbr.com`.
 * `BILLING_EMAIL_FROM` sobrescreve isso no servidor. Um domínio não verificado
 * faz a Resend recusar o envio com remetente não autorizado.
 */
function fromAddress(): string {
  return Deno.env.get("BILLING_EMAIL_FROM") ?? "Nexus <nao-responda@newlevelbr.com>";
}

async function sendWithResend(message: EmailMessage, key: string): Promise<void> {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: fromAddress(),
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
    }),
  });

  if (!response.ok) {
    throw new Error(`Resend respondeu ${response.status}: ${await response.text()}`);
  }
}

async function sendWithSmtp(message: EmailMessage): Promise<void> {
  const host = Deno.env.get("SMTP_HOST");
  const user = Deno.env.get("SMTP_USER");
  const password = Deno.env.get("SMTP_PASS");
  if (!host || !user || !password) throw new Error("SMTP incompleto");

  const client = new SMTPClient({
    connection: {
      hostname: host,
      port: Number(Deno.env.get("SMTP_PORT") ?? "465"),
      tls: Deno.env.get("SMTP_TLS") !== "false",
      auth: { username: user, password },
    },
  });

  try {
    await client.send({
      from: fromAddress(),
      to: message.to,
      subject: message.subject,
      content: message.text,
      html: message.html,
    });
  } finally {
    await client.close();
  }
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  const resendKey = Deno.env.get("RESEND_API_KEY");
  if (resendKey) return await sendWithResend(message, resendKey);
  if (Deno.env.get("SMTP_HOST")) return await sendWithSmtp(message);
  throw new Error(
    "Nenhum canal de e-mail configurado: defina RESEND_API_KEY ou SMTP_HOST/SMTP_USER/SMTP_PASS",
  );
}

/**
 * Escapa texto que vai para dentro do HTML do e-mail. O nome vem de um
 * formulário público; sem isso, o e-mail vira um vetor de injeção de markup.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function verificationCodeEmail(code: string, minutes: number): { subject: string; html: string; text: string } {
  const safeCode = escapeHtml(code);
  return {
    subject: `${code} é o seu código de verificação — Nexus`,
    text:
      `Seu código de verificação é ${code}.\n\n` +
      `Ele vale por ${minutes} minutos. Se você não pediu este código, ignore esta mensagem.`,
    html: `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#0b0b12;font-family:Inter,Arial,sans-serif;color:#e8e8f0">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b12;padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#14141f;border:1px solid rgba(255,255,255,.10);border-radius:16px;padding:32px">
        <tr><td style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#8f8fa8;padding-bottom:8px">Nexus</td></tr>
        <tr><td style="font-size:20px;font-weight:700;padding-bottom:8px">Confirme seu e-mail</td></tr>
        <tr><td style="font-size:14px;line-height:1.6;color:#b9b9cd;padding-bottom:24px">Use o código abaixo para continuar o cadastro. Ele vale por ${minutes} minutos.</td></tr>
        <tr><td align="center" style="padding-bottom:24px">
          <div style="display:inline-block;font-size:32px;font-weight:800;letter-spacing:.32em;padding:16px 20px 16px 28px;background:#0b0b12;border:1px solid rgba(255,255,255,.14);border-radius:12px">${safeCode}</div>
        </td></tr>
        <tr><td style="font-size:12px;line-height:1.6;color:#8f8fa8">Se você não pediu este código, pode ignorar esta mensagem — nenhuma conta é criada sem ele.</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`,
  };
}
