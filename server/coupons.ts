/**
 * Central de cupons.
 *
 * Criação, liberação, distribuição, suspensão e cancelamento existem apenas
 * em rotas administrativas. A área do usuário é somente leitura.
 */

import { Hono } from "hono";
import { one, q, run, uuid, now, db } from "./db";
import { bumpSiteVersion } from "./realtime";
import { levelFor, xpToReach } from "./gamification-core";
import { HttpError, audit, requireAdmin, requireUser, type User } from "./core";
import {
  CART_COUPON_CODE,
  CART_COUPON_MIN_HOURS,
  cartIdleHours,
  deriveCouponState,
  deriveGrantState,
  LEVEL_REWARD_EVERY,
  levelRewardExpiry,
  normalizeRelease,
  pickLevelReward,
  remainingIssues,
  type CouponLike,
  type ReleaseEligibility,
} from "./coupon-core";

type CouponRow = CouponLike & {
  id: string;
  code: string;
  type: string;
  value: number;
  starts_at: string | null;
  ends_at: string | null;
  max_uses: number | null;
  max_uses_per_user: number;
  min_purchase_cents: number;
  category_id: string | null;
  required_plan_id: string | null;
  eligible: string;
  requires_approval: number;
  first_purchase_only: number;
  status: string;
  description: string | null;
  campaign_name: string | null;
  benefit_type: string | null;
  special_benefit: string | null;
  distribution: string | null;
  eligibility_json: string;
  released_at: string | null;
  suspended_at: string | null;
  canceled_at: string | null;
  created_at: string;
};

export const couponAdmin = new Hono();
export const couponUser = new Hono();

/** XP total do usuário (eventos + conquistas + desafios). */
function totalXpFor(userId: string): number {
  const row = one<{ total: number }>(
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

/* --------------------- cupom de carrinho abandonado (2%) -------------------- */

/** Cria (uma única vez) o cupom de 2% usado nos carrinhos parados. */
function ensureCartCoupon(): CouponRow | null {
  const existing = one<CouponRow>("SELECT * FROM coupons WHERE UPPER(code) = ?", CART_COUPON_CODE);
  if (existing) return existing;
  run(
    `INSERT OR IGNORE INTO coupons
       (id, code, type, value, max_uses, max_uses_per_user, min_purchase_cents, eligible,
        requires_approval, first_purchase_only, status, description, campaign_name, benefit_type,
        distribution, eligibility_json, created_at, updated_at)
     VALUES (?, ?, 'percent', 2, NULL, 1, 0, 'all', 0, 0, 'active', ?, ?, 'percent', 'cart', '{}', ?, ?)`,
    uuid(),
    CART_COUPON_CODE,
    "2% de desconto para retomar seu carrinho",
    "Carrinho parado há mais de 2 dias",
    now(),
    now(),
  );
  return one<CouponRow>("SELECT * FROM coupons WHERE UPPER(code) = ?", CART_COUPON_CODE);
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
function cartRecoveryFor(userId: string, startedAt: string | null): CartRecovery {
  const coupon = ensureCartCoupon();
  const hours = cartIdleHours(startedAt);
  if (!coupon) return { hours, unlocked: false, coupon: null };

  const usable =
    ["active", "available", "released"].includes(coupon.status) && !coupon.canceled_at && !coupon.suspended_at;
  const grant = one<{ status: string }>(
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

  run(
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

/**
 * Libera automaticamente, na consulta do usuário, os cupons gerais cujo nível
 * mínimo ele já atingiu (e que atendem às demais regras). Assim, quem chega ao
 * nível depois também recebe sem nova ação do admin.
 */
function grantLevelCoupons(userId: string): void {
  const coupons = q<CouponRow>(
    "SELECT * FROM coupons WHERE status = 'released' AND distribution = 'general'",
  );
  if (coupons.length === 0) return;

  const profile = one<{ name: string | null; instagram: string | null; status: string }>(
    "SELECT name, instagram, status FROM profiles WHERE id = ?",
    userId,
  );
  if (!profile || profile.status !== "active") return;

  let xpCache: number | null = null;
  for (const coupon of coupons) {
    if (one("SELECT id FROM coupon_grants WHERE coupon_id = ? AND user_id = ?", coupon.id, userId)) continue;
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
    if (xpCache === null) xpCache = totalXpFor(userId);
    if (xpCache < threshold) continue;

    if (elig.requiresProfile) {
      if ((profile.name ?? "").trim().length < 3) continue;
      if ((profile.instagram ?? "").trim().length === 0) continue;
    }

    const hasActiveSub = !!one(
      "SELECT 1 FROM subscriptions WHERE user_id = ? AND status = 'active' AND (current_period_end IS NULL OR current_period_end > ?) LIMIT 1",
      userId,
      now(),
    );
    if (coupon.eligible === "subscribers" && !hasActiveSub) continue;
    if (coupon.eligible === "non_subscribers" && hasActiveSub) continue;
    if (coupon.required_plan_id) {
      const onPlan = one(
        "SELECT 1 FROM subscriptions WHERE user_id = ? AND plan_id = ? AND status = 'active' AND (current_period_end IS NULL OR current_period_end > ?) LIMIT 1",
        userId,
        coupon.required_plan_id,
        now(),
      );
      if (!onPlan) continue;
    }
    if (coupon.first_purchase_only) {
      const bought = one(
        "SELECT 1 FROM orders WHERE user_id = ? AND status NOT IN ('cancelled','refunded') LIMIT 1",
        userId,
      );
      if (bought) continue;
    }

    if (coupon.max_uses !== null) {
      const counts = couponCounts(coupon.id);
      if (remainingIssues(coupon, counts) === 0) continue;
    }

    run(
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
export function grantLevelRewardCoupons(userId: string): void {
  const level = levelFor(totalXpFor(userId)).level;
  const milestones = Math.floor(level / LEVEL_REWARD_EVERY);
  if (milestones <= 0) return;
  const issued = new Set(
    q<{ milestone_level: number }>(
      "SELECT milestone_level FROM coupon_grants WHERE user_id = ? AND milestone_level IS NOT NULL",
      userId,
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
    run(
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
    run(
      "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at, milestone_level) VALUES (?, ?, ?, 'available', ?, ?)",
      uuid(),
      couponId,
      userId,
      t,
      milestone,
    );
  }
}

function couponCounts(couponId: string) {
  return {
    uses:
      one<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ?", couponId)?.count ?? 0,
    issued: one<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_grants WHERE coupon_id = ?", couponId)?.count ?? 0,
    redeemed:
      one<{ count: number }>(
        "SELECT COUNT(*) AS count FROM coupon_grants WHERE coupon_id = ? AND status = 'redeemed'",
        couponId,
      )?.count ?? 0,
    available:
      one<{ count: number }>(
        "SELECT COUNT(*) AS count FROM coupon_grants WHERE coupon_id = ? AND status = 'available'",
        couponId,
      )?.count ?? 0,
  };
}

function eligibleUserIds(coupon: CouponRow, eligibility: ReleaseEligibility): string[] {
  const filters: string[] = ["p.status = 'active'", "p.role = 'user'"];
  const args: any[] = [];

  if (coupon.eligible === "subscribers" || coupon.required_plan_id) {
    filters.push(
      `EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = p.id AND s.status = 'active'
        AND (s.current_period_end IS NULL OR s.current_period_end > ?) ${coupon.required_plan_id ? "AND s.plan_id = ?" : ""})`,
    );
    args.push(now());
    if (coupon.required_plan_id) args.push(coupon.required_plan_id);
  }
  if (coupon.eligible === "non_subscribers") {
    filters.push(
      `NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = p.id AND s.status = 'active'
        AND (s.current_period_end IS NULL OR s.current_period_end > ?))`,
    );
    args.push(now());
  }
  if (coupon.first_purchase_only) {
    filters.push(
      `NOT EXISTS (SELECT 1 FROM orders o WHERE o.user_id = p.id AND o.status NOT IN ('cancelled','refunded'))`,
    );
  }
  if (eligibility.requiresProfile) {
    filters.push("LENGTH(TRIM(COALESCE(p.name,''))) >= 3", "LENGTH(TRIM(COALESCE(p.instagram,''))) > 0");
  }

  const minLevelXp = xpToReach(Math.max(1, eligibility.minLevel ?? 1));
  const thresholdXp = Math.max(Math.max(0, eligibility.minXp ?? 0), minLevelXp);
  args.push(thresholdXp);
  return q<{ id: string }>(
    `WITH xp AS (
       SELECT user_id, SUM(total) AS total FROM (
         SELECT user_id, SUM(points) AS total FROM gamification_events GROUP BY user_id
         UNION ALL
         SELECT user_id, SUM(xp_awarded) AS total FROM gamification_achievements GROUP BY user_id
         UNION ALL
         SELECT user_id, SUM(xp_awarded) AS total FROM gamification_challenge_completions GROUP BY user_id
       ) GROUP BY user_id
     )
     SELECT p.id FROM profiles p LEFT JOIN xp ON xp.user_id = p.id
      WHERE ${filters.join(" AND ")} AND COALESCE(xp.total,0) >= ?
      ORDER BY p.created_at LIMIT 5000`,
    ...args,
  ).map((row) => row.id);
}

/* -------------------------------- admin ---------------------------------- */

couponAdmin.use("*", async (c, next) => {
  await requireAdmin(c);
  await next();
});

couponAdmin.get("/coupons/center", async (c) => {
  const rows = q<CouponRow & { collaborator_id: string | null; collaborator_name: string | null }>(
    `SELECT c.*, col.id AS collaborator_id, col.name AS collaborator_name
       FROM coupons c LEFT JOIN collaborators col ON col.coupon_id = c.id
      ORDER BY c.created_at DESC`,
  );
  const coupons = rows.map(({ collaborator_id, collaborator_name, ...coupon }) => {
    const counts = couponCounts(coupon.id);
    return {
      ...coupon,
      collaboratorId: collaborator_id ?? null,
      collaboratorName: collaborator_name ?? null,
      counts,
      remainingIssues: remainingIssues(coupon, counts),
      state: deriveCouponState(coupon, counts),
    };
  });
  const totals = coupons.reduce(
    (acc, coupon) => {
      acc.coupons += 1;
      acc.issued += coupon.counts.issued;
      acc.redeemed += coupon.counts.redeemed;
      acc.available += coupon.counts.available;
      if (coupon.state === "draft") acc.draft += 1;
      if (coupon.state === "awaiting") acc.awaiting += 1;
      if (coupon.state === "suspended") acc.suspended += 1;
      if (coupon.state === "canceled") acc.canceled += 1;
      if (coupon.state === "expired") acc.expired += 1;
      return acc;
    },
    { coupons: 0, issued: 0, redeemed: 0, available: 0, draft: 0, awaiting: 0, suspended: 0, canceled: 0, expired: 0 },
  );
  return c.json({
    coupons,
    totals,
    grants: q<any>(
      `SELECT g.*, c.code, p.name, p.email FROM coupon_grants g
         JOIN coupons c ON c.id = g.coupon_id JOIN profiles p ON p.id = g.user_id
        ORDER BY g.issued_at DESC LIMIT 40`,
    ),
    audit: q<any>(
      `SELECT actor_email, action, entity, entity_id, details, created_at FROM admin_logs
        WHERE action LIKE 'coupon.%' ORDER BY created_at DESC LIMIT 40`,
    ),
  });
});

couponAdmin.post("/coupons/:id/release", async (c) => {
  const admin = (await requireAdmin(c)) as User;
  const id = c.req.param("id");
  const coupon = one<CouponRow>("SELECT * FROM coupons WHERE id = ?", id);
  if (!coupon) throw new HttpError(404, "Cupom não encontrado.");
  const counts = couponCounts(id);
  const state = deriveCouponState(coupon, counts);
  if (state === "canceled" || state === "expired" || state === "suspended") {
    throw new HttpError(409, "Este cupom não pode ser liberado no estado atual.");
  }

  const body = await c.req.json().catch(() => ({}));
  let plan;
  try {
    plan = normalizeRelease(body);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Liberação inválida.");
  }

  const remaining = remainingIssues(coupon, counts);
  let recipients: string[];

  if (plan.mode === "individual") {
    const userId = plan.userId;
    if (!userId) throw new HttpError(400, "Escolha o usuário que receberá o cupom.");
    const target = one<{ id: string; status: string }>(
      "SELECT id, status FROM profiles WHERE id = ?",
      userId,
    );
    if (!target || target.status !== "active") throw new HttpError(404, "Usuário não encontrado ou inativo.");
    if (one("SELECT id FROM coupon_grants WHERE coupon_id = ? AND user_id = ?", id, userId)) {
      throw new HttpError(409, "Este usuário já recebeu o cupom.");
    }
    recipients = [userId];
  } else if (plan.mode === "group") {
    const placeholders = plan.userIds.map(() => "?").join(",");
    recipients = q<{ id: string }>(
      `SELECT id FROM profiles WHERE status = 'active' AND id IN (${placeholders})`,
      ...plan.userIds,
    ).map((row) => row.id);
    recipients = recipients.filter(
      (userId) => !one("SELECT id FROM coupon_grants WHERE coupon_id = ? AND user_id = ?", id, userId),
    );
    if (recipients.length === 0) throw new HttpError(400, "Nenhum usuário elegível para receber o cupom.");
  } else {
    recipients = eligibleUserIds(coupon, plan.eligibility).filter(
      (userId) => !one("SELECT id FROM coupon_grants WHERE coupon_id = ? AND user_id = ?", id, userId),
    );
    // Liberação por nível não falha quando ninguém atingiu o nível ainda:
    // o cupom fica publicado e cada usuário desbloqueia ao alcançar o nível.
  }

  if (remaining !== null && recipients.length > remaining) {
    throw new HttpError(
      400,
      `Quantidade disponível insuficiente: restam ${remaining} cupom(ns) para distribuir.`,
    );
  }

  const tx = db.transaction(() => {
    for (const userId of recipients) {
      run(
        "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at) VALUES (?, ?, ?, 'available', ?)",
        uuid(),
        id,
        userId,
        now(),
      );
    }
    run(
      `UPDATE coupons SET distribution = ?, eligibility_json = ?, status = 'released', released_at = ?, updated_at = ?
        WHERE id = ?`,
      plan.mode,
      JSON.stringify(plan.eligibility),
      now(),
      now(),
      id,
    );
  });
  tx();

  audit(admin, "coupon.release", "coupon", id, {
    mode: plan.mode,
    recipients: recipients.length,
    eligibility: plan.eligibility,
  });
  return c.json({ ok: true, mode: plan.mode, released: recipients.length });
});

couponAdmin.post("/coupons/:id/suspend", async (c) => {
  const admin = (await requireAdmin(c)) as User;
  const id = c.req.param("id");
  const coupon = one<CouponRow>("SELECT * FROM coupons WHERE id = ?", id);
  if (!coupon) throw new HttpError(404, "Cupom não encontrado.");
  run(
    "UPDATE coupons SET status = 'suspended', suspended_at = ?, updated_at = ? WHERE id = ?",
    now(),
    now(),
    id,
  );
  audit(admin, "coupon.suspend", "coupon", id, { code: coupon.code });
  return c.json({ ok: true });
});

couponAdmin.post("/coupons/:id/cancel", async (c) => {
  const admin = (await requireAdmin(c)) as User;
  const id = c.req.param("id");
  const coupon = one<CouponRow>("SELECT * FROM coupons WHERE id = ?", id);
  if (!coupon) throw new HttpError(404, "Cupom não encontrado.");
  const tx = db.transaction(() => {
    run(
      "UPDATE coupons SET status = 'canceled', canceled_at = ?, updated_at = ? WHERE id = ?",
      now(),
      now(),
      id,
    );
    run(
      "UPDATE coupon_grants SET status = 'canceled', revoked_at = ? WHERE coupon_id = ? AND status = 'available'",
      now(),
      id,
    );
  });
  tx();
  audit(admin, "coupon.cancel", "coupon", id, { code: coupon.code });
  return c.json({ ok: true });
});

/* -------------------------------- usuário --------------------------------- */

couponUser.get("/coupons/mine", async (c) => {
  const user = await requireUser(c);
  grantLevelCoupons(user.id);
  // Só backfill: a emissão normal acontece junto da concessão de XP, em gamification.evaluate.
  grantLevelRewardCoupons(user.id);
  const cartActivity = one<{ started_at: string }>(
    "SELECT started_at FROM cart_activity WHERE user_id = ?",
    user.id,
  );
  if (cartActivity) cartRecoveryFor(user.id, cartActivity.started_at);
  const grants = q<any>(
    `SELECT g.id AS grant_id, g.status AS grant_status, g.issued_at, g.redeemed_at,
            c.id, c.code, c.type, c.value, c.description, c.starts_at, c.ends_at, c.max_uses_per_user,
            c.min_purchase_cents, c.category_id, c.required_plan_id, c.eligible, c.requires_approval,
            c.status, c.campaign_name, c.benefit_type, c.special_benefit, c.distribution, c.rarity,
            c.canceled_at, c.suspended_at, c.released_at
       FROM coupon_grants g JOIN coupons c ON c.id = g.coupon_id
      WHERE g.user_id = ? ORDER BY g.issued_at DESC`,
    user.id,
  ).map((row) => {
    const coupon = row as CouponRow;
    const redemptions =
      one<{ count: number }>(
        "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
        row.id,
        user.id,
      )?.count ?? 0;
    return {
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
      status: deriveGrantState(
        { status: row.grant_status, redeemed_at: row.redeemed_at },
        coupon,
        redemptions,
      ),
      issuedAt: row.issued_at,
      redeemedAt: row.redeemed_at,
    };
  });

  return c.json({
    coupons: grants,
    history: q<any>(
      `SELECT r.created_at, r.discount_cents, c.code, o.code AS order_code
         FROM coupon_redemptions r JOIN coupons c ON c.id = r.coupon_id
         LEFT JOIN orders o ON o.id = r.order_id
        WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 40`,
      user.id,
    ).map((row) => ({
      at: row.created_at,
      discountCents: row.discount_cents,
      code: row.code,
      orderCode: row.order_code,
    })),
  });
});

/**
 * Sinal do carrinho: registra desde quando o usuário tem itens e libera o
 * cupom de 2% quando o carrinho fica parado por mais de dois dias.
 */
couponUser.post("/cart/touch", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}) as any);
  const active = body?.active === true;
  // A data de início é sempre do servidor; qualquer data enviada pelo cliente é ignorada.

  if (!active) {
    const del = run("DELETE FROM cart_activity WHERE user_id = ?", user.id);
    if (del.changes > 0) bumpSiteVersion();
    return c.json({ ok: true, hours: 0, unlocked: false, coupon: null, changed: del.changes > 0 });
  }

  let activity = one<{ started_at: string }>("SELECT started_at FROM cart_activity WHERE user_id = ?", user.id);
  let changed = false;
  if (!activity) {
    // Primeiro contato: quem marca o início é o servidor, não o navegador.
    const ins = run(
      "INSERT OR IGNORE INTO cart_activity (user_id, started_at, updated_at) VALUES (?, ?, ?)",
      user.id,
      now(),
      now(),
    );
    changed = ins.changes > 0;
    activity = one<{ started_at: string }>("SELECT started_at FROM cart_activity WHERE user_id = ?", user.id);
  } else {
    run("UPDATE cart_activity SET updated_at = ? WHERE user_id = ?", now(), user.id);
  }

  const recovery = cartRecoveryFor(user.id, activity?.started_at ?? null);
  if (changed || recovery.unlocked) bumpSiteVersion();
  return c.json({ ok: true, ...recovery, changed: changed || !!recovery.unlocked });
});
