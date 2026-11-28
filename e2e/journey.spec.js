/**
 * The authenticated journey: login → dashboard → resultados.
 *
 * Requires a test account in a non-production organization:
 *
 *   E2E_EMAIL=... E2E_PASSWORD=... npm run test:e2e
 *
 * Without those variables the suite skips rather than fails, so the smoke
 * tests stay useful to anyone who does not have credentials at hand.
 */
import { expect, test } from "@playwright/test";

const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;

test.skip(
  !EMAIL || !PASSWORD,
  "Defina E2E_EMAIL e E2E_PASSWORD para rodar a jornada autenticada."
);

test.beforeEach(async ({ page }) => {
  await page.goto("/index.html");
  await page.locator('input[type="email"]').first().fill(/** @type {string} */ (EMAIL));
  await page.locator('input[type="password"]').first().fill(/** @type {string} */ (PASSWORD));
  await page.locator("#loginForm button[type=submit]").click();
  await page.waitForURL(/app-shell\.html/, { timeout: 30_000 });
});

test("o shell renderiza a sidebar com os itens permitidos", async ({ page }) => {
  await expect(page.locator("#sidebarNav .sidebar-link").first()).toBeVisible();
});

// The panel that exists because a broken connection is invisible otherwise.
test("a saúde das conexões bancárias aparece na sidebar", async ({ page }) => {
  await expect(page.locator("#accountHealthSlot .conn-health")).toBeVisible({ timeout: 30_000 });
});

test("o dashboard carrega dentro do shell, não numa aba solta", async ({ page }) => {
  const frame = page.frameLocator('iframe[name="contentFrame"]');
  await expect(frame.locator("body")).toBeVisible();
  expect(page.url()).toContain("app-shell.html");
});

test("nenhum erro de página durante a navegação entre as telas", async ({ page }) => {
  /** @type {string[]} */
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  for (const target of ["resultados.html", "documents.html", "dashboard.html"]) {
    await page.goto(`/app-shell.html?page=${target}`);
    await page.waitForLoadState("networkidle");
  }

  expect(errors).toEqual([]);
});
