/**
 * Composição do caminho real do dashboard: conexões com empresa, transações
 * apontando para conexões, e uma visão recortando o conjunto.
 *
 * Não é teste de unidade de nenhuma função — é a garantia de que as peças
 * juntas preservam as duas propriedades que a feature prometeu ao cliente.
 */
import { describe, expect, it } from "vitest";
import { allowedPluggyItemIds, filterByAllowedItems } from "../../src/domain/view.js";
import { summarizeCashflow } from "../../src/domain/cashflow.js";

const TBRH = "c-tbrh";
const TEC = "c-tec";

const conexoes = [
  { pluggy_item_id: "itau", company_id: TBRH },
  { pluggy_item_id: "caixa", company_id: TBRH },
  { pluggy_item_id: "bradesco", company_id: TEC },
  // Conexão que o backfill não conseguiu vincular (ex.: conexão antiga, sem
  // empresa).
  { pluggy_item_id: "orfa", company_id: null },
];

/** @param {{pluggy_item_id: string, amount: number, counterparty_document?: string}} o */
const classificada = (o) => ({ cashflow_computed_at: "2026-08-27T00:00:00Z", ...o });

const transacoes = [
  classificada({ pluggy_item_id: "itau", amount: 10000 }),
  classificada({ pluggy_item_id: "itau", amount: -4000 }),
  classificada({ pluggy_item_id: "caixa", amount: 2500 }),
  classificada({ pluggy_item_id: "bradesco", amount: 1500 }),
  classificada({ pluggy_item_id: "bradesco", amount: -900 }),
  classificada({ pluggy_item_id: "orfa", amount: 700 }),
  // Transferência entre as duas empresas do grupo: continua contando dos dois
  // lados, porque não há eliminação — foi decisão explícita.
  classificada({ pluggy_item_id: "itau", amount: -260, counterparty_document: "01315540000127" }),
  classificada({ pluggy_item_id: "bradesco", amount: 260, counterparty_document: "04159780000178" }),
];

const visaoTudo = { id: "v-tudo", name: "Organização inteira", isAll: true, isDefault: true, companyIds: [] };
const visaoTbrh = { id: "v-tbrh", name: "TBRH", isAll: false, companyIds: [TBRH] };
const visaoTec = { id: "v-tec", name: "Timbre Tec", isAll: false, companyIds: [TEC] };
const visaoAmbas = { id: "v-ambas", name: "Grupo", isAll: false, companyIds: [TBRH, TEC] };

/** @param {import("../../src/domain/view.js").View} view */
const totaisDa = (view) => {
  const permitidas = allowedPluggyItemIds(conexoes, view);
  const recorte = filterByAllowedItems(transacoes, permitidas, (t) => t.pluggy_item_id);
  return summarizeCashflow(recorte);
};

describe("recorte por visão", () => {
  // A promessa feita ao cliente: ligar a feature não muda nenhum número.
  it("a visão padrão devolve exatamente os totais de hoje", () => {
    expect(totaisDa(visaoTudo)).toEqual(summarizeCashflow(transacoes));
  });

  it("a visão padrão inclui a conexão sem empresa vinculada", () => {
    const permitidas = allowedPluggyItemIds(conexoes, visaoTudo);
    const recorte = filterByAllowedItems(transacoes, permitidas, (t) => t.pluggy_item_id);
    expect(recorte.some((t) => t.pluggy_item_id === "orfa")).toBe(true);
  });

  it("um recorte de uma empresa soma só as conexões dela", () => {
    const tbrh = totaisDa(visaoTbrh);
    expect(tbrh.entradas).toBe(12500);
    expect(tbrh.saidas).toBe(4260);
    expect(tbrh.liquido).toBe(8240);
  });

  it("um recorte não inclui a conexão sem empresa", () => {
    const permitidas = allowedPluggyItemIds(conexoes, visaoTbrh);
    const recorte = filterByAllowedItems(transacoes, permitidas, (t) => t.pluggy_item_id);
    expect(recorte.some((t) => t.pluggy_item_id === "orfa")).toBe(false);
  });

  // Sem eliminação, os recortes são aditivos. É o que permite conferir uma
  // visão contra as outras, e some no dia em que houver eliminação.
  it("a soma dos recortes individuais é igual ao recorte das duas", () => {
    const tbrh = totaisDa(visaoTbrh);
    const tec = totaisDa(visaoTec);
    const ambas = totaisDa(visaoAmbas);

    expect(tbrh.entradas + tec.entradas).toBe(ambas.entradas);
    expect(tbrh.saidas + tec.saidas).toBe(ambas.saidas);
    expect(tbrh.liquido + tec.liquido).toBe(ambas.liquido);
  });

  it("a transferência entre as empresas continua contando dos dois lados", () => {
    // R$ 260 saem da TBRH e entram na Timbre Tec. No recorte do grupo os dois
    // lados permanecem — nada é eliminado.
    const ambas = totaisDa(visaoAmbas);
    const semTransferencia = summarizeCashflow(
      filterByAllowedItems(
        transacoes.filter((t) => !t.counterparty_document),
        allowedPluggyItemIds(conexoes, visaoAmbas),
        (t) => t.pluggy_item_id
      )
    );
    expect(ambas.entradas - semTransferencia.entradas).toBe(260);
    expect(ambas.saidas - semTransferencia.saidas).toBe(260);
  });

  it("visão de empresa sem conexão nenhuma zera, em vez de mostrar tudo", () => {
    const totais = totaisDa({ id: "v-x", name: "X", isAll: false, companyIds: ["c-inexistente"] });
    expect(totais).toEqual({ entradas: 0, saidas: 0, liquido: 0, ignoradas: 0, pendentes: 0 });
  });
});
