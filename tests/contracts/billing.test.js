import { describe, expect, it } from "vitest";
import {
  asHttpUrl,
  asIsoDay,
  parseInvoice,
  parsePlan,
  parsePlans,
  parseSubscription,
} from "../../src/contracts/billing.js";

describe("asHttpUrl", () => {
  it("aceita http e https", () => {
    expect(asHttpUrl("https://www.asaas.com/i/abc123")).toBe("https://www.asaas.com/i/abc123");
  });

  it("recusa javascript:, que é o motivo desta função existir", () => {
    expect(asHttpUrl("javascript:alert(1)")).toBeNull();
    expect(asHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
  });

  it("recusa texto que não é URL", () => {
    expect(asHttpUrl("ver no app")).toBeNull();
    expect(asHttpUrl(null)).toBeNull();
    expect(asHttpUrl(42)).toBeNull();
  });
});

describe("asIsoDay", () => {
  it("corta a hora de um timestamptz", () => {
    expect(asIsoDay("2026-09-29T03:00:00+00:00")).toBe("2026-09-29");
  });

  it("devolve null para o que não começa com uma data ISO", () => {
    expect(asIsoDay("29/09/2026")).toBeNull();
    expect(asIsoDay(null)).toBeNull();
  });
});

describe("parsePlan", () => {
  const row = {
    code: "grupo",
    name: "Grupo",
    monthly_cents: 74900,
    bank_account_limit: 10,
    company_limit: 3,
    user_limit: 8,
    highlight: "Recomendado",
    contact_only: false,
    sort_order: 2,
  };

  it("lê um plano completo", () => {
    const parsed = parsePlan(row);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.monthlyCents).toBe(74900);
    expect(parsed.value.highlight).toBe("Recomendado");
    expect(parsed.value.contactOnly).toBe(false);
  });

  it("recusa preço fracionário, que divergiria entre a tela e a fatura", () => {
    expect(parsePlan({ ...row, monthly_cents: 74900.5 }).ok).toBe(false);
  });

  it("recusa preço negativo e preço ausente", () => {
    expect(parsePlan({ ...row, monthly_cents: -1 }).ok).toBe(false);
    expect(parsePlan({ ...row, monthly_cents: null }).ok).toBe(false);
  });

  it("aceita limite nulo, que significa ilimitado", () => {
    const parsed = parsePlan({ ...row, bank_account_limit: null });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.bankAccountLimit).toBeNull();
  });
});

describe("parsePlans", () => {
  it("ordena por sort_order e descarta a linha quebrada sem derrubar o resto", () => {
    const { plans, errors } = parsePlans([
      { code: "b", name: "B", monthly_cents: 200, sort_order: 2 },
      { code: "quebrado", name: "Quebrado", monthly_cents: "muito", sort_order: 9 },
      { code: "a", name: "A", monthly_cents: 100, sort_order: 1 },
    ]);
    expect(plans.map((p) => p.code)).toEqual(["a", "b"]);
    expect(errors).toHaveLength(1);
  });

  it("não explode com um retorno que não é lista", () => {
    expect(parsePlans(null).plans).toEqual([]);
  });
});

describe("parseSubscription", () => {
  const row = {
    org_id: "org-1",
    plan_code: "grupo",
    status: "active",
    asaas_customer_id: "cus_1",
    asaas_subscription_id: "sub_1",
    current_period_end: "2026-10-29",
    past_due_since: null,
    suspended_at: null,
  };

  it("lê uma assinatura ativa", () => {
    const parsed = parseSubscription(row);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.status).toBe("active");
  });

  it("recusa um status que o cliente não conhece em vez de adivinhar", () => {
    const parsed = parseSubscription({ ...row, status: "paused" });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("paused");
  });

  it("exige organização e plano", () => {
    expect(parseSubscription({ ...row, org_id: null }).ok).toBe(false);
    expect(parseSubscription({ ...row, plan_code: "" }).ok).toBe(false);
  });
});

describe("parseInvoice", () => {
  const row = {
    id: "inv-1",
    asaas_payment_id: "pay_1",
    value_cents: 74900,
    due_date: "2026-09-29",
    paid_at: "2026-09-29T12:00:00Z",
    status: "RECEIVED",
    billing_type: "CREDIT_CARD",
    invoice_url: "https://www.asaas.com/i/abc",
    receipt_url: "javascript:alert(1)",
  };

  it("lê a cobrança e zera o link que não é http", () => {
    const parsed = parseInvoice(row);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.invoiceUrl).toBe("https://www.asaas.com/i/abc");
    expect(parsed.value.receiptUrl).toBeNull();
  });

  it("exige identificador no Asaas, que é a chave de idempotência", () => {
    expect(parseInvoice({ ...row, asaas_payment_id: null }).ok).toBe(false);
  });

  it("exige valor", () => {
    expect(parseInvoice({ ...row, value_cents: null }).ok).toBe(false);
  });
});

describe("parseSubscription — cancelamento e cartão", () => {
  /** @param {Record<string, unknown>} over */
  const row = (over) => ({
    org_id: "11111111-1111-4111-8111-111111111111",
    plan_code: "grupo",
    status: "active",
    billing_mode: "portal",
    ...over,
  });

  it("lê o pedido de cancelamento e os dados do cartão", () => {
    const parsed = parseSubscription(
      row({ cancel_at_period_end: true, card_brand: "VISA", card_last4: "4242" }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.cancelAtPeriodEnd).toBe(true);
    expect(parsed.value.cardBrand).toBe("VISA");
    expect(parsed.value.cardLast4).toBe("4242");
  });

  it("assume que não há pedido de cancelamento quando a coluna não vem", () => {
    const parsed = parseSubscription(row({}));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.cancelAtPeriodEnd).toBe(false);
    expect(parsed.value.cardBrand).toBeNull();
    expect(parsed.value.cardLast4).toBeNull();
  });

  // A trava que mantém a exceção dos dados de cartão sendo o que foi autorizado:
  // qualquer coisa que não sejam exatamente quatro dígitos não chega à tela.
  it.each([
    ["número inteiro", "4242424242424242"],
    ["com máscara", "**** 4242"],
    ["curto demais", "424"],
    ["não numérico", "abcd"],
    ["número", 4242],
  ])("recusa %s no campo dos quatro últimos", (_caso, valor) => {
    const parsed = parseSubscription(row({ card_last4: valor }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.cardLast4).toBeNull();
  });
});
