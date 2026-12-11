// Etapa 3: cupons do usuário na borda (consulta, cupom de carrinho parado).
//
// Criação e liberação de cupons são rotas administrativas (etapa 5). Aqui o
// usuário só consulta o que recebeu e usa o código no checkout.
//
// A recompensa de nível (cupom sorteado a cada 10 níveis) está em
// `grantLevelRewardCoupons`, emitida junto da escrita de XP na gamificação e
// repetida aqui como backfill. O desbloqueio de cupons gerais liberados pela
// administração depende só de XP e do perfil.

import { now, uuid, type Db } from "./db";
import { levelFor, xpToReach } from "../server/gamification-core";
import {
  deriveGrantState,
  CART_COUPON_CODE,
  CART_COUPON_MIN_HOURS,
  LEVEL_REWARD_EVERY,
  cartIdleHours,
  levelRewardExpiry,
  pickLevelReward,
  remainingIssues,
} from "../server/coupon-core";
import type { CouponRow } from "./commerce";

let D: Db;
export function setCouponsDb(db: Db) {
  D = db;
}

/* --------------------- cupom de carrinho abandonado (2%) -------------------- */

async function ensureCartCoupon(): Promise<CouponRow | null> {
  const existing = await D.first<CouponRow>("SELECT * FROM coupons WHERE UPPER(code) = ?", CART_COUPON_CODE);
  if (existing) return existing;
  const t = now();
  await D.run(
    `INSERT OR IGNORE INTO coupons
       (id, code, type, value, max_uses, max_uses_per_user, min_purchase_cents, eligible,
        requires_approval, first_purchase_only, status, description, campaign_name, benefit_type,
        distribution, eligibility_json, created_at, updated_at)
     VALUES (?, ?, 'percent', 2, NULL, 1, 0, 'all', 0, 0, 'active', ?, ?, 'percent', 'cart', '{}', ?, ?)`,
    uuid(),
    CART_COUPON_CODE,
    "2% de desconto para retomar seu carrinho",
    "Carrinho parado há mais de 2 dias",
    t,
    t,
  );
  return D.first<CouponRow>("SELECT * FROM coupons WHERE UPPER(code) = ?", CART_COUPON_CODE);
}

type CartRecovery = {
  hours: number;
  unlocked: boolean;
  coupon: { code: string; value: number; description: string | null } | null;
};

/**
 * Libera o cupom de 2% quando o carrinho está parado há mais de dois dias.
 * Cada usuário recebe uma única vez: a concessão existente nunca é recriada.
 */
async function cartRecoveryFor(userId: string, startedAt: string | null): Promise<CartRecovery> {
  const coupon = await ensureCartCoupon();
  const hours = cartIdleHours(startedAt);
  if (!coupon) return { hours, unlocked: false, coupon: null };

  const usable =
    ["active", "available", "released"].includes(coupon.status) && !coupon.canceled_at && !coupon.suspended_at;
  const grant = await D.first<{ status: string }>(
    "SELECT status FROM coupon_grants WHERE coupon_id = ? AND user_id = ?",
    coupon.id,
    userId,
  );
  const available =
    usable && grant?.status === "available"
      ? { code: coupon.code, value: coupon.value, description: coupon.description }
      : null;

  if (!usable || grant || !startedAt || hours < CART_COUPON_MIN_HOURS) {
    return { hours, unlocked: false, coupon: available };
  }

  await D.run(
    "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at) VALUES (?, ?, ?, 'available', ?)",
    uuid(),
    coupon.id,
    userId,
    now(),
  );
  return {
    hours,
    unlocked: true,
    coupon: { code: coupon.code, value: coupon.value, description: coupon.description },
  };
}

/* ------------------- cupons gerais liberados por nível -------------------- */

async function totalXpFor(userId: string): Promise<number> {
  const row = await D.first<{ total: number }>(
    `SELECT COALESCE(SUM(total),0) AS total FROM (
       SELECT SUM(points) AS total FROM gamification_events WHERE user_id = ?
       UNION ALL SELECT SUM(xp_awarded) AS total FROM gamification_achievements WHERE user_id = ?
       UNION ALL SELECT SUM(xp_awarded) AS total FROM gamification_challenge_completions WHERE user_id = ?
     )`,
    userId,
    userId,
    userId,
  );
  return row?.total ?? 0;
}

/**
 * Libera automaticamente, na consulta do usuário, os cupons gerais cujo nível
 * mínimo ele já atingiu. Quem chega ao nível depois também recebe.
 */
export async function grantLevelCoupons(userId: string): Promise<void> {
  const coupons = await D.all<CouponRow>(
    "SELECT * FROM coupons WHERE status = 'released' AND distribution = 'general'",
  );
  if (coupons.length === 0) return;

  const profile = await D.first<{ name: string | null; instagram: string | null; status: string }>(
    "SELECT name, instagram, status FROM profiles WHERE id = ?",
    userId,
  );
  if (!profile || profile.status !== "active") return;

  const hasActiveSub = !!(await D.first(
    "SELECT 1 AS ok FROM subscriptions WHERE user_id = ? AND status = 'active' AND (current_period_end IS NULL OR current_period_end > ?) LIMIT 1",
    userId,
    now(),
  ));

  let xpCache: number | null = null;
  for (const coupon of coupons) {
    const already = await D.first("SELECT id FROM coupon_grants WHERE coupon_id = ? AND user_id = ?", coupon.id, userId);
    if (already) continue;
    if (coupon.canceled_at || coupon.suspended_at) continue;
    if (coupon.ends_at && coupon.ends_at < now()) continue;

    let elig: any = {};
    try {
      elig = JSON.parse(coupon.eligibility_json || "{}");
    } catch {
      elig = {};
    }
    const minLevel = Math.max(1, Number(elig.minLevel) || 1);
    const minXp = Math.max(0, Number(elig.minXp) || 0);
    const threshold = Math.max(minXp, xpToReach(minLevel));
    if (xpCache === null) xpCache = await totalXpFor(userId);
    if (xpCache < threshold) continue;

    if (elig.requiresProfile) {
      if ((profile.name ?? "").trim().length < 3) continue;
      if ((profile.instagram ?? "").trim().length === 0) continue;
    }

    if (coupon.eligible === "subscribers" && !hasActiveSub) continue;
    if (coupon.eligible === "non_subscribers" && hasActiveSub) continue;
    if (coupon.required_plan_id) {
      const onPlan = await D.first(
        "SELECT 1 AS ok FROM subscriptions WHERE user_id = ? AND plan_id = ? AND status = 'active' AND (current_period_end IS NULL OR current_period_end > ?) LIMIT 1",
        userId,
        coupon.required_plan_id,
        now(),
      );
      if (!onPlan) continue;
    }
    if (coupon.first_purchase_only) {
      const bought = await D.first(
        "SELECT 1 AS ok FROM orders WHERE user_id = ? AND status NOT IN ('cancelled','refunded') LIMIT 1",
        userId,
      );
      if (bought) continue;
    }

    if (coupon.max_uses !== null) {
      const counts = await couponCounts(coupon.id);
      if (remainingIssues(coupon, counts) === 0) continue;
    }

    await D.run(
      "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at) VALUES (?, ?, ?, 'available', ?)",
      uuid(),
      coupon.id,
      userId,
      now(),
    );
  }
}

/* --------------- recompensa de nível: cupom sorteado a cada 10 níveis --------------- */

/**
 * Cada 10 níveis alcançados libera um cupom aleatório (comum 5%, raro 10%, épico 15%).
 * O marco fica registrado em coupon_grants.milestone_level e nunca é concedido de novo.
 * O cupom tem validade (LEVEL_REWARD_VALID_DAYS); depois disso ele não pode ser usado.
 */
export async function grantLevelRewardCoupons(userId: string): Promise<void> {
  const level = levelFor(await totalXpFor(userId)).level;
  const milestones = Math.floor(level / LEVEL_REWARD_EVERY);
  if (milestones <= 0) return;

  const issued = new Set(
    (
      await D.all<{ milestone_level: number }>(
        "SELECT milestone_level FROM coupon_grants WHERE user_id = ? AND milestone_level IS NOT NULL",
        userId,
      )
    ).map((row) => row.milestone_level),
  );

  const t = now();
  const expiresAt = levelRewardExpiry(t);
  for (let index = 1; index <= milestones; index += 1) {
    const milestone = index * LEVEL_REWARD_EVERY;
    if (issued.has(milestone)) continue;
    const tier = pickLevelReward();
    const couponId = uuid();
    const code = `NV${milestone}-${tier.rarity.toUpperCase()}-${couponId.slice(0, 4).toUpperCase()}`;

    await D.run(
      `INSERT OR IGNORE INTO coupons
         (id, code, type, value, max_uses, max_uses_per_user, min_purchase_cents, eligible,
          requires_approval, first_purchase_only, status, description, campaign_name, benefit_type,
          distribution, eligibility_json, rarity, created_at, updated_at, ends_at)
       VALUES (?, ?, 'percent', ?, NULL, 1, 0, 'all', 0, 0, 'active', ?, ?, 'percent', 'level', '{}', ?, ?, ?, ?)`,
      couponId,
      code,
      tier.value,
      `${tier.value}% de desconto — recompensa de nível ${milestone} (${tier.rarity})`,
      `Recompensa de nível ${milestone}`,
      tier.rarity,
      t,
      t,
      expiresAt,
    );
    const granted = await D.run(
      "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at, milestone_level) VALUES (?, ?, ?, 'available', ?, ?)",
      uuid(),
      couponId,
      userId,
      t,
      milestone,
    );
    // Sem a concessão o cupom fica órfão: apaga para não sujar a central.
    if (granted.changes === 0) await D.run("DELETE FROM coupons WHERE id = ?", couponId);
  }
}

async function couponCounts(couponId: string) {
  const [uses, issued, redeemed, available] = await Promise.all([
    D.first<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ?", couponId),
    D.first<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_grants WHERE coupon_id = ?", couponId),
    D.first<{ count: number }>(
      "SELECT COUNT(*) AS count FROM coupon_grants WHERE coupon_id = ? AND status = 'redeemed'",
      couponId,
    ),
    D.first<{ count: number }>(
      "SELECT COUNT(*) AS count FROM coupon_grants WHERE coupon_id = ? AND status = 'available'",
      couponId,
    ),
  ]);
  return {
    uses: uses?.count ?? 0,
    issued: issued?.count ?? 0,
    redeemed: redeemed?.count ?? 0,
    available: available?.count ?? 0,
  };
}

/* -------------------------------- usuário --------------------------------- */

export async function couponsMine(userId: string) {
  await grantLevelCoupons(userId);
  // Só backfill: a emissão normal acontece junto da escrita de XP, na gamificação.
  await grantLevelRewardCoupons(userId);
  const cartActivity = await D.first<{ started_at: string }>(
    "SELECT started_at FROM cart_activity WHERE user_id = ?",
    userId,
  );
  if (cartActivity) await cartRecoveryFor(userId, cartActivity.started_at);

  const rows = await D.all<any>(
    `SELECT g.id AS grant_id, g.status AS grant_status, g.issued_at, g.redeemed_at,
            c.id, c.code, c.type, c.value, c.description, c.starts_at, c.ends_at, c.max_uses_per_user,
            c.min_purchase_cents, c.category_id, c.required_plan_id, c.eligible, c.requires_approval,
            c.status, c.campaign_name, c.benefit_type, c.special_benefit, c.distribution, c.rarity,
            c.canceled_at, c.suspended_at, c.released_at
       FROM coupon_grants g JOIN coupons c ON c.id = g.coupon_id
      WHERE g.user_id = ? ORDER BY g.issued_at DESC`,
    userId,
  );

  const coupons = [];
  for (const row of rows) {
    const coupon = row as CouponRow;
    const redemptions =
      (await D.first<{ count: number }>(
        "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
        row.id,
        userId,
      ))?.count ?? 0;
    coupons.push({
      grantId: row.grant_id,
      code: row.code,
      name: row.campaign_name ?? row.code,
      description: row.description,
      benefitType: row.benefit_type ?? row.type,
      specialBenefit: row.special_benefit,
      type: row.type,
      value: row.value,
      rarity: row.rarity ?? null,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      requiresApproval: !!row.requires_approval,
      minPurchaseCents: row.min_purchase_cents,
      maxUsesPerUser: row.max_uses_per_user,
      status: deriveGrantState({ status: row.grant_status, redeemed_at: row.redeemed_at }, coupon, redemptions),
      issuedAt: row.issued_at,
      redeemedAt: row.redeemed_at,
    });
  }

  const history = await D.all<any>(
    `SELECT r.created_at, r.discount_cents, c.code, o.code AS order_code
       FROM coupon_redemptions r JOIN coupons c ON c.id = r.coupon_id
       LEFT JOIN orders o ON o.id = r.order_id
      WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 40`,
    userId,
  );

  return {
    coupons,
    history: history.map((row) => ({
      at: row.created_at,
      discountCents: row.discount_cents,
      code: row.code,
      orderCode: row.order_code,
    })),
  };
}

/**
 * Sinal do carrinho: registra desde quando o usuário tem itens e libera o
 * cupom de 2% quando o carrinho fica parado por mais de dois dias.
 */
export async function cartTouch(userId: string, active: boolean) {
  // A data de início é sempre do servidor; qualquer data do cliente é ignorada.
  if (!active) {
    await D.run("DELETE FROM cart_activity WHERE user_id = ?", userId);
    return { ok: true, hours: 0, unlocked: false, coupon: null };
  }

  let activity = await D.first<{ started_at: string }>(
    "SELECT started_at FROM cart_activity WHERE user_id = ?",
    userId,
  );
  if (!activity) {
    const t = now();
    await D.run(
      "INSERT OR IGNORE INTO cart_activity (user_id, started_at, updated_at) VALUES (?, ?, ?)",
      userId,
      t,
      t,
    );
    activity = await D.first<{ started_at: string }>("SELECT started_at FROM cart_activity WHERE user_id = ?", userId);
  } else {
    await D.run("UPDATE cart_activity SET updated_at = ? WHERE user_id = ?", now(), userId);
  }

  const recovery = await cartRecoveryFor(userId, activity?.started_at ?? null);
  return { ok: true, ...recovery };
}
