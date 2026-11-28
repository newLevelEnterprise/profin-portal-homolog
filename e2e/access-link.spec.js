/**
 * O link de acesso não pode ser gasto por quem só abre a página.
 *
 * Em 08/10 um link de redefinição foi gasto 3,5 s depois de gerado — antes de
 * chegar à pessoa — porque o link antigo é consumido pelo primeiro GET, e a
 * pré-visualização do WhatsApp faz esse GET. O link seguro traz o token no
 * fragmento e a página só chama /auth/v1/verify no clique. Este teste prova
 * isso no navegador, contando as chamadas: nenhuma na carga, uma no clique.
 *
 * Toda chamada ao Supabase é interceptada; nada sai para a rede.
 */
import { expect, test } from "@playwright/test";

const TOKEN = "a3f9c2d4e5b6a7980c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d";
const SUPABASE = "https://seu-projeto.supabase.co";

/** Um JWT sintaticamente válido; ninguém aqui confere a assinatura. */
function fakeJwt() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "u-1", exp, role: "authenticated" })}.assinatura`;
}

/**
 * @param {import("@playwright/test").Page} page
 * @param {"expired" | "ok"} verifyOutcome
 */
async function routeSupabase(page, verifyOutcome) {
  const calls = { verify: 0 };

  await page.route(`${SUPABASE}/auth/v1/verify**`, async (route) => {
    calls.verify += 1;
    if (verifyOutcome === "expired") {
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ code: 403, error_code: "otp_expired", msg: "Email link is invalid or has expired" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        access_token: fakeJwt(),
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: "refresh-falso",
        user: { id: "u-1", aud: "authenticated", role: "authenticated", email: "maria@exemplo.com.br" },
      }),
    });
  });

  // showSetPasswordForm busca o nome no perfil; qualquer outra chamada fica
  // vazia em vez de sair para a rede.
  await page.route(`${SUPABASE}/rest/v1/**`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ name: "Maria" }) }),
  );

  return calls;
}

test("abrir o link não gasta o token", async ({ page }) => {
  const calls = await routeSupabase(page, "ok");

  await page.goto(`/index.html#token_hash=${TOKEN}&type=recovery`);
  await expect(page.locator("#accessGateSubmit")).toBeVisible();

  // Tempo de sobra para qualquer chamada assíncrona da carga acontecer.
  await page.waitForTimeout(1500);
  expect(calls.verify).toBe(0);
  await expect(page).toHaveURL(/index\.html/);
});

test("o clique valida o link e pede a senha, sem pular para o app", async ({ page }) => {
  const calls = await routeSupabase(page, "ok");

  // Convite é o caso traiçoeiro: verifyOtp dispara SIGNED_IN, e o handler
  // antigo mandava a pessoa para app-shell.html sem nunca ter escolhido senha.
  await page.goto(`/index.html#token_hash=${TOKEN}&type=invite`);
  await page.locator("#accessGateSubmit").click();

  await expect(page.locator("#setPasswordForm")).toBeVisible();
  expect(calls.verify).toBe(1);
  await expect(page).toHaveURL(/index\.html$/);
  // O token sai da barra de endereço: recarregar não pode tentar de novo.
  expect(new URL(page.url()).hash).toBe("");
});

test("link já usado explica o que aconteceu e o que fazer", async ({ page }) => {
  const calls = await routeSupabase(page, "expired");

  await page.goto(`/index.html#token_hash=${TOKEN}&type=recovery`);
  await page.locator("#accessGateSubmit").click();

  await expect(page.locator("#accessGateError")).toContainText("já foi usado ou expirou");
  await expect(page.locator("#accessGateSubmit")).toBeHidden();
  expect(calls.verify).toBe(1);
});

// O link antigo, quando recusado pelo Supabase, volta com o erro no fragmento.
// Antes a página o ignorava e mostrava o login mudo.
test("erro devolvido pelo Supabase aparece na tela de login", async ({ page }) => {
  await routeSupabase(page, "ok");

  await page.goto(
    "/index.html#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
  );

  await expect(page.locator("#loginError")).toContainText("já foi usado ou expirou");
  await expect(page.locator("#loginForm")).toBeVisible();
});
