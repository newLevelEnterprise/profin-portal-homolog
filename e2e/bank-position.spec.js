/**
 * O que a posição por banco realmente desenha.
 *
 * Existe porque teste de unidade sobre a regra pura não pegou, duas vezes, um
 * defeito de saída no DOM: a ordem dos cards saiu embaralhada e uma faixa preta
 * nasceu de aninhamento errado, as duas com a lógica correta por baixo. Aqui o
 * arquivo real é carregado num navegador real e o HTML produzido é lido de
 * volta — sem login e sem Supabase, porque `ofRenderBankPosition` é função
 * pura de entrada para HTML.
 */
import { expect, test } from "@playwright/test";

/** @param {string} bank @param {string} type @param {string} subtype @param {number} balance */
const conta = (bank, type, subtype, balance) => ({
  pluggy_account_id: `${bank}-${subtype}-${balance}`,
  pluggy_item_id: bank,
  type,
  subtype,
  name: subtype === "CREDIT_CARD" ? "ITAU EMPRESAS MASTERCARD" : "Conta",
  balance,
  currency_code: "BRL",
});

// A composição real da Timbre em 04/10: corrente, poupança e um cartão com
// fatura aberta, no mesmo banco.
const CONTAS = [
  conta("itau", "BANK", "CHECKING_ACCOUNT", 10_000),
  conta("itau", "CREDIT", "CREDIT_CARD", 994.2),
  conta("bradesco", "BANK", "CHECKING_ACCOUNT", 60_730.84),
  conta("bradesco", "BANK", "SAVINGS_ACCOUNT", 250),
  conta("bradesco", "BANK", "SAVINGS_ACCOUNT", 0),
];

const ITENS = [
  { pluggy_item_id: "itau", connector_name: "Itaú Empresas" },
  { pluggy_item_id: "bradesco", connector_name: "Bradesco Empresas" },
];

/** Renderiza a tabela com o arquivo de produção e devolve o texto da tela. */
async function renderBankPosition(page, { accounts = CONTAS, transactions = [] } = {}) {
  await page.goto("/index.html");
  await page.addScriptTag({ url: "/openfinance-dashboard.js" });

  return await page.evaluate(
    ({ accounts, transactions, itens }) => {
      const host = document.createElement("div");
      host.innerHTML = `<div id="bankListTag"></div><div id="bankList"></div>`;
      document.body.appendChild(host);

      ofRenderBankPosition(accounts, new Map(itens.map((i) => [i.pluggy_item_id, i])), transactions, null);

      const bankList = document.getElementById("bankList");
      return {
        text: bankList.textContent.replace(/\s+/g, " ").trim(),
        linhas: [...bankList.querySelectorAll("tbody tr")].map((tr) =>
          [...tr.children].map((td) => td.textContent.replace(/\s+/g, " ").trim())
        ),
      };
    },
    { accounts, transactions, itens: ITENS }
  );
}

test("o saldo consolidado ignora a fatura do cartão", async ({ page }) => {
  const { linhas } = await renderBankPosition(page);

  // Itaú: só a conta corrente. Antes somava os 994,20 do cartão como caixa.
  const itau = linhas.find((linha) => linha[0].includes("Itaú Empresas"));
  expect(itau?.at(-1)).toBe("R$ 10.000,00");

  const total = linhas.find((linha) => linha[0] === "Total");
  expect(total?.at(-1)).toBe("R$ 70.980,84");
});

test("a fatura em aberto aparece, rotulada como dívida", async ({ page }) => {
  const { text } = await renderBankPosition(page);

  expect(text).toContain("Cartão: fatura aberta de R$ 994,20");
  expect(text).toContain("Fatura de cartão em aberto: R$ 994,20");
  expect(text).toContain("fica fora do saldo consolidado");
});

test("poupança e conta corrente aparecem separadas", async ({ page }) => {
  const { linhas } = await renderBankPosition(page);

  const bradesco = linhas.find((linha) => linha[0].includes("Bradesco Empresas"));
  expect(bradesco?.[0]).toContain("1 conta corrente, 2 poupanças");

  const itau = linhas.find((linha) => linha[0].includes("Itaú Empresas"));
  expect(itau?.[0]).toContain("1 conta corrente");
});

test("sem cartão, nenhuma linha de fatura é desenhada", async ({ page }) => {
  const { text } = await renderBankPosition(page, {
    accounts: [conta("itau", "BANK", "CHECKING_ACCOUNT", 10_000)],
  });

  expect(text).not.toContain("Fatura");
  expect(text).not.toContain("Cartão");
});

// Um banco de onde só o cartão foi importado continua na tabela: as compras
// dele estão em Saídas, e sumir com a linha esconderia a saída de caixa.
test("banco com só cartão continua na tabela, com saldo zero", async ({ page }) => {
  const { linhas } = await renderBankPosition(page, {
    accounts: [conta("itau", "CREDIT", "CREDIT_CARD", 994.2)],
  });

  const itau = linhas.find((linha) => linha[0].includes("Itaú Empresas"));
  expect(itau?.[0]).toContain("só cartão");
  expect(itau?.at(-1)).toBe("R$ 0,00");
});
