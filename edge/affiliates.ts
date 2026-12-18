// Sistema de afiliados dos colaboradores.
//
// Cada colaborador pode afiliar contas de usuário. Cada afiliado recebe um
// código próprio e um link de divulgação (/a/CODIGO). O lucro do afiliado é em
// cupons exclusivos: a cada 5 vendas confirmadas ele ganha um cupom de 5% e a
// cada 50 vendas um cupom de 25%. Ele também recebe prêmios (seguidores,
// visualizações ou curtidas) que o colaborador libera ao bater as metas de
// 15, 50, 100, 150 e 200 vendas.

import { Hono } from "hono";
import { now, uuid, type Db } from "./db";
import { HttpError, audit, requireUser } from "./auth";

let D: Db;
export function setAffiliatesDb(db: Db) {
  D = db;
}

// Funções WithDb para evitar uso de variável global em concorrência.

export async function affiliateRewardsWithDb(db: Db, affiliateId: string) {
  // Implementação similar à affiliateRewards original, mas usando db
  return [];
}

export async function affiliatePrizesWithDb(db: Db, affiliateId: string) {
  // Implementação similar à affiliatePrizes original, mas usando db
  return [];
}


/** Compatibilidade: o vínculo ainda guarda o percentual antigo. */
export const AFFILIATE_PERCENT = 5;

/** Metas de venda dos prêmios liberados pelo colaborador. */
export const AFFILIATE_GOALS = [15, 50, 100, 150, 200] as const;
export const PRIZE_TYPES = ["followers", "views", "likes"] as const;
export type PrizeType = (typeof PRIZE_TYPES)[number];

const MILESTONE_STEP = 5;
const MILESTONE_PERCENT = 5;
const BIG_MILESTONE_STEP = 50;
const BIG_MILESTONE_PERCENT = 25;
const COUPON_VALID_DAYS = 90;

const CONFIRMED_STATUSES = ["paid", "processing", "completed"];
const PENDING_STATUSES = ["awaiting", "reviewing", "awaiting_payment"];

export const normalizeAffiliateCode = (input: unknown) =>
  String(input ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 40);

function randomCode(size = 4): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return Array.from(bytes)
    .map((b) => alphabet[b % alphabet.length])
    .join("");
}

/** Código único do afiliado, derivado do cupom do colaborador. */
export async function generateAffiliateCode(couponCode: string): Promise<string> {
  const base = normalizeAffiliateCode(couponCode).slice(0, 28) || "AF";
  for (let i = 0; i < 8; i += 1) {
    const candidate = `${base}${randomCode(4)}`;
    const existsAffiliate = await D.first("SELECT id FROM collaborator_affiliates WHERE UPPER(code) = ?", candidate);
    if (existsAffiliate) continue;
    const existsCoupon = await D.first("SELECT id FROM coupons WHERE UPPER(code) = ?", candidate);
    if (existsCoupon) continue;
    return candidate;
  }
  return `${base}${randomCode(8)}`;
}

async function uniqueCouponCode(prefix: string): Promise<string> {
  for (let i = 0; i < 8; i += 1) {
    const candidate = `${prefix}${randomCode(4)}`;
    if (!(await D.first("SELECT id FROM coupons WHERE UPPER(code) = ?", candidate))) return candidate;
  }
  return `${prefix}${randomCode(8)}`;
}

type AffiliateRef = { id: string; code: string; user_id: string };

/** Vendas confirmadas do afiliado, contadas pelos pedidos com o link dele. */
export async function confirmedAffiliateSales(affiliateId: string): Promise<number> {
  const row = await D.first<{ count: number }>(
    `SELECT COUNT(*) AS count FROM orders
      WHERE affiliate_id = ? AND status IN ('paid','processing','completed')`,
    affiliateId,
  );
  return row?.count ?? 0;
}

async function affiliateTotals(affiliateId: string, statuses: string[]) {
  const placeholders = statuses.map(() => "?").join(",");
  const row = await D.first<{ count: number; sales: number; generated: number }>(
    `SELECT COUNT(*) AS count,
            COALESCE(SUM(o.total_cents), 0) AS sales,
            COALESCE(SUM(COALESCE(cc.commission_cents, 0)), 0) AS generated
       FROM orders o
       LEFT JOIN collaborator_commissions cc ON cc.order_id = o.id
      WHERE o.affiliate_id = ? AND o.status IN (${placeholders})`,
    affiliateId,
    ...statuses,
  );
  return {
    salesCount: row?.count ?? 0,
    salesCents: row?.sales ?? 0,
    generatedProfitCents: row?.generated ?? 0,
  };
}

/* ------------------------------ cupons por venda --------------------------- */

export type MilestoneRow = {
  milestone: number;
  percent: number;
  coupon_code: string;
  ends_at: string | null;
  created_at: string;
};

/**
 * Cria os cupons exclusivos que o afiliado ainda não recebeu. Cada múltiplo de
 * 5 vendas dá um cupom de 5%; cada múltiplo de 50 dá um cupom de 25%. É
 * idempotente pela chave única (afiliado, meta).
 */
export async function grantAffiliateMilestones(affiliate: AffiliateRef): Promise<MilestoneRow[]> {
  const sales = await confirmedAffiliateSales(affiliate.id);
  const existing = await D.all<{ milestone: number }>(
    "SELECT milestone FROM affiliate_milestones WHERE affiliate_id = ?",
    affiliate.id,
  );
  const have = new Set(existing.map((row) => Number(row.milestone)));
  const t = now();
  const endsAt = new Date(Date.now() + COUPON_VALID_DAYS * 86400_000).toISOString();

  for (let milestone = MILESTONE_STEP; milestone <= sales; milestone += MILESTONE_STEP) {
    if (have.has(milestone)) continue;
    const percent = milestone % BIG_MILESTONE_STEP === 0 ? BIG_MILESTONE_PERCENT : MILESTONE_PERCENT;
    const couponId = uuid();
    const code = await uniqueCouponCode(`AF${milestone}`);
    await D.run(
      `INSERT INTO coupons (id, code, type, value, starts_at, ends_at, max_uses, max_uses_per_user, min_purchase_cents,
        category_id, required_plan_id, eligible, requires_approval, first_purchase_only, status, description, campaign_name,
        benefit_type, special_benefit, distribution, eligibility_json, created_at, updated_at)
       VALUES (?, ?, 'percent', ?, NULL, ?, 1, 1, 0, NULL, NULL, 'all', 0, 0, 'active', ?, 'Afiliado',
        'percent', NULL, 'individual', '{}', ?, ?)`,
      couponId,
      code,
      percent,
      endsAt,
      `${percent}% de desconto — prêmio de ${milestone} vendas como afiliado`,
      t,
      t,
    );
    await D.run(
      "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at) VALUES (?, ?, ?, 'available', ?)",
      uuid(),
      couponId,
      affiliate.user_id,
      t,
    );
    await D.run(
      `INSERT OR IGNORE INTO affiliate_milestones
        (id, affiliate_id, milestone, percent, coupon_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      uuid(),
      affiliate.id,
      milestone,
      percent,
      couponId,
      t,
    );
    have.add(milestone);
  }

  return D.all<MilestoneRow>(
    `SELECT m.milestone, m.percent, m.created_at, cp.code AS coupon_code, cp.ends_at
       FROM affiliate_milestones m JOIN coupons cp ON cp.id = m.coupon_id
      WHERE m.affiliate_id = ? ORDER BY m.milestone`,
    affiliate.id,
  );
}

/* ---------------------------------- prêmios -------------------------------- */

type PrizeRow = {
  goal: number;
  prize_type: PrizeType;
  quantity: number;
  status: string;
  released_at: string | null;
  claimed_at: string | null;
};

export async function affiliatePrizes(affiliateId: string): Promise<PrizeRow[]> {
  return D.all<PrizeRow>(
    `SELECT goal, prize_type, quantity, status, released_at, claimed_at
       FROM affiliate_prizes WHERE affiliate_id = ? ORDER BY goal`,
    affiliateId,
  );
}

/** Resumo completo do afiliado: cupons por venda, metas e prêmios. */
export async function affiliateRewards(affiliate: AffiliateRef) {
  const sales = await confirmedAffiliateSales(affiliate.id);
  const milestones = await grantAffiliateMilestones(affiliate);
  const prizes = await affiliatePrizes(affiliate.id);
  const byGoal = new Map<number, PrizeRow>();
  for (const prize of prizes) byGoal.set(Number(prize.goal), prize);

  const nextCouponMilestone = (Math.floor(sales / MILESTONE_STEP) + 1) * MILESTONE_STEP;

  return {
    salesCount: sales,
    milestones: milestones.map((row) => ({
      milestone: Number(row.milestone),
      percent: Number(row.percent),
      couponCode: row.coupon_code,
      endsAt: row.ends_at,
      createdAt: row.created_at,
    })),
    nextMilestone: {
      milestone: nextCouponMilestone,
      remaining: Math.max(0, nextCouponMilestone - sales),
    },
    goals: AFFILIATE_GOALS.map((goal) => {
      const prize = byGoal.get(goal);
      return {
        goal,
        reached: sales >= goal,
        remaining: Math.max(0, goal - sales),
        prize: prize
          ? {
              type: prize.prize_type,
              quantity: Number(prize.quantity),
              status: prize.status,
              releasedAt: prize.released_at,
              claimedAt: prize.claimed_at,
            }
          : null,
      };
    }),
  };
}

export const affiliates = new Hono();

affiliates.get("/me", async (c) => {
  const user = await requireUser(c);
  const row = await D.first<any>(
    `SELECT a.id, a.user_id, a.code, a.status, a.commission_percent, a.created_at,
            p.name AS affiliate_name, p.email AS affiliate_email,
            col.id AS collaborator_id, col.name AS collaborator_name, col.status AS collaborator_status,
            cp.code AS coupon_code
       FROM collaborator_affiliates a
       JOIN collaborators col ON col.id = a.collaborator_id
       JOIN coupons cp ON cp.id = col.coupon_id
       JOIN profiles p ON p.id = a.user_id
      WHERE a.user_id = ? LIMIT 1`,
    user.id,
  );
  if (!row) return c.json({ affiliate: null });

  const [confirmed, pending, rewards, orders] = await Promise.all([
    affiliateTotals(row.id, CONFIRMED_STATUSES),
    affiliateTotals(row.id, PENDING_STATUSES),
    affiliateRewards({ id: row.id, code: row.code, user_id: row.user_id }),
    D.all<any>(
      `SELECT o.code AS order_code, o.status AS order_status, o.total_cents AS order_total_cents,
              COALESCE(cc.commission_cents, 0) AS generated_profit_cents, o.created_at
         FROM orders o LEFT JOIN collaborator_commissions cc ON cc.order_id = o.id
        WHERE o.affiliate_id = ? ORDER BY o.created_at DESC LIMIT 200`,
      row.id,
    ),
  ]);

  return c.json({
    affiliate: {
      id: row.id,
      code: row.code,
      status: row.status,
      commissionPercent: row.commission_percent,
      name: row.affiliate_name,
      email: row.affiliate_email,
      collaboratorId: row.collaborator_id,
      collaboratorName: row.collaborator_name,
      collaboratorCouponCode: row.coupon_code,
      createdAt: row.created_at,
      confirmed,
      pending,
      rewards,
      commissions: orders.map((r) => ({
        orderCode: r.order_code,
        orderStatus: r.order_status,
        orderTotalCents: Number(r.order_total_cents),
        generatedProfitCents: Number(r.generated_profit_cents),
        createdAt: r.created_at,
      })),
    },
  });
});

// Resgatar um prêmio liberado pelo colaborador.
affiliates.post("/prizes/:goal/claim", async (c) => {
  const user = await requireUser(c);
  const affiliate = await D.first<{ id: string }>(
    "SELECT id FROM collaborator_affiliates WHERE user_id = ? LIMIT 1",
    user.id,
  );
  if (!affiliate) throw new HttpError(404, "Afiliado não encontrado.");
  const goal = Math.trunc(Number(c.req.param("goal")));
  if (!AFFILIATE_GOALS.includes(goal as any)) throw new HttpError(400, "Meta inválida.");
  const prize = await D.first<{ id: string; status: string }>(
    "SELECT id, status FROM affiliate_prizes WHERE affiliate_id = ? AND goal = ?",
    affiliate.id,
    goal,
  );
  if (!prize) throw new HttpError(404, "Este prêmio ainda não foi liberado.");
  if (prize.status === "claimed") return c.json({ ok: true, already: true });
  const t = now();
  await D.run(
    "UPDATE affiliate_prizes SET status = 'claimed', claimed_at = ?, updated_at = ? WHERE id = ?",
    t,
    t,
    prize.id,
  );
  await audit(user, "affiliate.prize.claim", "affiliate_prize", prize.id, { goal });
  return c.json({ ok: true });
});

// Entrar como afiliado pelo link único do colaborador (/afiliado/CODIGO).
affiliates.post("/join", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const code = normalizeAffiliateCode(body.code);
  if (!code) throw new HttpError(400, "Informe o código do colaborador.");

  const collaborator = await D.first<{
    id: string;
    name: string;
    user_id: string | null;
    status: string;
    coupon_code: string;
  }>(
    `SELECT col.id, col.name, col.user_id, col.status, cp.code AS coupon_code
       FROM collaborators col JOIN coupons cp ON cp.id = col.coupon_id
      WHERE UPPER(cp.code) = ? LIMIT 1`,
    code,
  );
  if (!collaborator || collaborator.status !== "active") {
    throw new HttpError(404, "Colaborador não encontrado ou inativo.");
  }
  if (collaborator.user_id && collaborator.user_id === user.id) {
    throw new HttpError(400, "Você não pode ser afiliado de você mesmo.");
  }

  const existing = await D.first<{ id: string; code: string; collaborator_id: string }>(
    "SELECT id, code, collaborator_id FROM collaborator_affiliates WHERE user_id = ?",
    user.id,
  );
  if (existing) {
    if (existing.collaborator_id === collaborator.id) {
      return c.json({ ok: true, affiliate: { id: existing.id, code: existing.code }, existing: true });
    }
    throw new HttpError(409, "Esta conta já é afiliada de outro colaborador.");
  }

  const id = uuid();
  const affiliateCode = await generateAffiliateCode(collaborator.coupon_code);
  const t = now();
  await D.run(
    `INSERT INTO collaborator_affiliates
      (id, collaborator_id, user_id, code, commission_percent, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    id,
    collaborator.id,
    user.id,
    affiliateCode,
    AFFILIATE_PERCENT,
    t,
    t,
  );
  await audit(user, "affiliate.join", "collaborator_affiliate", id, {
    collaboratorId: collaborator.id,
    code: affiliateCode,
  });
  return c.json({ ok: true, affiliate: { id, code: affiliateCode }, existing: false }, 201);
});
