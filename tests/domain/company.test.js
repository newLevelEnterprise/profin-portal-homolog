import { describe, expect, it } from "vitest";
import {
  companiesByCnpj,
  formatCnpj,
  isValidCnpj,
  normalizeCnpj,
} from "../../src/domain/company.js";

/** CNPJs válidos (as duas empresas da Timbre e exemplos fictícios). */
const REAIS = [
  "04.159.780/0001-78",
  "12.345.678/0001-95",
  "98.765.432/0001-98",
  "24.681.357/0001-40",
  "01.315.540/0001-27",
];

describe("normalizeCnpj", () => {
  it("mantém só os dígitos", () => {
    expect(normalizeCnpj("04.159.780/0001-78")).toBe("04159780000178");
    expect(normalizeCnpj("04159780000178")).toBe("04159780000178");
    expect(normalizeCnpj(" 04 159 780 0001 78 ")).toBe("04159780000178");
  });

  it("rejeita o que não tem 14 dígitos em vez de devolver um pedaço", () => {
    expect(normalizeCnpj("041597800001")).toBeNull();
    expect(normalizeCnpj("041597800001789")).toBeNull();
    expect(normalizeCnpj("")).toBeNull();
    expect(normalizeCnpj(null)).toBeNull();
    expect(normalizeCnpj(undefined)).toBeNull();
  });

  it("aceita CPF-como-texto sem confundir com CNPJ", () => {
    expect(normalizeCnpj("12345678909")).toBeNull();
  });
});

describe("isValidCnpj", () => {
  it.each(REAIS)("aceita %s, que existe em produção", (cnpj) => {
    expect(isValidCnpj(cnpj)).toBe(true);
  });

  it("rejeita quando o dígito verificador não fecha", () => {
    expect(isValidCnpj("04159780000179")).toBe(false);
    expect(isValidCnpj("04159780000188")).toBe(false);
  });

  // Passam na conta do dígito verificador, mas não são CNPJ de ninguém.
  it.each(["00000000000000", "11111111111111", "99999999999999"])(
    "rejeita %s, dígito repetido",
    (cnpj) => {
      expect(isValidCnpj(cnpj)).toBe(false);
    }
  );

  it("rejeita entrada malformada sem lançar", () => {
    expect(isValidCnpj(null)).toBe(false);
    expect(isValidCnpj("abc")).toBe(false);
    expect(isValidCnpj("0415978000017")).toBe(false);
  });
});

describe("formatCnpj", () => {
  it("formata na máscara brasileira", () => {
    expect(formatCnpj("04159780000178")).toBe("04.159.780/0001-78");
  });

  it("devolve o valor original quando não dá para formatar", () => {
    expect(formatCnpj("123")).toBe("123");
    expect(formatCnpj(null)).toBe("");
  });
});

describe("companiesByCnpj", () => {
  const empresas = [
    { id: "a", cnpj: "04159780000178", name: "TBRH" },
    { id: "b", cnpj: "01.315.540/0001-27", name: "Timbre Tecnologia" },
  ];

  it("indexa por CNPJ normalizado, aceitando formatado ou não", () => {
    const indice = companiesByCnpj(empresas);
    expect(indice.get("04159780000178")?.id).toBe("a");
    expect(indice.get("01315540000127")?.id).toBe("b");
  });

  it("ignora empresa sem CNPJ utilizável em vez de indexar lixo", () => {
    const indice = companiesByCnpj([...empresas, { id: "c", cnpj: null, name: "X" }]);
    expect(indice.size).toBe(2);
  });

  it("não quebra com entrada vazia", () => {
    expect(companiesByCnpj(null).size).toBe(0);
    expect(companiesByCnpj([]).size).toBe(0);
  });
});
