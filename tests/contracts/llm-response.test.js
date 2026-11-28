import { describe, expect, it } from "vitest";
import { diagnoseJsonResponse, extractJson } from "../../src/contracts/llm-response.js";

describe("extractJson", () => {
  it("parses a clean response", () => {
    expect(extractJson('{"contas":[]}')).toEqual({ contas: [] });
  });

  it("unwraps a markdown fence, labelled or not", () => {
    expect(extractJson('```json\n{"total":10}\n```')).toEqual({ total: 10 });
    expect(extractJson('```\n{"total":10}\n```')).toEqual({ total: 10 });
  });

  it("survives a sentence before or after the object", () => {
    expect(extractJson('Claro! Segue o resultado:\n{"total":10}\nEspero ter ajudado.')).toEqual({
      total: 10,
    });
  });

  it("recovers a top-level array", () => {
    expect(extractJson('Aqui está:\n[{"conta":"1.1"}]')).toEqual([{ conta: "1.1" }]);
  });

  it("prefers the outermost object, not the first nested one", () => {
    expect(extractJson('{"a":{"b":1},"c":2}')).toEqual({ a: { b: 1 }, c: 2 });
  });

  // The one failure mode no amount of unwrapping can rescue.
  it("returns null for a response truncated mid-object", () => {
    expect(extractJson('{"contas":[{"nome":"Caixa","saldo":')).toBeNull();
  });

  it.each([null, undefined, "", "   ", "não consegui processar o documento"])(
    "returns null for %s",
    (input) => {
      expect(extractJson(input)).toBeNull();
    }
  );
});

describe("diagnoseJsonResponse", () => {
  // Truncation and a markdown-fence miss look identical at the call site;
  // telling them apart is what makes the log actionable.
  it("names truncation when the provider says it hit max_tokens", () => {
    expect(diagnoseJsonResponse('{"contas":[', "max_tokens")).toBe("truncated");
  });

  it("names it unparseable when the model simply did not answer in JSON", () => {
    expect(diagnoseJsonResponse("Desculpe, não entendi.", "end_turn")).toBe("unparseable");
  });

  it("reports ok when the body is recoverable, even at max_tokens", () => {
    expect(diagnoseJsonResponse('```json\n{"ok":true}\n```', "max_tokens")).toBe("ok");
  });
});
