import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  KIND_CHECKING,
  KIND_CREDIT_CARD,
  KIND_OTHER,
  KIND_SAVINGS,
  accountKind,
  cashBalance,
  describeCashAccounts,
  isCreditCardAccount,
  openInvoiceBalance,
} from "../../src/domain/account-kinds.js";

/** @param {string} type @param {string} subtype @param {number|string} [balance] */
const conta = (type, subtype, balance = 0) => ({ type, subtype, balance });

describe("accountKind", () => {
  it("separa corrente, poupança e cartão pelo que a Pluggy manda", () => {
    expect(accountKind(conta("BANK", "CHECKING_ACCOUNT"))).toBe(KIND_CHECKING);
    expect(accountKind(conta("BANK", "SAVINGS_ACCOUNT"))).toBe(KIND_SAVINGS);
    expect(accountKind(conta("CREDIT", "CREDIT_CARD"))).toBe(KIND_CREDIT_CARD);
  });

  it("não assume caixa a partir de subtipo que não conhece", () => {
    expect(accountKind(conta("BANK", "ALGO_NOVO"))).toBe(KIND_OTHER);
    expect(accountKind(conta("BANK", ""))).toBe(KIND_OTHER);
    expect(accountKind(null)).toBe(KIND_OTHER);
  });

  it("ignora caixa e acento, porque o valor vem do provedor", () => {
    expect(accountKind(conta("bank", "checking_account"))).toBe(KIND_CHECKING);
    expect(accountKind(conta("Credit", "Credit_Card"))).toBe(KIND_CREDIT_CARD);
  });
});

describe("isCreditCardAccount", () => {
  // Esta função precisa decidir igual a `ofIsCreditCardAccount` de
  // supabase/functions/_shared/cashflow-classification.ts. Os casos abaixo são
  // os que aquela função reconhece; se um dia divergirem, a mesma conta seria
  // cartão para a regra de fatura e não-cartão para o saldo.
  it.each([
    ["type CREDIT", { type: "CREDIT", subtype: "CREDIT_CARD" }],
    ["subtype com credit", { type: "BANK", subtype: "CREDIT_CARD" }],
    ["type em português", { type: "CARTAO", subtype: "" }],
    ["nome com cartão", { type: "BANK", subtype: "", name: "Cartão Corporativo" }],
    ["nome com crédito", { type: "BANK", subtype: "", name: "Linha de Crédito" }],
    ["marketing name", { type: "BANK", subtype: "", marketing_name: "credit card gold" }],
  ])("reconhece cartão por %s", (_caso, account) => {
    expect(isCreditCardAccount(account)).toBe(true);
  });

  it.each([
    ["conta corrente", { type: "BANK", subtype: "CHECKING_ACCOUNT", name: "Conta corrente" }],
    ["poupança", { type: "BANK", subtype: "SAVINGS_ACCOUNT", name: "Banco Bradesco" }],
    // Casos reais da base: nenhum deles pode virar cartão por engano, ou um
    // saldo de verdade sai do caixa em silêncio.
    ["mastercard no nome da conta", { type: "BANK", subtype: "CHECKING_ACCOUNT", name: "ITAU EMPRESAS MASTERCARD" }],
    ["conta pré-paga", { type: "BANK", subtype: "CHECKING_ACCOUNT", marketing_name: "Nu Pagamentos S.A. (Conta Pré-paga)" }],
    ["sem conta", null],
  ])("não confunde %s com cartão", (_caso, account) => {
    expect(isCreditCardAccount(account)).toBe(false);
  });
});

describe("cashBalance", () => {
  it("soma só o que é dinheiro disponível", () => {
    expect(cashBalance([
      conta("BANK", "CHECKING_ACCOUNT", 1_000),
      conta("BANK", "SAVINGS_ACCOUNT", 250),
      conta("CREDIT", "CREDIT_CARD", 994.2),
    ])).toBe(1_250);
  });

  // A regressão que motivou o módulo: a fatura aberta do cartão entrava no
  // total por banco como se fosse caixa — e com o sinal trocado, porque a
  // Pluggy devolve dívida positiva.
  it("não conta fatura aberta como saldo", () => {
    expect(cashBalance([conta("CREDIT", "CREDIT_CARD", 994.2)])).toBe(0);
  });

  it("mantém o negativo da conta corrente, que é saldo de verdade", () => {
    expect(cashBalance([conta("BANK", "CHECKING_ACCOUNT", -641_999.54)])).toBe(-641_999.54);
  });

  it("aceita o numeric do Postgres, que chega como string", () => {
    expect(cashBalance([conta("BANK", "CHECKING_ACCOUNT", "88781.04")])).toBeCloseTo(88_781.04, 2);
  });

  // Um saldo ilegível virava NaN e contaminava o total, apagando a tela inteira
  // em vez de errar só uma linha.
  it("ignora saldo ilegível em vez de envenenar a soma", () => {
    expect(cashBalance([
      conta("BANK", "CHECKING_ACCOUNT", 100),
      conta("BANK", "CHECKING_ACCOUNT", /** @type {any} */ ("abc")),
      /** @type {any} */ ({ type: "BANK", subtype: "CHECKING_ACCOUNT" }),
    ])).toBe(100);
  });

  it.each([["nula", null], ["ausente", undefined], ["vazia", []]])(
    "devolve zero quando a lista é %s",
    (_caso, entrada) => {
      expect(cashBalance(entrada)).toBe(0);
    },
  );
});

describe("openInvoiceBalance", () => {
  it("soma a fatura dos cartões e nada mais", () => {
    expect(openInvoiceBalance([
      conta("CREDIT", "CREDIT_CARD", 994.2),
      conta("CREDIT", "CREDIT_CARD", 18.75),
      conta("BANK", "CHECKING_ACCOUNT", 1_000),
    ])).toBeCloseTo(1_012.95, 2);
  });

  it("é zero sem cartão, para a linha não aparecer", () => {
    expect(openInvoiceBalance([conta("BANK", "CHECKING_ACCOUNT", 1_000)])).toBe(0);
  });
});

describe("describeCashAccounts", () => {
  it("nomeia o tipo quando há um só", () => {
    expect(describeCashAccounts([conta("BANK", "CHECKING_ACCOUNT")])).toBe("1 conta corrente");
    expect(describeCashAccounts([conta("BANK", "SAVINGS_ACCOUNT")])).toBe("1 poupança");
  });

  it("pluraliza em português", () => {
    expect(describeCashAccounts([
      conta("BANK", "CHECKING_ACCOUNT"),
      conta("BANK", "CHECKING_ACCOUNT"),
    ])).toBe("2 contas correntes");
  });

  it("lista cada tipo separado, que é o ponto da mudança", () => {
    expect(describeCashAccounts([
      conta("BANK", "CHECKING_ACCOUNT"),
      conta("BANK", "SAVINGS_ACCOUNT"),
      conta("BANK", "SAVINGS_ACCOUNT"),
    ])).toBe("1 conta corrente, 2 poupanças");
  });

  it("mantém a ordem corrente → poupança → outras, independente da entrada", () => {
    expect(describeCashAccounts([
      conta("BANK", "ALGO_NOVO"),
      conta("BANK", "SAVINGS_ACCOUNT"),
      conta("BANK", "CHECKING_ACCOUNT"),
    ])).toBe("1 conta corrente, 1 poupança, 1 conta");
  });

  it("não conta cartão, que aparece com o valor da fatura", () => {
    expect(describeCashAccounts([
      conta("BANK", "CHECKING_ACCOUNT"),
      conta("CREDIT", "CREDIT_CARD"),
    ])).toBe("1 conta corrente");
  });

  // Um banco onde só o cartão foi importado continua na tabela: as compras dele
  // estão em Saídas. Mas ele não tem saldo, e dizer "0 contas" sugeriria erro.
  it("diz que é só cartão quando não há conta de saldo", () => {
    expect(describeCashAccounts([conta("CREDIT", "CREDIT_CARD")])).toBe("só cartão");
  });

  it("não inventa descrição para lista vazia", () => {
    expect(describeCashAccounts([])).toBe("");
    expect(describeCashAccounts(null)).toBe("");
  });
});

// Regra do projeto: regra de negócio tem uma implementação só. Esta tem duas por
// força maior — o navegador não importa um arquivo Deno/TS —, então o que
// impede a divergência é este teste, não a boa vontade de quem mexer.
describe("paridade com a regra do servidor", () => {
  /** @param {string} path @param {string} name */
  const functionBody = (path, name) => {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    const start = source.indexOf(`function ${name}(account)`);
    expect(start, `função ${name} não encontrada em ${path}`).toBeGreaterThan(-1);

    const open = source.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
      if (source[i] === "{") depth += 1;
      else if (source[i] === "}" && (depth -= 1) === 0) return source.slice(open, i + 1);
    }
    throw new Error(`corpo de ${name} não fecha em ${path}`);
  };

  // Comentários, espaço, vírgula final e o nome do helper de normalização
  // mudam com o formatador; a decisão, não.
  /** @param {string} body */
  const essence = (body) =>
    body
      .replace(/\/\/.*/g, "")
      .replace(/ofNormalizeRuleText/g, "normalize")
      .replace(/,(\s*[)\]}])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();

  it("isCreditCardAccount decide igual a ofIsCreditCardAccount", () => {
    expect(essence(functionBody("../../src/domain/account-kinds.js", "isCreditCardAccount")))
      .toBe(
        essence(
          functionBody(
            "../../supabase/functions/_shared/cashflow-classification.ts",
            "ofIsCreditCardAccount",
          ),
        ),
      );
  });
});
