// Etapa 5: administração na borda.
//
// Porte de `server/routes-admin.ts` para D1. A D1 não tem transações: quando o
// backend antigo usava `db.transaction`, aqui a ordem é validar tudo e gravar em
// sequência, com `INSERT OR IGNORE` onde a chave única protege.
//
// A verificação em duas etapas ficou de fora: ativá-la travaria a conta, porque
// o login da borda ainda não aceita o segundo fator. As rotas devolvem 501 com
// uma mensagem clara.

import { Hono } from "hono";
import { now, uuid, type Db } from "./db";
import { HttpError, assertEmail, assertPassword, audit, auditWithDb, requireAdmin, str } from "./auth";
import { hashPassword } from "./passwords";
import type { User } from "./core";
import {
  activeSubscription,
  applyChannelOffer,
  basePrice,
  buildCatalog,
  channelOfferWithDb,
  deliveryHoursForPlan,
  getSettings,
  noPlanDeliveryHours,
  pricingRules,
  parseOfferWeekdays,
  publicPlan,
  publicUser,
  toBRL,
  type PackageRow,
} from "./core";
import { ORDER_STATUSES, ORDER_STATUS_LABELS } from "./commerce";
import { monthLabel, settlePendingMonths } from "./collaborators";
import { deriveCouponState } from "../server/coupon-core";
import { orderStatusEmail, publicOrigin, sendEmail } from "./email";
import {
  analyticsSummaryWithDb,
  dismissCheckoutWithDb,
  listAbandonedCheckoutsWithDb,
  remindCheckoutWithDb,
} from "./engagement";
import { backupContentWithDb, backupOverviewWithDb, runBackupWithDb } from "./backup";
import { bumpSiteVersion } from "./realtime";
import { grantEventTicketsForOrderWithDb, revokeEventTicketsForOrderWithDb } from "./events";
import { grantSorteCreditsForOrderWithDb, revokeSorteCreditsForOrderWithDb, listSorteSlicesWithDb, sorteProfitWithDb } from "./sorte";
import { isEventConfirmedStatus } from "../server/events-core";
import {
  SORTE_KIND_LABELS,
  SORTE_PRIZE_KINDS,
  SORTE_SETTING_CREDIT_CENTS,
  SORTE_SETTING_PACKS,
  formatSorteChance,
  parseSorteCreditCents,
  parseSorteCreditPacks,
  parseSorteSubOfferCredits,
  parseSorteSubOfferPercent,
  sorteCreditConfig,
  sorteSubOfferConfig,
  SORTE_SETTING_SUB_OFFER_ENABLED,
  SORTE_SETTING_SUB_OFFER_PERCENT,
  SORTE_SETTING_SUB_OFFER_CREDITS,
  isSorteFulfillmentStatus,
  isSortePrizeKind,
  isSorteQuantityKind,
  sorteChance,
  sorteOddsFromSlices,
  sorteWeightTotal,
  SORTE_FULFILLMENT_LABELS,
  type SortePrizeKind,
} from "../server/sorte-core";
import {
  broadcastNotificationWithDb,
  createNotificationWithDb,
} from "./notifications";
import {
  AGENT_PERSONALITIES,
  clearAgentMessages,
  fetchOpenRouterModels,
  getAgentConfig,
  listAgentMessages,
  publicAgentConfig,
  runAgentChat,
  saveAgentConfig,
  testAgentModel,
  testOpenRouterKey,
} from "./agent";
import type { AdminInvoke } from "./agent-tools";


let D: Db;
export function setAdminDb(db: Db) {
  D = db;
}

// Funções WithDb para evitar uso de variável global em concorrência.

export async function affiliateListWithDb(db: Db) {
  // Implementação similar à affiliateList original, mas usando db
  const rows = await db.all<any>(
    `SELECT a.*, p.name AS user_name, p.email AS user_email,
            COUNT(DISTINCT o.id) AS orders_count,
            SUM(o.total_cents) AS total_cents
     FROM collaborator_affiliates a
     JOIN profiles p ON p.id = a.user_id
     LEFT JOIN orders o ON o.affiliate_id = a.id AND o.status IN ('paid','processing','completed')
     GROUP BY a.id
     ORDER BY a.created_at DESC`,
  );
  return rows;
}


export const admin = new Hono<{ Variables: { adminUser: User } }>();

admin.use("*", async (c, next) => {
  const user = await requireAdmin(c);
  c.set("adminUser", user);
  await next();
});

// Cada ação administrativa bem-sucedida sinaliza atualização em tempo real do site.
admin.use("*", async (c, next) => {
  await next();
  if (["POST", "PATCH", "PUT", "DELETE"].includes(c.req.method) && !c.req.path.endsWith("/agent/chat")) {
    const status = (c.res as any)?.status ?? 200;
    if (status >= 200 && status < 400) {
      bumpSiteVersion(D).catch(() => {});
    }
  }
});

const actor = (c: any) => c.get("adminUser") as User;
const bodyOf = async (c: any) => (await c.req.json().catch(() => ({}))) as any;

export function parseMoneyToCents(input: unknown): number | null {
  if (input === null || input === undefined || input === "") return null;
  if (typeof input === "number") return Number.isFinite(input) ? Math.round(input) : null;
  const raw = String(input).replace(/[^\d,.-]/g, "").trim();
  if (!raw) return null;
  if (raw.includes(",")) {
    const v = Number(raw.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(v) ? Math.round(v * 1000) / 10 : null;
  }
  const v = Number(raw);
  return Number.isFinite(v) ? Math.round(v * 1000) / 10 : null;
}

export const bool = (value: unknown) => (value === true || value === 1 || value === "1" || value === "true" ? 1 : 0);
export const int = (value: unknown, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
};

function marginPercent(pkg: PackageRow, priceCents: number, taxesPercent: number): number | null {
  if (pkg.cost_cents === null || pkg.cost_cents === undefined) return null;
  const taxes = Math.round((priceCents * taxesPercent) / 100);
  const totalCost = pkg.cost_cents + pkg.extra_fee_cents + taxes;
  if (priceCents <= 0) return 0;
  return ((priceCents - totalCost) / priceCents) * 100;
}

async function saveSettings(patch: Record<string, string>) {
  const t = now();
  for (const [key, value] of Object.entries(patch)) {
    if (typeof value !== "string") continue;
    await D.run(
      "INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      key,
      value,
      t,
    );
  }
  await bumpSiteVersion(D).catch(() => {});
}

/* --------------------------------- dashboard ------------------------------- */

admin.get("/stats", async (c) => {
  const count = async (sql: string, ...p: any[]) => (await D.first<{ c: number }>(sql, ...p))?.c ?? 0;

  const [
    totalUsers,
    activeUsers,
    essential,
    premium,
    expired,
    ordersTotal,
    awaiting,
    completed,
    subscriptionRevenue,
    orderRevenue,
    couponsUsed,
    activeOffers,
    collaboratorCommission,
    collaboratorCommissionPending,
    collaboratorSales,
  ] = await Promise.all([
    count("SELECT COUNT(*) AS c FROM profiles WHERE role = 'user'"),
    count("SELECT COUNT(DISTINCT user_id) AS c FROM orders WHERE created_at > ?", new Date(Date.now() - 30 * 86400_000).toISOString()),
    count("SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'active' AND plan_id IN (SELECT id FROM subscription_plans WHERE slug = 'essencial')"),
    count("SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'active' AND plan_id IN (SELECT id FROM subscription_plans WHERE slug = 'premium')"),
    count("SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'expired'"),
    count("SELECT COUNT(*) AS c FROM orders"),
    count("SELECT COUNT(*) AS c FROM orders WHERE status IN ('awaiting','reviewing')"),
    count("SELECT COUNT(*) AS c FROM orders WHERE status = 'completed'"),
    count("SELECT COALESCE(SUM(amount_cents),0) AS c FROM subscription_payments WHERE status = 'confirmed'"),
    count("SELECT COALESCE(SUM(total_cents),0) AS c FROM orders WHERE status IN ('paid','processing','completed')"),
    count("SELECT COUNT(*) AS c FROM coupon_redemptions"),
    count("SELECT COUNT(*) AS c FROM promotions WHERE status = 'active'"),
    count("SELECT COALESCE(SUM(cc.commission_cents), 0) AS c FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id WHERE o.status IN ('paid','processing','completed')"),
    count("SELECT COALESCE(SUM(cc.commission_cents), 0) AS c FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id WHERE o.status IN ('awaiting','reviewing','awaiting_payment')"),
    count("SELECT COALESCE(SUM(cc.order_total_cents), 0) AS c FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id WHERE o.status IN ('paid','processing','completed')"),
  ]);

  const since = new Date(Date.now() - 14 * 86400_000).toISOString();
  const [revenueDaily, subDaily, usersDaily, byCategory, topProducts, monthly] = await Promise.all([
    D.all<any>(
      `SELECT substr(created_at, 1, 10) AS day, COALESCE(SUM(total_cents), 0) AS orders_cents
         FROM orders WHERE created_at > ? GROUP BY day ORDER BY day`,
      since,
    ),
    D.all<any>(
      `SELECT substr(paid_at, 1, 10) AS day, COALESCE(SUM(amount_cents),0) AS cents
         FROM subscription_payments WHERE status = 'confirmed' AND paid_at > ? GROUP BY day ORDER BY day`,
      since,
    ),
    D.all<any>(
      `SELECT substr(created_at,1,10) AS day, COUNT(*) AS users FROM profiles WHERE created_at > ? GROUP BY day ORDER BY day`,
      since,
    ),
    D.all<any>(`SELECT oi.category_name AS name, COUNT(*) AS count, SUM(oi.line_total_cents) AS cents FROM order_items oi GROUP BY oi.category_name ORDER BY count DESC`),
    D.all<any>(
      `SELECT oi.product_name AS name, oi.category_name AS category, SUM(oi.quantity) AS quantity, SUM(oi.line_total_cents) AS cents
         FROM order_items oi GROUP BY oi.product_name ORDER BY quantity DESC LIMIT 8`,
    ),
    D.all<any>(`SELECT substr(created_at,1,7) AS month, COALESCE(SUM(total_cents),0) AS cents FROM orders GROUP BY month ORDER BY month DESC LIMIT 6`),
  ]);

  return c.json({
    cards: {
      totalUsers,
      activeUsers,
      essential,
      premium,
      expired,
      ordersTotal,
      awaiting,
      completed,
      subscriptionRevenue,
      subscriptionRevenueLabel: toBRL(subscriptionRevenue),
      orderRevenue,
      orderRevenueLabel: toBRL(orderRevenue),
      couponsUsed,
      activeOffers,
      collaboratorCommission,
      collaboratorCommissionLabel: toBRL(collaboratorCommission),
      collaboratorCommissionPending,
      collaboratorCommissionPendingLabel: toBRL(collaboratorCommissionPending),
      collaboratorSales,
      collaboratorSalesLabel: toBRL(collaboratorSales),
    },
    revenueDaily: revenueDaily.map((r) => ({ day: r.day, value: r.orders_cents / 100 })),
    subscriptionDaily: subDaily.map((r) => ({ day: r.day, value: r.cents / 100 })),
    usersDaily: usersDaily.map((r) => ({ day: r.day, value: Number(r.users) })),
    monthly: monthly.reverse().map((r) => ({ month: r.month, value: r.cents / 100 })),
    byCategory: byCategory.map((r) => ({ name: r.name, count: Number(r.count), value: (r.cents ?? 0) / 100 })),
    topProducts: topProducts.map((r) => ({
      name: r.name,
      category: r.category,
      quantity: Number(r.quantity),
      value: (r.cents ?? 0) / 100,
    })),
  });
});

/* ------------------------------ lucro do mês ------------------------------ */

const PROFIT_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DEFAULT_RESERVE_PERCENT = 10;
const monthOf = (column: string) => `strftime('%Y-%m', substr(${column}, 1, 19), '-3 hours')`;

function localMonth(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
}

async function reservePercent(): Promise<number> {
  const raw = Number((await getSettings()).profit_reserve_percent);
  if (!Number.isFinite(raw)) return DEFAULT_RESERVE_PERCENT;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

admin.get("/profit", async (c) => {
  const asked = String(c.req.query("month") ?? "").slice(0, 7);
  const month = PROFIT_MONTH.test(asked) ? asked : localMonth();

  const [orderSales, subscriptionSales, commission, commissionByCollaborator, distributor, months] = await Promise.all([
    D.first<{ total: number; count: number }>(
      `SELECT COALESCE(SUM(total_cents), 0) AS total, COUNT(*) AS count FROM orders
        WHERE status IN ('paid','processing','completed') AND ${monthOf("created_at")} = ?`,
      month,
    ),
    D.first<{ total: number; count: number }>(
      `SELECT COALESCE(SUM(amount_cents), 0) AS total, COUNT(*) AS count FROM subscription_payments
        WHERE status = 'confirmed' AND ${monthOf("COALESCE(paid_at, created_at)")} = ?`,
      month,
    ),
    D.first<{ total: number }>(
      `SELECT COALESCE(SUM(cc.commission_cents), 0) AS total
         FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id
        WHERE o.status IN ('paid','processing','completed') AND ${monthOf("o.created_at")} = ?`,
      month,
    ),
    D.all<{ name: string; commission_cents: number; orders: number; sales_cents: number }>(
      `SELECT c.name, COALESCE(SUM(cc.commission_cents), 0) AS commission_cents, COUNT(*) AS orders,
              COALESCE(SUM(cc.order_total_cents), 0) AS sales_cents
         FROM collaborator_commissions cc
         JOIN orders o ON o.id = cc.order_id
         JOIN collaborators c ON c.id = cc.collaborator_id
        WHERE o.status IN ('paid','processing','completed') AND substr(o.created_at, 1, 7) = ?
        GROUP BY c.id ORDER BY commission_cents DESC`,
      month,
    ),
    D.first<{ total: number; items: number; missing: number; estimated: number }>(
      `SELECT COALESCE(SUM(COALESCE(oi.distributor_cost_cents, 0)), 0) AS total,
              COUNT(*) AS items,
              COALESCE(SUM(CASE WHEN oi.distributor_cost_cents IS NULL THEN 1 ELSE 0 END), 0) AS missing,
              COALESCE(SUM(CASE WHEN oi.distributor_cost_estimated = 1 THEN COALESCE(oi.distributor_cost_cents, 0) ELSE 0 END), 0) AS estimated
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.status IN ('paid','processing','completed') AND ${monthOf("o.created_at")} = ?`,
      month,
    ),
    D.all<{ month: string }>(
      `SELECT month FROM (
         SELECT ${monthOf("created_at")} AS month FROM orders
         UNION SELECT ${monthOf("COALESCE(paid_at, created_at)")} AS month FROM subscription_payments WHERE status = 'confirmed'
       ) WHERE month IS NOT NULL GROUP BY month ORDER BY month DESC LIMIT 12`,
    ),
  ]);

  const percent = await reservePercent();
  const rules = await pricingRules();
  const taxesPercent = Math.max(0, Math.min(100, Number(rules.taxes_percent ?? 0)));
  const ordersCents = orderSales?.total ?? 0;
  const subscriptionsCents = subscriptionSales?.total ?? 0;
  const salesCents = ordersCents + subscriptionsCents;
  const collaboratorCents = commission?.total ?? 0;
  const distributorCents = distributor?.total ?? 0;
  // Imposto só dos pedidos: o preço pago já vem com o imposto dentro, então
  // a parte do imposto é `total * taxa / (100 + taxa)`. Assinatura fica de fora.
  // O imposto não sai do lucro: ele já está no valor pago e fica com a empresa.
  const taxesCents = Math.round((ordersCents * taxesPercent) / (100 + taxesPercent));
  const reserveCents = Math.round((salesCents * percent) / 100);
  const costsCents = collaboratorCents + distributorCents + reserveCents;
  const profitCents = salesCents - costsCents;

  const list = months.map((r) => r.month);
  const current = localMonth();
  if (!list.includes(current)) list.unshift(current);

  return c.json({
    month,
    reservePercent: percent,
    months: list,
    sales: {
      totalCents: salesCents,
      ordersCents,
      ordersCount: orderSales?.count ?? 0,
      subscriptionsCents,
      subscriptionsCount: subscriptionSales?.count ?? 0,
    },
    deductions: {
      collaboratorsCents: collaboratorCents,
      distributorCents,
      distributorItems: distributor?.items ?? 0,
      distributorMissingItems: distributor?.missing ?? 0,
      distributorEstimatedCents: distributor?.estimated ?? 0,
      taxesCents,
      taxesPercent,
      reserveCents,
      reservePercent: percent,
    },
    profitCents,
    costsCents,
    profitPercent: salesCents > 0 ? Math.round((profitCents / salesCents) * 1000) / 10 : 0,
    collaborators: commissionByCollaborator.map((r) => ({
      name: r.name,
      commissionCents: r.commission_cents,
      orders: r.orders,
      salesCents: r.sales_cents,
    })),
  });
});

admin.put("/profit/reserve", async (c) => {
  const b = await bodyOf(c);
  const percent = Number(b.percent);
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new HttpError(400, "A reserva precisa ser um número inteiro entre 0 e 100.");
  }
  await saveSettings({ profit_reserve_percent: String(percent) });
  await auditWithDb(D, actor(c), "profit.reserve.update", "settings", "profit_reserve_percent", { percent });
  return c.json({ ok: true, reservePercent: percent });
});

/* ---------------------------- lucro individual ---------------------------- */

// Visão somente leitura: para cada pacote do catálogo mostra o preço de venda
// atual, o custo do distribuidor, a margem e o lucro líquido por unidade.
admin.get("/unit-profit", async (c) => {
  const [categories, products, packages, offer, rules] = await Promise.all([
    D.all<any>("SELECT * FROM catalog_categories WHERE active = 1 ORDER BY sort_order, name"),
    D.all<any>("SELECT * FROM catalog_products WHERE active = 1 ORDER BY sort_order, name"),
    D.all<any>("SELECT * FROM catalog_packages WHERE active = 1 ORDER BY quantity, sort_order"),
    channelOfferWithDb(D, "tiktok"),
    pricingRules(),
  ]);
  const offerPercent = offer?.active ? offer.percent : 0;
  const taxesPercent = Math.max(0, Math.min(100, Number(rules.taxes_percent ?? 0)));

  const channels: Record<"instagram" | "tiktok", any[]> = { instagram: [], tiktok: [] };
  for (const channel of ["instagram", "tiktok"] as const) {
    for (const cat of categories) {
      const rawChannel = String(cat.channel ?? "instagram").toLowerCase();
      if (rawChannel !== "all" && rawChannel !== channel) continue;
      const catProducts = products
        .filter((p) => p.category_id === cat.id)
        .map((p) => {
          const catPackages = packages
            .filter((pkg) => pkg.product_id === p.id)
            .map((pkg) => {
              const eff = applyChannelOffer(pkg, channel, offerPercent);
              const salePriceCents = basePrice(eff);
              const cost = pkg.cost_cents === null || pkg.cost_cents === undefined ? null : Number(pkg.cost_cents);
              const extraFeeCents = Number(pkg.extra_fee_cents ?? 0);
              // Impostos já estão dentro do preço e ficam no lucro (como no Lucro do mês).
              const netProfitCents = cost === null ? null : salePriceCents - cost - extraFeeCents;
              const marginPercent =
                netProfitCents === null || salePriceCents <= 0
                  ? null
                  : Math.round((netProfitCents / salePriceCents) * 1000) / 10;
              const offerApplied = salePriceCents < pkg.original_price_cents;
              return {
                id: pkg.id,
                quantity: pkg.quantity,
                salePriceCents,
                salePrice: toBRL(salePriceCents),
                normalPriceCents: pkg.original_price_cents,
                normalPrice: toBRL(pkg.original_price_cents),
                offerApplied,
                distributorCostCents: cost,
                distributorCost: cost === null ? null : toBRL(cost),
                extraFeeCents,
                extraFee: toBRL(extraFeeCents),
                netProfitCents,
                netProfit: netProfitCents === null ? null : toBRL(netProfitCents),
                marginPercent,
              };
            });
          return { id: p.id, name: p.name, packages: catPackages };
        })
        .filter((p) => p.packages.length > 0);
      if (catProducts.length > 0) {
        channels[channel].push({ id: cat.id, name: cat.name, products: catProducts });
      }
    }
  }

  return c.json({
    channels,
    taxesPercent,
    offer: offer
      ? {
          id: offer.id,
          name: offer.name,
          percent: offer.percent,
          active: offer.active,
          endsAt: offer.endsAt,
          nextStartsAt: offer.nextStartsAt,
        }
      : null,
    sorte: await sorteProfitWithDb(D),
  });
});

/* ----------------------------- simulação de lucro -------------------------- */

// Mostra quanto sobra em cada pacote em quatro cenários: sem oferta nem cupom,
// só oferta, só cupom e oferta + cupom. Nada aqui altera dados.
admin.get("/simulation", async (c) => {
  const requested = Number(c.req.query("couponPercent") ?? 10);
  const couponPercent = Number.isFinite(requested) ? Math.max(0, Math.min(100, Math.round(requested))) : 10;
  const [categories, products, packages, offer, rules, couponRows] = await Promise.all([
    D.all<any>("SELECT * FROM catalog_categories WHERE active = 1 ORDER BY sort_order, name"),
    D.all<any>("SELECT * FROM catalog_products WHERE active = 1 ORDER BY sort_order, name"),
    D.all<any>("SELECT * FROM catalog_packages WHERE active = 1 ORDER BY quantity, sort_order"),
    channelOfferWithDb(D, "tiktok"),
    pricingRules(),
    D.all<any>(
      "SELECT code, value FROM coupons WHERE type = 'percent' AND status IN ('active','available','released') ORDER BY created_at DESC LIMIT 30",
    ),
  ]);
  const offerPercent = offer?.active ? offer.percent : 0;
  const taxesPercent = Math.max(0, Math.min(100, Number(rules.taxes_percent ?? 0)));

  const applyCoupon = (priceCents: number) =>
    Math.max(0, priceCents - Math.round((priceCents * couponPercent) / 100));
  const scenario = (priceCents: number, cost: number | null, extraFeeCents: number) => {
    const netProfitCents = cost === null ? null : priceCents - cost - extraFeeCents;
    const marginPercent =
      netProfitCents === null || priceCents <= 0 ? null : Math.round((netProfitCents / priceCents) * 1000) / 10;
    return {
      priceCents,
      price: toBRL(priceCents),
      netProfitCents,
      netProfit: netProfitCents === null ? null : toBRL(netProfitCents),
      marginPercent,
    };
  };

  const channels: Record<"instagram" | "tiktok", any[]> = { instagram: [], tiktok: [] };
  for (const channel of ["instagram", "tiktok"] as const) {
    const offerActive = channel === "tiktok" && offerPercent > 0;
    for (const cat of categories) {
      const rawChannel = String(cat.channel ?? "instagram").toLowerCase();
      if (rawChannel !== "all" && rawChannel !== channel) continue;
      const catProducts = products
        .filter((p) => p.category_id === cat.id)
        .map((p) => {
          const catPackages = packages
            .filter((pkg) => pkg.product_id === p.id)
            .map((pkg) => {
              const normalPriceCents = basePrice(pkg);
              const offerPriceCents = offerActive
                ? basePrice(applyChannelOffer(pkg, channel, offerPercent))
                : normalPriceCents;
              const cost =
                pkg.cost_cents === null || pkg.cost_cents === undefined ? null : Number(pkg.cost_cents);
              const extraFeeCents = Number(pkg.extra_fee_cents ?? 0);
              return {
                id: pkg.id,
                quantity: pkg.quantity,
                distributorCostCents: cost,
                distributorCost: cost === null ? null : toBRL(cost),
                extraFeeCents,
                extraFee: toBRL(extraFeeCents),
                offerAvailable: offerActive,
                normal: scenario(normalPriceCents, cost, extraFeeCents),
                withOffer: scenario(offerPriceCents, cost, extraFeeCents),
                withCoupon: scenario(applyCoupon(normalPriceCents), cost, extraFeeCents),
                offerAndCoupon: scenario(applyCoupon(offerPriceCents), cost, extraFeeCents),
              };
            });
          return { id: p.id, name: p.name, packages: catPackages };
        })
        .filter((p) => p.packages.length > 0);
      if (catProducts.length > 0) {
        channels[channel].push({ id: cat.id, name: cat.name, products: catProducts });
      }
    }
  }

  return c.json({
    couponPercent,
    taxesPercent,
    offer: offer ? { id: offer.id, name: offer.name, percent: offer.percent, active: offer.active } : null,
    coupons: couponRows.map((r) => ({ code: r.code, percent: Number(r.value) })),
    channels,
  });
});

/* --------------------------------- catalog -------------------------------- */

admin.get("/catalog", async (c) => {
  const [categories, products, packages, rules] = await Promise.all([
    D.all<any>("SELECT * FROM catalog_categories ORDER BY sort_order, name"),
    D.all<any>("SELECT * FROM catalog_products ORDER BY sort_order, name"),
    D.all<any>("SELECT * FROM catalog_packages ORDER BY quantity, sort_order"),
    pricingRules(),
  ]);

  return c.json({
    categories: categories.map((cat) => ({
      id: cat.id,
      slug: cat.slug,
      name: cat.name,
      description: cat.description,
      icon: cat.icon,
      imageUrl: cat.image_url,
      sortOrder: cat.sort_order,
      active: !!cat.active,
      channel: cat.channel ?? "instagram",
      products: products
        .filter((p) => p.category_id === cat.id)
        .map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          slug: p.slug,
          featured: !!p.featured,
          active: !!p.active,
          packages: packages
            .filter((pkg) => pkg.product_id === p.id)
            .map((pkg) => ({
              id: pkg.id,
              quantity: pkg.quantity,
              originalPriceCents: pkg.original_price_cents,
              promoPriceCents: pkg.promo_price_cents,
              costCents: pkg.cost_cents,
              extraFeeCents: pkg.extra_fee_cents,
              essentialDiscount: pkg.essential_discount,
              premiumDiscount: pkg.premium_discount,
              active: !!pkg.active,
              isNew: !!pkg.is_new,
              isOffer: !!pkg.is_offer,
              offerEndsAt: pkg.offer_ends_at,
              popularity: pkg.popularity,
              margin: marginPercent(pkg, pkg.promo_price_cents ?? pkg.original_price_cents, rules.taxes_percent),
            })),
        })),
    })),
    rules,
  });
});

admin.post("/categories", async (c) => {
  const b = await bodyOf(c);
  const name = str(b.name, 60);
  if (!name) throw new HttpError(400, "Informe o nome da categoria.");
  const slug =
    str(b.slug, 60)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || `cat-${Date.now()}`;
  if (await D.first("SELECT id FROM catalog_categories WHERE slug = ?", slug)) {
    throw new HttpError(409, "Já existe uma categoria com este slug.");
  }
  const id = uuid();
  await D.run(
    "INSERT INTO catalog_categories (id, slug, name, description, icon, image_url, sort_order, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    slug,
    name,
    str(b.description, 300),
    str(b.icon, 20) || "spark",
    str(b.imageUrl, 500),
    int(b.sortOrder, 0),
    b.active === false ? 0 : 1,
    now(),
  );
  if (b.channel !== undefined) {
    await D.run("UPDATE catalog_categories SET channel = ? WHERE id = ?", b.channel === "tiktok" ? "tiktok" : "instagram", id);
  }
  await auditWithDb(D, actor(c), "category.create", "catalog_category", id, { name });
  return c.json({ id }, 201);
});

admin.patch("/categories/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  if (!(await D.first("SELECT id FROM catalog_categories WHERE id = ?", id))) {
    throw new HttpError(404, "Categoria não encontrada.");
  }
  const fields: string[] = [];
  const values: any[] = [];
  const set = (col: string, val: any) => {
    fields.push(`${col} = ?`);
    values.push(val);
  };
  if (b.name !== undefined) set("name", str(b.name, 60));
  if (b.description !== undefined) set("description", str(b.description, 300));
  if (b.icon !== undefined) set("icon", str(b.icon, 20));
  if (b.imageUrl !== undefined) set("image_url", str(b.imageUrl, 500));
  if (b.sortOrder !== undefined) set("sort_order", int(b.sortOrder));
  if (b.active !== undefined) set("active", bool(b.active));
  if (b.channel !== undefined) set("channel", b.channel === "tiktok" ? "tiktok" : "instagram");
  if (fields.length) await D.run(`UPDATE catalog_categories SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  await auditWithDb(D, actor(c), "category.update", "catalog_category", id, b);
  return c.json({ ok: true });
});

admin.delete("/categories/:id", async (c) => {
  const id = c.req.param("id");
  await D.run("DELETE FROM catalog_categories WHERE id = ?", id);
  await auditWithDb(D, actor(c), "category.delete", "catalog_category", id);
  return c.json({ ok: true });
});

admin.post("/products", async (c) => {
  const b = await bodyOf(c);
  if (!(await D.first("SELECT id FROM catalog_categories WHERE id = ?", b.categoryId))) {
    throw new HttpError(400, "Categoria inválida.");
  }
  const name = str(b.name, 80);
  if (!name) throw new HttpError(400, "Informe o nome do serviço.");
  const id = uuid();
  await D.run(
    "INSERT INTO catalog_products (id, category_id, name, slug, description, image_url, active, featured, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    b.categoryId,
    name,
    str(b.slug, 60) || name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    str(b.description, 400),
    str(b.imageUrl, 500),
    b.active === false ? 0 : 1,
    bool(b.featured),
    int(b.sortOrder, 0),
    now(),
  );
  await auditWithDb(D, actor(c), "product.create", "catalog_product", id, { name });
  return c.json({ id }, 201);
});

admin.patch("/products/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  if (!(await D.first("SELECT id FROM catalog_products WHERE id = ?", id))) {
    throw new HttpError(404, "Serviço não encontrado.");
  }
  const fields: string[] = [];
  const values: any[] = [];
  const set = (col: string, val: any) => {
    fields.push(`${col} = ?`);
    values.push(val);
  };
  if (b.name !== undefined) set("name", str(b.name, 80));
  if (b.description !== undefined) set("description", str(b.description, 400));
  if (b.imageUrl !== undefined) set("image_url", str(b.imageUrl, 500));
  if (b.categoryId !== undefined) {
    if (b.categoryId && !(await D.first("SELECT id FROM catalog_categories WHERE id = ?", b.categoryId))) {
      throw new HttpError(400, "Categoria inválida.");
    }
    set("category_id", b.categoryId || null);
  }
  if (b.active !== undefined) set("active", bool(b.active));
  if (b.featured !== undefined) set("featured", bool(b.featured));
  if (b.sortOrder !== undefined) set("sort_order", int(b.sortOrder));
  if (fields.length) await D.run(`UPDATE catalog_products SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  await auditWithDb(D, actor(c), "product.update", "catalog_product", id, b);
  return c.json({ ok: true });
});

admin.delete("/products/:id", async (c) => {
  const id = c.req.param("id");
  await D.run("DELETE FROM catalog_products WHERE id = ?", id);
  await auditWithDb(D, actor(c), "product.delete", "catalog_product", id);
  return c.json({ ok: true });
});

function guardFinancials(args: {
  original: number;
  promo: number | null;
  cost: number | null;
  extra: number;
  minMargin: number;
  maxDiscount: number;
  taxes: number;
  override: boolean;
}) {
  const salePrice = args.promo && args.promo > 0 ? args.promo : args.original;
  if (args.original <= 0) throw new HttpError(400, "O preço normal deve ser maior que zero.");
  if (args.promo !== null && args.promo >= args.original) {
    throw new HttpError(400, "O preço promocional deve ser menor que o preço normal.");
  }
  if (!args.override && args.promo) {
    const off = ((args.original - args.promo) / args.original) * 100;
    if (off > args.maxDiscount) {
      throw new HttpError(
        400,
        `O desconto de ${off.toFixed(0)}% excede o limite de ${args.maxDiscount}%. Autorize explicitamente para continuar.`,
      );
    }
  }
  if (args.cost !== null) {
    const taxes = Math.round((salePrice * args.taxes) / 100);
    const totalCost = args.cost + args.extra + taxes;
    if (salePrice <= totalCost) throw new HttpError(400, "O preço de venda não cobre custo, taxas e despesas.");
    const margin = ((salePrice - totalCost) / salePrice) * 100;
    if (!args.override && margin < args.minMargin) {
      throw new HttpError(
        400,
        `A margem de ${margin.toFixed(1)}% fica abaixo do mínimo de ${args.minMargin}%. Autorize explicitamente para continuar.`,
      );
    }
  }
}

admin.post("/packages", async (c) => {
  const b = await bodyOf(c);
  const product = await D.first<any>("SELECT * FROM catalog_products WHERE id = ?", b.productId);
  if (!product) throw new HttpError(400, "Serviço inválido.");
  const rules = await pricingRules();
  const original = parseMoneyToCents(b.originalPrice ?? b.originalPriceCents);
  const promo = parseMoneyToCents(b.promoPrice ?? b.promoPriceCents);
  const cost = parseMoneyToCents(b.cost ?? b.costCents);
  const extra = parseMoneyToCents(b.extraFee ?? b.extraFeeCents) ?? 0;
  if (original === null) throw new HttpError(400, "Informe o preço normal.");
  guardFinancials({
    original,
    promo,
    cost,
    extra,
    minMargin: rules.min_margin,
    maxDiscount: rules.max_discount,
    taxes: rules.taxes_percent,
    override: !!b.override,
  });

  const id = uuid();
  const t = now();
  await D.run(
    `INSERT INTO catalog_packages (id, product_id, quantity, original_price_cents, promo_price_cents, cost_cents, extra_fee_cents,
      essential_discount, premium_discount, active, is_new, is_offer, offer_ends_at, popularity, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    product.id,
    int(b.quantity, 100),
    original,
    promo,
    cost,
    extra,
    b.essentialDiscount === null || b.essentialDiscount === "" ? null : int(b.essentialDiscount),
    b.premiumDiscount === null || b.premiumDiscount === "" ? null : int(b.premiumDiscount),
    b.active === false ? 0 : 1,
    bool(b.isNew),
    bool(b.isOffer),
    b.offerEndsAt ? str(b.offerEndsAt, 40) : null,
    int(b.popularity, 0),
    int(b.sortOrder, 0),
    t,
    t,
  );
  await auditWithDb(D, actor(c), "package.create", "catalog_package", id, {
    quantity: b.quantity,
    original,
    override: !!b.override,
    reason: b.reason ?? null,
  });
  return c.json({ id }, 201);
});

admin.patch("/packages/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const pkg = await D.first<any>("SELECT * FROM catalog_packages WHERE id = ?", id);
  if (!pkg) throw new HttpError(404, "Pacote não encontrado.");
  const rules = await pricingRules();

  const original = b.originalPrice !== undefined ? parseMoneyToCents(b.originalPrice) : pkg.original_price_cents;
  const promo = b.promoPrice !== undefined ? parseMoneyToCents(b.promoPrice) : pkg.promo_price_cents;
  const cost = b.cost !== undefined ? parseMoneyToCents(b.cost) : pkg.cost_cents;
  const extra = b.extraFee !== undefined ? parseMoneyToCents(b.extraFee) ?? 0 : pkg.extra_fee_cents;

  if (original === null) throw new HttpError(400, "Preço normal inválido.");
  if (b.originalPrice !== undefined || b.promoPrice !== undefined || b.cost !== undefined || b.extraFee !== undefined) {
    guardFinancials({
      original,
      promo: promo && promo > 0 ? promo : null,
      cost,
      extra,
      minMargin: rules.min_margin,
      maxDiscount: rules.max_discount,
      taxes: rules.taxes_percent,
      override: !!b.override,
    });
  }

  const fields: string[] = [];
  const values: any[] = [];
  const set = (col: string, val: any) => {
    fields.push(`${col} = ?`);
    values.push(val);
  };
  set("original_price_cents", original);
  set("promo_price_cents", promo && promo > 0 ? promo : null);
  set("cost_cents", cost);
  set("extra_fee_cents", extra);
  if (b.quantity !== undefined) {
    const qv = int(b.quantity, pkg.quantity);
    if (qv < 1 || qv > 1000000) throw new HttpError(400, "Quantidade inválida.");
    set("quantity", qv);
  }
  if (b.essentialDiscount !== undefined) set("essential_discount", b.essentialDiscount === "" ? null : int(b.essentialDiscount));
  if (b.premiumDiscount !== undefined) set("premium_discount", b.premiumDiscount === "" ? null : int(b.premiumDiscount));
  if (b.active !== undefined) set("active", bool(b.active));
  if (b.isNew !== undefined) set("is_new", bool(b.isNew));
  if (b.isOffer !== undefined) set("is_offer", bool(b.isOffer));
  if (b.offerEndsAt !== undefined) set("offer_ends_at", b.offerEndsAt ? str(b.offerEndsAt, 40) : null);
  if (b.popularity !== undefined) {
    const pv = int(b.popularity);
    if (pv < 0 || pv > 1000000) throw new HttpError(400, "Popularidade inválida.");
    set("popularity", pv);
  }
  if (b.sortOrder !== undefined) set("sort_order", int(b.sortOrder));
  set("updated_at", now());
  await D.run(`UPDATE catalog_packages SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  await auditWithDb(D, actor(c), "package.update", "catalog_package", id, { ...b, override: !!b.override, reason: b.reason ?? null });
  return c.json({ ok: true });
});

admin.delete("/packages/:id", async (c) => {
  const id = c.req.param("id");
  await D.run("DELETE FROM catalog_packages WHERE id = ?", id);
  await auditWithDb(D, actor(c), "package.delete", "catalog_package", id);
  return c.json({ ok: true });
});

admin.post("/packages/:id/duplicate", async (c) => {
  const id = c.req.param("id");
  const pkg = await D.first<any>("SELECT * FROM catalog_packages WHERE id = ?", id);
  if (!pkg) throw new HttpError(404, "Pacote não encontrado.");
  const newId = uuid();
  const t = now();
  await D.run(
    `INSERT INTO catalog_packages (id, product_id, quantity, original_price_cents, promo_price_cents, cost_cents, extra_fee_cents,
      essential_discount, premium_discount, active, is_new, is_offer, offer_ends_at, popularity, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)`,
    newId,
    pkg.product_id,
    pkg.quantity,
    pkg.original_price_cents,
    pkg.promo_price_cents,
    pkg.cost_cents,
    pkg.extra_fee_cents,
    pkg.essential_discount,
    pkg.premium_discount,
    pkg.active,
    pkg.offer_ends_at,
    pkg.popularity,
    pkg.sort_order,
    t,
    t,
  );
  await auditWithDb(D, actor(c), "package.duplicate", "catalog_package", newId, { from: id });
  return c.json({ id: newId }, 201);
});

admin.get("/pricing", async (c) => {
  const rules = await pricingRules();
  const rows = await D.all<any>(
    `SELECT pkg.*, pr.name AS product_name, cat.name AS category_name
       FROM catalog_packages pkg
       JOIN catalog_products pr ON pr.id = pkg.product_id
       JOIN catalog_categories cat ON cat.id = pr.category_id
      ORDER BY cat.name, pr.name, pkg.quantity`,
  );
  const maxDiscount = Math.max(rules.max_discount, rules.premium_discount, rules.essential_discount);
  return c.json({
    rules: {
      minMargin: rules.min_margin,
      targetMargin: rules.target_margin,
      essentialDiscount: rules.essential_discount,
      premiumDiscount: rules.premium_discount,
      maxDiscount: rules.max_discount,
      upgradeDiscount: rules.upgrade_discount,
      upgradeUpfrontSplit: rules.upgrade_upfront_split,
      allowStacking: !!rules.allow_stacking,
      allowBelowMargin: !!rules.allow_below_margin,
      taxesPercent: rules.taxes_percent,
    },
    rows: rows.map((r) => {
      const sale = r.promo_price_cents ?? r.original_price_cents;
      const margin = marginPercent(r, sale, rules.taxes_percent);
      const premiumPrice = Math.round(sale * (1 - Math.min(maxDiscount, r.premium_discount ?? rules.premium_discount) / 100));
      const premiumMargin = marginPercent(r, premiumPrice, rules.taxes_percent);
      return {
        id: r.id,
        categoryName: r.category_name,
        productName: r.product_name,
        quantity: r.quantity,
        originalPriceCents: r.original_price_cents,
        originalPrice: toBRL(r.original_price_cents),
        promoPriceCents: r.promo_price_cents,
        promoPrice: r.promo_price_cents ? toBRL(r.promo_price_cents) : null,
        costCents: r.cost_cents,
        cost: r.cost_cents === null ? null : toBRL(r.cost_cents),
        extraFee: toBRL(r.extra_fee_cents),
        margin,
        premiumPrice: toBRL(premiumPrice),
        premiumMargin,
        alerts: [
          margin === null ? "custo-nao-informado" : null,
          margin !== null && margin < rules.min_margin ? "margem-baixa" : null,
          margin !== null && margin < 0 ? "preco-abaixo-do-custo" : null,
          margin !== null && margin < rules.target_margin ? "abaixo-da-meta" : null,
        ].filter(Boolean),
      };
    }),
  });
});

admin.put("/pricing/rules", async (c) => {
  const b = await bodyOf(c);
  const current = await pricingRules();
  const next = {
    minMargin: b.minMargin !== undefined ? int(b.minMargin, current.min_margin) : current.min_margin,
    targetMargin: b.targetMargin !== undefined ? int(b.targetMargin, current.target_margin) : current.target_margin,
    essentialDiscount:
      b.essentialDiscount !== undefined ? int(b.essentialDiscount, current.essential_discount) : current.essential_discount,
    premiumDiscount:
      b.premiumDiscount !== undefined ? int(b.premiumDiscount, current.premium_discount) : current.premium_discount,
    maxDiscount: b.maxDiscount !== undefined ? int(b.maxDiscount, current.max_discount) : current.max_discount,
    upgradeDiscount:
      b.upgradeDiscount !== undefined ? int(b.upgradeDiscount, current.upgrade_discount) : current.upgrade_discount,
    upgradeUpfrontSplit:
      b.upgradeUpfrontSplit !== undefined ? int(b.upgradeUpfrontSplit, current.upgrade_upfront_split) : current.upgrade_upfront_split,
    taxesPercent: b.taxesPercent !== undefined ? int(b.taxesPercent, current.taxes_percent) : current.taxes_percent,
  };
  const percentages = {
    "margem mínima": next.minMargin,
    "margem meta": next.targetMargin,
    "desconto Essencial": next.essentialDiscount,
    "desconto Premium": next.premiumDiscount,
    "desconto máximo": next.maxDiscount,
    "desconto de upgrade": next.upgradeDiscount,
    "entrada do upgrade": next.upgradeUpfrontSplit,
    impostos: next.taxesPercent,
  };
  for (const [label, value] of Object.entries(percentages)) {
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new HttpError(400, `O campo ${label} precisa estar entre 0 e 100.`);
    }
  }
  if (next.minMargin > next.targetMargin) {
    throw new HttpError(400, "A margem mínima não pode ser maior que a margem meta.");
  }
  await D.run(
    `UPDATE pricing_rules SET min_margin = ?, target_margin = ?, essential_discount = ?, premium_discount = ?, max_discount = ?,
      upgrade_discount = ?, upgrade_upfront_split = ?, allow_stacking = ?, allow_below_margin = ?, taxes_percent = ?, updated_at = ?
     WHERE id = 'default'`,
    next.minMargin,
    next.targetMargin,
    next.essentialDiscount,
    next.premiumDiscount,
    next.maxDiscount,
    next.upgradeDiscount,
    next.upgradeUpfrontSplit,
    b.allowStacking !== undefined ? bool(b.allowStacking) : current.allow_stacking,
    b.allowBelowMargin !== undefined ? bool(b.allowBelowMargin) : current.allow_below_margin,
    next.taxesPercent,
    now(),
  );
  await auditWithDb(D, actor(c), "pricing.rules.update", "pricing_rules", "default", b);
  return c.json({ rules: await pricingRules() });
});

/* ----------------------------------- plans -------------------------------- */

admin.get("/plans", async (c) => {
  const rows = await D.all<any>("SELECT * FROM subscription_plans ORDER BY sort_order, price_cents");
  const plans = [];
  for (const p of rows) {
    const subscribers = await D.first<{ c: number }>(
      "SELECT COUNT(*) AS c FROM subscriptions WHERE plan_id = ? AND status = 'active'",
      p.id,
    );
    plans.push({
      ...publicPlan(p),
      archived: !!p.archived,
      tagline: p.tagline,
      subscribers: subscribers?.c ?? 0,
    });
  }
  return c.json({ plans, noPlanDeliveryHours: await noPlanDeliveryHours() });
});

/** Prazo de quem não tem plano. Fica no painel de planos, junto da lista. */
admin.put("/plans/delivery-without-plan", async (c) => {
  const b = await bodyOf(c);
  const hours = planDeliveryHoursField(b.hours, "", null);
  if (hours === null) throw new HttpError(400, "Informe o prazo de entrega em horas.");
  await saveSettings({ no_plan_delivery_hours: String(hours) });
  await auditWithDb(D, actor(c), "plan.delivery-without-plan.update", "settings", "no_plan_delivery_hours", { hours });
  return c.json({ ok: true, noPlanDeliveryHours: hours });
});

/** Prazo de entrega do plano, em horas. Vazio devolve o valor antigo. */
function planDeliveryHoursField(value: unknown, slug: string, fallback: number | null): number | null {
  if (value === null || value === undefined || value === "") return fallback;
  const hours = int(value, 0);
  if (hours < 1 || hours > 720) {
    throw new HttpError(400, "O prazo de entrega precisa ser um número inteiro entre 1 e 720 horas.");
  }
  return hours;
}

admin.post("/plans", async (c) => {
  const b = await bodyOf(c);
  const name = str(b.name, 40);
  if (!name) throw new HttpError(400, "Informe o nome do plano.");
  const slug = str(b.slug, 40).toLowerCase().replace(/[^a-z0-9]+/g, "-") || `plano-${Date.now()}`;
  if (await D.first("SELECT id FROM subscription_plans WHERE slug = ?", slug)) {
    throw new HttpError(409, "Slug já utilizado.");
  }
  const priceCents = parseMoneyToCents(b.price);
  if (!priceCents || priceCents <= 0) throw new HttpError(400, "Informe o preço do plano.");
  const deliveryHours = planDeliveryHoursField(b.deliveryHours, slug, deliveryHoursForPlan({ slug }));
  const id = uuid();
  await D.run(
    `INSERT INTO subscription_plans (id, slug, name, tagline, price_cents, period, discount_percent, insurance_percent, delivery_hours, sorte_credits_month, benefits, badge, highlight, active, archived, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    id,
    slug,
    name,
    str(b.tagline, 140),
    priceCents,
    str(b.period, 20) || "monthly",
    int(b.discountPercent, 0),
    Math.max(0, Math.min(100, int(b.insurancePercent, 15))),
    deliveryHours,
    Math.max(0, Math.min(1000, int(b.sorteCreditsPerMonth, 0))),
    JSON.stringify(Array.isArray(b.benefits) ? b.benefits.map((x: any) => str(x, 200)).filter(Boolean) : []),
    str(b.badge, 40) || null,
    bool(b.highlight),
    b.active === false ? 0 : 1,
    int(b.sortOrder, 10),
    now(),
  );
  await auditWithDb(D, actor(c), "plan.create", "subscription_plan", id, { name });
  return c.json({ id }, 201);
});

admin.patch("/plans/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const plan = await D.first<any>("SELECT * FROM subscription_plans WHERE id = ?", id);
  if (!plan) throw new HttpError(404, "Plano não encontrado.");
  const fields: string[] = [];
  const values: any[] = [];
  const set = (col: string, val: any) => {
    fields.push(`${col} = ?`);
    values.push(val);
  };
  if (b.name !== undefined) set("name", str(b.name, 40));
  if (b.tagline !== undefined) set("tagline", str(b.tagline, 140));
  if (b.price !== undefined) {
    const cents = parseMoneyToCents(b.price);
    if (!cents || cents <= 0) throw new HttpError(400, "Preço inválido.");
    set("price_cents", cents);
  }
  if (b.period !== undefined) set("period", str(b.period, 20) || "monthly");
  if (b.discountPercent !== undefined) set("discount_percent", Math.max(0, Math.min(90, int(b.discountPercent))));
  if (b.insurancePercent !== undefined) set("insurance_percent", Math.max(0, Math.min(100, int(b.insurancePercent))));
  if (b.deliveryHours !== undefined) {
    set("delivery_hours", planDeliveryHoursField(b.deliveryHours, plan.slug, null));
  }
  if (b.sorteCreditsPerMonth !== undefined) {
    set("sorte_credits_month", Math.max(0, Math.min(1000, int(b.sorteCreditsPerMonth))));
  }
  if (b.benefits !== undefined) {
    set(
      "benefits",
      JSON.stringify(Array.isArray(b.benefits) ? b.benefits.map((x: any) => str(x, 200)).filter(Boolean) : []),
    );
  }
  if (b.badge !== undefined) set("badge", str(b.badge, 40) || null);
  if (b.highlight !== undefined) set("highlight", bool(b.highlight));
  if (b.active !== undefined) set("active", bool(b.active));
  if (b.sortOrder !== undefined) set("sort_order", int(b.sortOrder));
  if (fields.length) await D.run(`UPDATE subscription_plans SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  await auditWithDb(D, actor(c), "plan.update", "subscription_plan", id, b);
  return c.json({ ok: true });
});

admin.delete("/plans/:id", async (c) => {
  const id = c.req.param("id");
  const count =
    (await D.first<{ c: number }>("SELECT COUNT(*) AS c FROM subscriptions WHERE plan_id = ?", id))?.c ?? 0;
  if (count > 0) {
    await D.run("UPDATE subscription_plans SET archived = 1, active = 0 WHERE id = ?", id);
    await auditWithDb(D, actor(c), "plan.archive", "subscription_plan", id, { subscribers: count });
    return c.json({ ok: true, archived: true });
  }
  await D.run("DELETE FROM subscription_plans WHERE id = ?", id);
  await auditWithDb(D, actor(c), "plan.delete", "subscription_plan", id);
  return c.json({ ok: true, archived: false });
});

/* ---------------------------------- coupons -------------------------------- */

async function couponCounts(couponId: string) {
  const [uses, issued, redeemed, available] = await Promise.all([
    D.first<{ c: number }>("SELECT COUNT(*) AS c FROM coupon_redemptions WHERE coupon_id = ?", couponId),
    D.first<{ c: number }>("SELECT COUNT(*) AS c FROM coupon_grants WHERE coupon_id = ?", couponId),
    D.first<{ c: number }>("SELECT COUNT(*) AS c FROM coupon_grants WHERE coupon_id = ? AND status = 'redeemed'", couponId),
    D.first<{ c: number }>("SELECT COUNT(*) AS c FROM coupon_grants WHERE coupon_id = ? AND status = 'available'", couponId),
  ]);
  return {
    uses: uses?.c ?? 0,
    issued: issued?.c ?? 0,
    redeemed: redeemed?.c ?? 0,
    available: available?.c ?? 0,
  };
}

admin.get("/coupons/center", async (c) => {
  const rows = await D.all<any>(
    `SELECT c.*, col.id AS collaborator_id, col.name AS collaborator_name
       FROM coupons c LEFT JOIN collaborators col ON col.coupon_id = c.id
      ORDER BY c.created_at DESC`,
  );
  const coupons = [];
  for (const r of rows) {
    const counts = await couponCounts(r.id);
    const { collaborator_id, collaborator_name, ...coupon } = r;
    coupons.push({
      ...coupon,
      collaboratorId: collaborator_id ?? null,
      collaboratorName: collaborator_name ?? null,
      counts,
      remainingIssues:
        r.max_uses === null ? null : Math.max(0, r.max_uses - Math.max(counts.uses, counts.issued)),
      state: deriveCouponState(r, counts),
    });
  }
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
    grants: await D.all<any>(
      `SELECT g.*, c.code, p.name, p.email FROM coupon_grants g
         JOIN coupons c ON c.id = g.coupon_id JOIN profiles p ON p.id = g.user_id
        ORDER BY g.issued_at DESC LIMIT 40`,
    ),
    audit: await D.all<any>(
      `SELECT actor_email, action, entity, entity_id, details, created_at FROM admin_logs
        WHERE action LIKE 'coupon.%' ORDER BY created_at DESC LIMIT 40`,
    ),
  });
});

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function couponPayload(b: any) {
  const type = b.type === "fixed" ? "fixed" : "percent";
  const percent = int(b.value, 0);
  const value = type === "percent" ? percent : (parseMoneyToCents(b.value) ?? 0);
  if (type === "percent" && (percent < 1 || percent > 100)) {
    throw new HttpError(400, "O percentual do cupom precisa estar entre 1 e 100.");
  }
  if (type === "fixed" && value <= 0) throw new HttpError(400, "Informe o valor do desconto.");

  const startsAt = b.startsAt ? str(b.startsAt, 40) : null;
  const endsAt = b.endsAt ? str(b.endsAt, 40) : null;
  if ((startsAt && !ISO_DATE.test(startsAt)) || (endsAt && !ISO_DATE.test(endsAt))) {
    throw new HttpError(400, "Datas do cupom precisam estar no formato AAAA-MM-DD.");
  }
  if (startsAt && endsAt && startsAt > endsAt) {
    throw new HttpError(400, "A data de encerramento precisa ser depois do início.");
  }

  let maxUses: number | null = null;
  if (!(b.maxUses === null || b.maxUses === "" || b.maxUses === undefined)) {
    maxUses = int(b.maxUses);
    if (maxUses < 1 || maxUses > 1_000_000) {
      throw new HttpError(400, "O máximo de usos precisa ser um número entre 1 e 1.000.000.");
    }
  }

  const benefitType = b.benefitType === "special" ? "special" : type;
  const specialBenefit = str(b.specialBenefit, 120);
  const requiresApproval =
    benefitType === "special" || (type === "percent" && value === 100) ? 1 : bool(b.requiresApproval);
  const allowedStatuses = ["draft", "awaiting", "active", "inactive", "available"];
  return {
    code: str(b.code, 40).toUpperCase().replace(/\s+/g, ""),
    type,
    value,
    starts_at: startsAt,
    ends_at: endsAt,
    max_uses: maxUses,
    max_uses_per_user: Math.max(1, int(b.maxUsesPerUser, 1)),
    min_purchase_cents: Math.max(0, parseMoneyToCents(b.minPurchase) ?? 0),
    category_id: b.categoryId || null,
    required_plan_id: b.requiredPlanId || null,
    eligible: ["all", "subscribers", "non_subscribers"].includes(b.eligible) ? b.eligible : "all",
    requires_approval: requiresApproval,
    first_purchase_only: bool(b.firstPurchaseOnly),
    status: allowedStatuses.includes(b.status) ? b.status : "active",
    description: str(b.description, 200),
    campaign_name: str(b.campaignName, 80),
    benefit_type: benefitType,
    special_benefit: specialBenefit || null,
    channel: b.channel === "tiktok" ? "tiktok" : b.channel === "all" ? "all" : "instagram",
  };
}

admin.post("/coupons", async (c) => {
  const b = await bodyOf(c);
  const payload = couponPayload(b);
  if (!payload.code) throw new HttpError(400, "Informe o código do cupom.");
  if (await D.first("SELECT id FROM coupons WHERE UPPER(code) = ?", payload.code)) {
    throw new HttpError(409, "Cupom já existe.");
  }
  const id = uuid();
  await D.run(
    `INSERT INTO coupons (id, code, type, value, starts_at, ends_at, max_uses, max_uses_per_user, min_purchase_cents, category_id,
      required_plan_id, eligible, requires_approval, status, description, campaign_name, benefit_type, special_benefit,
      first_purchase_only, eligibility_json, created_at, updated_at, channel)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`,
    id,
    payload.code,
    payload.type,
    payload.value,
    payload.starts_at,
    payload.ends_at,
    payload.max_uses,
    payload.max_uses_per_user,
    payload.min_purchase_cents,
    payload.category_id,
    payload.required_plan_id,
    payload.eligible,
    payload.requires_approval,
    payload.status,
    payload.description,
    payload.campaign_name,
    payload.benefit_type,
    payload.special_benefit,
    payload.first_purchase_only,
    now(),
    now(),
    payload.channel,
  );
  await auditWithDb(D, actor(c), "coupon.create", "coupon", id, payload);
  return c.json({ id }, 201);
});

admin.patch("/coupons/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const existing = await D.first<any>("SELECT * FROM coupons WHERE id = ?", id);
  if (!existing) throw new HttpError(404, "Cupom não encontrado.");
  const currentType = b.type ?? existing.type;
  const currentValue =
    b.value !== undefined
      ? b.value
      : currentType === "fixed"
        ? (existing.value / 100).toFixed(2).replace(".", ",")
        : String(existing.value);
  const keep = <T>(next: T | undefined, current: T): T => (next === undefined ? current : next);
  const payload = couponPayload({
    code: keep(b.code, existing.code),
    type: currentType,
    value: currentValue,
    startsAt: keep(b.startsAt, existing.starts_at ?? ""),
    endsAt: keep(b.endsAt, existing.ends_at ?? ""),
    maxUses: keep(b.maxUses, existing.max_uses),
    maxUsesPerUser: keep(b.maxUsesPerUser, existing.max_uses_per_user),
    minPurchase: keep(b.minPurchase, (existing.min_purchase_cents / 100).toFixed(2).replace(".", ",")),
    categoryId: keep(b.categoryId, existing.category_id ?? ""),
    requiredPlanId: keep(b.requiredPlanId, existing.required_plan_id ?? ""),
    eligible: b.eligible ?? existing.eligible,
    requiresApproval: keep(b.requiresApproval, !!existing.requires_approval),
    firstPurchaseOnly: keep(b.firstPurchaseOnly, !!existing.first_purchase_only),
    status: b.status ?? existing.status,
    description: keep(b.description, existing.description ?? ""),
    campaignName: keep(b.campaignName, existing.campaign_name ?? ""),
    benefitType: keep(b.benefitType, existing.benefit_type ?? existing.type),
    specialBenefit: keep(b.specialBenefit, existing.special_benefit ?? ""),
    channel: keep(b.channel, existing.channel ?? "instagram"),
  });
  if (!payload.code) throw new HttpError(400, "Informe o código do cupom.");
  const clash = await D.first<{ id: string }>(
    "SELECT id FROM coupons WHERE UPPER(code) = ? AND id != ?",
    payload.code,
    id,
  );
  if (clash) throw new HttpError(409, "Já existe outro cupom com este código.");

  await D.run(
    `UPDATE coupons SET code = ?, type = ?, value = ?, starts_at = ?, ends_at = ?, max_uses = ?, max_uses_per_user = ?,
      min_purchase_cents = ?, category_id = ?, required_plan_id = ?, eligible = ?, requires_approval = ?, status = ?, description = ?,
      campaign_name = ?, benefit_type = ?, special_benefit = ?, first_purchase_only = ?, channel = ?, updated_at = ?
     WHERE id = ?`,
    payload.code,
    payload.type,
    payload.value,
    payload.starts_at,
    payload.ends_at,
    payload.max_uses,
    payload.max_uses_per_user,
    payload.min_purchase_cents,
    payload.category_id,
    payload.required_plan_id,
    payload.eligible,
    payload.requires_approval,
    payload.status,
    payload.description,
    payload.campaign_name,
    payload.benefit_type,
    payload.special_benefit,
    payload.first_purchase_only,
    payload.channel,
    now(),
    id,
  );
  await auditWithDb(D, actor(c), "coupon.update", "coupon", id, payload);
  return c.json({ ok: true });
});

admin.delete("/coupons/:id", async (c) => {
  const id = c.req.param("id");
  const linked = await D.first<{ id: string; name: string }>(
    "SELECT id, name FROM collaborators WHERE coupon_id = ?",
    id,
  );
  if (linked) {
    const t = now();
    await D.run("UPDATE coupons SET status = 'inactive', updated_at = ? WHERE id = ?", t, id);
    await D.run("UPDATE collaborators SET status = 'inactive', updated_at = ? WHERE id = ?", t, linked.id);
    await auditWithDb(D, actor(c), "coupon.deactivate", "coupon", id, {
      collaboratorId: linked.id,
      collaboratorName: linked.name,
    });
    return c.json({ ok: true, archived: true, collaboratorId: linked.id });
  }
  await D.run("DELETE FROM coupons WHERE id = ?", id);
  await auditWithDb(D, actor(c), "coupon.delete", "coupon", id);
  return c.json({ ok: true, archived: false });
});

admin.post("/coupons/:id/release", async (c) => {
  const id = c.req.param("id");
  const coupon = await D.first<any>("SELECT * FROM coupons WHERE id = ?", id);
  if (!coupon) throw new HttpError(404, "Cupom não encontrado.");
  const counts = await couponCounts(id);
  const state = deriveCouponState(coupon, counts);
  if (state === "canceled" || state === "expired" || state === "suspended") {
    throw new HttpError(409, "Este cupom não pode ser liberado no estado atual.");
  }

  const b = await bodyOf(c);
  const mode = ["individual", "group", "general"].includes(b.mode) ? b.mode : "general";
  const eligibility = {
    minLevel: Math.max(1, int(b.minLevel, 1)),
    minXp: Math.max(0, int(b.minXp, 0)),
    requiresProfile: b.requiresProfile === true,
  };
  const remaining = coupon.max_uses === null ? null : Math.max(0, coupon.max_uses - Math.max(counts.uses, counts.issued));
  let recipients: string[] = [];

  if (mode === "individual") {
    const userId = String(b.userId ?? "");
    const target = await D.first<{ id: string; status: string }>("SELECT id, status FROM profiles WHERE id = ?", userId);
    if (!target || target.status !== "active") throw new HttpError(404, "Usuário não encontrado ou inativo.");
    if (await D.first("SELECT id FROM coupon_grants WHERE coupon_id = ? AND user_id = ?", id, userId)) {
      throw new HttpError(409, "Este usuário já recebeu o cupom.");
    }
    recipients = [userId];
  } else if (mode === "group") {
    const ids: string[] = Array.isArray(b.userIds) ? b.userIds.map((x: any) => String(x)).filter(Boolean).slice(0, 5000) : [];
    if (!ids.length) throw new HttpError(400, "Escolha quem receberá o cupom.");
    const rows = await D.all<{ id: string }>(
      `SELECT id FROM profiles WHERE status = 'active' AND id IN (${ids.map(() => "?").join(",")})`,
      ...ids,
    );
    for (const row of rows) {
      if (await D.first("SELECT id FROM coupon_grants WHERE coupon_id = ? AND user_id = ?", id, row.id)) continue;
      recipients.push(row.id);
    }
    if (!recipients.length) throw new HttpError(400, "Nenhum usuário elegível para receber o cupom.");
  } else {
    // Liberação por nível: o cupom fica publicado e cada usuário desbloqueia ao
    // alcançar o nível, em `/api/coupons/mine`.
    recipients = [];
  }

  if (remaining !== null && recipients.length > remaining) {
    throw new HttpError(400, `Quantidade disponível insuficiente: restam ${remaining} cupom(ns) para distribuir.`);
  }

  for (const userId of recipients) {
    await D.run(
      "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at) VALUES (?, ?, ?, 'available', ?)",
      uuid(),
      id,
      userId,
      now(),
    );
  }
  await D.run(
    `UPDATE coupons SET distribution = ?, eligibility_json = ?, status = 'released', released_at = ?, updated_at = ?
      WHERE id = ?`,
    mode,
    JSON.stringify(eligibility),
    now(),
    now(),
    id,
  );
  await auditWithDb(D, actor(c), "coupon.release", "coupon", id, {
    mode,
    recipients: recipients.length,
    eligibility,
  });
  return c.json({ ok: true, mode, released: recipients.length });
});

admin.post("/coupons/:id/suspend", async (c) => {
  const id = c.req.param("id");
  const coupon = await D.first<any>("SELECT * FROM coupons WHERE id = ?", id);
  if (!coupon) throw new HttpError(404, "Cupom não encontrado.");
  await D.run("UPDATE coupons SET status = 'suspended', suspended_at = ?, updated_at = ? WHERE id = ?", now(), now(), id);
  await auditWithDb(D, actor(c), "coupon.suspend", "coupon", id, { code: coupon.code });
  return c.json({ ok: true });
});

admin.post("/coupons/:id/cancel", async (c) => {
  const id = c.req.param("id");
  const coupon = await D.first<any>("SELECT * FROM coupons WHERE id = ?", id);
  if (!coupon) throw new HttpError(404, "Cupom não encontrado.");
  await D.run("UPDATE coupons SET status = 'canceled', canceled_at = ?, updated_at = ? WHERE id = ?", now(), now(), id);
  await D.run(
    "UPDATE coupon_grants SET status = 'canceled', revoked_at = ? WHERE coupon_id = ? AND status = 'available'",
    now(),
    id,
  );
  await auditWithDb(D, actor(c), "coupon.cancel", "coupon", id, { code: coupon.code });
  return c.json({ ok: true });
});

/* ------------------------------ collaborators ------------------------------ */

const COMMISSION_CONFIRMED = ["paid", "processing", "completed"];
const COMMISSION_PENDING = ["awaiting", "reviewing", "awaiting_payment"];

async function collaboratorTotals(collaboratorId: string) {
  const sum = async (statuses: string[]) => {
    const placeholders = statuses.map(() => "?").join(",");
    return (
      (await D.first<{ cents: number; orders: number; sales: number }>(
        `SELECT COALESCE(SUM(cc.commission_cents), 0) AS cents, COUNT(*) AS orders,
                COALESCE(SUM(cc.order_total_cents), 0) AS sales
           FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id
          WHERE cc.collaborator_id = ? AND o.status IN (${placeholders})`,
        collaboratorId,
        ...statuses,
      )) ?? { cents: 0, orders: 0, sales: 0 }
    );
  };
  const confirmed = await sum(COMMISSION_CONFIRMED);
  const pending = await sum(COMMISSION_PENDING);
  return {
    confirmedCents: confirmed.cents,
    confirmedOrders: confirmed.orders,
    confirmedSalesCents: confirmed.sales,
    pendingCents: pending.cents,
    pendingOrders: pending.orders,
    pendingSalesCents: pending.sales,
  };
}

async function collaboratorUserId(email: string, currentId?: string): Promise<string | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const profile = await D.first<{ id: string }>("SELECT id FROM profiles WHERE lower(email) = ?", normalized);
  if (!profile) throw new HttpError(400, "Nenhuma conta de usuário usa este e-mail.");
  const linked = await D.first<{ id: string; name: string }>(
    "SELECT id, name FROM collaborators WHERE user_id = ? AND id != ?",
    profile.id,
    currentId ?? "",
  );
  if (linked) throw new HttpError(409, `Este e-mail já está vinculado ao colaborador ${linked.name}.`);
  return profile.id;
}

async function affiliateList(collaboratorId?: string) {
  const rows = await D.all<any>(
    `SELECT a.id, a.code, a.status, a.commission_percent, a.created_at,
            a.collaborator_id, p.name AS affiliate_name, p.email AS affiliate_email,
            col.name AS collaborator_name, cp.code AS collaborator_coupon_code,
            COALESCE(SUM(CASE WHEN o.status IN ('paid','processing','completed') THEN 1 ELSE 0 END), 0) AS confirmed_count,
            COALESCE(SUM(CASE WHEN o.status IN ('paid','processing','completed') THEN o.total_cents ELSE 0 END), 0) AS confirmed_sales,
            COALESCE(SUM(CASE WHEN o.status IN ('paid','processing','completed') THEN COALESCE(cc.commission_cents, 0) ELSE 0 END), 0) AS confirmed_generated,
            COALESCE(SUM(CASE WHEN o.status IN ('awaiting','reviewing','awaiting_payment') THEN 1 ELSE 0 END), 0) AS pending_count,
            COALESCE(SUM(CASE WHEN o.status IN ('awaiting','reviewing','awaiting_payment') THEN o.total_cents ELSE 0 END), 0) AS pending_sales,
            COALESCE(SUM(CASE WHEN o.status IN ('awaiting','reviewing','awaiting_payment') THEN COALESCE(cc.commission_cents, 0) ELSE 0 END), 0) AS pending_generated
       FROM collaborator_affiliates a
       JOIN profiles p ON p.id = a.user_id
       JOIN collaborators col ON col.id = a.collaborator_id
       JOIN coupons cp ON cp.id = col.coupon_id
       LEFT JOIN orders o ON o.affiliate_id = a.id
       LEFT JOIN collaborator_commissions cc ON cc.order_id = o.id
      ${collaboratorId ? "WHERE a.collaborator_id = ?" : ""}
      GROUP BY a.id
      ORDER BY a.created_at DESC`,
    ...(collaboratorId ? [collaboratorId] : []),
  );

  const [milestoneRows, prizeRows] = await Promise.all([
    D.all<{ affiliate_id: string; c: number }>(
      "SELECT affiliate_id, COUNT(*) AS c FROM affiliate_milestones GROUP BY affiliate_id",
    ),
    D.all<any>(
      `SELECT affiliate_id, goal, prize_type, quantity, status, released_at, claimed_at
         FROM affiliate_prizes ORDER BY goal`,
    ),
  ]);
  const milestoneMap = new Map(milestoneRows.map((row) => [row.affiliate_id, Number(row.c)]));
  const prizeMap = new Map<string, any[]>();
  for (const prize of prizeRows) {
    const list = prizeMap.get(prize.affiliate_id) ?? [];
    list.push({
      goal: Number(prize.goal),
      type: prize.prize_type,
      quantity: Number(prize.quantity),
      status: prize.status,
      releasedAt: prize.released_at,
      claimedAt: prize.claimed_at,
    });
    prizeMap.set(prize.affiliate_id, list);
  }

  return rows.map((r) => {
    const prizes = prizeMap.get(r.id) ?? [];
    return {
      id: r.id,
      name: r.affiliate_name,
      email: r.affiliate_email,
      code: r.code,
      status: r.status,
      commissionPercent: r.commission_percent,
      createdAt: r.created_at,
      collaboratorId: r.collaborator_id,
      collaboratorName: r.collaborator_name,
      collaboratorCouponCode: r.collaborator_coupon_code,
      confirmed: {
        salesCount: Number(r.confirmed_count),
        salesCents: Number(r.confirmed_sales),
        generatedProfitCents: Number(r.confirmed_generated),
      },
      pending: {
        salesCount: Number(r.pending_count),
        salesCents: Number(r.pending_sales),
        generatedProfitCents: Number(r.pending_generated),
      },
      couponsGranted: milestoneMap.get(r.id) ?? 0,
      prizes,
    };
  });
}

function affiliateSummary(affiliates: Awaited<ReturnType<typeof affiliateList>>) {
  return affiliates.reduce(
    (acc, a) => {
      if (a.status === "active") acc.active += 1;
      acc.total += 1;
      acc.salesCount += a.confirmed.salesCount;
      acc.salesCents += a.confirmed.salesCents;
      acc.generatedProfitCents += a.confirmed.generatedProfitCents;
      acc.couponsGranted += a.couponsGranted;
      acc.prizesReleased += a.prizes.length;
      acc.prizesClaimed += a.prizes.filter((p: any) => p.status === "claimed").length;
      return acc;
    },
    {
      active: 0,
      total: 0,
      salesCount: 0,
      salesCents: 0,
      generatedProfitCents: 0,
      couponsGranted: 0,
      prizesReleased: 0,
      prizesClaimed: 0,
    },
  );
}

function couponChannel(raw: unknown): "instagram" | "tiktok" | "all" {
  if (raw === "tiktok") return "tiktok";
  if (raw === "all") return "all";
  return "instagram";
}

async function collaboratorPayload(row: any) {
  const totals = await collaboratorTotals(row.id);
  const messages =
    (await D.first<{ unread: number; total: number }>(
      `SELECT COALESCE(SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END), 0) AS unread, COUNT(*) AS total
         FROM collaborator_messages WHERE collaborator_id = ?`,
      row.id,
    )) ?? { unread: 0, total: 0 };
  return {
    id: row.id,
    name: row.name,
    userId: row.user_id ?? null,
    accountLinked: !!row.user_id,
    accountEmail: row.account_email ?? null,
    notes: row.notes,
    status: row.status,
    commissionPercent: row.commission_percent,
    couponId: row.coupon_id,
    couponCode: row.coupon_code,
    couponType: row.coupon_type,
    couponValue: row.coupon_value,
    couponDiscountLabel: row.coupon_type === "fixed" ? toBRL(row.coupon_value) : `${row.coupon_value}%`,
    couponStatus: row.coupon_status,
    couponCategoryId: row.coupon_category_id ?? null,
    couponChannel: row.coupon_channel ?? null,
    createdAt: row.created_at,
    confirmedCents: totals.confirmedCents,
    confirmedOrders: totals.confirmedOrders,
    confirmedSalesCents: totals.confirmedSalesCents,
    pendingCents: totals.pendingCents,
    pendingOrders: totals.pendingOrders,
    pendingSalesCents: totals.pendingSalesCents,
    unreadMessages: messages.unread,
    messageCount: messages.total,
  };
}

admin.get("/collaborators", async (c) => {
  const rows = await D.all<any>(
    `SELECT col.*, cp.code AS coupon_code, cp.type AS coupon_type, cp.value AS coupon_value, cp.status AS coupon_status,
            cp.category_id AS coupon_category_id, cp.channel AS coupon_channel, u.email AS account_email
       FROM collaborators col JOIN coupons cp ON cp.id = col.coupon_id
       LEFT JOIN profiles u ON u.id = col.user_id
      ORDER BY col.created_at DESC`,
  );
  const collaborators = [];
  for (const row of rows) collaborators.push(await collaboratorPayload(row));
  const summary = collaborators.reduce(
    (acc, item) => {
      acc.active += item.status === "active" ? 1 : 0;
      acc.confirmedCents += item.confirmedCents;
      acc.pendingCents += item.pendingCents;
      acc.confirmedSalesCents += item.confirmedSalesCents;
      acc.confirmedOrders += item.confirmedOrders;
      return acc;
    },
    { active: 0, confirmedCents: 0, pendingCents: 0, confirmedSalesCents: 0, confirmedOrders: 0 },
  );
  const awards = await D.all<any>(
    `SELECT a.month, a.sales_cents, a.orders, a.granted_at, a.collected_at,
            c.name AS collaborator_name, cp.code AS coupon_code
       FROM collaborator_month_awards a
       JOIN collaborators c ON c.id = a.collaborator_id
       JOIN coupons cp ON cp.id = a.coupon_id
      ORDER BY a.month DESC LIMIT 36`,
  );

  const affiliates = await affiliateList();

  return c.json({
    collaborators,
    summary,
    affiliates,
    affiliateSummary: affiliateSummary(affiliates),
    awards: awards.map((row) => ({
      month: row.month,
      monthLabel: monthLabel(row.month),
      collaboratorName: row.collaborator_name,
      salesCents: row.sales_cents,
      orders: row.orders,
      couponCode: row.coupon_code,
      grantedAt: row.granted_at,
      collectedAt: row.collected_at ?? null,
    })),
  });
});

admin.post("/collaborator-awards/close", async (c) => {
  const closed = await settlePendingMonths();
  await auditWithDb(D, actor(c), "collaborator.awards.close", "collaborator_month_awards", "pending", { closed });
  return c.json({ ok: true, closed });
});

admin.get("/collaborators/:id", async (c) => {
  const id = c.req.param("id");
  const row = await D.first<any>(
    `SELECT col.*, cp.code AS coupon_code, cp.type AS coupon_type, cp.value AS coupon_value, cp.status AS coupon_status,
            cp.category_id AS coupon_category_id, cp.channel AS coupon_channel, u.email AS account_email
       FROM collaborators col JOIN coupons cp ON cp.id = col.coupon_id
       LEFT JOIN profiles u ON u.id = col.user_id
      WHERE col.id = ?`,
    id,
  );
  if (!row) throw new HttpError(404, "Colaborador não encontrado.");
  const commissions = await D.all<any>(
    `SELECT cc.*, o.code AS order_code, o.status AS order_status, o.customer_name
       FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id
      WHERE cc.collaborator_id = ? ORDER BY cc.created_at DESC LIMIT 200`,
    id,
  );
  return c.json({
    collaborator: await collaboratorPayload(row),
    affiliates: await affiliateList(id),
    commissions: commissions.map((r) => ({
      id: r.id,
      orderCode: r.order_code,
      orderStatus: r.order_status,
      orderStatusLabel: ORDER_STATUS_LABELS[r.order_status as keyof typeof ORDER_STATUS_LABELS] ?? r.order_status,
      customerName: r.customer_name,
      orderTotalCents: r.order_total_cents,
      commissionCents: r.commission_cents,
      percent: r.percent,
      createdAt: r.created_at,
    })),
  });
});

admin.post("/collaborators", async (c) => {
  const b = await bodyOf(c);
  const name = str(b.name, 80);
  if (name.length < 2) throw new HttpError(400, "Informe o nome do colaborador.");
  const code = str(b.code, 40).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length < 3) throw new HttpError(400, "Informe um cupom com pelo menos 3 letras ou números.");
  const commission = int(b.commissionPercent, 5);
  if (commission < 0 || commission > 100) {
    throw new HttpError(400, "A comissão do colaborador precisa estar entre 0 e 100.");
  }
  const discount = int(b.discountPercent, 5);
  if (discount < 1 || discount > 100) {
    throw new HttpError(400, "O desconto do cupom precisa estar entre 1 e 100.");
  }
  if (await D.first("SELECT id FROM coupons WHERE UPPER(code) = ?", code)) {
    throw new HttpError(409, "Já existe um cupom com este código. Escolha outro código para o colaborador.");
  }

  // O vínculo com a conta é obrigatório: é o que impede o colaborador de usar o
  // próprio cupom e de receber a própria comissão.
  const email = str(b.email, 160).trim();
  if (!email) throw new HttpError(400, "Informe o e-mail da conta do colaborador.");
  const userId = await collaboratorUserId(email);
  const couponId = uuid();
  const id = uuid();
  const t = now();
  await D.run(
    `INSERT INTO coupons (id, code, type, value, starts_at, ends_at, max_uses, max_uses_per_user, min_purchase_cents,
      category_id, channel, required_plan_id, eligible, requires_approval, first_purchase_only, status, description, campaign_name,
      benefit_type, special_benefit, distribution, eligibility_json, created_at, updated_at)
     VALUES (?, ?, 'percent', ?, NULL, NULL, NULL, 1000, 0, NULL, ?, NULL, 'all', 0, 0, 'active', ?, 'Colaboradores',
      'percent', NULL, NULL, '{}', ?, ?)`,
    couponId,
    code,
    discount,
    couponChannel(b.channel),
    `Cupom do colaborador ${name}`,
    t,
    t,
  );
  try {
    await D.run(
      `INSERT INTO collaborators (id, name, coupon_id, commission_percent, status, notes, user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
      id,
      name,
      couponId,
      commission,
      str(b.notes, 300) || null,
      userId,
      t,
      t,
    );
  } catch (err) {
    await D.run("DELETE FROM coupons WHERE id = ?", couponId);
    throw err;
  }
  await auditWithDb(D, actor(c), "collaborator.create", "collaborator", id, { name, code, commission, discount });
  return c.json({ id, couponId, couponCode: code }, 201);
});

admin.patch("/collaborators/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const current = await D.first<any>("SELECT * FROM collaborators WHERE id = ?", id);
  if (!current) throw new HttpError(404, "Colaborador não encontrado.");
  const fields: string[] = [];
  const values: any[] = [];
  const set = (col: string, val: any) => {
    fields.push(`${col} = ?`);
    values.push(val);
  };
  if (b.name !== undefined) {
    const name = str(b.name, 80);
    if (name.length < 2) throw new HttpError(400, "Informe o nome do colaborador.");
    set("name", name);
  }
  if (b.commissionPercent !== undefined) {
    const commission = int(b.commissionPercent, current.commission_percent);
    if (commission < 0 || commission > 100) {
      throw new HttpError(400, "A comissão do colaborador precisa estar entre 0 e 100.");
    }
    set("commission_percent", commission);
  }
  if (b.notes !== undefined) set("notes", str(b.notes, 300) || null);
  if (b.email !== undefined) {
    const email = str(b.email, 160).trim();
    if (!email) throw new HttpError(400, "Informe o e-mail da conta do colaborador.");
    set("user_id", await collaboratorUserId(email, id));
  }
  if (b.status !== undefined) {
    const status = b.status === "inactive" ? "inactive" : "active";
    set("status", status);
    const coupon = await D.first<any>("SELECT * FROM coupons WHERE id = ?", current.coupon_id);
    if (coupon && !coupon.canceled_at && !coupon.suspended_at) {
      await D.run("UPDATE coupons SET status = ? WHERE id = ?", status === "active" ? "active" : "inactive", coupon.id);
    }
  }
  if (b.categoryId !== undefined) {
    const catId = b.categoryId ? String(b.categoryId).trim() || null : null;
    await D.run("UPDATE coupons SET category_id = ?, updated_at = ? WHERE id = ?", catId, now(), current.coupon_id);
  }
  if (b.channel !== undefined) {
    await D.run(
      "UPDATE coupons SET channel = ?, updated_at = ? WHERE id = ?",
      couponChannel(b.channel),
      now(),
      current.coupon_id,
    );
  }
  if (fields.length) {
    set("updated_at", now());
    await D.run(`UPDATE collaborators SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
    await auditWithDb(D, actor(c), "collaborator.update", "collaborator", id, b);
  }
  return c.json({ ok: true });
});

admin.delete("/collaborators/:id", async (c) => {
  const id = c.req.param("id");
  const current = await D.first<any>("SELECT * FROM collaborators WHERE id = ?", id);
  if (!current) throw new HttpError(404, "Colaborador não encontrado.");
  const used =
    (await D.first<{ c: number }>("SELECT COUNT(*) AS c FROM collaborator_commissions WHERE collaborator_id = ?", id))?.c ?? 0;
  const coupon = await D.first<any>("SELECT * FROM coupons WHERE id = ?", current.coupon_id);
  if (coupon && !coupon.canceled_at && !coupon.suspended_at) {
    await D.run("UPDATE coupons SET status = 'inactive' WHERE id = ?", coupon.id);
  }
  if (used > 0) {
    await D.run("UPDATE collaborators SET status = 'inactive', updated_at = ? WHERE id = ?", now(), id);
    await auditWithDb(D, actor(c), "collaborator.deactivate", "collaborator", id, { commissions: used });
    return c.json({ ok: true, archived: true, commissions: used });
  }
  await D.run("DELETE FROM collaborators WHERE id = ?", id);
  await auditWithDb(D, actor(c), "collaborator.delete", "collaborator", id, { name: current.name });
  return c.json({ ok: true, archived: false });
});

/* --------------------------- mensagens do colaborador --------------------------- */

admin.get("/collaborator-messages", async (c) => {
  const messages = await D.all<any>(
    `SELECT m.*, col.name AS collaborator_name
       FROM collaborator_messages m JOIN collaborators col ON col.id = m.collaborator_id
      ORDER BY m.created_at DESC LIMIT 200`,
  );
  return c.json({
    messages: messages.map((r) => ({
      id: r.id,
      collaboratorId: r.collaborator_id,
      collaboratorName: r.collaborator_name,
      title: r.title,
      body: r.body,
      createdAt: r.created_at,
      readAt: r.read_at ?? null,
    })),
  });
});

admin.post("/collaborator-messages", async (c) => {
  const b = await bodyOf(c);
  const title = str(b.title, 120);
  if (title.length < 2) throw new HttpError(400, "Informe o assunto da mensagem.");
  const body = str(b.body, 2000);
  if (!body) throw new HttpError(400, "Escreva a mensagem.");

  const ids: string[] = Array.isArray(b.collaboratorIds)
    ? b.collaboratorIds.map((id: any) => String(id)).filter(Boolean)
    : [];
  const recipients = ids.length
    ? await D.all<{ id: string }>(
        `SELECT id FROM collaborators WHERE id IN (${ids.map(() => "?").join(",")})`,
        ...ids,
      )
    : await D.all<{ id: string }>("SELECT id FROM collaborators WHERE status = 'active'");

  if (!recipients.length) throw new HttpError(400, "Nenhum colaborador para receber a mensagem.");

  const t = now();
  for (const recipient of recipients) {
    await D.run(
      "INSERT INTO collaborator_messages (id, collaborator_id, title, body, created_at) VALUES (?, ?, ?, ?, ?)",
      uuid(),
      recipient.id,
      title,
      body,
      t,
    );
  }
  await auditWithDb(D, actor(c), "collaborator.message", "collaborator", recipients.map((r) => r.id).join(","), {
    title,
    recipients: recipients.length,
  });
  return c.json({ ok: true, sent: recipients.length }, 201);
});

admin.delete("/collaborator-messages/:id", async (c) => {
  const id = c.req.param("id");
  const message = await D.first<{ id: string; title: string; collaborator_id: string }>(
    "SELECT id, title, collaborator_id FROM collaborator_messages WHERE id = ?",
    id,
  );
  if (!message) throw new HttpError(404, "Mensagem não encontrada.");
  await D.run("DELETE FROM collaborator_messages WHERE id = ?", id);
  await auditWithDb(D, actor(c), "collaborator.message.delete", "collaborator", message.collaborator_id, {
    title: message.title,
    messageId: id,
  });
  return c.json({ ok: true });
});

/* -------------------------------- promotions ------------------------------- */

admin.get("/promotions", async (c) => {
  return c.json({ promotions: await D.all<any>("SELECT * FROM promotions ORDER BY created_at DESC") });
});

admin.post("/promotions", async (c) => {
  const b = await bodyOf(c);
  const name = str(b.name, 80);
  if (!name) throw new HttpError(400, "Informe o nome da oferta.");
  const id = uuid();
  await D.run(
    `INSERT INTO promotions (id, name, description, banner_text, category_id, discount_percent, starts_at, ends_at, max_uses, audience, status, created_at, channel)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    name,
    str(b.description, 400),
    str(b.bannerText, 120),
    b.categoryId || null,
    int(b.discountPercent, 0),
    b.startsAt ? str(b.startsAt, 40) : null,
    b.endsAt ? str(b.endsAt, 40) : null,
    b.maxUses ? int(b.maxUses) : null,
    ["all", "subscribers", "non_subscribers", "essential", "premium"].includes(b.audience) ? b.audience : "all",
    b.status === "inactive" ? "inactive" : "active",
    now(),
    b.channel === "tiktok" ? "tiktok" : b.channel === "all" ? "all" : "instagram",
  );
  await auditWithDb(D, actor(c), "promotion.create", "promotion", id, { name });
  return c.json({ id }, 201);
});

admin.patch("/promotions/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  if (!(await D.first("SELECT id FROM promotions WHERE id = ?", id))) throw new HttpError(404, "Oferta não encontrada.");
  const fields: string[] = [];
  const values: any[] = [];
  const set = (col: string, val: any) => {
    fields.push(`${col} = ?`);
    values.push(val);
  };
  if (b.name !== undefined) set("name", str(b.name, 80));
  if (b.description !== undefined) set("description", str(b.description, 400));
  if (b.bannerText !== undefined) set("banner_text", str(b.bannerText, 120));
  if (b.categoryId !== undefined) set("category_id", b.categoryId || null);
  if (b.discountPercent !== undefined) set("discount_percent", int(b.discountPercent));
  if (b.startsAt !== undefined) set("starts_at", b.startsAt || null);
  if (b.endsAt !== undefined) set("ends_at", b.endsAt || null);
  if (b.maxUses !== undefined) set("max_uses", b.maxUses ? int(b.maxUses) : null);
  if (b.audience !== undefined) set("audience", b.audience);
  if (b.status !== undefined) set("status", b.status === "active" ? "active" : "inactive");
  if (b.channel !== undefined) set("channel", b.channel === "tiktok" ? "tiktok" : b.channel === "all" ? "all" : "instagram");
  if (fields.length) await D.run(`UPDATE promotions SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  await auditWithDb(D, actor(c), "promotion.update", "promotion", id, b);
  return c.json({ ok: true });
});

admin.delete("/promotions/:id", async (c) => {
  const id = c.req.param("id");
  await D.run("DELETE FROM promotions WHERE id = ?", id);
  await auditWithDb(D, actor(c), "promotion.delete", "promotion", id);
  return c.json({ ok: true });
});

/* ---------------------------------- popups -------------------------------- */

admin.get("/popups", async (c) => {
  return c.json({ popups: await D.all<any>("SELECT * FROM popups ORDER BY priority DESC, created_at DESC") });
});

admin.post("/popups", async (c) => {
  const b = await bodyOf(c);
  const title = str(b.title, 120);
  if (!title) throw new HttpError(400, "Informe o título do pop-up.");
  const id = uuid();
  await D.run(
    `INSERT INTO popups (id, type, title, description, image_url, cta_label, cta_url, audience, category_id, priority, starts_at, ends_at, frequency, status, created_at, channel)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    ["modal", "banner", "toast", "card", "new_package"].includes(b.type) ? b.type : "modal",
    title,
    str(b.description, 400),
    str(b.imageUrl, 500),
    str(b.ctaLabel, 40),
    str(b.ctaUrl, 300),
    ["all", "subscribers", "non_subscribers", "essential", "premium"].includes(b.audience) ? b.audience : "all",
    b.categoryId || null,
    int(b.priority, 0),
    b.startsAt ? str(b.startsAt, 40) : null,
    b.endsAt ? str(b.endsAt, 40) : null,
    ["once_per_session", "once_per_day", "once_per_week", "always"].includes(b.frequency) ? b.frequency : "once_per_day",
    b.status === "inactive" ? "inactive" : "active",
    now(),
    b.channel === "tiktok" ? "tiktok" : b.channel === "all" ? "all" : "instagram",
  );
  await auditWithDb(D, actor(c), "popup.create", "popup", id, { title });
  return c.json({ id }, 201);
});

admin.patch("/popups/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  if (!(await D.first("SELECT id FROM popups WHERE id = ?", id))) throw new HttpError(404, "Pop-up não encontrado.");
  const fields: string[] = [];
  const values: any[] = [];
  const set = (col: string, val: any) => {
    fields.push(`${col} = ?`);
    values.push(val);
  };
  for (const [field, col, max] of [
    ["title", "title", 120],
    ["description", "description", 400],
    ["imageUrl", "image_url", 500],
    ["ctaLabel", "cta_label", 40],
    ["ctaUrl", "cta_url", 300],
    ["audience", "audience", 30],
    ["frequency", "frequency", 30],
    ["type", "type", 20],
  ] as const) {
    if (b[field] !== undefined) set(col, str(b[field], max));
  }
  if (b.categoryId !== undefined) set("category_id", b.categoryId || null);
  if (b.priority !== undefined) set("priority", int(b.priority));
  if (b.startsAt !== undefined) set("starts_at", b.startsAt || null);
  if (b.endsAt !== undefined) set("ends_at", b.endsAt || null);
  if (b.status !== undefined) set("status", b.status === "active" ? "active" : "inactive");
  if (b.channel !== undefined) set("channel", b.channel === "tiktok" ? "tiktok" : b.channel === "all" ? "all" : "instagram");
  if (fields.length) await D.run(`UPDATE popups SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  await auditWithDb(D, actor(c), "popup.update", "popup", id, b);
  return c.json({ ok: true });
});

admin.delete("/popups/:id", async (c) => {
  const id = c.req.param("id");
  await D.run("DELETE FROM popups WHERE id = ?", id);
  await auditWithDb(D, actor(c), "popup.delete", "popup", id);
  return c.json({ ok: true });
});

/* ----------------------------------- users -------------------------------- */

admin.post("/users", async (c) => {
  const me = actor(c);
  if (me.role !== "superadmin") {
    throw new HttpError(403, "Apenas superadministradores podem criar contas administrativas.");
  }
  const b = await bodyOf(c);
  const name = str(b.name, 80);
  if (name.length < 3) throw new HttpError(400, "Informe o nome completo.");
  const email = assertEmail(b.email);
  const password = assertPassword(b.password);
  if (await D.first("SELECT id FROM profiles WHERE email = ?", email)) {
    throw new HttpError(409, "Já existe uma conta com este e-mail.");
  }
  const role = me.role === "superadmin" && b.role === "superadmin" ? "superadmin" : "admin";
  const id = uuid();
  const t = now();
  await D.run(
    `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, instagram_changes, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, 'active', 0, ?, ?)`,
    id,
    name,
    email,
    await hashPassword(password),
    role,
    t,
    t,
  );
  await audit(me, "admin.create", "profile", id, { name, email, role });
  return c.json({ id, role }, 201);
});

admin.get("/users", async (c) => {
  const search = `%${(c.req.query("q") ?? "").toLowerCase()}%`;
  const rows = await D.all<any>(
    `SELECT * FROM profiles
      WHERE LOWER(name) LIKE ? OR LOWER(email) LIKE ? OR LOWER(COALESCE(instagram,'')) LIKE ?
      ORDER BY created_at DESC LIMIT 200`,
    search,
    search,
    search,
  );
  const users = [];
  for (const u of rows) {
    const sub = await activeSubscription(u.id);
    users.push({
      ...publicUser(u),
      plan: sub ? sub.plan_name : null,
      orders: (await D.first<{ c: number }>("SELECT COUNT(*) AS c FROM orders WHERE user_id = ?", u.id))?.c ?? 0,
      totalSpent:
        (
          await D.first<{ c: number }>(
            "SELECT COALESCE(SUM(total_cents),0) AS c FROM orders WHERE user_id = ? AND status IN ('paid','processing','completed')",
            u.id,
          )
        )?.c ?? 0,
    });
  }
  return c.json({ users });
});

admin.get("/users/:id", async (c) => {
  const id = c.req.param("id");
  const user = await D.first<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!user) throw new HttpError(404, "Usuário não encontrado.");
  const [orders, subscriptions, coupons, logs] = await Promise.all([
    D.all<any>(
      "SELECT code, status, total_cents, created_at, instagram FROM orders WHERE user_id = ? ORDER BY created_at DESC",
      id,
    ),
    D.all<any>(
      `SELECT s.*, p.name AS plan_name FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
        WHERE s.user_id = ? ORDER BY s.created_at DESC`,
      id,
    ),
    D.all<any>(
      `SELECT c.code, r.discount_cents, r.created_at FROM coupon_redemptions r JOIN coupons c ON c.id = r.coupon_id
        WHERE r.user_id = ? ORDER BY r.created_at DESC`,
      id,
    ),
    D.all<any>("SELECT * FROM admin_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50", id),
  ]);
  return c.json({ user: publicUser(user), orders, subscriptions, coupons, logs });
});

admin.post("/users/:id/password-reset", async (c) => {
  const me = actor(c);
  const id = c.req.param("id");
  const target = await D.first<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Usuário não encontrado.");
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString();
  await D.run(
    "INSERT INTO password_resets (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    token,
    target.id,
    now(),
    expiresAt,
  );
  await audit(me, "user.password_reset", "profile", target.id, { expiresAt });
  return c.json({
    resetUrl: `/redefinir-senha?token=${token}`,
    expiresAt,
    message:
      "Entregue este link à pessoa por um canal seguro. Ele expira em 1 hora e só pode ser usado uma vez.",
  });
});

admin.patch("/users/:id", async (c) => {
  const me = actor(c);
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const target = await D.first<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Usuário não encontrado.");

  if (b.role !== undefined) {
    if (me.role !== "superadmin") throw new HttpError(403, "Apenas superadministradores alteram permissões.");
    if (target.role === "superadmin" && target.id !== me.id) {
      throw new HttpError(403, "Não é possível alterar um superadministrador.");
    }
    if (!["user", "admin"].includes(b.role)) throw new HttpError(400, "Permissão inválida.");
    if (target.role === "superadmin" && b.role !== "superadmin") {
      const remaining =
        (await D.first<{ c: number }>("SELECT COUNT(*) AS c FROM profiles WHERE role = 'superadmin' AND id != ?", target.id))
          ?.c ?? 0;
      if (remaining === 0) throw new HttpError(400, "É preciso manter ao menos um superadministrador.");
    }
    await D.run("UPDATE profiles SET role = ?, updated_at = ? WHERE id = ?", b.role, now(), id);
    await audit(me, "user.role", "profile", id, { role: b.role });
  }
  if (b.status !== undefined) {
    if (target.role === "superadmin") throw new HttpError(403, "Não é possível bloquear um superadministrador.");
    const status = b.status === "blocked" ? "blocked" : "active";
    await D.run("UPDATE profiles SET status = ?, updated_at = ? WHERE id = ?", status, now(), id);
    await audit(me, status === "blocked" ? "user.block" : "user.unblock", "profile", id);
  }
  if (b.notes !== undefined) await D.run("UPDATE profiles SET notes = ? WHERE id = ?", str(b.notes, 500), id);
  return c.json({ ok: true });
});

admin.delete("/users/:id/subscriptions", async (c) => {
  const me = actor(c);
  const id = c.req.param("id");
  const target = await D.first<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Usuário não encontrado.");
  await D.run("DELETE FROM subscription_payments WHERE user_id = ?", id);
  await D.run("DELETE FROM subscriptions WHERE user_id = ?", id);
  await audit(me, "user.subscription_history.delete", "profile", id, { email: target.email });
  return c.json({ ok: true });
});

admin.delete("/users/:id", async (c) => {
  const me = actor(c);
  if (me.role !== "superadmin") throw new HttpError(403, "Apenas superadministradores podem excluir contas.");
  const id = c.req.param("id");
  const target = await D.first<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Usuário não encontrado.");
  if (target.id === me.id) throw new HttpError(400, "Não é possível excluir a própria conta.");
  if (target.role === "superadmin") throw new HttpError(403, "Não é possível excluir um superadministrador.");

  // Sem transação: apaga as tabelas filhas antes do perfil, na ordem das chaves.
  const orderIds = (await D.all<{ id: string }>("SELECT id FROM orders WHERE user_id = ?", id)).map((r) => r.id);
  for (const oid of orderIds) await D.run("DELETE FROM order_items WHERE order_id = ?", oid);
  for (const sql of [
    "DELETE FROM event_ticket_grants WHERE user_id = ?",
    "DELETE FROM sessions WHERE user_id = ?",
    "DELETE FROM password_resets WHERE user_id = ?",
    "DELETE FROM user_totp WHERE user_id = ?",
    "DELETE FROM subscription_payments WHERE user_id = ?",
    "DELETE FROM subscriptions WHERE user_id = ?",
    "DELETE FROM coupon_redemptions WHERE user_id = ?",
    "DELETE FROM coupon_grants WHERE user_id = ?",
    "DELETE FROM login_tickets WHERE user_id = ?",
    "DELETE FROM gamification_events WHERE user_id = ?",
    "DELETE FROM gamification_achievements WHERE user_id = ?",
    "DELETE FROM gamification_challenge_completions WHERE user_id = ?",
    "DELETE FROM gamification_preferences WHERE user_id = ?",
    "DELETE FROM collaborator_commissions WHERE user_id = ?",
    "DELETE FROM admin_logs WHERE user_id = ?",
    "DELETE FROM orders WHERE user_id = ?",
  ]) {
    await D.run(sql, id);
  }
  await D.run("DELETE FROM profiles WHERE id = ?", id);
  await audit(me, "user.delete", "profile", id, { email: target.email, role: target.role });
  return c.json({ ok: true });
});

/* ---------------------------------- orders -------------------------------- */

admin.get("/orders", async (c) => {
  const status = c.req.query("status");
  const search = `%${(c.req.query("q") ?? "").toLowerCase()}%`;
  const rows = await D.all<any>(
    `SELECT o.*, (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS items
       FROM orders o
      WHERE (? = '' OR o.status = ?)
        AND (LOWER(o.code) LIKE ? OR LOWER(o.customer_name) LIKE ? OR LOWER(o.customer_email) LIKE ? OR LOWER(o.instagram) LIKE ?)
      ORDER BY o.created_at DESC LIMIT 200`,
    status ?? "",
    status ?? "",
    search,
    search,
    search,
    search,
  );
  return c.json({
    orders: rows.map((o) => ({
      id: o.id,
      code: o.code,
      status: o.status,
      statusLabel: ORDER_STATUS_LABELS[o.status as keyof typeof ORDER_STATUS_LABELS] ?? o.status,
      customerName: o.customer_name,
      customerEmail: o.customer_email,
      instagram: o.instagram,
      total: toBRL(o.total_cents),
      totalCents: o.total_cents,
      planName: o.plan_name,
      couponCode: o.coupon_code,
      items: o.items,
      createdAt: o.created_at,
    })),
    statuses: ORDER_STATUSES.map((s) => ({ value: s, label: ORDER_STATUS_LABELS[s] })),
  });
});

admin.get("/orders/:code", async (c) => {
  const code = c.req.param("code").toUpperCase();
  const order = await D.first<any>("SELECT * FROM orders WHERE code = ?", code);
  if (!order) throw new HttpError(404, "Pedido não encontrado.");
  const items = await D.all<any>("SELECT * FROM order_items WHERE order_id = ?", order.id);
  return c.json({
    order: {
      id: order.id,
      code: order.code,
      status: order.status,
      statusLabel: ORDER_STATUS_LABELS[order.status as keyof typeof ORDER_STATUS_LABELS] ?? order.status,
      customerName: order.customer_name,
      customerEmail: order.customer_email,
      instagram: order.instagram,
      subtotal: toBRL(order.subtotal_cents),
      planDiscount: toBRL(order.plan_discount_cents),
      couponDiscount: toBRL(order.coupon_discount_cents),
      offerDiscount: toBRL(Number(order.offer_discount_cents ?? 0)),
      offerDiscountCents: Number(order.offer_discount_cents ?? 0),
      offerPercent: order.offer_percent ?? null,
      offerName: order.offer_name ?? null,
      channel: order.channel ?? "instagram",
      planName: order.plan_name,
      planDiscountPercent: order.subscription_discount_percent,
      couponCode: order.coupon_code,
      total: toBRL(order.total_cents),
      paymentStatus: order.payment_status ?? null,
      paymentId: order.payment_id ?? null,
      paymentMethod: order.payment_method ?? null,
      paidAt: order.paid_at ?? null,
      notes: order.notes,
      whatsappMessage: order.whatsapp_message,
      createdAt: order.created_at,
      userId: order.user_id,
    },
    items: items.map((i) => ({
      ...i,
      unitOriginal: toBRL(i.unit_original_cents),
      unitFinal: toBRL(i.unit_final_cents),
      lineTotal: toBRL(i.line_total_cents),
    })),
  });
});

admin.patch("/orders/:code", async (c) => {
  const b = await bodyOf(c);
  const code = c.req.param("code").toUpperCase();
  const order = await D.first<any>("SELECT * FROM orders WHERE code = ?", code);
  if (!order) throw new HttpError(404, "Pedido não encontrado.");
  if (b.status !== undefined) {
    if (!ORDER_STATUSES.includes(b.status)) throw new HttpError(400, "Status inválido.");
    await D.run("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?", b.status, now(), order.id);
    await auditWithDb(D, actor(c), "order.status", "order", order.id, { from: order.status, to: b.status });
    if (isEventConfirmedStatus(b.status)) {
      await grantEventTicketsForOrderWithDb(D, {
        id: order.id,
        user_id: order.user_id,
        total_cents: order.total_cents,
      });
      await grantSorteCreditsForOrderWithDb(D, { id: order.id, user_id: order.user_id });
    }
    if (b.status === "refunded" || b.status === "cancelled") {
      await revokeEventTicketsForOrderWithDb(D, order.id);
      await revokeSorteCreditsForOrderWithDb(D, { id: order.id, user_id: order.user_id });
    }
    if (order.user_id) {
      const label = ORDER_STATUS_LABELS[b.status as keyof typeof ORDER_STATUS_LABELS] ?? b.status;
      await createNotificationWithDb(D, {
        userId: order.user_id,
        type: "order",
        title: `Pedido ${order.code}: ${label}`,
        body: `O status do seu pedido foi atualizado para ${label}.`,
        link: `/pedido/${order.code}`,
        channel: order.channel ?? "instagram",
      }).catch(() => {});
      await bumpSiteVersion(D).catch(() => {});
    }
    if (order.status !== b.status && order.customer_email) {
      // Avisa o cliente por e-mail com o link público para acompanhar o pedido.
      const label = ORDER_STATUS_LABELS[b.status as keyof typeof ORDER_STATUS_LABELS] ?? b.status;
      const link = `${publicOrigin(c.env as any)}/pedido/${order.code}`;
      const mail = orderStatusEmail(order.customer_name, order.code, label, link);
      const result = await sendEmail(c.env as any, { to: order.customer_email, ...mail }).catch((err: any) => ({
        ok: false,
        error: String(err?.message ?? err),
      }));
      if (!result.ok && !(result as any).skipped) {
        console.error("[admin.order.status] falha no envio do e-mail", (result as any).status, result.error);
      }
      await auditWithDb(D, actor(c), "order.status_email", "order", order.id, {
        to: order.customer_email,
        status: result.ok ? "sent" : (result as any).skipped ? "skipped" : "failed",
      });
    }
  }
  if (b.notes !== undefined) {
    const notes = str(b.notes, 2000);
    await D.run("UPDATE orders SET notes = ?, updated_at = ? WHERE id = ?", notes, now(), order.id);
    await auditWithDb(D, actor(c), "order.notes", "order", order.id, { notes });
  }
  return c.json({ ok: true });
});

admin.delete("/orders/:code", async (c) => {
  const code = c.req.param("code").toUpperCase();
  const order = await D.first<any>("SELECT * FROM orders WHERE code = ?", code);
  if (!order) throw new HttpError(404, "Pedido não encontrado.");
  await D.run("DELETE FROM coupon_redemptions WHERE order_id = ?", order.id);
  await D.run("DELETE FROM event_ticket_grants WHERE order_id = ?", order.id);
  await D.run("DELETE FROM sorte_credits WHERE order_id = ?", order.id);
  await D.run("DELETE FROM orders WHERE id = ?", order.id);
  await auditWithDb(D, actor(c), "order.delete", "order", order.id, {
    code: order.code,
    status: order.status,
    totalCents: order.total_cents,
    customerEmail: order.customer_email,
  });
  return c.json({ ok: true });
});

/* ------------------------------ subscriptions ----------------------------- */

admin.get("/subscriptions", async (c) => {
  const rows = await D.all<any>(
    `SELECT s.*, p.name AS plan_name, p.benefits AS plan_benefits,
            p.discount_percent AS plan_discount_percent, p.insurance_percent AS plan_insurance_percent,
            u.name AS user_name, u.email
       FROM subscriptions s
       JOIN subscription_plans p ON p.id = s.plan_id
       JOIN profiles u ON u.id = s.user_id
      ORDER BY s.created_at DESC LIMIT 200`,
  );
  const parseBenefits = (raw: string | null): string[] => {
    try {
      const parsed = JSON.parse(raw || "[]");
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  };
  const subscriptions = [];
  for (const s of rows) {
    const payments = await D.all<any>(
      "SELECT * FROM subscription_payments WHERE subscription_id = ? ORDER BY created_at",
      s.id,
    );
    subscriptions.push({
      id: s.id,
      userId: s.user_id,
      userName: s.user_name,
      email: s.email,
      planName: s.plan_name,
      benefits: parseBenefits(s.plan_benefits),
      discountPercent: s.plan_discount_percent ?? 0,
      insurancePercent: s.plan_insurance_percent ?? 15,
      status: s.status,
      changeType: s.change_type,
      price: toBRL(s.price_cents),
      periodStart: s.current_period_start,
      periodEnd: s.current_period_end,
      cancelledAt: s.cancelled_at,
      createdAt: s.created_at,
      channelPreference: s.channel_preference ?? null,
      channelPreferenceStatus: s.channel_preference_status ?? null,
      channelPreferencePrev: s.channel_preference_prev ?? null,
      preferencePrompt: s.preference_prompt ?? null,
      preferenceUpdatedAt: s.preference_updated_at ?? null,
      personal: s.personal_network
        ? {
            network: s.personal_network,
            mode: s.personal_mode ?? null,
            packageId: s.personal_package_id ?? null,
            addons: (() => {
              try {
                const parsed = JSON.parse(s.personal_addons || "[]");
                return Array.isArray(parsed) ? parsed.map(String) : [];
              } catch {
                return [];
              }
            })(),
            description: s.personal_description ?? "",
          }
        : null,
      payments: payments.map((p) => ({
        id: p.id,
        amount: toBRL(p.amount_cents),
        kind: p.kind,
        status: p.status,
        dueAt: p.due_at,
        paidAt: p.paid_at,
      })),
    });
  }
  return c.json({ subscriptions });
});

admin.post("/subscriptions/:id/confirm", async (c) => {
  const id = c.req.param("id");
  const sub = await D.first<any>("SELECT * FROM subscriptions WHERE id = ?", id);
  if (!sub) throw new HttpError(404, "Assinatura não encontrada.");
  if (sub.status === "active") throw new HttpError(400, "Assinatura já está ativa.");
  const t = now();
  const end = new Date(Date.now() + 30 * 86400_000).toISOString();

  const previous = await D.first<any>(
    "SELECT * FROM subscriptions WHERE user_id = ? AND status = 'active' AND id != ?",
    sub.user_id,
    id,
  );
  if (previous) {
    await D.run("UPDATE subscriptions SET status = 'cancelled', cancelled_at = ? WHERE id = ?", t, previous.id);
  }
  await D.run(
    "UPDATE subscriptions SET status = 'active', started_at = ?, current_period_start = ?, current_period_end = ?, next_renewal_at = ?, cancelled_at = NULL WHERE id = ?",
    t,
    t,
    end,
    end,
    id,
  );
  await D.run(
    "UPDATE subscription_payments SET status = 'confirmed', paid_at = ? WHERE subscription_id = ? AND status = 'pending' AND kind IN ('subscription','upgrade_upfront')",
    t,
    id,
  );
  // Pop-up de rede: novo assinante escolhe; quem renovou mantém ou troca a
  // opção anterior. A escolha aparece na descrição da assinatura no admin.
  const prevRef =
    previous ??
    (sub.previous_subscription_id
      ? await D.first<any>("SELECT * FROM subscriptions WHERE id = ?", sub.previous_subscription_id)
      : null);
  let preferencePrompt: string | null = "initial";
  let preferenceChoice: string | null = prevRef?.channel_preference ?? null;
  if (sub.personal_network) {
    // Plano Pessoal já escolhe a rede no próprio fluxo; não repete o pop-up.
    preferencePrompt = null;
    preferenceChoice = sub.personal_network;
    await D.run(
      "UPDATE subscriptions SET channel_preference = ?, channel_preference_prev = NULL, channel_preference_status = ?, preference_prompt = NULL, preference_updated_at = COALESCE(preference_updated_at, ?) WHERE id = ?",
      sub.personal_network,
      previous ? "kept" : "chosen",
      t,
      id,
    );
  } else if (prevRef?.channel_preference) {
    preferencePrompt = "renewal";
    preferenceChoice = prevRef.channel_preference;
    await D.run(
      "UPDATE subscriptions SET channel_preference = ?, channel_preference_prev = ?, channel_preference_status = ?, preference_prompt = 'renewal', preference_updated_at = NULL WHERE id = ?",
      prevRef.channel_preference,
      prevRef.channel_preference,
      prevRef.channel_preference_status ?? "chosen",
      id,
    );
  } else {
    await D.run(
      "UPDATE subscriptions SET channel_preference = NULL, channel_preference_prev = NULL, channel_preference_status = NULL, preference_prompt = 'initial', preference_updated_at = NULL WHERE id = ?",
      id,
    );
  }
  await auditWithDb(D, actor(c), "subscription.confirm", "subscription", id, {
    plan: sub.plan_id,
    previous: previous?.id ?? null,
    preference: preferenceChoice,
    prompt: preferencePrompt,
  });
  return c.json({ ok: true });
});

admin.post("/subscriptions/:id/cancel", async (c) => {
  const id = c.req.param("id");
  const sub = await D.first<any>("SELECT * FROM subscriptions WHERE id = ?", id);
  if (!sub) throw new HttpError(404, "Assinatura não encontrada.");
  await D.run("UPDATE subscriptions SET status = 'cancelled', cancelled_at = ? WHERE id = ?", now(), id);
  await D.run(
    "UPDATE subscription_payments SET status = 'cancelled' WHERE subscription_id = ? AND status = 'pending'",
    id,
  );
  await auditWithDb(D, actor(c), "subscription.cancel", "subscription", id);
  return c.json({ ok: true });
});

admin.delete("/subscriptions/:id", async (c) => {
  const me = actor(c);
  const id = c.req.param("id");
  const sub = await D.first<any>("SELECT * FROM subscriptions WHERE id = ?", id);
  if (!sub) throw new HttpError(404, "Assinatura não encontrada.");
  await D.run("DELETE FROM subscription_payments WHERE subscription_id = ?", id);
  await D.run("DELETE FROM subscriptions WHERE id = ?", id);
  await audit(me, "subscription.delete", "subscription", id, { userId: sub.user_id, planId: sub.plan_id });
  return c.json({ ok: true });
});

admin.patch("/payments/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  if (!(await D.first("SELECT id FROM subscription_payments WHERE id = ?", id))) {
    throw new HttpError(404, "Pagamento não encontrado.");
  }
  const status = ["pending", "confirmed", "failed", "refunded", "cancelled"].includes(b.status) ? b.status : "pending";
  await D.run(
    "UPDATE subscription_payments SET status = ?, paid_at = ? WHERE id = ?",
    status,
    status === "confirmed" ? now() : null,
    id,
  );
  await auditWithDb(D, actor(c), "payment.status", "subscription_payment", id, { status });
  return c.json({ ok: true });
});

/* ------------------------------- agente (IA) ------------------------------ */

admin.get("/agent", async (c) => {
  const config = await getAgentConfig(D);
  return c.json({
    config: publicAgentConfig(config),
    personalities: AGENT_PERSONALITIES,
    messages: await listAgentMessages(D),
  });
});

admin.put("/agent/config", async (c) => {
  const b = await bodyOf(c);
  const config = await saveAgentConfig(D, b);
  await auditWithDb(D, actor(c), "agent.config.update", "agent_config", "default", {
    keyChanged: typeof b.apiKey === "string" && !!b.apiKey.trim(),
    keyCleared: b.clearKey === true,
    model: config.model,
    fallbackModel: config.fallbackModel,
    personality: config.personality,
  });
  return c.json({ config: publicAgentConfig(config), personalities: AGENT_PERSONALITIES });
});

admin.post("/agent/test", async (c) => {
  const b = await bodyOf(c);
  const current = await getAgentConfig(D);
  const key = typeof b.apiKey === "string" && b.apiKey.trim() ? b.apiKey.trim() : current.apiKey;
  if (!key) throw new HttpError(400, "Informe a chave da OpenRouter para testar.");
  return c.json(await testOpenRouterKey(key));
});

admin.get("/agent/models", async (c) => {
  return c.json({ models: await fetchOpenRouterModels() });
});

admin.post("/agent/test-model", async (c) => {
  return c.json(await testAgentModel(D));
});

admin.post("/agent/chat", async (c) => {
  const b = await bodyOf(c);
  const cookie = c.req.header("cookie") ?? "";
  const env = c.env as any;
  // A Allay executa as ações administrativas chamando as rotas reais do painel
  // com a sessão do operador logado (mantém validações, notificações e auditoria).
  const invoke: AdminInvoke = async (method, path, body) => {
    const headers: Record<string, string> = {};
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await admin.request(
      path,
      { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined },
      env,
    );
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { ok: res.ok, status: res.status, data };
  };
  return c.json(await runAgentChat(D, b.message, { invoke }));
});

admin.delete("/agent/messages", async (c) => {
  await clearAgentMessages(D);
  await auditWithDb(D, actor(c), "agent.messages.clear", "agent_messages", "all");
  return c.json({ ok: true });
});

/* --------------------------------- settings ------------------------------- */

admin.get("/settings", async (c) => {
  return c.json({ settings: await getSettings(), rules: await pricingRules() });
});

admin.put("/settings", async (c) => {
  const b = await bodyOf(c);
  const allowed = new Set([
    "platform_name",
    "appearance",
    "home_channel",
    "logo_url",
    "favicon_url",
    "color_primary",
    "color_accent",
    "color_highlight",
    "whatsapp_number",
    "support_email",
    "instagram_url",
    "tiktok_url",
    "hero_eyebrow",
    "hero_title",
    "hero_subtitle",
    "hero_primary_label",
    "hero_secondary_label",
    "hero_badge",
    "hero_image_url",
    "notice_bar",
    "seo_title",
    "seo_description",
    "terms_text",
    "privacy_text",
    "rules_title",
    "rules_text",
    "checkout_notice",
    "show_reset_link",
    "pix_enabled",
    "mercadopago_access_token",
    "mercadopago_webhook_secret",
  ]);
  const patch: Record<string, string> = {};
  for (const [key, value] of Object.entries(b)) {
    if (!allowed.has(key)) continue;
    patch[key] = typeof value === "string" ? value.slice(0, 8000) : String(value);
  }
  if (b.faq && Array.isArray(b.faq)) {
    patch.faq_json = JSON.stringify(
      b.faq.filter((i: any) => i && str(i.q) && str(i.a)).map((i: any) => ({ q: str(i.q, 300), a: str(i.a, 2000) })),
    );
  }
  if (patch.whatsapp_number) {
    const digits = patch.whatsapp_number.replace(/\D/g, "");
    if (digits.length < 10) throw new HttpError(400, "WhatsApp inválido. Use DDD + número (ex.: 5511999998888).");
    patch.whatsapp_number = digits;
  }
  await saveSettings(patch);
  await auditWithDb(D, actor(c), "settings.update", "platform_settings", "global", Object.keys(patch));
  return c.json({ settings: await getSettings() });
});

/* ------------------------- ofertas automáticas ---------------------------- */

function isoOrNull(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = String(value).trim().slice(0, 40);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const ms = Date.parse(`${raw}T00:00:00-03:00`);
    if (!Number.isFinite(ms)) throw new HttpError(400, "Data inválida.");
    return new Date(ms).toISOString();
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new HttpError(400, "Data inválida.");
  return new Date(ms).toISOString();
}

function offerFieldsFromBody(b: any) {
  const out: Record<string, any> = {};
  if (b.name !== undefined) {
    const name = str(b.name, 80);
    if (!name) throw new HttpError(400, "Informe o nome da oferta.");
    out.name = name;
  }
  if (b.description !== undefined) out.description = str(b.description, 400) || null;
  if (b.percent !== undefined) {
    const percent = int(b.percent, -1);
    if (percent < 1 || percent > 90) throw new HttpError(400, "O percentual deve ficar entre 1 e 90.");
    out.percent = percent;
  }
  if (b.channel !== undefined) out.channel = b.channel === "instagram" ? "instagram" : "tiktok";
  if (b.active !== undefined) out.active = bool(b.active);
  if (b.startsAt !== undefined) out.starts_at = isoOrNull(b.startsAt);
  if (b.endsAt !== undefined) out.ends_at = isoOrNull(b.endsAt);
  if (b.weekdays !== undefined) {
    const days = Array.isArray(b.weekdays)
      ? b.weekdays.map((d: any) => Number(d)).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6)
      : [];
    out.weekdays = days.length ? JSON.stringify(Array.from(new Set(days)).sort()) : null;
  }
  return out;
}

function mapOffer(row: any) {
  return { ...row, weekdays: parseOfferWeekdays(row.weekdays), active: !!row.active };
}

admin.get("/offers", async (c) => {
  const rows = await D.all<any>("SELECT * FROM channel_offers ORDER BY channel, created_at");
  return c.json({ offers: rows.map(mapOffer) });
});

admin.post("/offers", async (c) => {
  const b = await bodyOf(c);
  const name = str(b.name, 80);
  if (!name) throw new HttpError(400, "Informe o nome da oferta.");
  const percent = int(b.percent, 15);
  if (percent < 1 || percent > 90) throw new HttpError(400, "O percentual deve ficar entre 1 e 90.");
  const fields = offerFieldsFromBody({ ...b, name, percent });
  const id = uuid();
  const t = now();
  await D.run(
    `INSERT INTO channel_offers (id, channel, name, description, percent, starts_at, ends_at, weekdays, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    fields.channel ?? "tiktok",
    fields.name,
    fields.description ?? null,
    fields.percent,
    fields.starts_at ?? null,
    fields.ends_at ?? null,
    fields.weekdays ?? null,
    fields.active ?? 1,
    t,
    t,
  );
  await auditWithDb(D, actor(c), "offer.create", "channel_offer", id, { name, percent });
  if (fields.active !== 0) {
    await broadcastNotificationWithDb(D, {
      type: "offer",
      title: `Nova oferta: ${name}`,
      body: fields.description ?? `${percent}% de desconto em todo o canal ${fields.channel ?? "tiktok"}.`,
      link: "/catalogo",
      channel: fields.channel ?? "tiktok",
    }).catch(() => {});
  }
  await bumpSiteVersion(D).catch(() => {});
  const row = await D.first<any>("SELECT * FROM channel_offers WHERE id = ?", id);
  return c.json({ id, offer: row ? mapOffer(row) : null }, 201);
});

admin.patch("/offers/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const current = await D.first<any>("SELECT * FROM channel_offers WHERE id = ?", id);
  if (!current) throw new HttpError(404, "Oferta não encontrada.");
  const fields = offerFieldsFromBody(b);
  const startsAt = fields.starts_at !== undefined ? fields.starts_at : current.starts_at;
  const endsAt = fields.ends_at !== undefined ? fields.ends_at : current.ends_at;
  if (startsAt && endsAt && endsAt <= startsAt) {
    throw new HttpError(400, "A data de fim precisa ser depois da data de início.");
  }
  const keys = Object.keys(fields);
  if (keys.length) {
    await D.run(
      `UPDATE channel_offers SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
      ...keys.map((k) => fields[k]),
      now(),
      id,
    );
  }
  await auditWithDb(D, actor(c), "offer.update", "channel_offer", id, fields);
  if (fields.active === 1 && !current.active) {
    const row2 = await D.first<any>("SELECT * FROM channel_offers WHERE id = ?", id);
    await broadcastNotificationWithDb(D, {
      type: "offer",
      title: `Nova oferta: ${row2?.name ?? current.name}`,
      body: row2?.description ?? `${row2?.percent ?? current.percent}% de desconto disponível.`,
      link: "/catalogo",
      channel: row2?.channel ?? current.channel,
    }).catch(() => {});
  }
  await bumpSiteVersion(D).catch(() => {});
  const row = await D.first<any>("SELECT * FROM channel_offers WHERE id = ?", id);
  return c.json({ ok: true, offer: row ? mapOffer(row) : null });
});

admin.delete("/offers/:id", async (c) => {
  const id = c.req.param("id");
  await D.run("DELETE FROM channel_offers WHERE id = ?", id);
  await auditWithDb(D, actor(c), "offer.delete", "channel_offer", id);
  return c.json({ ok: true });
});

/* ----------------------------- notificações ------------------------------ */

admin.post("/notifications/broadcast", async (c) => {
  const b = await bodyOf(c);
  const title = str(b.title, 160);
  if (!title) throw new HttpError(400, "Informe o título da notificação.");
  const body = b.body ? str(b.body, 1000) : null;
  const type = str(b.type || "news", 40) || "news";
  const channel = b.channel ? String(b.channel) : null;
  const link = b.link ? str(b.link, 300) : null;
  const userIds = Array.isArray(b.userIds) ? b.userIds.map((x: any) => String(x)) : null;
  const result = await broadcastNotificationWithDb(D, {
    type,
    title,
    body,
    link,
    channel,
    userIds,
  });
  await auditWithDb(D, actor(c), "notification.broadcast", "notification", null, { title, type, count: result.count });
  return c.json({ ok: true, count: result.count });
});

/* ---------------------------- checkout parado ----------------------------- */

admin.get("/checkout-abandonments", async (c) => {
  return c.json({ items: await listAbandonedCheckoutsWithDb(D) });
});

admin.post("/checkout-abandonments/:userId/remind", async (c) => {
  const userId = c.req.param("userId");
  const result = await remindCheckoutWithDb(D, c.env as any, userId);
  await auditWithDb(D, actor(c), "checkout.remind", "checkout", userId, {
    ok: result.ok,
    skipped: !!result.skipped,
  });
  return c.json(result);
});

admin.post("/checkout-abandonments/:userId/dismiss", async (c) => {
  const userId = c.req.param("userId");
  await dismissCheckoutWithDb(D, userId);
  await auditWithDb(D, actor(c), "checkout.dismiss", "checkout", userId);
  return c.json({ ok: true });
});

/* -------------------------------- medição --------------------------------- */

admin.get("/analytics", async (c) => {
  return c.json(await analyticsSummaryWithDb(D, c.req.query("days")));
});

/* -------------------------------- backup ---------------------------------- */

admin.get("/backup", async (c) => {
  return c.json(await backupOverviewWithDb(D));
});

admin.post("/backup", async (c) => {
  const result = await runBackupWithDb(D, "manual");
  await auditWithDb(D, actor(c), "backup.run", "backup", result.id ?? "falhou", {
    ok: result.ok,
    rowCount: result.rowCount,
    error: result.error,
  });
  if (!result.ok) throw new HttpError(500, `Falha no backup: ${result.error}`);
  return c.json(result, 201);
});

admin.get("/backup/:id/download", async (c) => {
  const row = await backupContentWithDb(D, c.req.param("id"));
  if (!row) throw new HttpError(404, "Backup não encontrado.");
  await auditWithDb(D, actor(c), "backup.download", "backup", row.id);
  const stamp = String(row.created_at ?? now()).slice(0, 19).replace(/[:T]/g, "-");
  return new Response(row.tables_json, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="postsallay-backup-${stamp}.json"`,
    },
  });
});

admin.get("/logs", async (c) => {
  return c.json({ logs: await D.all<any>("SELECT * FROM admin_logs ORDER BY created_at DESC LIMIT 200") });
});

/* ------------------------------ two-factor auth ---------------------------- */

/* ---------------------------------- sorte --------------------------------- */

const SORTE_WINNING_KINDS = "('seguidores','curtidas','visualizacoes','secreto')";

admin.get("/sorte", async (c) => {
  const rows = await D.all<any>(
    `SELECT s.id, s.prize_key, s.prize_kind, s.prize_label, s.fulfillment_status, s.fulfilled_at,
            s.admin_note, s.created_at, p.name AS user_name, p.email AS user_email,
            p.instagram AS user_instagram
       FROM sorte_spins s JOIN profiles p ON p.id = s.user_id
      WHERE s.prize_kind IN ${SORTE_WINNING_KINDS}
      ORDER BY s.created_at DESC LIMIT 300`,
  );
  const summary = await D.first<any>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN fulfillment_status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
            COALESCE(SUM(CASE WHEN fulfillment_status = 'delivered' THEN 1 ELSE 0 END), 0) AS delivered,
            COALESCE(SUM(CASE WHEN prize_kind = 'secreto' THEN 1 ELSE 0 END), 0) AS secret
       FROM sorte_spins WHERE prize_kind IN ${SORTE_WINNING_KINDS}`,
  );
  const resultsRow = await D.first<any>(
    `SELECT COUNT(*) AS total,
            COUNT(DISTINCT user_id) AS players,
            COALESCE(SUM(CASE WHEN prize_kind IN ('seguidores','curtidas','visualizacoes','secreto') THEN 1 ELSE 0 END), 0) AS winning,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS today,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS week
       FROM sorte_spins`,
    now().slice(0, 10),
    new Date(Date.now() - 7 * 86400_000).toISOString(),
  );
  const byKindRows = await D.all<any>(
    `SELECT prize_kind, COUNT(*) AS c FROM sorte_spins GROUP BY prize_kind ORDER BY c DESC`,
  );
  const secretRows = await D.all<any>("SELECT * FROM sorte_secret_prizes ORDER BY slot");
  const slices = await listSorteSlicesWithDb(D);
  const totalWeight = sorteWeightTotal(slices);
  const settings = await getSettings();
  const creditConfig = sorteCreditConfig(settings);
  const subOfferConfig = sorteSubOfferConfig(settings);
  const recentRows = await D.all<any>(
    `SELECT s.id, s.prize_key, s.prize_kind, s.prize_label, s.fulfillment_status, s.created_at,
            p.name AS user_name, p.email AS user_email
       FROM sorte_spins s JOIN profiles p ON p.id = s.user_id
      ORDER BY s.created_at DESC LIMIT 100`,
  );
  return c.json({
    summary: {
      total: Number(summary?.total ?? 0),
      pending: Number(summary?.pending ?? 0),
      delivered: Number(summary?.delivered ?? 0),
      secret: Number(summary?.secret ?? 0),
    },
    results: {
      totalSpins: Number(resultsRow?.total ?? 0),
      players: Number(resultsRow?.players ?? 0),
      winning: Number(resultsRow?.winning ?? 0),
      today: Number(resultsRow?.today ?? 0),
      week: Number(resultsRow?.week ?? 0),
      winRate:
        Number(resultsRow?.total ?? 0) > 0
          ? Math.round((Number(resultsRow?.winning ?? 0) / Number(resultsRow?.total ?? 1)) * 100)
          : 0,
      byKind: byKindRows.map((r) => ({ kind: String(r.prize_kind), count: Number(r.c) })),
    },
    game: {
      slices: slices.map((slice, position) => {
        const chance = sorteChance(slice.weight, totalWeight);
        return {
          id: slice.id,
          position,
          kind: slice.kind,
          kindLabel: SORTE_KIND_LABELS[slice.kind],
          label: slice.label,
          short: slice.short,
          amount: slice.amount,
          weight: slice.weight,
          chance,
          chanceLabel: formatSorteChance(chance),
        };
      }),
      totalWeight,
      odds: sorteOddsFromSlices(slices),
      kinds: SORTE_PRIZE_KINDS.map((value) => ({ value, label: SORTE_KIND_LABELS[value] })),
      credits: {
        creditCents: creditConfig.creditCents,
        creditPrice: toBRL(creditConfig.creditCents),
        packs: creditConfig.packs,
      },
      subOffer: {
        enabled: subOfferConfig.enabled,
        percent: subOfferConfig.percent,
        credits: subOfferConfig.credits,
      },
    },
    recentSpins: recentRows.map((row) => ({
      id: row.id,
      prizeKey: row.prize_key,
      kind: row.prize_kind,
      label: row.prize_label,
      status: row.fulfillment_status ?? "pending",
      createdAt: row.created_at,
      userName: row.user_name,
      userEmail: row.user_email,
    })),
    statuses: Object.entries(SORTE_FULFILLMENT_LABELS).map(([value, label]) => ({ value, label })),
    secretPrizes: [1, 2, 3].map((slot) => {
      const row = secretRows.find((item) => Number(item.slot) === slot);
      return {
        slot,
        label: row?.label ?? "",
        description: row?.description ?? "",
        updatedAt: row?.updated_at ?? null,
      };
    }),
    spins: rows.map((row) => ({
      id: row.id,
      prizeKey: row.prize_key,
      kind: row.prize_kind,
      label: row.prize_label,
      status: row.fulfillment_status ?? "pending",
      statusLabel:
        SORTE_FULFILLMENT_LABELS[row.fulfillment_status as keyof typeof SORTE_FULFILLMENT_LABELS] ?? "A entregar",
      note: row.admin_note ?? null,
      createdAt: row.created_at,
      fulfilledAt: row.fulfilled_at ?? null,
      userName: row.user_name,
      userEmail: row.user_email,
      userInstagram: row.user_instagram ?? null,
    })),
  });
});

admin.patch("/sorte/spins/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const spin = await D.first<any>("SELECT * FROM sorte_spins WHERE id = ?", id);
  if (!spin) throw new HttpError(404, "Giro não encontrado.");
  if (!isSorteFulfillmentStatus(b.status)) throw new HttpError(400, "Status inválido.");
  const note = b.note !== undefined ? str(b.note, 500) : spin.admin_note;
  const fulfilledAt = b.status === "delivered" ? spin.fulfilled_at ?? now() : null;
  await D.run(
    "UPDATE sorte_spins SET fulfillment_status = ?, fulfilled_at = ?, admin_note = ? WHERE id = ?",
    b.status,
    fulfilledAt,
    note ?? null,
    id,
  );
  await auditWithDb(D, actor(c), "sorte.spin.status", "sorte_spin", id, {
    from: spin.fulfillment_status,
    to: b.status,
  });
  return c.json({ ok: true });
});

admin.put("/sorte/secret-prizes", async (c) => {
  const b = await bodyOf(c);
  const slots = Array.isArray(b.slots) ? b.slots : [];
  for (const slot of [1, 2, 3]) {
    const item = slots.find((entry: any) => Number(entry?.slot) === slot);
    if (!item) continue;
    const label = str(item.label, 120);
    if (!label) throw new HttpError(400, "Informe o nome do prêmio secreto.");
    const description = item.description !== undefined ? str(item.description, 500) : null;
    await D.run(
      `INSERT INTO sorte_secret_prizes (slot, label, description, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(slot) DO UPDATE SET label = excluded.label, description = excluded.description, updated_at = excluded.updated_at`,
      slot,
      label,
      description ?? null,
      now(),
    );
  }
  await auditWithDb(D, actor(c), "sorte.secret.update", "sorte_secret_prize", null, { slots: slots.length });
  return c.json({ ok: true });
});

admin.put("/sorte/wheel", async (c) => {
  const b = await bodyOf(c);
  const raw = Array.isArray(b.slices) ? b.slices : null;
  if (!raw) throw new HttpError(400, "Envie a lista de fatias da roleta.");
  if (raw.length < 1) throw new HttpError(400, "A roleta precisa de pelo menos 1 fatia.");
  if (raw.length > 200) throw new HttpError(400, "A roleta aceita no máximo 200 fatias.");
  const usedIds = new Set<string>();
  const slices = raw.map((item: any, index: number) => {
    const n = index + 1;
    const kind = String(item?.kind ?? "");
    if (!isSortePrizeKind(kind)) throw new HttpError(400, `Tipo de prêmio inválido na fatia ${n}.`);
    const label = str(item?.label, 80);
    if (!label) throw new HttpError(400, `Informe o nome do prêmio na fatia ${n}.`);
    const short = str(item?.short, 24) || label.slice(0, 12);
    const weight = Number(item?.weight);
    if (!Number.isFinite(weight) || weight < 0 || weight > 1e9) {
      throw new HttpError(400, `Probabilidade inválida na fatia ${n}. Use um número maior ou igual a zero.`);
    }
    let amount: number | null = null;
    if (isSorteQuantityKind(kind as SortePrizeKind)) {
      const parsed = Number(item?.amount);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new HttpError(400, `Informe a quantidade do prêmio na fatia ${n}.`);
      }
      amount = Math.trunc(parsed);
    }
    let id = str(item?.id, 64) || uuid();
    while (usedIds.has(id)) id = uuid();
    usedIds.add(id);
    return { id, kind: kind as SortePrizeKind, label, short, amount, weight };
  });
  if (!(sorteWeightTotal(slices) > 0)) {
    throw new HttpError(400, "A soma das probabilidades precisa ser maior que zero.");
  }
  const t = now();
  await D.run("DELETE FROM sorte_prizes");
  for (const [position, slice] of slices.entries()) {
    await D.run(
      "INSERT INTO sorte_prizes (id, position, kind, label, short, amount, weight, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      slice.id,
      position,
      slice.kind,
      slice.label,
      slice.short,
      slice.amount,
      slice.weight,
      t,
      t,
    );
  }
  await auditWithDb(D, actor(c), "sorte.wheel.update", "sorte_prizes", null, { count: slices.length });
  return c.json({ ok: true, count: slices.length });
});

admin.put("/sorte/credits", async (c) => {
  const b = await bodyOf(c);
  const creditCents = parseSorteCreditCents(b.creditCents);
  if (creditCents === null) {
    throw new HttpError(400, "Informe o preço de 1 giro entre R$ 0,01 e R$ 10.000,00.");
  }
  const packs = parseSorteCreditPacks(b.packs);
  if (!packs) {
    throw new HttpError(400, "Informe de 1 a 8 pacotes, com quantidades inteiras de 1 a 1000 giros.");
  }
  await saveSettings({
    [SORTE_SETTING_CREDIT_CENTS]: String(creditCents),
    [SORTE_SETTING_PACKS]: packs.join(","),
  });
  await auditWithDb(D, actor(c), "sorte.credits.update", "platform_settings", null, { creditCents, packs });
  return c.json({ ok: true, creditCents, packs });
});

admin.put("/sorte/sub-offer", async (c) => {
  const b = await bodyOf(c);
  const enabled = b.enabled === true || b.enabled === 1 || b.enabled === "1";
  const percent = parseSorteSubOfferPercent(b.percent);
  if (percent === null) throw new HttpError(400, "Informe o desconto da oferta entre 1% e 90%.");
  const credits = parseSorteSubOfferCredits(b.credits);
  if (credits === null) throw new HttpError(400, "Informe de 1 a 1000 créditos na oferta.");
  await saveSettings({
    [SORTE_SETTING_SUB_OFFER_ENABLED]: enabled ? "1" : "0",
    [SORTE_SETTING_SUB_OFFER_PERCENT]: String(percent),
    [SORTE_SETTING_SUB_OFFER_CREDITS]: String(credits),
  });
  await auditWithDb(D, actor(c), "sorte.suboffer.update", "platform_settings", null, {
    enabled,
    percent,
    credits,
  });
  return c.json({ ok: true, enabled, percent, credits });
});

admin.delete("/sorte/spins/:id", async (c) => {
  const id = c.req.param("id");
  const spin = await D.first<any>("SELECT * FROM sorte_spins WHERE id = ?", id);
  if (!spin) throw new HttpError(404, "Giro não encontrado.");
  await D.run("DELETE FROM sorte_spins WHERE id = ?", id);
  await auditWithDb(D, actor(c), "sorte.spin.delete", "sorte_spin", id, {
    prizeKey: spin.prize_key,
    userId: spin.user_id,
  });
  return c.json({ ok: true });
});

const TOTP_UNAVAILABLE =
  "A verificação em duas etapas ainda não funciona nesta versão da API. Ativá-la agora travaria a sua conta, porque o login não aceita o código do app. Fale com o suporte.";

admin.get("/security", async (c) => {
  const me = actor(c);
  const row = await D.first<any>("SELECT * FROM user_totp WHERE user_id = ?", me.id);
  const settings = await getSettings();
  return c.json({
    enabled: !!row && row.enabled === 1,
    pending: !!row && row.enabled === 0,
    backupCodesLeft: 0,
    account: me.email,
    issuer: settings.platform_name || "postsallay",
    unavailable: true,
    message: TOTP_UNAVAILABLE,
  });
});

for (const path of ["/security/setup", "/security/enable", "/security/disable", "/security/backup-codes"]) {
  admin.post(path, () => new Response(JSON.stringify({ error: TOTP_UNAVAILABLE }), {
    status: 501,
    headers: { "content-type": "application/json" },
  }));
}

admin.get("/catalog-preview", async (c) => {
  const user = await requireAdmin(c);
  return c.json({ catalog: await buildCatalog(user) });
});

