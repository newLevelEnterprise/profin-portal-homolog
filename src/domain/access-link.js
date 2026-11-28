/**
 * O que a página de login faz com o fragmento da URL.
 *
 * Três formatos chegam ali, e cada um pede um comportamento:
 *
 * - `#token_hash=…&type=recovery|invite` — o link seguro
 *   (`supabase/functions/_shared/access-link.ts`). O token **ainda não foi
 *   gasto**: a página mostra um botão e só valida no clique.
 * - `#access_token=…&type=…` — o link antigo, que todo e-mail já enviado usa.
 *   O Supabase já gastou o token e entregou a sessão; nada a fazer além de
 *   seguir como antes.
 * - `#error=…&error_code=…` — o Supabase recusou o link (usado ou expirado).
 *   Antes a página ignorava isso e mostrava o login mudo, e a pessoa concluía
 *   que o sistema estava quebrado.
 *
 * `script.js` espelha as duas funções abaixo, porque os arquivos da raiz não
 * importam módulo. As funções são autocontidas de propósito:
 * o teste compara os corpos, e assim compara também as regras.
 */

/**
 * @typedef {{ kind: "token", tokenHash: string, type: "recovery" | "invite" }
 *   | { kind: "legacy", type: string }
 *   | { kind: "error", code: string }
 *   | { kind: "none" }} AccessFragment
 */

/**
 * @param {string | null | undefined} hash `window.location.hash`
 * @returns {AccessFragment}
 */
export function parseAccessFragment(hash) {
  const params = new URLSearchParams(String(hash || "").replace(/^#/, ""));

  const error = params.get("error_code") || params.get("error");
  if (error) return { kind: "error", code: error };

  if (params.get("access_token")) return { kind: "legacy", type: params.get("type") || "" };

  const tokenHash = params.get("token_hash") || "";
  const type = params.get("type");
  if (/^[A-Za-z0-9_-]{16,256}$/.test(tokenHash) && (type === "recovery" || type === "invite")) {
    return { kind: "token", tokenHash, type };
  }

  return { kind: "none" };
}

/**
 * @param {string | null | undefined} code `error_code` do Supabase Auth
 * @returns {string} mensagem para a pessoa, dizendo o que fazer
 */
export function accessErrorMessage(code) {
  if (code === "otp_expired") {
    return "Este link já foi usado ou expirou. Peça um novo ao administrador da sua organização, ou use “Primeiro acesso ou esqueceu a senha?” abaixo.";
  }
  return "Não foi possível validar este link. Peça um novo ao administrador da sua organização.";
}
