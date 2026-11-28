import { describe, expect, it } from "vitest";

import { cardReference } from "../../supabase/functions/_shared/card-reference.ts";

/** @param {unknown} creditCard */
const pagamento = (creditCard) =>
  /** @type {{ creditCard?: import("../../supabase/functions/_shared/card-reference.ts").AsaasCardInfo | null }} */ ({
    creditCard,
  });

describe("cardReference", () => {
  it("lê bandeira e os quatro últimos", () => {
    expect(cardReference(pagamento({ creditCardBrand: "VISA", creditCardNumber: "4242" })))
      .toEqual({ brand: "VISA", last4: "4242" });
  });

  // A trava que importa: se o Asaas um dia mandar o número inteiro, ele não
  // atravessa esta função. É o único ponto por onde referência de cartão entra.
  it("recorta os quatro últimos de um número completo, nunca o guarda inteiro", () => {
    const { last4 } = cardReference(pagamento({ creditCardNumber: "4242424242424242" }));
    expect(last4).toBe("4242");
  });

  it("descarta separadores antes de recortar", () => {
    expect(cardReference(pagamento({ creditCardNumber: "**** **** **** 1881" })).last4).toBe("1881");
  });

  it("devolve nada quando o pagamento não foi no cartão", () => {
    expect(cardReference(pagamento(null))).toEqual({ brand: null, last4: null });
    expect(cardReference(pagamento(undefined))).toEqual({ brand: null, last4: null });
  });

  it("devolve nada quando não há dígitos suficientes para os quatro últimos", () => {
    expect(cardReference(pagamento({ creditCardNumber: "42" })).last4).toBeNull();
    expect(cardReference(pagamento({ creditCardNumber: "" })).last4).toBeNull();
  });

  it("trata bandeira vazia como ausente, para a tela não mostrar rótulo em branco", () => {
    expect(cardReference(pagamento({ creditCardBrand: "   ", creditCardNumber: "4242" })).brand)
      .toBeNull();
  });

  it("limita o tamanho da bandeira, que vem de fora e vai para a tela", () => {
    const { brand } = cardReference(pagamento({ creditCardBrand: "X".repeat(200), creditCardNumber: "4242" }));
    expect(brand).not.toBeNull();
    expect(String(brand).length).toBeLessThanOrEqual(40);
  });
});
