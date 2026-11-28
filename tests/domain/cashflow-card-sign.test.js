import { describe, expect, it } from "vitest";

// cashflow-classification.ts is untyped legacy Deno code kept out of tsc
// (tsconfig "exclude"); a literal import would pull it into the type check.
// A specifier in a variable keeps tsc out and still runs the real module.
const MODULE = "../../supabase/functions/_shared/cashflow-classification.ts";
const { cashSignedAmount, classifyTransactions } = await import(/* @vite-ignore */ MODULE);

const card = { pluggy_account_id: "card", type: "CREDIT", subtype: "CREDIT_CARD", name: "ITAU EMPRESAS MASTERCARD" };
const bank = { pluggy_account_id: "bank", type: "BANK", subtype: "CHECKING_ACCOUNT", name: "Conta" };
const accounts = new Map([["card", card], ["bank", bank]]);

/** @param {string} account @param {number} amount @param {string} description */
const tx = (account, amount, description) => ({ id: `${account}-${amount}`, pluggy_account_id: account, amount, description });

describe("sinal de caixa do cartão", () => {
  it("compra no cartão (positiva na Pluggy) é saída; estorno é entrada", () => {
    expect(cashSignedAmount({ amount: 149.9 }, card)).toBe(-149.9);
    expect(cashSignedAmount({ amount: -40 }, card)).toBe(40);
  });

  it("conta bancária não muda", () => {
    expect(cashSignedAmount({ amount: -500 }, bank)).toBe(-500);
    expect(cashSignedAmount({ amount: 300 }, bank)).toBe(300);
    expect(cashSignedAmount({ amount: 300 }, undefined)).toBe(300);
  });

  it("classifyTransactions grava a compra no cartão como valor efetivo negativo", () => {
    const [purchase, salary] = classifyTransactions(
      [tx("card", 149.9, "APPLE.COM/BILL"), tx("bank", -1200, "PIX ENVIADO FORNECEDOR")],
      accounts
    );
    expect(purchase.cashflow_ignore).toBe(false);
    expect(purchase.cashflow_effective_amount).toBe(-149.9);
    expect(salary.cashflow_effective_amount).toBe(-1200);
  });
});
