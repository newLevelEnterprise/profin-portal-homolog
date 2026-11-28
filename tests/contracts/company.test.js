import { describe, expect, it } from "vitest";
import { parseCompany, parseView } from "../../src/contracts/company.js";

const linhaCompany = (o = {}) => ({
  id: "c-1", org_id: "org-1", name: "TBRH Recursos Humanos",
  cnpj: "04159780000178", is_active: true, ...o,
});

describe("parseCompany", () => {
  it("aceita uma linha completa e normaliza o CNPJ", () => {
    const r = parseCompany(linhaCompany({ cnpj: "04.159.780/0001-78" }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({
      id: "c-1", orgId: "org-1", name: "TBRH Recursos Humanos",
      cnpj: "04159780000178", isActive: true,
    });
  });

  it("rejeita CNPJ com dígito verificador inválido", () => {
    const r = parseCompany(linhaCompany({ cnpj: "04159780000179" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("CNPJ");
  });

  it("rejeita empresa sem nome — ela aparece num seletor", () => {
    expect(parseCompany(linhaCompany({ name: "  " })).ok).toBe(false);
  });

  it("rejeita empresa sem organização", () => {
    expect(parseCompany(linhaCompany({ org_id: null })).ok).toBe(false);
  });

  it.each([null, undefined, "texto", 42, []])("rejeita %s como linha", (row) => {
    expect(parseCompany(row).ok).toBe(false);
  });

  it("trata is_active ausente como ativa, que é o default do banco", () => {
    const r = parseCompany(linhaCompany({ is_active: undefined }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.isActive).toBe(true);
  });
});

describe("parseView", () => {
  const linhaView = (o = {}) => ({
    id: "v-1", org_id: "org-1", name: "Grupo", is_default: true, is_all: true,
    view_companies: [], ...o,
  });

  it("aceita a visão de tudo, sem empresas listadas", () => {
    const r = parseView(linhaView());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({
      id: "v-1", orgId: "org-1", name: "Grupo",
      isDefault: true, isAll: true, companyIds: [],
    });
  });

  it("extrai os ids das empresas da relação aninhada do Supabase", () => {
    const r = parseView(linhaView({
      is_all: false,
      view_companies: [{ company_id: "c-1" }, { company_id: "c-2" }],
    }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.companyIds).toEqual(["c-1", "c-2"]);
  });

  it("descarta entrada malformada na relação em vez de propagar", () => {
    const r = parseView(linhaView({
      is_all: false,
      view_companies: [{ company_id: "c-1" }, { company_id: null }, "lixo"],
    }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.companyIds).toEqual(["c-1"]);
  });

  it("sobrevive a view_companies ausente", () => {
    const r = parseView(linhaView({ view_companies: undefined }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.companyIds).toEqual([]);
  });

  it("rejeita visão sem nome", () => {
    expect(parseView(linhaView({ name: null })).ok).toBe(false);
  });
});
