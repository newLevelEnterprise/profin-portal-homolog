/**
 * Smoke tests against the real files, served the way GitHub Pages serves them.
 *
 * Two groups, kept apart on purpose:
 *
 *  - Local: everything that depends only on this repository. These must always
 *    pass; a failure here is a real defect.
 *  - Network: the session guards, which need the Supabase project itself.
 *    supabase-js is no longer one of these — it is vendored, so it loads
 *    offline. On a restricted network these skip with an explicit reason
 *    instead of failing for the wrong one — a red test nobody can act on is
 *    worse than no test.
 *
 * No credentials needed. The authenticated journey lives in journey.spec.js.
 */
import { expect, test } from "@playwright/test";

/** Pages that live inside the app shell and must never render standalone. */
const SHELL_PAGES = [
  "dashboard.html",
  "resultados.html",
  "documents.html",
  "settings.html",
  "knowledge.html",
  "logs.html",
];

/**
 * O supabase-js é servido pelo próprio site desde que foi vendorizado, então
 * isto deixou de depender de rede externa. A checagem continua porque um erro
 * de caminho ou um arquivo corrompido teriam o mesmo efeito.
 *
 * @param {import("@playwright/test").Page} page
 */
async function supabaseSdkAvailable(page) {
  await page.goto("/index.html");
  await page.waitForLoadState("domcontentloaded");
  return page.evaluate(() => typeof window.supabase?.createClient === "function");
}

test.describe("página de login (local)", () => {
  test("mostra o formulário com e-mail e senha", async ({ page }) => {
    await page.goto("/index.html");
    await expect(page.locator("#loginForm")).toBeVisible();
    await expect(page.locator('input[type="email"]').first()).toBeVisible();
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
  });

  test("não referencia nenhum asset local inexistente", async ({ page }) => {
    /** @type {string[]} */
    const notFound = [];
    page.on("response", (response) => {
      // Only our own origin: a blocked or slow CDN is a different problem and
      // must not be reported as a broken reference in this repository.
      if (response.status() === 404 && response.url().includes("localhost")) {
        notFound.push(response.url());
      }
    });

    for (const target of ["index.html", "admin-login.html", "app-shell.html"]) {
      await page.goto(`/${target}`);
      await page.waitForLoadState("domcontentloaded");
    }

    expect(notFound).toEqual([]);
  });
});

// Este teste já documentou o problema oposto: o portal carregava supabase-js
// de um CDN, e um CDN fora do ar ou bloqueado deixava ninguém entrar. Agora
// ele guarda a correção — nenhuma página pode voltar a depender de script de
// terceiro sem que este teste caia.
test.describe("dependência externa", () => {
  const PAGINAS = ["index.html", "admin-login.html", "app-shell.html", "backoffice.html"];

  for (const pagina of PAGINAS) {
    test(`${pagina} não carrega script de origem externa`, async ({ page }) => {
      await page.goto(`/${pagina}`);
      const externos = await page.evaluate(() =>
        Array.from(document.querySelectorAll("script[src]"))
          .map((s) => s.getAttribute("src") ?? "")
          .filter((src) => /^https?:/.test(src))
      );
      expect(externos).toEqual([]);
    });
  }
});

test.describe("guarda de sessão", () => {
  test.beforeEach(async ({ page }) => {
    test.skip(
      !(await supabaseSdkAvailable(page)),
      "supabase-js não carregou — as guardas de sessão não têm como rodar."
    );
  });

  // A page rendered outside the shell has no sidebar and no navigation, which
  // has shipped as a bug before. The guard in each page's <head> prevents it.
  for (const target of SHELL_PAGES) {
    test(`${target} aberta direta não fica sozinha na tela`, async ({ page }) => {
      await page.goto(`/${target}`);
      await page.waitForURL(/app-shell\.html|index\.html/, { timeout: 15_000 });
      expect(page.url()).not.toMatch(new RegExp(`/${target}$`));
    });
  }

  test("o shell sem sessão devolve o visitante para o login", async ({ page }) => {
    await page.goto("/app-shell.html");
    await page.waitForURL(/index\.html/, { timeout: 15_000 });
    await expect(page.locator("#loginForm")).toBeVisible();
  });

  test("o backoffice sem sessão devolve para o login administrativo", async ({ page }) => {
    await page.goto("/backoffice.html");
    await page.waitForURL(/admin-login\.html/, { timeout: 15_000 });
  });
});
