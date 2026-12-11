import { describe, expect, it } from "bun:test";
import {
  CART_COUPON_MIN_HOURS,
  LEVEL_REWARD_EVERY,
  LEVEL_REWARD_TIERS,
  cartCouponUnlocked,
  cartIdleHours,
  deriveCouponState,
  deriveGrantState,
  normalizeRelease,
  pickLevelReward,
  remainingIssues,
  sanitizeCouponStatus,
  type CouponLike,
} from "./coupon-core";

const NOW = "2026-12-03T12:00:00.000Z";

const coupon = (patch: Partial<CouponLike> = {}): CouponLike => ({
  id: "c1",
  status: "released",
  starts_at: null,
  ends_at: null,
  max_uses: null,
  distribution: "individual",
  ...patch,
});

const counts = (patch: Partial<{ uses: number; issued: number; redeemed: number }> = {}) => ({
  uses: 0,
  issued: 0,
  redeemed: 0,
  ...patch,
});

describe("recompensa de nível", () => {
  it("sorteia comum 5%, raro 10% e épico 15% pelas faixas de peso", () => {
    expect(LEVEL_REWARD_EVERY).toBe(10);
    expect(pickLevelReward(() => 0)).toEqual({ rarity: "comum", value: 5, weight: 70 });
    expect(pickLevelReward(() => 0.69)).toEqual({ rarity: "comum", value: 5, weight: 70 });
    expect(pickLevelReward(() => 0.7)).toEqual({ rarity: "raro", value: 10, weight: 25 });
    expect(pickLevelReward(() => 0.94)).toEqual({ rarity: "raro", value: 10, weight: 25 });
    expect(pickLevelReward(() => 0.95)).toEqual({ rarity: "epico", value: 15, weight: 5 });
    expect(pickLevelReward(() => 1)).toEqual({ rarity: "epico", value: 15, weight: 5 });
    expect(LEVEL_REWARD_TIERS.map((tier) => tier.value)).toEqual([5, 10, 15]);
  });
});

describe("estados do cupom", () => {
  it("só usa cupom ativo/liberado dentro da validade", () => {
    expect(deriveCouponState(coupon(), counts(), NOW)).toBe("released");
    expect(deriveCouponState(coupon({ status: "active" }), counts(), NOW)).toBe("available");
    expect(deriveCouponState(coupon({ ends_at: "2026-01-01" }), counts(), NOW)).toBe("expired");
    expect(deriveCouponState(coupon({ status: "draft" }), counts(), NOW)).toBe("draft");
    expect(deriveCouponState(coupon({ status: "awaiting" }), counts(), NOW)).toBe("awaiting");
  });

  it("cancelado e suspenso têm prioridade sobre os demais estados", () => {
    expect(deriveCouponState(coupon({ status: "canceled", ends_at: "2020-01-01" }), counts(), NOW)).toBe("canceled");
    expect(deriveCouponState(coupon({ status: "suspended" }), counts(), NOW)).toBe("suspended");
  });

  it("expira ao atingir a quantidade total", () => {
    expect(deriveCouponState(coupon({ max_uses: 2 }), counts({ uses: 2 }), NOW)).toBe("expired");
  });

  it("deriva o estado da liberação do usuário", () => {
    expect(deriveGrantState({ status: "available" }, coupon(), 0, NOW)).toBe("available");
    expect(deriveGrantState({ status: "redeemed", redeemed_at: NOW }, coupon(), 1, NOW)).toBe("redeemed");
    expect(deriveGrantState({ status: "available" }, coupon({ status: "canceled" }), 0, NOW)).toBe("canceled");
    expect(deriveGrantState({ status: "available" }, coupon({ status: "suspended" }), 0, NOW)).toBe("suspended");
    expect(deriveGrantState({ status: "available" }, coupon({ ends_at: "2020-01-01" }), 0, NOW)).toBe("expired");
  });

  it("enxerga a quantidade disponível sem ficar negativa", () => {
    expect(remainingIssues(coupon({ max_uses: 10 }), { uses: 3, issued: 4 })).toBe(6);
    expect(remainingIssues(coupon({ max_uses: 10 }), { uses: 1, issued: 9 })).toBe(1);
    expect(remainingIssues(coupon({ max_uses: 2 }), { uses: 5, issued: 5 })).toBe(0);
    expect(remainingIssues(coupon({ max_uses: null }), { uses: 5, issued: 5 })).toBeNull();
  });

  it("não aceita estados arbitrários definidos pelo cliente", () => {
    expect(sanitizeCouponStatus("active")).toBe("active");
    expect(sanitizeCouponStatus("draft")).toBe("draft");
    expect(sanitizeCouponStatus("hackeado")).toBe("draft");
  });
});

describe("cupom de carrinho abandonado", () => {
  it("libera só depois de dois dias com itens no carrinho", () => {
    const start = "2026-12-01T12:00:00.000Z";
    expect(cartCouponUnlocked(start, "2026-12-02T12:00:00.000Z")).toBe(false);
    expect(cartCouponUnlocked(start, "2026-12-03T11:59:00.000Z")).toBe(false);
    expect(cartCouponUnlocked(start, "2026-12-03T12:00:00.000Z")).toBe(true);
    expect(cartIdleHours(start, "2026-12-03T12:00:00.000Z")).toBe(CART_COUPON_MIN_HOURS);
  });

  it("ignora carrinho vazio, data inválida ou futura", () => {
    expect(cartCouponUnlocked(null)).toBe(false);
    expect(cartCouponUnlocked("não-é-data")).toBe(false);
    expect(cartCouponUnlocked("2026-12-05T12:00:00.000Z", "2026-12-03T12:00:00.000Z")).toBe(false);
    expect(cartIdleHours(undefined)).toBe(0);
  });
});

describe("liberação administrativa", () => {
  it("exige um usuário na liberação individual", () => {
    expect(() => normalizeRelease({ mode: "individual" })).toThrow("usuário");
    expect(normalizeRelease({ mode: "individual", userId: " u1 " })).toMatchObject({
      mode: "individual",
      userId: "u1",
    });
  });

  it("deduplica e limita grupos", () => {
    const plan = normalizeRelease({ mode: "group", userIds: ["u1", "u1", "u2", ""] });
    expect(plan.userIds).toEqual(["u1", "u2"]);
    expect(() => normalizeRelease({ mode: "group", userIds: [] })).toThrow("grupo");
  });

  it("normaliza elegibilidade da liberação geral", () => {
    const plan = normalizeRelease({
      mode: "general",
      eligibility: { minXp: 99999999, minLevel: 999, requiresProfile: true, planId: " plano-1 " },
    });
    expect(plan.mode).toBe("general");
    expect(plan.eligibility).toEqual({ minXp: 1_000_000, minLevel: 100, requiresProfile: true, planId: "plano-1" });
    expect(normalizeRelease({ userId: "u1" }).mode).toBe("individual");
  });
});
