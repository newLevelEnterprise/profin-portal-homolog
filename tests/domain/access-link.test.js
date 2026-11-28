import { describe, expect, it } from "vitest";

import { accessErrorMessage, parseAccessFragment } from "../../src/domain/access-link.js";
import { safeAccessLink } from "../../supabase/functions/_shared/access-link.ts";

const HASH = "a3f9c2d4e5b6a7980c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d";

describe("safeAccessLink", () => {
  it("leva para a página de login com o token no fragmento", () => {
    expect(safeAccessLink("https://portal.profinlab.com.br/", HASH, "recovery"))
      .toBe(`https://portal.profinlab.com.br/#token_hash=${HASH}&type=recovery`);
  });

  // O fragmento nunca sai do navegador: não vai para o log do GitHub Pages nem
  // vaza em Referer. Na query string iria.
  it("não põe o token na query string", () => {
    const link = String(safeAccessLink("https://portal.profinlab.com.br/", HASH, "invite"));
    expect(new URL(link).search).toBe("");
    expect(new URL(link).hash).toContain(HASH);
  });

  it("aceita SITE_URL sem barra final", () => {
    expect(safeAccessLink("https://portal.profinlab.com.br", HASH, "invite"))
      .toBe(`https://portal.profinlab.com.br/#token_hash=${HASH}&type=invite`);
  });

  it("descarta query e fragmento que viessem no SITE_URL", () => {
    expect(safeAccessLink("https://portal.profinlab.com.br/?x=1#y", HASH, "recovery"))
      .toBe(`https://portal.profinlab.com.br/#token_hash=${HASH}&type=recovery`);
  });

  // Devolver null deixa a função cair para o link antigo, que funciona — só é
  // vulnerável a pré-visualização. Lançar derrubaria o botão inteiro.
  it.each([
    ["site vazio", "", HASH, "recovery"],
    ["site sem protocolo web", "javascript:alert(1)", HASH, "recovery"],
    ["site inválido", "não é url", HASH, "recovery"],
    ["token vazio", "https://portal.profinlab.com.br/", "", "recovery"],
    ["token com caractere estranho", "https://portal.profinlab.com.br/", "abc&type=invite", "recovery"],
    ["tipo desconhecido", "https://portal.profinlab.com.br/", HASH, "magiclink"],
  ])("devolve null com %s", (_caso, site, token, tipo) => {
    expect(safeAccessLink(site, token, /** @type {any} */ (tipo))).toBeNull();
  });
});

describe("parseAccessFragment", () => {
  it("reconhece o link novo, que ainda não gastou o token", () => {
    expect(parseAccessFragment(`#token_hash=${HASH}&type=recovery`))
      .toEqual({ kind: "token", tokenHash: HASH, type: "recovery" });
    expect(parseAccessFragment(`#token_hash=${HASH}&type=invite`))
      .toEqual({ kind: "token", tokenHash: HASH, type: "invite" });
  });

  // O link que o Supabase manda hoje, e o de todo e-mail já enviado: o token já
  // foi gasto no servidor e a sessão vem pronta. Precisa continuar funcionando.
  it("reconhece o retorno do link antigo", () => {
    expect(parseAccessFragment("#access_token=x.y.z&refresh_token=r&type=recovery"))
      .toEqual({ kind: "legacy", type: "recovery" });
    expect(parseAccessFragment("#access_token=x.y.z&type=invite"))
      .toEqual({ kind: "legacy", type: "invite" });
  });

  it("reconhece o erro que o Supabase devolve no fragmento", () => {
    expect(parseAccessFragment(
      "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
    )).toEqual({ kind: "error", code: "otp_expired" });
  });

  it("usa o campo error quando não há error_code", () => {
    expect(parseAccessFragment("#error=access_denied")).toEqual({ kind: "error", code: "access_denied" });
  });

  it.each([
    ["vazio", ""],
    ["só #", "#"],
    ["âncora comum", "#topo"],
    ["token sem tipo", `#token_hash=${HASH}`],
    ["tipo desconhecido", `#token_hash=${HASH}&type=magiclink`],
    ["token com caractere estranho", "#token_hash=abc%26x&type=recovery"],
    ["nulo", null],
  ])("não reconhece nada em fragmento %s", (_caso, hash) => {
    expect(parseAccessFragment(/** @type {any} */ (hash))).toEqual({ kind: "none" });
  });

  it("aceita fragmento sem o # inicial", () => {
    expect(parseAccessFragment(`token_hash=${HASH}&type=recovery`).kind).toBe("token");
  });
});

describe("accessErrorMessage", () => {
  // A mensagem que faltava: sem ela a pessoa via só a tela de login e
  // concluía que o sistema estava quebrado.
  it("explica link usado ou expirado e diz o que fazer", () => {
    const msg = accessErrorMessage("otp_expired");
    expect(msg).toMatch(/já foi usado ou expirou/);
    expect(msg).toMatch(/administrador/);
  });

  it("tem mensagem genérica para código desconhecido ou ausente", () => {
    expect(accessErrorMessage("algo_novo")).toMatch(/não foi possível validar/i);
    expect(accessErrorMessage(null)).toMatch(/não foi possível validar/i);
  });
});

// script.js não importa módulo e por isso espelha as duas
// funções acima. Este teste é o que impede a cópia de divergir. As funções são
// autocontidas de propósito — sem constante de fora — para que comparar o
// corpo compare também as regras.
describe("paridade com script.js", () => {
  /** @param {string} path @param {string} name */
  const functionBody = async (path, name) => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    const start = source.search(new RegExp(`function ${name}\\(`));
    expect(start, `função ${name} não encontrada em ${path}`).toBeGreaterThan(-1);
    const open = source.indexOf("{", source.indexOf(")", start));
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
      if (source[i] === "{") depth += 1;
      else if (source[i] === "}" && (depth -= 1) === 0) return source.slice(open, i + 1);
    }
    throw new Error(`corpo de ${name} não fecha em ${path}`);
  };

  /** @param {string} body */
  const essence = (body) =>
    body
      .replace(/\/\/.*/g, "")
      .replace(/,(\s*[)\]}])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();

  it.each([
    ["parseAccessFragment", "parseAccessFragment"],
    ["accessErrorMessage", "accessErrorMessage"],
  ])("%s decide igual nos dois lugares", async (src, root) => {
    expect(essence(await functionBody("../../script.js", root)))
      .toBe(essence(await functionBody("../../src/domain/access-link.js", src)));
  });
});
