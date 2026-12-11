/**
 * Central administrativa de cupons — funções puras.
 *
 * Cupons comerciais só são criados, liberados, distribuídos, suspensos ou
 * cancelados por rotas administrativas. O usuário apenas consulta e usa o código.
 */

export const COUPON_STATES = [
  "draft",
  "awaiting",
  "available",
  "released",
  "redeemed",
  "expired",
  "suspended",
  "canceled",
] as const;

export type CouponState = (typeof COUPON_STATES)[number];
export type GrantState = "available" | "redeemed" | "expired" | "suspended" | "canceled";

export type CouponLike = {
  id: string;
  status: string;
  starts_at: string | null;
  ends_at: string | null;
  max_uses: number | null;
  distribution?: string | null;
  canceled_at?: string | null;
  suspended_at?: string | null;
  released_at?: string | null;
};

export type GrantLike = {
  status: string;
  issued_at?: string | null;
  redeemed_at?: string | null;
  revoked_at?: string | null;
};

/** Estados que o checkout aceita (legado `active` continua funcionando). */
export const USABLE_COUPON_STATES: string[] = ["active", "available", "released"];

export function deriveCouponState(
  coupon: CouponLike,
  counts: { uses: number; issued: number; redeemed: number },
  nowIso = new Date().toISOString(),
): CouponState {
  if (coupon.canceled_at || coupon.status === "canceled" || coupon.status === "cancelled") return "canceled";
  if (coupon.suspended_at || coupon.status === "suspended") return "suspended";
  if (coupon.status === "draft") return "draft";
  if (coupon.status === "awaiting") return "awaiting";
  if (coupon.ends_at && coupon.ends_at < nowIso) return "expired";
  if (coupon.max_uses !== null && counts.uses >= coupon.max_uses) return "expired";
  if (counts.issued > 0 && counts.redeemed >= counts.issued && counts.issued >= counts.uses) return "redeemed";
  if (coupon.status === "released") return "released";
  if (coupon.status === "redeemed") return "redeemed";
  if (coupon.status === "active" || coupon.status === "available") return "available";
  return "draft";
}

export function deriveGrantState(
  grant: GrantLike,
  coupon: CouponLike,
  redemptionCount: number,
  nowIso = new Date().toISOString(),
): GrantState {
  if (coupon.canceled_at || coupon.status === "canceled" || coupon.status === "cancelled" || grant.status === "canceled") {
    return "canceled";
  }
  if (coupon.suspended_at || coupon.status === "suspended" || grant.status === "suspended") return "suspended";
  if (grant.status === "redeemed") return "redeemed";
  if (grant.status === "expired") return "expired";
  if (coupon.ends_at && coupon.ends_at < nowIso) return "expired";
  if (redemptionCount <= 0) return "available";
  return grant.redeemed_at ? "redeemed" : "available";
}

export type ReleaseMode = "individual" | "group" | "general";

export type ReleaseEligibility = {
  minXp: number;
  minLevel: number;
  requiresProfile: boolean;
  planId: string | null;
};

export type ReleasePlan = {
  mode: ReleaseMode;
  userId: string | null;
  userIds: string[];
  eligibility: ReleaseEligibility;
};

/**
 * Valida a liberação administrativa. Lança mensagens que a rota converte em 400.
 * Nenhuma modalidade existe sem chamada administrativa.
 */
export function normalizeRelease(input: unknown): ReleasePlan {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const mode = raw.mode === "group" || raw.mode === "general" ? raw.mode : "individual";

  if (mode === "individual") {
    const userId = String(raw.userId ?? "").trim();
    if (!userId) throw new Error("Escolha o usuário que receberá o cupom.");
    return { mode, userId, userIds: [], eligibility: { minXp: 0, minLevel: 1, requiresProfile: false, planId: null } };
  }

  if (mode === "group") {
    const userIds = Array.isArray(raw.userIds)
      ? [...new Set(raw.userIds.map((id) => String(id ?? "").trim()).filter(Boolean))].slice(0, 500)
      : [];
    if (userIds.length === 0) throw new Error("Selecione ao menos um usuário para o grupo.");
    return { mode, userId: null, userIds, eligibility: { minXp: 0, minLevel: 1, requiresProfile: false, planId: null } };
  }

  const eligibilityRaw = (raw.eligibility && typeof raw.eligibility === "object" ? raw.eligibility : {}) as Record<string, unknown>;
  const minXp = Math.max(0, Math.min(1_000_000, Math.round(Number(eligibilityRaw.minXp) || 0)));
  const minLevel = Math.max(1, Math.min(100, Math.round(Number(eligibilityRaw.minLevel) || 1)));
  const planIdRaw = String(eligibilityRaw.planId ?? "").trim();
  return {
    mode,
    userId: null,
    userIds: [],
    eligibility: {
      minXp,
      minLevel,
      requiresProfile: eligibilityRaw.requiresProfile === true,
      planId: planIdRaw || null,
    },
  };
}

/* ---------------------- cupom de carrinho abandonado ---------------------- */

/** Código do cupom automático de 2% para carrinhos parados. */
export const CART_COUPON_CODE = "CARRINHO2";
/** Tempo mínimo (horas) com itens no carrinho para liberar o cupom. */
export const CART_COUPON_MIN_HOURS = 48;

/** Horas que o carrinho está com itens (0 quando a data é inválida/futura). */
export function cartIdleHours(
  startedAt: string | null | undefined,
  nowIso = new Date().toISOString(),
): number {
  if (!startedAt) return 0;
  const start = Date.parse(startedAt);
  const end = Date.parse(nowIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return (end - start) / 3_600_000;
}

/** O carrinho está parado há tempo suficiente para liberar o cupom de 2%? */
export function cartCouponUnlocked(
  startedAt: string | null | undefined,
  nowIso = new Date().toISOString(),
): boolean {
  return cartIdleHours(startedAt, nowIso) >= CART_COUPON_MIN_HOURS;
}

/** Quantos cupons ainda podem ser emitidos sem estourar a quantidade disponível. */
export function remainingIssues(coupon: CouponLike, counts: { uses: number; issued: number }): number | null {
  if (coupon.max_uses === null) return null;
  return Math.max(0, coupon.max_uses - Math.max(counts.uses, counts.issued));
}

/** Aceita os estados que o administrador pode definir na criação. */
export function sanitizeCouponStatus(input: unknown): string {
  const status = String(input ?? "");
  if (["draft", "awaiting", "active", "inactive", "available"].includes(status)) return status;
  return "draft";
}

/* ------------------- recompensa de nível (cupom sorteado) ------------------- */

export type LevelRewardRarity = "comum" | "raro" | "epico";

export type LevelRewardTier = {
  rarity: LevelRewardRarity;
  value: number;
  weight: number;
};

/** A cada 10 níveis o usuário recebe um cupom de desconto sorteado por raridade. */
export const LEVEL_REWARD_EVERY = 10;

export const LEVEL_REWARD_TIERS: LevelRewardTier[] = [
  { rarity: "comum", value: 5, weight: 70 },
  { rarity: "raro", value: 10, weight: 25 },
  { rarity: "epico", value: 15, weight: 5 },
];

/** Validade do cupom de nível, em dias, contados da emissão. */
export const LEVEL_REWARD_VALID_DAYS = 90;

/** Data de expiração (ISO) do cupom de nível emitido em `issuedIso`. */
export function levelRewardExpiry(issuedIso: string): string {
  const issued = Date.parse(issuedIso);
  const base = Number.isFinite(issued) ? issued : Date.now();
  return new Date(base + LEVEL_REWARD_VALID_DAYS * 86_400_000).toISOString();
}

/** Sorteia a raridade do cupom de nível; `random` é injetável para teste. */
export function pickLevelReward(random: () => number = Math.random): LevelRewardTier {
  const total = LEVEL_REWARD_TIERS.reduce((sum, tier) => sum + tier.weight, 0);
  let roll = Math.max(0, Math.min(0.999999, Number(random()) || 0)) * total;
  for (const tier of LEVEL_REWARD_TIERS) {
    if (roll < tier.weight) return tier;
    roll -= tier.weight;
  }
  return LEVEL_REWARD_TIERS[LEVEL_REWARD_TIERS.length - 1];
}

export function editionStateLabel(state: CouponState): string {
  switch (state) {
    case "draft":
      return "rascunho";
    case "awaiting":
      return "aguardando liberação";
    case "available":
      return "disponível";
    case "released":
      return "liberado";
    case "redeemed":
      return "resgatado";
    case "expired":
      return "expirado";
    case "suspended":
      return "suspenso";
    case "canceled":
      return "cancelado";
  }
}
