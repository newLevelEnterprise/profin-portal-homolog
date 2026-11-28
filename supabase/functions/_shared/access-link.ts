/**
 * O link de acesso que sobrevive a quem abre links sem ser a pessoa.
 *
 * O link que o Supabase gera (`/auth/v1/verify?token=…`) é gasto no primeiro
 * GET. Quem faz esse GET não precisa ser a pessoa: a pré-visualização do
 * WhatsApp busca o link no instante em que ele é colado, o antivírus de e-mail
 * corporativo abre todo link que chega, e o admin que "só testa" também. Em
 * 08/10 um link de redefinição foi gasto 3,5 s depois de gerado e um de
 * confirmação, 6 s depois; quem os recebeu caiu na tela de login sem aviso.
 *
 * Este link aponta para a página de login com o `token_hash` no fragmento. A
 * página mostra um botão e só chama `verifyOtp` quando ele é clicado — e
 * pré-visualização e antivírus fazem GET, não clicam. É o padrão que o
 * Supabase recomenda para provedores que varrem links.
 *
 * Fragmento, não query string: o fragmento nunca é enviado a servidor, então o
 * token não fica no log do GitHub Pages nem vaza em Referer.
 *
 * Puro e sem Deno, para o Vitest importar direto (ver tsconfig.json).
 */

export type AccessLinkType = "recovery" | "invite";

const TYPES: ReadonlySet<string> = new Set(["recovery", "invite"]);

/**
 * O `hashed_token` do GoTrue é hex. Aceitar só o alfabeto de token impede que
 * um valor inesperado injete outro parâmetro no fragmento (`&type=...`).
 */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,256}$/;

/**
 * @param siteUrl Origem pública do portal (`SITE_URL`), com ou sem barra final.
 * @param hashedToken `properties.hashed_token` devolvido por `generateLink`.
 * @returns O link seguro, ou `null` quando algum insumo não serve — quem chama
 *          continua entregando o link antigo, que funciona, só não resiste a
 *          pré-visualização. Lançar aqui derrubaria o botão inteiro.
 */
export function safeAccessLink(
  siteUrl: string | null | undefined,
  hashedToken: string | null | undefined,
  type: AccessLinkType,
): string | null {
  if (typeof siteUrl !== "string" || siteUrl.trim() === "") return null;
  if (typeof hashedToken !== "string" || !TOKEN_SHAPE.test(hashedToken)) return null;
  if (!TYPES.has(type)) return null;

  let base: URL;
  try {
    base = new URL(siteUrl.trim());
  } catch {
    return null;
  }
  if (base.protocol !== "https:" && base.protocol !== "http:") return null;

  base.search = "";
  base.hash = `token_hash=${hashedToken}&type=${type}`;
  return base.href;
}
