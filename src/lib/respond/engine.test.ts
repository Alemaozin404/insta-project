import { describe, expect, test } from "bun:test";
import { respond } from "./index";

describe("motor universal de respostas", () => {
  test("erro comunica o detalhe real recebido", () => {
    const text = respond({
      section: "teste-erro-1",
      action: "error.save",
      detail: "E-mail inválido.",
    });
    expect(text).toContain("E-mail inválido.");
  });

  test("erro sem detalhe diz que o detalhe não foi informado", () => {
    const text = respond({ section: "teste-erro-2", action: "error.order" });
    expect(text).toContain("erro sem detalhe informado");
  });

  test("não repete a resposta anterior na mesma seção e ação", () => {
    let previous = "";
    for (let i = 0; i < 15; i++) {
      const text = respond({
        section: "teste-repeticao",
        action: "cart.add",
        vars: { qty: "1.000", category: "seguidores" },
      });
      expect(text).not.toBe(previous);
      expect(text).toContain("1.000 seguidores");
      previous = text;
    }
  });

  test("gera muitas redações distintas para a mesma ação", () => {
    const texts = new Set<string>();
    for (let i = 0; i < 60; i++) {
      texts.add(respond({ section: "teste-variedade", action: "plans.save" }));
    }
    expect(texts.size).toBeGreaterThan(10);
  });

  test("seções diferentes têm históricos independentes", () => {
    const first = respond({ section: "teste-secao-a", action: "catalog.filters.clear" });
    const second = respond({ section: "teste-secao-b", action: "catalog.filters.clear" });
    const labels = ["Limpar filtros", "Remover filtros", "Limpar tudo"];
    expect(labels).toContain(first);
    expect(labels).toContain(second);
  });

  test("ação desconhecida não derruba a camada", () => {
    const text = respond({ section: "teste-desconhecida", action: "acao.que.nao.existe" });
    expect(typeof text).toBe("string");
    expect(text.length).toBeGreaterThan(0);
  });
});
