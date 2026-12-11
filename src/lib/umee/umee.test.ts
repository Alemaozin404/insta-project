import { describe, expect, it } from "bun:test";
import { levelFor, xpToReach } from "./levels";
import { explorablePath } from "./engine";
import { levelFor as serverLevelFor, xpToReach as serverXpToReach } from "../../../server/gamification-core";

describe("níveis (cliente x servidor)", () => {
  it("calcula exatamente o mesmo nível e progresso do servidor", () => {
    for (const xp of [0, 1, 50, 79, 80, 120, 199, 200, 543, 1_000, 5_000]) {
      expect(levelFor(xp)).toEqual(serverLevelFor(xp));
    }
    for (const level of [1, 2, 3, 7, 25, 99, 100]) {
      expect(xpToReach(level)).toBe(serverXpToReach(level));
    }
  });
});

describe("descoberta de seções no cliente", () => {
  it("só permite rotas públicas previstas", () => {
    expect(explorablePath("/")).toBe("/");
    expect(explorablePath("/catalogo/")).toBe("/catalogo");
    expect(explorablePath("/planos")).toBe("/planos");
    expect(explorablePath("/conta")).toBe("/conta");
  });

  it("não envia rotas privadas nem parâmetros arbitrários", () => {
    expect(explorablePath("/checkout")).toBeNull();
    expect(explorablePath("/entrar")).toBeNull();
    expect(explorablePath("/admin/gamificacao")).toBeNull();
    expect(explorablePath("/catalogo?x=1")).toBeNull();
    expect(explorablePath("/qualquer")).toBeNull();
    expect(explorablePath("/../secreto")).toBeNull();
  });
});
