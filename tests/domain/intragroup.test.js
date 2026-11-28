import { describe, expect, it } from "vitest";
import { companiesByCnpj } from "../../src/domain/company.js";
import {
  counterpartyDisplayScope,
  counterpartyScope,
  counterpartyScopeLabel,
} from "../../src/domain/intragroup.js";

/** As duas empresas reais da organização Timbre. */
const empresas = [
  { id: "c-tbrh", cnpj: "04159780000178", name: "TBRH Recursos Humanos" },
  { id: "c-tec", cnpj: "01315540000127", name: "Timbre Tecnologia" },
];
const indice = companiesByCnpj(empresas);

describe("counterpartyScope", () => {
  it("reconhece transferência entre contas da mesma empresa", () => {
    const escopo = counterpartyScope(
      { counterparty_document: "04.159.780/0001-78" },
      indice,
      "c-tbrh"
    );
    expect(escopo).toBe("same_company");
  });

  // O caso que hoje não aparece em lugar nenhum da tela.
  it("reconhece transferência entre empresas do grupo", () => {
    const escopo = counterpartyScope(
      { counterparty_document: "01315540000127" },
      indice,
      "c-tbrh"
    );
    expect(escopo).toBe("intragroup");
  });

  it("trata contraparte de fora como externa", () => {
    const escopo = counterpartyScope(
      { counterparty_document: "11.222.333/0001-81" },
      indice,
      "c-tbrh"
    );
    expect(escopo).toBe("external");
  });

  it("CPF de contraparte é externo, não empresa do grupo", () => {
    expect(counterpartyScope({ counterparty_document: "12345678909" }, indice, "c-tbrh")).toBe("external");
  });

  it("sem documento de contraparte, não inventa escopo", () => {
    expect(counterpartyScope({ counterparty_document: null }, indice, "c-tbrh")).toBe("unknown");
    expect(counterpartyScope({}, indice, "c-tbrh")).toBe("unknown");
    expect(counterpartyScope(null, indice, "c-tbrh")).toBe("unknown");
  });

  // Enquanto a conexão não tiver empresa vinculada, dá para saber que a
  // contraparte é do grupo, mas não de que lado. Rotular como "entre
  // empresas" seria mentira quando na verdade é a própria.
  it("com a própria empresa desconhecida, diz apenas que é do grupo", () => {
    expect(counterpartyScope({ counterparty_document: "04159780000178" }, indice, null)).toBe("group");
  });

  it("não quebra sem índice de empresas", () => {
    expect(counterpartyScope({ counterparty_document: "04159780000178" }, new Map(), "c-tbrh")).toBe("external");
  });
});

describe("counterpartyScopeLabel", () => {
  it("dá um rótulo em pt-BR para cada escopo", () => {
    expect(counterpartyScopeLabel("same_company")).toBe("Transferência entre contas da mesma empresa");
    expect(counterpartyScopeLabel("intragroup")).toBe("Transferência entre empresas do grupo");
    expect(counterpartyScopeLabel("group")).toBe("Movimentação entre contas do grupo");
  });

  it("não rotula o que é externo ou desconhecido — a tela mantém o texto atual", () => {
    expect(counterpartyScopeLabel("external")).toBeNull();
    expect(counterpartyScopeLabel("unknown")).toBeNull();
  });
});

describe("garantia de não-regressão", () => {
  // A rotulagem é derivada em renderização. Se algum dia ela passar a
  // devolver o próprio objeto alterado, este teste quebra.
  it("não altera a transação recebida", () => {
    const transacao = { counterparty_document: "01315540000127", cashflow_ignore: false, amount: -100 };
    const antes = JSON.stringify(transacao);
    counterpartyScope(transacao, indice, "c-tbrh");
    expect(JSON.stringify(transacao)).toBe(antes);
  });
});

describe("counterpartyDisplayScope", () => {
  // Regra de segurança do projeto: transação de folha carrega CPF de
  // funcionário e é mascarada. O selo de grupo não pode furar a máscara.
  it("mascara folha de pagamento mesmo quando a contraparte é do grupo", () => {
    const escopo = counterpartyDisplayScope(
      { description: "SISPAG SALARIOS LOTE 3", counterparty_document: "01315540000127" },
      indice,
      "c-tbrh"
    );
    expect(escopo).toBe("masked");
  });

  it("mascara antes de qualquer outra decisão, inclusive contraparte externa", () => {
    expect(
      counterpartyDisplayScope(
        { description: "sispag salarios", counterparty_document: "11222333000181" },
        indice,
        "c-tbrh"
      )
    ).toBe("masked");
  });

  it("fora de folha, decide como counterpartyScope", () => {
    expect(
      counterpartyDisplayScope({ description: "TED", counterparty_document: "01315540000127" }, indice, "c-tbrh")
    ).toBe("intragroup");
  });
});
