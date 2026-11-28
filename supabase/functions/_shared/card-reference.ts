/**
 * Bandeira e quatro últimos dígitos do cartão, ou nada.
 *
 * Arquivo próprio, sem nada do Deno, por dois motivos que andam juntos: é o
 * único ponto por onde referência de cartão entra no portal, e é onde o teste
 * consegue chegar — `asaas.ts` usa globais do Deno e fica fora do typecheck
 * (ver `exclude` em tsconfig.json).
 *
 * O recorte é o que mantém essa exceção sendo o que foi autorizado.
 * O Asaas manda os quatro últimos em `creditCardNumber`, mas se um dia mandar
 * o número inteiro, ele não atravessa esta função. O `check` da coluna
 * (20260927210000) é a segunda trava — uma só é a que falha.
 *
 * Número completo, CVV e validade nunca passam por aqui: o cartão é digitado
 * numa página hospedada do Asaas.
 */

/** O que o Asaas devolve do cartão usado numa cobrança. */
export interface AsaasCardInfo {
  creditCardBrand?: string | null;
  creditCardNumber?: string | null;
}

/**
 * @param payment Cobrança do Asaas, que pode ou não ter sido paga no cartão.
 */
export function cardReference(
  payment: { creditCard?: AsaasCardInfo | null },
): { brand: string | null; last4: string | null } {
  const raw = payment.creditCard;
  if (!raw) return { brand: null, last4: null };

  const digits = String(raw.creditCardNumber ?? "").replace(/\D/g, "");
  const brand = String(raw.creditCardBrand ?? "").trim();

  return {
    // A bandeira vem de fora e vai para a tela; o corte evita que um valor
    // absurdo estoure o layout da seção de pagamento.
    brand: brand === "" ? null : brand.slice(0, 40),
    last4: digits.length >= 4 ? digits.slice(-4) : null,
  };
}
