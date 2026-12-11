import { describe, expect, it } from "bun:test";
import {
  DEFAULT_ECONOMY,
  clampWeeklyCap,
  dayBounds,
  decideGrant,
  sanitizeActivities,
  sanitizeCategoryCaps,
  sanitizeSuspendedUntil,
  validTimeZone,
  weekBounds,
  type EconomySettings,
  type XpUsage,
} from "./xp-economy";

const settings = (patch: Partial<EconomySettings> = {}): EconomySettings => ({
  ...DEFAULT_ECONOMY,
  ...patch,
});

const usage = (patch: Partial<XpUsage> = {}): XpUsage => ({ daily: 0, weekly: 0, categories: {}, ...patch });

describe("períodos no fuso configurado", () => {
  it("reinicia o dia à meia-noite de São Paulo, não em UTC", () => {
    const bounds = dayBounds("2026-12-03T02:00:00.000Z", "America/Sao_Paulo");
    expect(bounds.start).toBe("2026-12-02T03:00:00.000Z");
    expect(bounds.end).toBe("2026-12-03T03:00:00.000Z");
  });

  it("reinicia a semana na segunda-feira configurada", () => {
    const bounds = weekBounds("2026-12-03T12:00:00.000Z", "America/Sao_Paulo", 1);
    expect(bounds.start).toBe("2026-11-30T03:00:00.000Z");
    expect(bounds.end).toBe("2026-12-07T03:00:00.000Z");
    expect(bounds.weekday).toBe(4);
  });

  it("permite semana começando no domingo", () => {
    const bounds = weekBounds("2026-12-03T12:00:00.000Z", "America/Sao_Paulo", 0);
    expect(bounds.start).toBe("2026-11-29T03:00:00.000Z");
  });

  it("respeita o horário de verão (dia de 23 horas)", () => {
    const bounds = dayBounds("2026-03-08T12:00:00.000Z", "America/New_York");
    expect(bounds.start).toBe("2026-03-08T05:00:00.000Z");
    expect(bounds.end).toBe("2026-03-09T04:00:00.000Z");
  });

  it("cai para o fuso padrão quando o valor é inválido", () => {
    expect(validTimeZone("Marte/Olympus")).toBe("America/Sao_Paulo");
    expect(validTimeZone("America/Sao_Paulo")).toBe("America/Sao_Paulo");
  });
});

describe("regra do menor valor", () => {
  it("concede o XP da atividade quando há espaço em todos os limites", () => {
    const decision = decideGrant(40, settings(), usage(), "order");
    expect(decision.granted).toBe(40);
    expect(decision.limited).toBeNull();
  });

  it("limita pelo restante diário", () => {
    const decision = decideGrant(40, settings({ dailyCap: 100 }), usage({ daily: 90 }), "order");
    expect(decision.granted).toBe(10);
    expect(decision.limited).toBe("daily");
  });

  it("limita pelo restante semanal mesmo com o dia livre", () => {
    const decision = decideGrant(40, settings({ weeklyCap: 150 }), usage({ weekly: 140 }), "order");
    expect(decision.granted).toBe(10);
    expect(decision.limited).toBe("weekly");
  });

  it("aplica diário e semanal simultaneamente", () => {
    const decision = decideGrant(40, settings({ dailyCap: 100, weeklyCap: 500 }), usage({ daily: 95, weekly: 100 }), "order");
    expect(decision.granted).toBe(5);
  });

  it("limita pela categoria configurada", () => {
    const decision = decideGrant(
      30,
      settings({ categoryCaps: { explore: 20 } }),
      usage({ categories: { explore: 18 } }),
      "explore",
    );
    expect(decision.granted).toBe(2);
    expect(decision.limited).toBe("category");
  });

  it("não concede nada quando o limite diário zera", () => {
    const decision = decideGrant(40, settings({ dailyCap: 100 }), usage({ daily: 100 }), "order");
    expect(decision.granted).toBe(0);
    expect(decision.dailyRemaining).toBe(0);
  });

  it("zera durante suspensão sem reduzir o total já conquistado", () => {
    const decision = decideGrant(
      50,
      settings({ suspendedUntil: "2030-01-01T00:00:00.000Z" }),
      usage({ daily: 10, weekly: 10 }),
      "order",
      "2026-12-03T12:00:00.000Z",
    );
    expect(decision.granted).toBe(0);
    expect(decision.limited).toBe("suspended");
  });

  it("zera categoria de atividade desativada", () => {
    const decision = decideGrant(30, settings({ activities: { explore: false } }), usage(), "explore");
    expect(decision.granted).toBe(0);
    expect(decision.limited).toBe("inactive");
  });
});

describe("configuração administrativa", () => {
  it("limita teto semanal e categorias a faixas seguras", () => {
    expect(clampWeeklyCap(-1)).toBe(0);
    expect(clampWeeklyCap(999999)).toBe(20_000);
    expect(clampWeeklyCap("abc")).toBe(DEFAULT_ECONOMY.weeklyCap);
    expect(sanitizeCategoryCaps({ explore: 20, order: -3, profile: 999999, outro: 50 })).toEqual({
      explore: 20,
      profile: 10_000,
    });
  });

  it("atividades são elegíveis por padrão e desativáveis explicitamente", () => {
    expect(sanitizeActivities({})).toEqual({ explore: true, order: true, subscription: true, profile: true });
    expect(sanitizeActivities({ explore: false })).toEqual({
      explore: false,
      order: true,
      subscription: true,
      profile: true,
    });
  });

  it("suspensão inválida não bloqueia ganhos", () => {
    expect(sanitizeSuspendedUntil("ontem")).toBeNull();
    expect(sanitizeSuspendedUntil("2030-01-01T00:00:00.000Z")).toBe("2030-01-01T00:00:00.000Z");
  });
});
