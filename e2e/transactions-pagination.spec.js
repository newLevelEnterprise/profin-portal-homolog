/**
 * Paginação da lista de transações do Open Finance.
 *
 * A lista desenhava todas as linhas de uma vez. Aqui o arquivo real é
 * carregado num navegador real, sem login e sem Supabase, e a tabela é lida de
 * volta: 50 linhas por página, os botões navegam, e o Excel continua com todas
 * as transações filtradas, não só as da página.
 */
import { expect, test } from "@playwright/test";

const TOTAL = 120;

/** @param {number} i */
const tx = (i) => ({
  id: `tx-${i}`,
  pluggy_account_id: "acc-1",
  pluggy_item_id: "item-1",
  date: `2026-08-${String((i % 28) + 1).padStart(2, "0")}`,
  description: `PAGAMENTO ${i}`,
  amount: -(i + 1),
  cashflow_effective_amount: -(i + 1),
  cashflow_ignore: false,
  cashflow_computed_at: "2026-08-30T00:00:00Z",
  cluster_label: "Pessoal temporário",
  cluster_source: "erp",
  nature_category_name: "Operacional (FCO)",
  nature_source: "ai",
  ai_cashflow_type: "FCO",
});

test("lista de transações mostra 50 por página e navega", async ({ page }) => {
  await page.goto("/index.html");
  // The pager's click listener is bound when the script loads, as on the real
  // dashboard where the markup is already in the page.
  await page.evaluate(() => {
    const host = document.createElement("div");
    host.innerHTML = `
      <input type="checkbox" id="ofShowOnlyUnclassified">
      <div id="openFinanceTransactionsSub"></div>
      <div style="max-height:560px;overflow:auto"><table id="openFinanceTransactionsTable"></table></div>
      <div id="openFinanceTransactionsPagination"></div>`;
    document.body.appendChild(host);
  });
  await page.addScriptTag({ url: "/openfinance-dashboard.js" });

  const transactions = Array.from({ length: TOTAL }, (_, i) => tx(i));
  await page.evaluate((txs) => {
    const accounts = new Map([["acc-1", { pluggy_account_id: "acc-1", pluggy_item_id: "item-1", name: "Conta", type: "BANK", subtype: "CHECKING_ACCOUNT" }]]);
    const items = new Map([["item-1", { pluggy_item_id: "item-1", connector_name: "Itaú Empresas" }]]);
    ofRenderTransactions(txs, accounts, items);
  }, transactions);

  const rows = page.locator("#openFinanceTransactionsTable tbody tr");
  const pager = page.locator("#openFinanceTransactionsPagination");

  await expect(rows).toHaveCount(50);
  await expect(pager).toContainText("1–50 de 120 linhas");
  await expect(pager).toContainText("Página 1 de 3");
  await expect(pager.getByRole("button", { name: "Anterior" })).toBeDisabled();

  await pager.getByRole("button", { name: "Próxima" }).click();
  await expect(pager).toContainText("51–100 de 120 linhas");
  await expect(rows).toHaveCount(50);

  await pager.getByRole("button", { name: "Próxima" }).click();
  await expect(pager).toContainText("Página 3 de 3");
  await expect(rows).toHaveCount(TOTAL - 100);
  await expect(pager.getByRole("button", { name: "Próxima" })).toBeDisabled();

  // The export reads the whole filtered list, not the page on screen.
  expect(await page.evaluate(() => _ofVisibleTransactions.length)).toBe(TOTAL);

  // A fresh render (new period or filter) starts over at page 1.
  await page.evaluate(() => ofRenderTransactions(..._ofTxLastRenderArgs));
  await expect(pager).toContainText("Página 1 de 3");
});

test("lista com até 50 linhas não mostra paginação", async ({ page }) => {
  await page.goto("/index.html");
  await page.evaluate(() => {
    const host = document.createElement("div");
    host.innerHTML = `<input type="checkbox" id="ofShowOnlyUnclassified"><div id="openFinanceTransactionsSub"></div>
      <table id="openFinanceTransactionsTable"></table><div id="openFinanceTransactionsPagination"></div>`;
    document.body.appendChild(host);
  });
  await page.addScriptTag({ url: "/openfinance-dashboard.js" });
  await page.evaluate((txs) => ofRenderTransactions(txs, new Map(), new Map()), Array.from({ length: 30 }, (_, i) => tx(i)));
  await expect(page.locator("#openFinanceTransactionsTable tbody tr")).toHaveCount(30);
  await expect(page.locator("#openFinanceTransactionsPagination")).toBeEmpty();
});
