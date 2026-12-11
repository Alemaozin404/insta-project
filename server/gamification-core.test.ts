import { describe, expect, it } from "bun:test";
import {
  BUILTIN_ACHIEVEMENTS,
  achievementUnlocked,
  clampDailyCap,
  levelFor,
  normalizeExplorePath,
  sanitizeAchievements,
  sanitizeChallenge,
  sanitizePoints,
  xpToReach,
} from "./gamification-core";

const stats = (overrides: Partial<Parameters<typeof achievementUnlocked>[1]> = {}) => ({
  events: 0,
  explore: 0,
  orders: 0,
  subscriptions: 0,
  challenges: 0,
  profile: 0,
  level: 1,
  ...overrides,
});

describe("níveis", () => {
  it("mantém faixas previsíveis e progresso dentro do nível", () => {
    expect(xpToReach(1)).toBe(0);
    expect(xpToReach(2)).toBe(160);
    expect(xpToReach(3)).toBe(400);
    expect(levelFor(0).level).toBe(1);
    expect(levelFor(159).level).toBe(1);
    expect(levelFor(160).level).toBe(2);
    expect(levelFor(399).level).toBe(2);
    expect(levelFor(400).level).toBe(3);
    expect(levelFor(120).progressPct).toBe(75);
  });

  it("não passa do nível máximo", () => {
    const max = levelFor(10_000_000);
    expect(max.level).toBe(100);
    expect(max.progressPct).toBe(100);
  });
});

describe("pontuação", () => {
  it("ignora valores absurdos enviados externamente", () => {
    const points = sanitizePoints({ explore: 99999, order: -50, subscription: "60", profile: null });
    expect(points).toEqual({ explore: 300, order: 0, subscription: 60, profile: 0 });
  });

  it("limita o teto diário a uma faixa segura", () => {
    expect(clampDailyCap(-5)).toBe(0);
    expect(clampDailyCap(99999)).toBe(2000);
    expect(clampDailyCap("abc")).toBe(120);
  });
});

describe("conquistas", () => {
  it("desbloqueia apenas quando a métrica atinge a meta", () => {
    const explorer = BUILTIN_ACHIEVEMENTS.find((item) => item.id === "explorer-3")!;
    expect(achievementUnlocked(explorer, stats({ explore: 2 }))).toBe(false);
    expect(achievementUnlocked(explorer, stats({ explore: 3 }))).toBe(true);
    expect(achievementUnlocked(explorer, stats({ explore: 99 }))).toBe(true);
  });

  it("rejeita conquistas personalizadas inválidas e ids reservados", () => {
    const custom = sanitizeAchievements([
      { id: "first-step", title: "Duplicada", metric: "events", target: 1, xp: 10 },
      { id: "minha-conquista", title: "Minha", description: "ok", metric: "explore", target: 2, xp: 15 },
      { id: "invalida", title: "Métrica ruim", metric: "dinheiro", target: 1, xp: 10 },
      { id: "x", title: "a", metric: "events", target: 1, xp: 10 },
    ]);
    expect(custom.map((item) => item.id)).toEqual(["minha-conquista"]);
  });
});

describe("descoberta de seções", () => {
  it("aceita rotas públicas conhecidas e normaliza barras", () => {
    expect(normalizeExplorePath("/")).toBe("/");
    expect(normalizeExplorePath("/catalogo/")).toBe("/catalogo");
    expect(normalizeExplorePath("/progresso")).toBe("/progresso");
  });

  it("bloqueia rotas privadas, query e tentativas de traversal", () => {
    expect(normalizeExplorePath("/admin")).toBeNull();
    expect(normalizeExplorePath("/checkout")).toBeNull();
    expect(normalizeExplorePath("/catalogo?x=1")).toBeNull();
    expect(normalizeExplorePath("/../etc")).toBeNull();
    expect(normalizeExplorePath("https://evil.test/")).toBeNull();
    expect(normalizeExplorePath("/nao-existe")).toBeNull();
  });
});

describe("desafios", () => {
  it("normaliza metas, XP e datas", () => {
    const challenge = sanitizeChallenge({
      title: "Explorar mais",
      description: "Abra novas seções",
      kind: "daily",
      metric: "explore",
      target: "3",
      xp: "20",
      endsAt: "2030-01-01T00:00:00.000Z",
    });
    expect(challenge.target).toBe(3);
    expect(challenge.xp).toBe(20);
    expect(challenge.kind).toBe("daily");
    expect(challenge.endsAt).toBe("2030-01-01T00:00:00.000Z");
  });

  it("rejeita desafio sem título", () => {
    expect(() => sanitizeChallenge({ title: "a" })).toThrow();
  });
});
