import { describe, expect, it } from "vitest";

import {
  SIGNUP_RETURN_FLAG,
  signupReturnUrl,
} from "../../supabase/functions/_shared/signup-return.ts";

describe("signupReturnUrl", () => {
  it("aponta para a página de cadastro com a marca de retorno", () => {
    expect(signupReturnUrl("https://portal.profinlab.com.br")).toBe(
      "https://portal.profinlab.com.br/cadastro.html?retorno=1",
    );
  });

  it("trata barra final, que a variável de ambiente traz ou não", () => {
    expect(signupReturnUrl("https://portal.profinlab.com.br/")).toBe(
      "https://portal.profinlab.com.br/cadastro.html?retorno=1",
    );
  });

  it("resolve a partir de um subcaminho sem duplicar segmento", () => {
    expect(signupReturnUrl("https://exemplo.com.br/portal/")).toBe(
      "https://exemplo.com.br/portal/cadastro.html?retorno=1",
    );
  });

  it("ignora espaços em volta", () => {
    expect(signupReturnUrl("  https://portal.profinlab.com.br  ")).toBe(
      "https://portal.profinlab.com.br/cadastro.html?retorno=1",
    );
  });

  // Recusar em vez de lançar é o ponto: quem chama omite o retorno automático
  // e o pagamento continua funcionando, como funcionava antes de existir volta.
  it.each([
    ["ausente", undefined],
    ["nulo", null],
    ["vazio", ""],
    ["só espaços", "   "],
    ["relativo", "/cadastro"],
    ["sem esquema", "portal.profinlab.com.br"],
  ])("devolve null quando o endereço é %s", (_caso, entrada) => {
    expect(signupReturnUrl(entrada)).toBeNull();
  });

  it("recusa esquema que não seja http(s), para a volta não virar execução de script", () => {
    expect(signupReturnUrl("javascript:alert(1)")).toBeNull();
    expect(signupReturnUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
  });

  it("expõe a marca que a página lê, para os dois lados não divergirem", () => {
    const url = new URL(String(signupReturnUrl("https://portal.profinlab.com.br")));
    expect(url.searchParams.get(SIGNUP_RETURN_FLAG)).toBe("1");
  });
});
