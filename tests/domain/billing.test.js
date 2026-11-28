import { describe, expect, it } from "vitest";
import {
  ACCESS_BLOCKED,
  ACCESS_OK,
  ACCESS_WARNING,
  billingAccess,
  blockDateFor,
  planPriceLabel,
} from "../../src/domain/billing.js";

/**
 * @param {Partial<import("../../src/contracts/billing.js").SubscriptionRecord>} over
 * @returns {import("../../src/contracts/billing.js").SubscriptionRecord}
 */
const sub = (over) => ({
  orgId: "org-1",
  planCode: "grupo",
  status: "active",
  billingMode: "portal",
  asaasCustomerId: null,
  asaasSubscriptionId: null,
  currentPeriodEnd: null,
  pastDueSince: null,
  suspendedAt: null,
  cancelAtPeriodEnd: false,
  cardBrand: null,
  cardLast4: null,
  ...over,
});

describe("billingAccess", () => {
  it("libera quem está em dia", () => {
    const access = billingAccess(sub({ status: "active" }), "2026-09-23", 7);
    expect(access.state).toBe(ACCESS_OK);
    expect(access.blockOn).toBeNull();
  });

  it("libera a organização criada pelo backoffice, que não paga por aqui", () => {
    // 'trialing' é o estado de toda organização que já existia quando o
    // faturamento entrou. Bloquear essas seria derrubar cliente pagante.
    expect(billingAccess(sub({ status: "trialing" }), "2026-09-23", 7).state).toBe(ACCESS_OK);
  });

  it("avisa, sem bloquear, dentro da carência", () => {
    const access = billingAccess(sub({ status: "past_due", pastDueSince: "2026-09-20" }), "2026-09-23", 7);
    expect(access.state).toBe(ACCESS_WARNING);
    expect(access.blockOn).toBe("2026-09-27");
    expect(access.daysUntilBlock).toBe(4);
  });

  it("bloqueia no dia em que a carência termina", () => {
    const access = billingAccess(sub({ status: "past_due", pastDueSince: "2026-09-20" }), "2026-09-27", 7);
    expect(access.state).toBe(ACCESS_BLOCKED);
    expect(access.daysUntilBlock).toBe(0);
  });

  it("bloqueia quem já foi suspenso, independente da data", () => {
    const access = billingAccess(
      sub({ status: "suspended", pastDueSince: "2026-09-20", suspendedAt: "2026-10-12T00:00:00Z" }),
      "2026-09-21",
      7,
    );
    expect(access.state).toBe(ACCESS_BLOCKED);
  });

  it("bloqueia assinatura cancelada", () => {
    expect(billingAccess(sub({ status: "canceled" }), "2026-09-23", 7).state).toBe(ACCESS_BLOCKED);
  });

  it("trata past_due sem data de vencimento como aviso, nunca como bloqueio", () => {
    // Sem `past_due_since` não dá para saber quando a carência acaba. Errar
    // para o lado de deixar entrar: um bloqueio indevido custa mais caro que
    // um dia a mais de acesso.
    const access = billingAccess(sub({ status: "past_due", pastDueSince: null }), "2026-09-23", 7);
    expect(access.state).toBe(ACCESS_WARNING);
    expect(access.blockOn).toBeNull();
    expect(access.daysUntilBlock).toBeNull();
  });

  it("não explode quando a organização ainda não tem assinatura", () => {
    expect(billingAccess(null, "2026-09-23", 7).state).toBe(ACCESS_OK);
  });
});

describe("billingAccess com cobrança fora do portal", () => {
  // Cliente que paga boleto enviado pela ProFin. O portal não sabe se ele
  // pagou — não recebe webhook, não tem assinatura no Asaas. Qualquer aviso
  // de inadimplência que ele veja é o portal inventando um fato.

  it("nunca avisa nem bloqueia, mesmo com status de atraso", () => {
    const access = billingAccess(
      sub({ billingMode: "external", status: "past_due", pastDueSince: "2026-01-01" }),
      "2026-09-23",
      7,
    );
    expect(access.state).toBe(ACCESS_OK);
    expect(access.blockOn).toBeNull();
  });

  it("nunca bloqueia, mesmo com assinatura suspensa ou cancelada", () => {
    for (const status of /** @type {const} */ (["suspended", "canceled"])) {
      const access = billingAccess(
        sub({ billingMode: "external", status, pastDueSince: "2026-01-01" }),
        "2026-09-23",
        7,
      );
      expect(access.state).toBe(ACCESS_OK);
    }
  });

  it("volta a valer a régua normal quando a organização migra para o portal", () => {
    // Trocar o modo é o que liga a cobrança: nada além disso muda.
    const access = billingAccess(
      sub({ billingMode: "portal", status: "past_due", pastDueSince: "2026-09-20" }),
      "2026-09-30",
      7,
    );
    expect(access.state).toBe(ACCESS_BLOCKED);
  });
});

describe("blockDateFor", () => {
  it("soma os dias de carência ao vencimento", () => {
    expect(blockDateFor("2026-09-29", 7)).toBe("2026-10-06");
  });

  it("atravessa a virada do mês e do ano", () => {
    expect(blockDateFor("2026-12-29", 7)).toBe("2027-01-05");
  });

  it("com carência zero, bloqueia no próprio vencimento", () => {
    expect(blockDateFor("2026-09-29", 0)).toBe("2026-09-29");
  });

  it("devolve null para data ausente ou inválida", () => {
    expect(blockDateFor(null, 7)).toBeNull();
    expect(blockDateFor("ontem", 7)).toBeNull();
  });
});

describe("planPriceLabel", () => {
  /**
   * Intl separa "R$" do numero com U+00A0, nao com espaco comum. Mesmo helper
   * de tests/format/currency.test.js, escrito como escape para a diferenca
   * ficar visivel no codigo.
   *
   * @param {string} value
   * @returns {string}
   */
  const plain = (value) => value.replace(/\u00A0/g, " ");

  it("formata centavos em reais sem casa decimal quando é valor redondo", () => {
    expect(plain(planPriceLabel(74900))).toBe("R$ 749");
    expect(plain(planPriceLabel(179900))).toBe("R$ 1.799");
  });

  it("mostra os centavos quando eles existem", () => {
    expect(plain(planPriceLabel(74950))).toBe("R$ 749,50");
  });

  it("devolve o travessão quando não há preço", () => {
    expect(planPriceLabel(null)).toBe("—");
  });
});

describe("cancelamento até o fim do período pago", () => {
  // Cancelar não é cortar na hora: o cliente pagou o mês e o mês é dele. O
  // Asaas para de cobrar, e o acesso segue até a data que já estava paga.
  it("mantém o acesso enquanto o período pago não venceu", () => {
    const access = billingAccess(
      sub({ status: "active", cancelAtPeriodEnd: true, currentPeriodEnd: "2026-10-20" }),
      "2026-09-27",
      7,
    );
    expect(access.state).toBe(ACCESS_OK);
    expect(access.blockOn).toBe("2026-10-20");
    expect(access.daysUntilBlock).toBe(23);
  });

  it("bloqueia no dia em que o período pago vence", () => {
    const access = billingAccess(
      sub({ status: "active", cancelAtPeriodEnd: true, currentPeriodEnd: "2026-10-20" }),
      "2026-10-20",
      7,
    );
    expect(access.state).toBe(ACCESS_BLOCKED);
    expect(access.daysUntilBlock).toBe(0);
  });

  it("segue bloqueado depois do vencimento", () => {
    expect(
      billingAccess(
        sub({ status: "active", cancelAtPeriodEnd: true, currentPeriodEnd: "2026-10-20" }),
        "2026-11-02",
        7,
      ).state,
    ).toBe(ACCESS_BLOCKED);
  });

  // Sem data não dá para saber quando o período acaba, e cortar por falta de
  // informação tira o cliente de dentro dos próprios dados financeiros.
  it("libera quando não há data de fim conhecida", () => {
    const access = billingAccess(
      sub({ status: "active", cancelAtPeriodEnd: true, currentPeriodEnd: null }),
      "2026-09-27",
      7,
    );
    expect(access.state).toBe(ACCESS_OK);
  });

  // A carência de inadimplência é outra régua: aqui não houve atraso, houve
  // um pedido de saída. Somar dias de graça daria acesso não pago.
  it("não soma carência ao fim do período", () => {
    const access = billingAccess(
      sub({ status: "active", cancelAtPeriodEnd: true, currentPeriodEnd: "2026-10-20" }),
      "2026-10-21",
      30,
    );
    expect(access.state).toBe(ACCESS_BLOCKED);
  });

  it("cobrança externa ignora o pedido de cancelamento, como ignora o resto", () => {
    const access = billingAccess(
      sub({ billingMode: "external", cancelAtPeriodEnd: true, currentPeriodEnd: "2026-01-01" }),
      "2026-09-27",
      7,
    );
    expect(access.state).toBe(ACCESS_OK);
  });
});
