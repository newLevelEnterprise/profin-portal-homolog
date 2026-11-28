// Recusa o projeto de produção e qualquer credencial de integração externa.
// Este arquivo existe só no repositório de homologação.

const PRODUCTION_REF = "xsdsfgvwwotxwibrsmnt";

const BLOCKED_SECRETS = [
  "PLUGGY_CLIENT_ID",
  "PLUGGY_CLIENT_SECRET",
  "PLUGGY_WEBHOOK_SECRET",
  "ASAAS_API_KEY",
  "ASAAS_API_KEY_PRODUCTION",
  "ASAAS_API_KEY_SANDBOX",
  "ASAAS_WEBHOOK_TOKEN",
  "ASAAS_WEBHOOK_TOKEN_PRODUCTION",
  "ASAAS_WEBHOOK_TOKEN_SANDBOX",
  "RESEND_API_KEY",
  "ANTHROPIC_API_KEY",
  "SYNC_CRON_SECRET",
  "CRON_SECRET",
  "SMTP_PASS",
];

export function assertHomologIsolation(): void {
  const url = Deno.env.get("SUPABASE_URL") || "";
  if (url.includes(PRODUCTION_REF)) {
    throw new Error("Bloqueado: homologação não pode usar o projeto de produção.");
  }
  if (Deno.env.get("HOMOLOG_DISABLE_EXTERNAL") !== "1") {
    throw new Error("Bloqueado: defina HOMOLOG_DISABLE_EXTERNAL=1 neste projeto.");
  }
  for (const name of BLOCKED_SECRETS) {
    if (Deno.env.get(name)) {
      throw new Error(`Bloqueado: homologação não pode ter ${name}.`);
    }
  }
}
