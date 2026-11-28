/**
 * Aba "Fluxo de caixa" (cashflow-view.js).
 *
 * Os arquivos reais rodam num navegador real, sem login: a página #p4 vem do
 * próprio dashboard.html, o Supabase é um dublê que responde a configuração
 * da organização e os títulos do ERP, e as transações entram pelo mesmo ponto
 * que o painel usa (ofGetAllClassifiedTransactions).
 */
import { expect, test } from "@playwright/test";

const ACCOUNTS = [
  { pluggy_account_id: "itau", pluggy_item_id: "i-itau", name: "Conta Corrente", number: "48173-4", type: "BANK", subtype: "CHECKING_ACCOUNT", balance: 10000 },
  { pluggy_account_id: "caixa", pluggy_item_id: "i-caixa", name: "Conta Corrente", number: "577218862-0", type: "BANK", subtype: "CHECKING_ACCOUNT", balance: 5000 },
  { pluggy_account_id: "zerada", pluggy_item_id: "i-caixa", name: "Poupança", number: "1-1", type: "BANK", subtype: "SAVINGS_ACCOUNT", balance: 0 },
  { pluggy_account_id: "cartao", pluggy_item_id: "i-itau", name: "Cartão", type: "CREDIT", subtype: "CREDIT_CARD", balance: 900 },
];

/** @param {Partial<Record<string, unknown>> & { id: string, amount: number }} t */
const tx = (t) => ({
  pluggy_account_id: "itau",
  pluggy_item_id: "i-itau",
  cashflow_ignore: false,
  cashflow_effective_amount: t.amount,
  cashflow_computed_at: "2026-10-01T00:00:00Z",
  ...t,
});

const TRANSACTIONS = [
  tx({ id: "rec-ca", date: "2026-09-02", amount: 8000, description: "TED RECEBIDA", counterparty_name: "C&A MODAS", cluster_label: "Clientes diversos" }),
  tx({ id: "rec-dia", date: "2026-09-16", amount: 2000, description: "PIX RECEBIDO", counterparty_name: "DIA BRASIL", cluster_label: "Clientes diversos", pluggy_account_id: "caixa", pluggy_item_id: "i-caixa" }),
  tx({ id: "lote", date: "2026-09-03", amount: -3000, description: "PAG FORNEC", cluster_label: "Pessoal temporário", pluggy_account_id: "caixa", pluggy_item_id: "i-caixa" }),
  tx({ id: "folha", date: "2026-09-05", amount: -4000, description: "SISPAG SALARIOS 123.456.789-01", counterparty_name: "JOAO DA SILVA", counterparty_document: "12345678901", cluster_label: "Pessoal interno" }),
  tx({ id: "tarifa", date: "2026-09-20", amount: -50, description: "TARIFA PACOTE PJ", cluster_label: "Despesas financeiras" }),
  // transferência entre contas próprias: muda o saldo de cada conta, não é entrada nem saída
  tx({ id: "transf-out", date: "2026-09-10", amount: -1000, description: "TED MESMA TITULARIDADE", cashflow_ignore: true, cashflow_effective_amount: 0 }),
  tx({ id: "transf-in", date: "2026-09-10", amount: 1000, description: "TED MESMA TITULARIDADE", cashflow_ignore: true, cashflow_effective_amount: 0, pluggy_account_id: "caixa", pluggy_item_id: "i-caixa" }),
  // depois do período: entra no caminho de volta do saldo, não no período
  tx({ id: "outubro", date: "2026-10-02", amount: 500, description: "TED RECEBIDA", counterparty_name: "C&A MODAS", cluster_label: "Clientes diversos" }),
];

const TITLES = [
  { id: "t1", matched_transaction_id: "lote", supplier: "COOPERATIVA AURORA 027129-C", amount: 2000 },
  { id: "t2", matched_transaction_id: "lote", supplier: "IFOOD.COM 027211-C", amount: 1000 },
];

/** @param {import("@playwright/test").Page} page @param {{ enabled: boolean }} options */
async function openView(page, { enabled }) {
  // Página em branco, e não index.html: lá o supabase-client.js declara
  // `const supabaseClient`, e uma const global não deixa o dublê entrar.
  await page.route("**/cv-blank.html", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>" })
  );
  await page.goto("/cv-blank.html");
  const html = await (await page.request.get("/dashboard.html")).text();
  const p4 = html.slice(html.indexOf('<div class="page" id="p4">'), html.indexOf("<!-- /PAGE 5 -->"));
  expect(p4.length).toBeGreaterThan(100);

  await page.evaluate(({ markup }) => {
    document.body.className = "dashboard-page";
    document.body.innerHTML = `
      <nav class="tabnav"><div class="tab active">Visão geral</div><div class="tab" id="cvTab" hidden>Fluxo de caixa</div></nav>
      <div class="page" id="p0"></div>${markup}`;
    document.getElementById("p4")?.classList.add("active");
  }, { markup: p4 });
  await page.addStyleTag({ url: "/style.css" });
  await page.addScriptTag({ url: "/vendor/chart.umd.min.js" });
  await page.addScriptTag({ url: "/openfinance-dashboard.js" });
  await page.addScriptTag({ url: "/cashflow-view.js" });

  await page.evaluate(({ accounts, transactions, titles, enabled: on }) => {
    /** @type {any} */ const w = window;
    const query = () => {
      /** @type {any} */
      const q = {
        select: () => q, eq: () => q, not: () => q, gte: () => q, lte: () => q, order: () => q,
        range: async () => ({ data: titles, error: null }),
        maybeSingle: async () => ({ data: { cash_view_enabled: on }, error: null }),
        then: (/** @type {(v: unknown) => unknown} */ resolve) => Promise.resolve({ count: titles.length, error: null }).then(resolve),
      };
      return q;
    };
    w.supabaseClient = { from: query };
    const data = {
      accounts,
      accountsById: new Map(accounts.map((/** @type {any} */ a) => [a.pluggy_account_id, a])),
      pluggyItems: [],
      pluggyItemsById: new Map([
        ["i-itau", { pluggy_item_id: "i-itau", connector_name: "Itaú Empresas" }],
        ["i-caixa", { pluggy_item_id: "i-caixa", connector_name: "Caixa Econômica" }],
      ]),
      transactions,
    };
    w.ofGetAllClassifiedTransactions = async () => data;
    w.ofSetDateRange("2026-09-01", "2026-09-30");
    w.__session = { orgId: "org-timbre" };
  }, { accounts: ACCOUNTS, transactions: TRANSACTIONS, titles: TITLES, enabled });

  await page.evaluate(() => /** @type {any} */ (window).cvSetupTab(/** @type {any} */ (window).__session));
}

test("organização sem a visão ligada não vê a aba", async ({ page }) => {
  await openView(page, { enabled: false });
  await expect(page.locator("#cvTab")).toBeHidden();
});

test("cards, gráfico, bancos, natureza e contrapartes contam a mesma história", async ({ page }) => {
  await openView(page, { enabled: true });
  await expect(page.locator("#cvTab")).toBeVisible();
  await page.evaluate(() => /** @type {any} */ (window).paintCashflowView(/** @type {any} */ (window).__session));

  // Saldo final em 30/09 = 10.000 + 5.000 − 500 (outubro). Inicial = final − líquido bruto de setembro (+2.950).
  const cards = page.locator("#cvCards");
  await expect(cards).toContainText("Saldo inicial");
  await expect(cards).toContainText("R$ 11.550,00");
  await expect(cards).toContainText("R$ 10.000,00");
  await expect(cards).toContainText("2 recebimento(s)");
  await expect(cards).toContainText("R$ 7.050,00");
  await expect(cards).toContainText("3 pagamento(s)");
  await expect(cards).toContainText("R$ 14.500,00");
  await expect(cards).not.toContainText("Inclui");
  await expect(page.locator('#cvGranularity [data-g="day"]')).toHaveClass(/on/);

  // Bancos: a transferência aparece em "Transf. e outros", e a conta zerada sem movimento fica escondida.
  const banks = page.locator("#cvBanks");
  await expect(banks).toContainText("Itaú Empresas");
  await banks.getByText("Caixa Econômica").click();
  await expect(banks).toContainText("577218862-0");
  await expect(banks).not.toContainText("Poupança");
  // A conta aberta continua aberta depois de redesenhar.
  await page.locator("#cvAllAccounts").check();
  await expect(banks).toContainText("Poupança");

  // Natureza: Entradas/Saídas → cluster.
  const nature = page.locator("#cvNature");
  await expect(nature).toContainText("Clientes diversos");
  await expect(nature).toContainText("Pessoal interno");

  // Pagamentos: folha agrupada sem expor o funcionário; lote repartido pelo ERP.
  const pagamentos = page.locator("#cvPagamentos");
  await expect(pagamentos).toContainText("Folha de pagamento");
  await expect(pagamentos).toContainText("COOPERATIVA AURORA");
  await expect(pagamentos).toContainText("2.000,00");
  await expect(pagamentos).toContainText("IFOOD.COM");
  await expect(pagamentos).not.toContainText("JOAO");
  await pagamentos.getByText("Folha de pagamento").click();
  await expect(pagamentos).toContainText("SISPAG SALARIOS ***");
  await expect(pagamentos).not.toContainText("123.456.789-01");
  await pagamentos.getByText("COOPERATIVA AURORA").click();
  await expect(pagamentos).toContainText("parte do lote de R$ 3.000,00");

  const recebimentos = page.locator("#cvRecebimentos");
  await expect(recebimentos.locator(".cv-row").first()).toContainText("C&A MODAS");
  await expect(page.locator("#cvRecebimentosSub")).toContainText("as 3 maiores somam 100%");

  if (process.env.CV_SCREENSHOT) {
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.screenshot({ path: process.env.CV_SCREENSHOT, fullPage: true });
  }
});

test("clicar numa barra detalha o intervalo, e clicar de novo volta ao período", async ({ page }) => {
  await openView(page, { enabled: true });
  await page.evaluate(() => /** @type {any} */ (window).paintCashflowView(/** @type {any} */ (window).__session));
  await page.locator('#cvGranularity [data-g="week"]').click();
  await expect(page.locator('#cvGranularity [data-g="week"]')).toHaveClass(/on/);

  // Semana de 01/09 a 06/09: só o recebimento da C&A, o lote e a folha.
  await page.evaluate(() => /** @type {any} */ (window).cvSetFocus({ key: "2026-08-31", from: "2026-09-01", to: "2026-09-06" }));
  await expect(page.locator("#cvFocus")).toBeVisible();
  await expect(page.locator("#cvFocusText")).toHaveText("Detalhando 01/09/2026 a 06/09/2026");
  await expect(page.locator("#cvCards")).toContainText("1 recebimento(s)");
  await expect(page.locator("#cvCards")).toContainText("2 pagamento(s)");
  await expect(page.locator("#cvRecebimentos")).not.toContainText("DIA BRASIL");

  await page.locator("#cvFocusClear").click();
  await expect(page.locator("#cvFocus")).toBeHidden();
  await expect(page.locator("#cvCards")).toContainText("2 recebimento(s)");
});
