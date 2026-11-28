/**
 * Para onde o Asaas devolve o cliente depois que ele paga.
 *
 * Sem isso o checkout é porta de mão única: o cliente paga numa página do
 * Asaas e fica parado lá, sem caminho de volta ao portal, esperando um convite
 * que ele não sabe que vem. A página de cadastro já sabe retomar sozinha — o
 * identificador do pedido fica no `sessionStorage` e o passo de espera faz
 * polling — então basta trazer o navegador de volta para ela.
 *
 * Devolve `null` em vez de lançar quando a origem não serve. Quem chama trata
 * isso omitindo o retorno automático, e não derrubando o checkout: ficar sem a
 * volta automática é o comportamento que já existia; não conseguir pagar, não.
 */

/** Marca que a página lê para saber que está voltando do pagamento. */
export const SIGNUP_RETURN_FLAG = "retorno";

/**
 * @param siteUrl Origem pública do portal (`SITE_URL`), com ou sem barra final.
 * @returns URL absoluta de `cadastro.html`, ou `null` se `siteUrl` não servir.
 */
export function signupReturnUrl(siteUrl: string | null | undefined): string | null {
  if (typeof siteUrl !== "string" || siteUrl.trim() === "") return null;

  let parsed: URL;
  try {
    parsed = new URL(siteUrl.trim());
  } catch {
    return null;
  }

  // Só http(s). O valor vem de variável de ambiente, e uma origem `javascript:`
  // aqui viraria execução de script na volta do pagamento.
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;

  const target = new URL("cadastro.html", parsed);
  target.searchParams.set(SIGNUP_RETURN_FLAG, "1");
  return target.toString();
}
