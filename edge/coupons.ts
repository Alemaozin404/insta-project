// Etapa 3: cupons do usuário na borda (consulta, cupom de carrinho parado).
//
// Criação e liberação de cupons são rotas administrativas (etapa 5). Aqui o
// usuário só consulta o que recebeu e usa o código no checkout.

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

function normalizeChannel(value: unknown): "instagram" | "tiktok" {
  return String(value ?? "").toLowerCase() === "tiktok" ? "tiktok" : "instagram";
}

async function totalXpWithDb(db: Db, userId: string): Promise<number> {
  const row = await db.first<{ total: number }>(
    `SELECT COALESCE(SUM(total),0) AS total FROM (
       SELECT SUM(points) AS total FROM gamification_events WHERE user_id = ?
       UNION ALL SELECT SUM(xp_awarded) AS total FROM gamification_achievements WHERE user_id = ?
       UNION ALL SELECT SUM(xp_awarded) AS total FROM gamification_challenge_completions WHERE user_id = ?
     )`,
    userId,
    userId,
    userId,
  );
  return Number(row?.total ?? 0);
}

async function couponCounts(db: Db, couponId: string) {
  const [uses, issued, redeemed, available] = await Promise.all([
    db.first<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ?", couponId),
    db.first<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_grants WHERE coupon_id = ?", couponId),
    db.first<{ count: number }>(
      "SELECT COUNT(*) AS count FROM coupon_grants WHERE coupon_id = ? AND status = 'redeemed'",
      couponId,
    ),
    db.first<{ count: number }>(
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

/* --------------------- cupom de carrinho abandonado (2%) -------------------- */

async function ensureCartCouponWithDb(db: Db): Promise<CouponRow | null> {
  const existing = await db.first<CouponRow>("SELECT * FROM coupons WHERE UPPER(code) = ?", CART_COUPON_CODE);
  if (existing) return existing;
  const t = now();
  await db.run(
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
  return db.first<CouponRow>("SELECT * FROM coupons WHERE UPPER(code) = ?", CART_COUPON_CODE);
}

type CartRecovery = {
  hours: number;
  unlocked: boolean;
  coupon: { code: string; value: number; description: string | null } | null;
};

async function cartRecoveryForWithDb(db: Db, userId: string, startedAt: string | null): Promise<CartRecovery> {
  const coupon = await ensureCartCouponWithDb(db);
  const hours = cartIdleHours(startedAt);
  if (!coupon) return { hours, unlocked: false, coupon: null };

  const usable =
    ["active", "available", "released"].includes(coupon.status) && !coupon.canceled_at && !coupon.suspended_at;
  const grant = await db.first<{ status: string }>(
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

  const inserted = await db.run(
    "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at) VALUES (?, ?, ?, 'available', ?)",
    uuid(),
    coupon.id,
    userId,
    now(),
  );
  if (inserted.changes > 0) {
    try {
      const { createNotificationWithDb } = await import("./notifications");
      await createNotificationWithDb(db, {
        userId,
        type: "cart",
        title: "Cupom liberado para seu carrinho",
        body: `Seu carrinho está parado há mais de 2 dias. Use ${coupon.code} para ${coupon.value}% de desconto.`,
        link: "/checkout",
        channel: null,
      });
    } catch {
      /* ignore */
    }
  }
  return {
    hours,
    unlocked: true,
    coupon: { code: coupon.code, value: coupon.value, description: coupon.description },
  };
}

/* ------------------- cupons gerais liberados por nível -------------------- */

export async function grantLevelCouponsWithDb(
  db: Db,
  userId: string,
  channel: "instagram" | "tiktok" = "instagram",
): Promise<void> {
  const coupons = await db.all<CouponRow>(
    `SELECT * FROM coupons
      WHERE status = 'released' AND distribution = 'general'
        AND (COALESCE(channel, 'instagram') = ? OR channel = 'all')`,
    channel,
  );
  if (coupons.length === 0) return;

  const profile = await db.first<{ name: string | null; instagram: string | null; status: string }>(
    "SELECT name, instagram, status FROM profiles WHERE id = ?",
    userId,
  );
  if (!profile || profile.status !== "active") return;

  const hasActiveSub = !!(await db.first(
    "SELECT 1 AS ok FROM subscriptions WHERE user_id = ? AND status = 'active' AND (current_period_end IS NULL OR current_period_end > ?) LIMIT 1",
    userId,
    now(),
  ));

  let xpCache: number | null = null;
  for (const coupon of coupons) {
    const already = await db.first("SELECT id FROM coupon_grants WHERE coupon_id = ? AND user_id = ?", coupon.id, userId);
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
    if (xpCache === null) xpCache = await totalXpWithDb(db, userId);
    if (xpCache < threshold) continue;

    if (elig.requiresProfile) {
      if ((profile.name ?? "").trim().length < 3) continue;
      if ((profile.instagram ?? "").trim().length === 0) continue;
    }

    if (coupon.eligible === "subscribers" && !hasActiveSub) continue;
    if (coupon.eligible === "non_subscribers" && hasActiveSub) continue;
    if (coupon.required_plan_id) {
      const onPlan = await db.first(
        "SELECT 1 AS ok FROM subscriptions WHERE user_id = ? AND plan_id = ? AND status = 'active' AND (current_period_end IS NULL OR current_period_end > ?) LIMIT 1",
        userId,
        coupon.required_plan_id,
        now(),
      );
      if (!onPlan) continue;
    }
    if (coupon.first_purchase_only) {
      const bought = await db.first(
        "SELECT 1 AS ok FROM orders WHERE user_id = ? AND status NOT IN ('cancelled','refunded') LIMIT 1",
        userId,
      );
      if (bought) continue;
    }

    if (coupon.max_uses !== null) {
      const counts = await couponCounts(db, coupon.id);
      if (remainingIssues(coupon, counts) === 0) continue;
    }

    const inserted = await db.run(
      "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at) VALUES (?, ?, ?, 'available', ?)",
      uuid(),
      coupon.id,
      userId,
      now(),
    );
    if (inserted.changes > 0) {
      try {
        const { createNotificationWithDb } = await import("./notifications");
        await createNotificationWithDb(db, {
          userId,
          type: "coupon",
          title: "Cupom liberado",
          body: `${coupon.code} (${coupon.value}%) está disponível na sua conta.`,
          link: "/cupons",
          channel: coupon.channel === "tiktok" ? "tiktok" : "instagram",
        });
      } catch {
        /* ignore */
      }
    }
  }
}

/* --------------- recompensa de nível: cupom sorteado a cada 10 níveis --------------- */

export async function grantLevelRewardCouponsWithDb(db: Db, userId: string): Promise<void> {
  const level = levelFor(await totalXpWithDb(db, userId)).level;
  const milestones = Math.floor(level / LEVEL_REWARD_EVERY);
  if (milestones <= 0) return;

  const issued = new Set(
    (
      await db.all<{ milestone_level: number }>(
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

    await db.run(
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
    const granted = await db.run(
      "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at, milestone_level) VALUES (?, ?, ?, 'available', ?, ?)",
      uuid(),
      couponId,
      userId,
      t,
      milestone,
    );
    if (granted.changes === 0) {
      await db.run("DELETE FROM coupons WHERE id = ?", couponId);
    } else {
      try {
        const { createNotificationWithDb } = await import("./notifications");
        await createNotificationWithDb(db, {
          userId,
          type: "coupon",
          title: "Recompensa de nível liberada",
          body: `${tier.value}% de desconto — recompensa de nível ${milestone} (${tier.rarity}).`,
          link: "/cupons",
          channel: null,
        });
      } catch {
        /* ignore */
      }
    }
  }
}

/* -------------------------------- usuário --------------------------------- */

export async function couponsMineWithDb(
  db: Db,
  userId: string,
  channel: "instagram" | "tiktok" = "instagram",
) {
  await grantLevelCouponsWithDb(db, userId, channel);
  await grantLevelRewardCouponsWithDb(db, userId);
  const cartActivity = await db.first<{ started_at: string }>(
    "SELECT started_at FROM cart_activity WHERE user_id = ?",
    userId,
  );
  if (cartActivity) await cartRecoveryForWithDb(db, userId, cartActivity.started_at);

  const rows = await db.all<any>(
    `SELECT g.id AS grant_id, g.status AS grant_status, g.issued_at, g.redeemed_at,
            c.id, c.code, c.type, c.value, c.description, c.starts_at, c.ends_at, c.max_uses_per_user,
            c.min_purchase_cents, c.category_id, c.required_plan_id, c.eligible, c.requires_approval,
            c.status, c.campaign_name, c.benefit_type, c.special_benefit, c.distribution, c.rarity,
            c.canceled_at, c.suspended_at, c.released_at
       FROM coupon_grants g JOIN coupons c ON c.id = g.coupon_id
      WHERE g.user_id = ?
        AND (COALESCE(c.channel, 'instagram') = ? OR c.channel = 'all')
      ORDER BY g.issued_at DESC`,
    userId,
    channel,
  );

  const coupons = [];
  for (const row of rows) {
    const coupon = row as CouponRow;
    const redemptions =
      (await db.first<{ count: number }>(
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

  const history = await db.all<any>(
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

export async function cartTouchWithDb(db: Db, userId: string, active: boolean) {
  if (!active) {
    const deleted = await db.run("DELETE FROM cart_activity WHERE user_id = ?", userId);
    return { ok: true, hours: 0, unlocked: false, coupon: null, changed: (deleted.changes ?? 0) > 0 };
  }

  let activity = await db.first<{ started_at: string }>(
    "SELECT started_at FROM cart_activity WHERE user_id = ?",
    userId,
  );
  let changed = false;
  if (!activity) {
    const t = now();
    const inserted = await db.run(
      "INSERT OR IGNORE INTO cart_activity (user_id, started_at, updated_at) VALUES (?, ?, ?)",
      userId,
      t,
      t,
    );
    changed = (inserted.changes ?? 0) > 0;
    activity = await db.first<{ started_at: string }>("SELECT started_at FROM cart_activity WHERE user_id = ?", userId);
  } else {
    // Atualiza updated_at apenas se houver itens; considera mudança real
    // quando o carrinho passa de vazio para com itens (tratado acima).
    await db.run("UPDATE cart_activity SET updated_at = ? WHERE user_id = ?", now(), userId);
  }

  const recovery = await cartRecoveryForWithDb(db, userId, activity?.started_at ?? null);
  return { ok: true, ...recovery, changed: changed || !!recovery.unlocked };
}

/* --------- compatibilidade com chamadas antigas (gamification.ts) --------- */

export async function grantLevelCoupons(userId: string): Promise<void> {
  return grantLevelCouponsWithDb(D, userId);
}

export async function grantLevelRewardCoupons(userId: string): Promise<void> {
  return grantLevelRewardCouponsWithDb(D, userId);
}

export async function couponsMine(userId: string) {
  return couponsMineWithDb(D, userId);
}

export async function cartTouch(userId: string, active: boolean) {
  return cartTouchWithDb(D, userId, active);
}
