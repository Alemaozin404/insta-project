import { Hono } from "hono";
import { one, q, run, uuid, now, db } from "./db";
import {
  HttpError,
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  activeSubscription,
  assertEmail,
  assertPassword,
  audit,
  backupCodesLeft,
  basePrice,
  bool,
  buildCatalog,
  checkSecondFactor,
  createPasswordReset,
  getSettings,
  int,
  issueBackupCodes,
  marginPercent,
  parseMoneyToCents,
  pricingRules,
  publicPlan,
  publicUser,
  requireAdmin,
  saveSettings,
  str,
  toBRL,
  totpRow,
  twoFactorEnabled,
  type User,
} from "./core";
import { generateTotpSecret, otpauthUrl, verifyTotp } from "./totp";
import { monthLabel, settlePendingMonths } from "./collaborator-awards";
import { grantEventTicketsForOrder, revokeEventTicketsForOrder } from "./events";
import { grantSorteCreditsForOrder, revokeSorteCreditsForOrder, listSorteSlices, sorteProfitLocal } from "./sorte";
import { isEventConfirmedStatus } from "./events-core";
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
  type SorteSlice,
} from "./sorte-core";
import { bumpSiteVersion } from "./realtime";

export const admin = new Hono<{ Variables: { adminUser: User } }>();

admin.use("*", async (c, next) => {
  const user = await requireAdmin(c);
  c.set("adminUser", user);
  await next();
});

admin.use("*", async (c, next) => {
  await next();
  if (["POST", "PATCH", "PUT", "DELETE"].includes(c.req.method)) {
    const status = (c.res as any)?.status ?? 200;
    if (status >= 200 && status < 400) {
      bumpSiteVersion();
    }
  }
});

const actor = (c: any) => c.get("adminUser") as User;
const bodyOf = async (c: any) => (await c.req.json().catch(() => ({}))) as any;

/* --------------------------------- dashboard ------------------------------- */

admin.get("/stats", async (c) => {
  const count = (sql: string, ...p: any[]) => one<{ c: number }>(sql, ...p)?.c ?? 0;

  const totalUsers = count("SELECT COUNT(*) AS c FROM profiles WHERE role = 'user'");
  const activeUsers = count(
    "SELECT COUNT(DISTINCT user_id) AS c FROM orders WHERE created_at > ?",
    new Date(Date.now() - 30 * 86400_000).toISOString(),
  );
  const essential = count(
    "SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'active' AND plan_id IN (SELECT id FROM subscription_plans WHERE slug = 'essencial')",
  );
  const premium = count(
    "SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'active' AND plan_id IN (SELECT id FROM subscription_plans WHERE slug = 'premium')",
  );
  const expired = count("SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'expired'");
  const ordersTotal = count("SELECT COUNT(*) AS c FROM orders");
  const awaiting = count("SELECT COUNT(*) AS c FROM orders WHERE status IN ('awaiting','reviewing')");
  const completed = count("SELECT COUNT(*) AS c FROM orders WHERE status = 'completed'");
  const subscriptionRevenue = count(
    "SELECT COALESCE(SUM(amount_cents),0) AS c FROM subscription_payments WHERE status = 'confirmed'",
  );
  const orderRevenue = count(
    "SELECT COALESCE(SUM(total_cents),0) AS c FROM orders WHERE status IN ('paid','processing','completed')",
  );
  const couponsUsed = count("SELECT COUNT(*) AS c FROM coupon_redemptions");
  const activeOffers = count("SELECT COUNT(*) AS c FROM promotions WHERE status = 'active'");
  const collaboratorCommission = count(
    "SELECT COALESCE(SUM(cc.commission_cents), 0) AS c FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id WHERE o.status IN ('paid','processing','completed')",
  );
  const collaboratorCommissionPending = count(
    "SELECT COALESCE(SUM(cc.commission_cents), 0) AS c FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id WHERE o.status IN ('awaiting','reviewing','awaiting_payment')",
  );
  const collaboratorSales = count(
    "SELECT COALESCE(SUM(cc.order_total_cents), 0) AS c FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id WHERE o.status IN ('paid','processing','completed')",
  );

  const revenueDaily = q<any>(
    `SELECT substr(created_at, 1, 10) AS day,
            COALESCE(SUM(total_cents), 0) AS orders_cents
       FROM orders WHERE created_at > ?
      GROUP BY day ORDER BY day`,
    new Date(Date.now() - 14 * 86400_000).toISOString(),
  );
  const subDaily = q<any>(
    `SELECT substr(paid_at, 1, 10) AS day, COALESCE(SUM(amount_cents),0) AS cents
       FROM subscription_payments WHERE status = 'confirmed' AND paid_at > ?
      GROUP BY day ORDER BY day`,
    new Date(Date.now() - 14 * 86400_000).toISOString(),
  );
  const usersDaily = q<any>(
    `SELECT substr(created_at,1,10) AS day, COUNT(*) AS users FROM profiles WHERE created_at > ? GROUP BY day ORDER BY day`,
    new Date(Date.now() - 14 * 86400_000).toISOString(),
  );
  const byCategory = q<any>(
    `SELECT oi.category_name AS name, COUNT(*) AS count, SUM(oi.line_total_cents) AS cents
       FROM order_items oi GROUP BY oi.category_name ORDER BY count DESC`,
  );
  const topProducts = q<any>(
    `SELECT oi.product_name AS name, oi.category_name AS category, SUM(oi.quantity) AS quantity, SUM(oi.line_total_cents) AS cents
       FROM order_items oi GROUP BY oi.product_name ORDER BY quantity DESC LIMIT 8`,
  );
  const monthly = q<any>(
    `SELECT substr(created_at,1,7) AS month, COALESCE(SUM(total_cents),0) AS cents
       FROM orders GROUP BY month ORDER BY month DESC LIMIT 6`,
  );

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

/* Mês no fuso de São Paulo (UTC-3). O banco guarda as datas em UTC. */
const monthOf = (column: string) => `strftime('%Y-%m', substr(${column}, 1, 19), '-3 hours')`;

function localMonth(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
}

function reservePercent(): number {
  const raw = Number(getSettings().profit_reserve_percent);
  if (!Number.isFinite(raw)) return DEFAULT_RESERVE_PERCENT;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

admin.get("/profit", async (c) => {
  const asked = String(c.req.query("month") ?? "").slice(0, 7);
  const month = PROFIT_MONTH.test(asked) ? asked : localMonth();

  const orderSales = one<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(total_cents), 0) AS total, COUNT(*) AS count FROM orders
      WHERE status IN ('paid','processing','completed') AND ${monthOf("created_at")} = ?`,
    month,
  )!;
  const subscriptionSales = one<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(amount_cents), 0) AS total, COUNT(*) AS count FROM subscription_payments
      WHERE status = 'confirmed' AND ${monthOf("COALESCE(paid_at, created_at)")} = ?`,
    month,
  )!;

  const commission = one<{ total: number }>(
    `SELECT COALESCE(SUM(cc.commission_cents), 0) AS total
       FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id
      WHERE o.status IN ('paid','processing','completed') AND ${monthOf("o.created_at")} = ?`,
    month,
  )!;
  const commissionByCollaborator = q<{ name: string; commission_cents: number; orders: number; sales_cents: number }>(
    `SELECT c.name, COALESCE(SUM(cc.commission_cents), 0) AS commission_cents, COUNT(*) AS orders,
            COALESCE(SUM(cc.order_total_cents), 0) AS sales_cents
       FROM collaborator_commissions cc
       JOIN orders o ON o.id = cc.order_id
       JOIN collaborators c ON c.id = cc.collaborator_id
      WHERE o.status IN ('paid','processing','completed') AND substr(o.created_at, 1, 7) = ?
      GROUP BY c.id ORDER BY commission_cents DESC`,
    month,
  );

  /* Custo do distribuidor congelado no item do pedido (custo do catálogo na compra,
     sem as taxas adicionais, como aparece na aba Catálogo). */
  const distributor = one<{ total: number; items: number; missing: number; estimated: number }>(
    `SELECT COALESCE(SUM(COALESCE(oi.distributor_cost_cents, 0)), 0) AS total,
            COUNT(*) AS items,
            COALESCE(SUM(CASE WHEN oi.distributor_cost_cents IS NULL THEN 1 ELSE 0 END), 0) AS missing,
            COALESCE(SUM(CASE WHEN oi.distributor_cost_estimated = 1 THEN COALESCE(oi.distributor_cost_cents, 0) ELSE 0 END), 0) AS estimated
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
      WHERE o.status IN ('paid','processing','completed') AND ${monthOf("o.created_at")} = ?`,
    month,
  )!;

  const percent = reservePercent();
  const taxesPercent = Math.max(0, Math.min(100, pricingRules().taxes_percent ?? 0));
  const salesCents = orderSales.total + subscriptionSales.total;
  const collaboratorCents = commission.total;
  const distributorCents = distributor.total;
  const reserveCents = Math.round((salesCents * percent) / 100);
  const taxesCents = Math.round((salesCents * taxesPercent) / (100 + taxesPercent));
  const costsCents = collaboratorCents + distributorCents + reserveCents;
  const profitCents = salesCents - costsCents;

  const months = q<{ month: string }>(
    `SELECT month FROM (
       SELECT ${monthOf("created_at")} AS month FROM orders
       UNION SELECT ${monthOf("COALESCE(paid_at, created_at)")} AS month FROM subscription_payments WHERE status = 'confirmed'
     ) WHERE month IS NOT NULL GROUP BY month ORDER BY month DESC LIMIT 12`,
  ).map((r) => r.month);
  const currentMonth = localMonth();
  if (!months.includes(currentMonth)) months.unshift(currentMonth);

  return c.json({
    month,
    reservePercent: percent,
    months,
    sales: {
      totalCents: salesCents,
      ordersCents: orderSales.total,
      ordersCount: orderSales.count,
      subscriptionsCents: subscriptionSales.total,
      subscriptionsCount: subscriptionSales.count,
    },
    deductions: {
      collaboratorsCents: collaboratorCents,
      distributorCents,
      distributorItems: distributor.items,
      distributorMissingItems: distributor.missing,
      distributorEstimatedCents: distributor.estimated,
      reserveCents,
      reservePercent: percent,
      taxesCents,
      taxesPercent,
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
  saveSettings({ profit_reserve_percent: String(percent) });
  audit(actor(c), "profit.reserve.update", "settings", "profit_reserve_percent", { percent });
  return c.json({ ok: true, reservePercent: percent });
});

/* --------------------------------- catalog -------------------------------- */

admin.get("/catalog", async (c) => {
  const categories = q<any>("SELECT * FROM catalog_categories ORDER BY sort_order, name");
  const products = q<any>("SELECT * FROM catalog_products ORDER BY sort_order, name");
  const packages = q<any>("SELECT * FROM catalog_packages ORDER BY quantity, sort_order");
  const rules = pricingRules();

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
  if (one("SELECT id FROM catalog_categories WHERE slug = ?", slug)) throw new HttpError(409, "Já existe uma categoria com este slug.");
  const id = uuid();
  run(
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
  audit(actor(c), "category.create", "catalog_category", id, { name });
  return c.json({ id }, 201);
});

admin.patch("/categories/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  if (!one("SELECT id FROM catalog_categories WHERE id = ?", id)) throw new HttpError(404, "Categoria não encontrada.");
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
  if (fields.length) run(`UPDATE catalog_categories SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  audit(actor(c), "category.update", "catalog_category", id, b);
  return c.json({ ok: true });
});

admin.delete("/categories/:id", async (c) => {
  const id = c.req.param("id");
  run("DELETE FROM catalog_categories WHERE id = ?", id);
  audit(actor(c), "category.delete", "catalog_category", id);
  return c.json({ ok: true });
});

admin.post("/products", async (c) => {
  const b = await bodyOf(c);
  if (!one("SELECT id FROM catalog_categories WHERE id = ?", b.categoryId)) throw new HttpError(400, "Categoria inválida.");
  const name = str(b.name, 80);
  if (!name) throw new HttpError(400, "Informe o nome do serviço.");
  const id = uuid();
  run(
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
  audit(actor(c), "product.create", "catalog_product", id, { name });
  return c.json({ id }, 201);
});

admin.patch("/products/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  if (!one("SELECT id FROM catalog_products WHERE id = ?", id)) throw new HttpError(404, "Serviço não encontrado.");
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
    if (b.categoryId && !one("SELECT id FROM catalog_categories WHERE id = ?", b.categoryId)) {
      throw new HttpError(400, "Categoria inválida.");
    }
    set("category_id", b.categoryId || null);
  }
  if (b.active !== undefined) set("active", bool(b.active));
  if (b.featured !== undefined) set("featured", bool(b.featured));
  if (b.sortOrder !== undefined) set("sort_order", int(b.sortOrder));
  if (fields.length) run(`UPDATE catalog_products SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  audit(actor(c), "product.update", "catalog_product", id, b);
  return c.json({ ok: true });
});

admin.delete("/products/:id", async (c) => {
  const id = c.req.param("id");
  run("DELETE FROM catalog_products WHERE id = ?", id);
  audit(actor(c), "product.delete", "catalog_product", id);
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
  if (args.promo !== null && args.promo >= args.original) throw new HttpError(400, "O preço promocional deve ser menor que o preço normal.");
  if (!args.override && args.promo) {
    const off = ((args.original - args.promo) / args.original) * 100;
    if (off > args.maxDiscount) {
      throw new HttpError(400, `O desconto de ${off.toFixed(0)}% excede o limite de ${args.maxDiscount}%. Autorize explicitamente para continuar.`);
    }
  }
  if (args.cost !== null) {
    const taxes = Math.round((salePrice * args.taxes) / 100);
    const totalCost = args.cost + args.extra + taxes;
    if (salePrice <= totalCost) {
      throw new HttpError(400, "O preço de venda não cobre custo, taxas e despesas.");
    }
    const margin = ((salePrice - totalCost) / salePrice) * 100;
    if (!args.override && margin < args.minMargin) {
      throw new HttpError(400, `A margem de ${margin.toFixed(1)}% fica abaixo do mínimo de ${args.minMargin}%. Autorize explicitamente para continuar.`);
    }
  }
}

admin.post("/packages", async (c) => {
  const b = await bodyOf(c);
  const product = one<any>("SELECT * FROM catalog_products WHERE id = ?", b.productId);
  if (!product) throw new HttpError(400, "Serviço inválido.");
  const rules = pricingRules();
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
  run(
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
  audit(actor(c), "package.create", "catalog_package", id, { quantity: b.quantity, original, override: !!b.override, reason: b.reason ?? null });
  return c.json({ id }, 201);
});

admin.patch("/packages/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const pkg = one<any>("SELECT * FROM catalog_packages WHERE id = ?", id);
  if (!pkg) throw new HttpError(404, "Pacote não encontrado.");
  const rules = pricingRules();

  const original = b.originalPrice !== undefined ? parseMoneyToCents(b.originalPrice) : pkg.original_price_cents;
  const promo =
    b.promoPrice !== undefined ? parseMoneyToCents(b.promoPrice) : pkg.promo_price_cents;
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
  run(`UPDATE catalog_packages SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  audit(actor(c), "package.update", "catalog_package", id, { ...b, override: !!b.override, reason: b.reason ?? null });
  return c.json({ ok: true });
});

admin.delete("/packages/:id", async (c) => {
  const id = c.req.param("id");
  run("DELETE FROM catalog_packages WHERE id = ?", id);
  audit(actor(c), "package.delete", "catalog_package", id);
  return c.json({ ok: true });
});

admin.post("/packages/:id/duplicate", async (c) => {
  const id = c.req.param("id");
  const pkg = one<any>("SELECT * FROM catalog_packages WHERE id = ?", id);
  if (!pkg) throw new HttpError(404, "Pacote não encontrado.");
  const newId = uuid();
  const t = now();
  run(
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
  audit(actor(c), "package.duplicate", "catalog_package", newId, { from: id });
  return c.json({ id: newId }, 201);
});

admin.get("/pricing", async (c) => {
  const rules = pricingRules();
  const rows = q<any>(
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
  const current = pricingRules();
  const next = {
    minMargin: b.minMargin !== undefined ? int(b.minMargin, current.min_margin) : current.min_margin,
    targetMargin: b.targetMargin !== undefined ? int(b.targetMargin, current.target_margin) : current.target_margin,
    essentialDiscount: b.essentialDiscount !== undefined ? int(b.essentialDiscount, current.essential_discount) : current.essential_discount,
    premiumDiscount: b.premiumDiscount !== undefined ? int(b.premiumDiscount, current.premium_discount) : current.premium_discount,
    maxDiscount: b.maxDiscount !== undefined ? int(b.maxDiscount, current.max_discount) : current.max_discount,
    upgradeDiscount: b.upgradeDiscount !== undefined ? int(b.upgradeDiscount, current.upgrade_discount) : current.upgrade_discount,
    upgradeUpfrontSplit: b.upgradeUpfrontSplit !== undefined ? int(b.upgradeUpfrontSplit, current.upgrade_upfront_split) : current.upgrade_upfront_split,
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
    "impostos": next.taxesPercent,
  };
  for (const [label, value] of Object.entries(percentages)) {
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new HttpError(400, `O campo ${label} precisa estar entre 0 e 100.`);
    }
  }
  if (next.minMargin > next.targetMargin) {
    throw new HttpError(400, "A margem mínima não pode ser maior que a margem meta.");
  }
  run(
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
  audit(actor(c), "pricing.rules.update", "pricing_rules", "default", b);
  return c.json({ rules: pricingRules() });
});

/* ----------------------------------- plans -------------------------------- */

admin.get("/plans", async (c) => {
  const rows = q<any>("SELECT * FROM subscription_plans ORDER BY sort_order, price_cents");
  return c.json({
    plans: rows.map((p) => ({
      ...publicPlan(p),
      archived: !!p.archived,
      tagline: p.tagline,
      subscribers: one<{ c: number }>(
        "SELECT COUNT(*) AS c FROM subscriptions WHERE plan_id = ? AND status = 'active'",
        p.id,
      )?.c,
    })),
  });
});

admin.post("/plans", async (c) => {
  const b = await bodyOf(c);
  const name = str(b.name, 40);
  if (!name) throw new HttpError(400, "Informe o nome do plano.");
  const slug = str(b.slug, 40).toLowerCase().replace(/[^a-z0-9]+/g, "-") || `plano-${Date.now()}`;
  if (one("SELECT id FROM subscription_plans WHERE slug = ?", slug)) throw new HttpError(409, "Slug já utilizado.");
  const priceCents = parseMoneyToCents(b.price);
  if (!priceCents || priceCents <= 0) throw new HttpError(400, "Informe o preço do plano.");
  const id = uuid();
  run(
    `INSERT INTO subscription_plans (id, slug, name, tagline, price_cents, period, discount_percent, insurance_percent, sorte_credits_month, benefits, badge, highlight, active, archived, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    id,
    slug,
    name,
    str(b.tagline, 140),
    priceCents,
    str(b.period, 20) || "monthly",
    int(b.discountPercent, 0),
    Math.max(0, Math.min(100, int(b.insurancePercent, 15))),
    Math.max(0, Math.min(1000, int(b.sorteCreditsPerMonth, 0))),
    JSON.stringify(Array.isArray(b.benefits) ? b.benefits.map((x: any) => str(x, 200)).filter(Boolean) : []),
    str(b.badge, 40) || null,
    bool(b.highlight),
    b.active === false ? 0 : 1,
    int(b.sortOrder, 10),
    now(),
  );
  audit(actor(c), "plan.create", "subscription_plan", id, { name });
  return c.json({ id }, 201);
});

admin.patch("/plans/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const plan = one<any>("SELECT * FROM subscription_plans WHERE id = ?", id);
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
  if (b.sorteCreditsPerMonth !== undefined) {
    set("sorte_credits_month", Math.max(0, Math.min(1000, int(b.sorteCreditsPerMonth))));
  }
  if (b.benefits !== undefined) {
    set("benefits", JSON.stringify(Array.isArray(b.benefits) ? b.benefits.map((x: any) => str(x, 200)).filter(Boolean) : []));
  }
  if (b.badge !== undefined) set("badge", str(b.badge, 40) || null);
  if (b.highlight !== undefined) set("highlight", bool(b.highlight));
  if (b.active !== undefined) set("active", bool(b.active));
  if (b.sortOrder !== undefined) set("sort_order", int(b.sortOrder));
  if (fields.length) run(`UPDATE subscription_plans SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  audit(actor(c), "plan.update", "subscription_plan", id, b);
  return c.json({ ok: true });
});

admin.delete("/plans/:id", async (c) => {
  const id = c.req.param("id");
  const count = one<{ c: number }>("SELECT COUNT(*) AS c FROM subscriptions WHERE plan_id = ?", id)?.c ?? 0;
  if (count > 0) {
    run("UPDATE subscription_plans SET archived = 1, active = 0 WHERE id = ?", id);
    audit(actor(c), "plan.archive", "subscription_plan", id, { subscribers: count });
    return c.json({ ok: true, archived: true });
  }
  run("DELETE FROM subscription_plans WHERE id = ?", id);
  audit(actor(c), "plan.delete", "subscription_plan", id);
  return c.json({ ok: true, archived: false });
});

/* ---------------------------------- coupons -------------------------------- */

admin.get("/coupons", async (c) => {
  const rows = q<any>("SELECT * FROM coupons ORDER BY created_at DESC");
  return c.json({
    coupons: rows.map((r) => ({
      ...r,
      valueLabel: r.type === "percent" ? `${r.value}%` : toBRL(r.value),
      uses: one<{ c: number }>("SELECT COUNT(*) AS c FROM coupon_redemptions WHERE coupon_id = ?", r.id)?.c ?? 0,
      issued: one<{ c: number }>("SELECT COUNT(*) AS c FROM coupon_grants WHERE coupon_id = ?", r.id)?.c ?? 0,
      redeemed: one<{ c: number }>("SELECT COUNT(*) AS c FROM coupon_grants WHERE coupon_id = ? AND status = 'redeemed'", r.id)?.c ?? 0,
      available: one<{ c: number }>("SELECT COUNT(*) AS c FROM coupon_grants WHERE coupon_id = ? AND status = 'available'", r.id)?.c ?? 0,
    })),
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
  };
}

admin.post("/coupons", async (c) => {
  const b = await bodyOf(c);
  const payload = couponPayload(b);
  if (!payload.code) throw new HttpError(400, "Informe o código do cupom.");
  if (one("SELECT id FROM coupons WHERE UPPER(code) = ?", payload.code)) throw new HttpError(409, "Cupom já existe.");
  const id = uuid();
  run(
    `INSERT INTO coupons (id, code, type, value, starts_at, ends_at, max_uses, max_uses_per_user, min_purchase_cents, category_id,
      required_plan_id, eligible, requires_approval, status, description, campaign_name, benefit_type, special_benefit,
      first_purchase_only, eligibility_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)`,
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
  );
  audit(actor(c), "coupon.create", "coupon", id, payload);
  return c.json({ id }, 201);
});

admin.patch("/coupons/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const existing = one<any>("SELECT * FROM coupons WHERE id = ?", id);
  if (!existing) throw new HttpError(404, "Cupom não encontrado.");
  const currentType = b.type ?? existing.type;
  const currentValue =
    b.value !== undefined
      ? b.value
      : currentType === "fixed"
        ? (existing.value / 100).toFixed(2).replace(".", ",")
        : String(existing.value);
  // Fields absent from the patch keep their stored value instead of resetting.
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
  });
  if (!payload.code) throw new HttpError(400, "Informe o código do cupom.");
  const clash = one<{ id: string }>("SELECT id FROM coupons WHERE UPPER(code) = ? AND id != ?", payload.code, id);
  if (clash) throw new HttpError(409, "Já existe outro cupom com este código.");

  run(
    `UPDATE coupons SET code = ?, type = ?, value = ?, starts_at = ?, ends_at = ?, max_uses = ?, max_uses_per_user = ?,
      min_purchase_cents = ?, category_id = ?, required_plan_id = ?, eligible = ?, requires_approval = ?, status = ?, description = ?,
      campaign_name = ?, benefit_type = ?, special_benefit = ?, first_purchase_only = ?, updated_at = ?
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
    now(),
    id,
  );
  audit(actor(c), "coupon.update", "coupon", id, payload);
  return c.json({ ok: true });
});

admin.delete("/coupons/:id", async (c) => {
  const id = c.req.param("id");
  // Cupom de colaborador é histórico: apagar o cupom levaria junto o colaborador
  // (FK em cascata) e, com ele, todas as comissões registradas. Nesse caso apenas
  // o vínculo é desativado; colaborador, comissões e resgates continuam no banco.
  const linked = one<{ id: string; name: string }>(
    "SELECT id, name FROM collaborators WHERE coupon_id = ?",
    id,
  );
  if (linked) {
    const t = now();
    const tx = db.transaction(() => {
      run("UPDATE coupons SET status = 'inactive', updated_at = ? WHERE id = ?", t, id);
      run("UPDATE collaborators SET status = 'inactive', updated_at = ? WHERE id = ?", t, linked.id);
    });
    tx();
    audit(actor(c), "coupon.deactivate", "coupon", id, { collaboratorId: linked.id, collaboratorName: linked.name });
    return c.json({ ok: true, archived: true, collaboratorId: linked.id });
  }
  run("DELETE FROM coupons WHERE id = ?", id);
  audit(actor(c), "coupon.delete", "coupon", id);
  return c.json({ ok: true, archived: false });
});

/* ------------------------------ collaborators ------------------------------ */

const COMMISSION_CONFIRMED = ["paid", "processing", "completed"];
const COMMISSION_PENDING = ["awaiting", "reviewing", "awaiting_payment"];

function collaboratorTotals(collaboratorId: string) {
  const sum = (statuses: string[]) => {
    const placeholders = statuses.map(() => "?").join(",");
    return (
      one<{ cents: number; orders: number; sales: number }>(
        `SELECT COALESCE(SUM(cc.commission_cents), 0) AS cents, COUNT(*) AS orders,
                COALESCE(SUM(cc.order_total_cents), 0) AS sales
           FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id
          WHERE cc.collaborator_id = ? AND o.status IN (${placeholders})`,
        collaboratorId,
        ...statuses,
      ) ?? { cents: 0, orders: 0, sales: 0 }
    );
  };
  const confirmed = sum(COMMISSION_CONFIRMED);
  const pending = sum(COMMISSION_PENDING);
  return {
    confirmedCents: confirmed.cents,
    confirmedOrders: confirmed.orders,
    confirmedSalesCents: confirmed.sales,
    pendingCents: pending.cents,
    pendingOrders: pending.orders,
    pendingSalesCents: pending.sales,
  };
}

function collaboratorUserId(email: string, currentId?: string): string | null {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const profile = one<{ id: string }>("SELECT id FROM profiles WHERE lower(email) = ?", normalized);
  if (!profile) throw new HttpError(400, "Nenhuma conta de usuário usa este e-mail.");
  const linked = one<{ id: string; name: string }>(
    "SELECT id, name FROM collaborators WHERE user_id = ? AND id != ?",
    profile.id,
    currentId ?? "",
  );
  if (linked) throw new HttpError(409, `Este e-mail já está vinculado ao colaborador ${linked.name}.`);
  return profile.id;
}

function couponChannel(raw: unknown): "instagram" | "tiktok" | "all" {
  if (raw === "tiktok") return "tiktok";
  if (raw === "all") return "all";
  return "instagram";
}

function collaboratorPayload(row: any) {
  const totals = collaboratorTotals(row.id);
  const messages =
    one<{ unread: number; total: number }>(
      `SELECT COALESCE(SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END), 0) AS unread, COUNT(*) AS total
         FROM collaborator_messages WHERE collaborator_id = ?`,
      row.id,
    ) ?? { unread: 0, total: 0 };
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
  const rows = q<any>(
    `SELECT col.*, cp.code AS coupon_code, cp.type AS coupon_type, cp.value AS coupon_value, cp.status AS coupon_status,
            cp.category_id AS coupon_category_id, cp.channel AS coupon_channel, u.email AS account_email
       FROM collaborators col JOIN coupons cp ON cp.id = col.coupon_id
       LEFT JOIN profiles u ON u.id = col.user_id
      ORDER BY col.created_at DESC`,
  );
  const collaborators = rows.map(collaboratorPayload);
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
  const awards = q<any>(
    `SELECT a.month, a.sales_cents, a.orders, a.granted_at, a.collected_at,
            c.name AS collaborator_name, cp.code AS coupon_code
       FROM collaborator_month_awards a
       JOIN collaborators c ON c.id = a.collaborator_id
       JOIN coupons cp ON cp.id = a.coupon_id
      ORDER BY a.month DESC LIMIT 36`,
  );

  return c.json({
    collaborators,
    summary,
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

/* Fecha agora os meses já encerrados que ainda estão sem prêmio. */
admin.post("/collaborator-awards/close", async (c) => {
  const closed = settlePendingMonths();
  audit(actor(c), "collaborator.awards.close", "collaborator_month_awards", "pending", { closed });
  return c.json({ ok: true, closed });
});

admin.get("/collaborators/:id", async (c) => {
  const id = c.req.param("id");
  const row = one<any>(
    `SELECT col.*, cp.code AS coupon_code, cp.type AS coupon_type, cp.value AS coupon_value, cp.status AS coupon_status,
            cp.category_id AS coupon_category_id, cp.channel AS coupon_channel, u.email AS account_email
       FROM collaborators col JOIN coupons cp ON cp.id = col.coupon_id
       LEFT JOIN profiles u ON u.id = col.user_id
      WHERE col.id = ?`,
    id,
  );
  if (!row) throw new HttpError(404, "Colaborador não encontrado.");
  const commissions = q<any>(
    `SELECT cc.*, o.code AS order_code, o.status AS order_status, o.customer_name
       FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id
      WHERE cc.collaborator_id = ?
      ORDER BY cc.created_at DESC LIMIT 200`,
    id,
  );
  return c.json({
    collaborator: collaboratorPayload(row),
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
  if (one("SELECT id FROM coupons WHERE UPPER(code) = ?", code)) {
    throw new HttpError(409, "Já existe um cupom com este código. Escolha outro código para o colaborador.");
  }

  // O vínculo com a conta é obrigatório: é o que impede o colaborador de usar o
  // próprio cupom e de receber a própria comissão.
  const email = str(b.email, 160).trim();
  if (!email) throw new HttpError(400, "Informe o e-mail da conta do colaborador.");
  const userId = collaboratorUserId(email);
  const couponId = uuid();
  const id = uuid();
  const t = now();
  const tx = db.transaction(() => {
    run(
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
    run(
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
  });
  tx();
  audit(actor(c), "collaborator.create", "collaborator", id, { name, code, commission, discount });
  return c.json({ id, couponId, couponCode: code }, 201);
});

admin.patch("/collaborators/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const current = one<any>("SELECT * FROM collaborators WHERE id = ?", id);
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
    set("user_id", collaboratorUserId(email, id));
  }
  if (b.status !== undefined) {
    const status = b.status === "inactive" ? "inactive" : "active";
    set("status", status);
    const coupon = one<any>("SELECT * FROM coupons WHERE id = ?", current.coupon_id);
    if (coupon && !coupon.canceled_at && !coupon.suspended_at) {
      run("UPDATE coupons SET status = ? WHERE id = ?", status === "active" ? "active" : "inactive", coupon.id);
    }
  }
  if (b.categoryId !== undefined) {
    const catId = b.categoryId ? String(b.categoryId).trim() || null : null;
    run("UPDATE coupons SET category_id = ?, updated_at = ? WHERE id = ?", catId, now(), current.coupon_id);
  }
  if (b.channel !== undefined) {
    run("UPDATE coupons SET channel = ?, updated_at = ? WHERE id = ?", couponChannel(b.channel), now(), current.coupon_id);
  }
  if (fields.length) {
    set("updated_at", now());
    run(`UPDATE collaborators SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
    audit(actor(c), "collaborator.update", "collaborator", id, b);
  }
  return c.json({ ok: true });
});

admin.delete("/collaborators/:id", async (c) => {
  const id = c.req.param("id");
  const current = one<any>("SELECT * FROM collaborators WHERE id = ?", id);
  if (!current) throw new HttpError(404, "Colaborador não encontrado.");
  const used = one<{ c: number }>("SELECT COUNT(*) AS c FROM collaborator_commissions WHERE collaborator_id = ?", id)?.c ?? 0;
  const coupon = one<any>("SELECT * FROM coupons WHERE id = ?", current.coupon_id);
  if (coupon && !coupon.canceled_at && !coupon.suspended_at) {
    run("UPDATE coupons SET status = 'inactive' WHERE id = ?", coupon.id);
  }
  if (used > 0) {
    // Comissões registradas são histórico financeiro: o colaborador é desativado, não apagado.
    run("UPDATE collaborators SET status = 'inactive', updated_at = ? WHERE id = ?", now(), id);
    audit(actor(c), "collaborator.deactivate", "collaborator", id, { commissions: used });
    return c.json({ ok: true, archived: true, commissions: used });
  }
  run("DELETE FROM collaborators WHERE id = ?", id);
  audit(actor(c), "collaborator.delete", "collaborator", id, { name: current.name });
  return c.json({ ok: true, archived: false });
});

/* --------------------------- mensagens do colaborador --------------------------- */

admin.get("/collaborator-messages", async (c) => {
  const messages = q<any>(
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
    ? q<{ id: string }>(
        `SELECT id FROM collaborators WHERE id IN (${ids.map(() => "?").join(",")})`,
        ...ids,
      )
    : q<{ id: string }>("SELECT id FROM collaborators WHERE status = 'active'");

  if (!recipients.length) throw new HttpError(400, "Nenhum colaborador para receber a mensagem.");

  const t = now();
  const tx = db.transaction(() => {
    for (const recipient of recipients) {
      run(
        "INSERT INTO collaborator_messages (id, collaborator_id, title, body, created_at) VALUES (?, ?, ?, ?, ?)",
        uuid(),
        recipient.id,
        title,
        body,
        t,
      );
    }
  });
  tx();
  audit(actor(c), "collaborator.message", "collaborator", recipients.map((r) => r.id).join(","), {
    title,
    recipients: recipients.length,
  });
  return c.json({ ok: true, sent: recipients.length }, 201);
});

admin.delete("/collaborator-messages/:id", async (c) => {
  const id = c.req.param("id");
  const message = one<{ id: string; title: string; collaborator_id: string }>(
    "SELECT id, title, collaborator_id FROM collaborator_messages WHERE id = ?",
    id,
  );
  if (!message) throw new HttpError(404, "Mensagem não encontrada.");
  run("DELETE FROM collaborator_messages WHERE id = ?", id);
  audit(actor(c), "collaborator.message.delete", "collaborator", message.collaborator_id, {
    title: message.title,
    messageId: id,
  });
  return c.json({ ok: true });
});

/* -------------------------------- promotions ------------------------------- */

admin.get("/promotions", async (c) => {
  return c.json({ promotions: q<any>("SELECT * FROM promotions ORDER BY created_at DESC") });
});

admin.post("/promotions", async (c) => {
  const b = await bodyOf(c);
  const name = str(b.name, 80);
  if (!name) throw new HttpError(400, "Informe o nome da oferta.");
  const id = uuid();
  run(
    `INSERT INTO promotions (id, name, description, banner_text, category_id, discount_percent, starts_at, ends_at, max_uses, audience, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
  );
  audit(actor(c), "promotion.create", "promotion", id, { name });
  return c.json({ id }, 201);
});

admin.patch("/promotions/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  if (!one("SELECT id FROM promotions WHERE id = ?", id)) throw new HttpError(404, "Oferta não encontrada.");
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
  if (fields.length) run(`UPDATE promotions SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  audit(actor(c), "promotion.update", "promotion", id, b);
  return c.json({ ok: true });
});

admin.delete("/promotions/:id", async (c) => {
  const id = c.req.param("id");
  run("DELETE FROM promotions WHERE id = ?", id);
  audit(actor(c), "promotion.delete", "promotion", id);
  return c.json({ ok: true });
});

/* ---------------------------------- popups -------------------------------- */

admin.get("/popups", async (c) => {
  return c.json({ popups: q<any>("SELECT * FROM popups ORDER BY priority DESC, created_at DESC") });
});

admin.post("/popups", async (c) => {
  const b = await bodyOf(c);
  const title = str(b.title, 120);
  if (!title) throw new HttpError(400, "Informe o título do pop-up.");
  const id = uuid();
  run(
    `INSERT INTO popups (id, type, title, description, image_url, cta_label, cta_url, audience, category_id, priority, starts_at, ends_at, frequency, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
  );
  audit(actor(c), "popup.create", "popup", id, { title });
  return c.json({ id }, 201);
});

admin.patch("/popups/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  if (!one("SELECT id FROM popups WHERE id = ?", id)) throw new HttpError(404, "Pop-up não encontrado.");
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
  if (fields.length) run(`UPDATE popups SET ${fields.join(", ")} WHERE id = ?`, ...values, id);
  audit(actor(c), "popup.update", "popup", id, b);
  return c.json({ ok: true });
});

admin.delete("/popups/:id", async (c) => {
  const id = c.req.param("id");
  run("DELETE FROM popups WHERE id = ?", id);
  audit(actor(c), "popup.delete", "popup", id);
  return c.json({ ok: true });
});

/* ----------------------------------- users -------------------------------- */

admin.post("/users", async (c) => {
  const actorUser = actor(c);
  if (actorUser.role !== "superadmin") throw new HttpError(403, "Apenas superadministradores podem criar contas administrativas.");
  const b = await bodyOf(c);
  const name = str(b.name, 80);
  if (name.length < 3) throw new HttpError(400, "Informe o nome completo.");
  const email = assertEmail(b.email);
  const password = assertPassword(b.password);
  if (one("SELECT id FROM profiles WHERE email = ?", email)) throw new HttpError(409, "Já existe uma conta com este e-mail.");
  // Apenas superadmin pode criar superadmin; admin comum não pode escalar.
  const role = actorUser.role === "superadmin" && b.role === "superadmin" ? "superadmin" : "admin";
  const id = uuid();
  const t = now();
  run(
    `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, instagram_changes, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, 'active', 0, ?, ?)`,
    id,
    name,
    email,
    await Bun.password.hash(password, { algorithm: "argon2id" }),
    role,
    t,
    t,
  );
  audit(actorUser, "admin.create", "profile", id, { name, email, role });
  return c.json({ id, role }, 201);
});

admin.get("/users", async (c) => {
  const search = `%${(c.req.query("q") ?? "").toLowerCase()}%`;
  const rows = q<any>(
    `SELECT * FROM profiles
      WHERE LOWER(name) LIKE ? OR LOWER(email) LIKE ? OR LOWER(COALESCE(instagram,'')) LIKE ?
      ORDER BY created_at DESC LIMIT 200`,
    search,
    search,
    search,
  );
  return c.json({
    users: rows.map((u) => {
      const sub = activeSubscription(u.id);
      return {
        ...publicUser(u),
        plan: sub ? sub.plan_name : null,
        orders: one<{ c: number }>("SELECT COUNT(*) AS c FROM orders WHERE user_id = ?", u.id)?.c ?? 0,
        totalSpent: one<{ c: number }>(
          "SELECT COALESCE(SUM(total_cents),0) AS c FROM orders WHERE user_id = ? AND status IN ('paid','processing','completed')",
          u.id,
        )?.c ?? 0,
      };
    }),
  });
});

admin.get("/users/:id", async (c) => {
  const id = c.req.param("id");
  const user = one<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!user) throw new HttpError(404, "Usuário não encontrado.");
  return c.json({
    user: publicUser(user),
    orders: q<any>("SELECT code, status, total_cents, created_at, instagram FROM orders WHERE user_id = ? ORDER BY created_at DESC", id),
    subscriptions: q<any>(
      `SELECT s.*, p.name AS plan_name FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
        WHERE s.user_id = ? ORDER BY s.created_at DESC`,
      id,
    ),
    coupons: q<any>(
      `SELECT c.code, r.discount_cents, r.created_at FROM coupon_redemptions r JOIN coupons c ON c.id = r.coupon_id
        WHERE r.user_id = ? ORDER BY r.created_at DESC`,
      id,
    ),
    logs: q<any>("SELECT * FROM admin_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50", id),
  });
});

admin.post("/users/:id/password-reset", async (c) => {
  const me = actor(c);
  const id = c.req.param("id");
  const target = one<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Usuário não encontrado.");
  const reset = createPasswordReset(target.id);
  audit(me, "user.password_reset", "profile", target.id, { expiresAt: reset.expiresAt });
  return c.json({
    resetUrl: reset.resetUrl,
    expiresAt: reset.expiresAt,
    message: "Entregue este link à pessoa por um canal seguro. Ele expira em 1 hora e só pode ser usado uma vez.",
  });
});

admin.patch("/users/:id", async (c) => {
  const me = actor(c);
  const b = await bodyOf(c);
  const id = c.req.param("id");
  const target = one<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Usuário não encontrado.");

  if (b.role !== undefined) {
    if (me.role !== "superadmin") throw new HttpError(403, "Apenas superadministradores alteram permissões.");
    if (target.role === "superadmin" && target.id !== me.id) throw new HttpError(403, "Não é possível alterar um superadministrador.");
    if (!["user", "admin"].includes(b.role)) throw new HttpError(400, "Permissão inválida.");
    if (target.role === "superadmin" && b.role !== "superadmin") {
      const remaining =
        one<{ c: number }>("SELECT COUNT(*) AS c FROM profiles WHERE role = 'superadmin' AND id != ?", target.id)?.c ?? 0;
      if (remaining === 0) throw new HttpError(400, "É preciso manter ao menos um superadministrador.");
    }
    run("UPDATE profiles SET role = ?, updated_at = ? WHERE id = ?", b.role, now(), id);
    audit(me, "user.role", "profile", id, { role: b.role });
  }
  if (b.status !== undefined) {
    if (target.role === "superadmin") throw new HttpError(403, "Não é possível bloquear um superadministrador.");
    const status = b.status === "blocked" ? "blocked" : "active";
    run("UPDATE profiles SET status = ?, updated_at = ? WHERE id = ?", status, now(), id);
    // Sessões são mantidas para permitir detecção de conta bloqueada no bootstrap;
    // o bootstrap retorna currentUser=null e flag accountBlocked=true.
    audit(me, status === "blocked" ? "user.block" : "user.unblock", "profile", id);
  }
  if (b.notes !== undefined) run("UPDATE profiles SET notes = ? WHERE id = ?", str(b.notes, 500), id);
  return c.json({ ok: true });
});

admin.delete("/users/:id", async (c) => {
  const me = actor(c);
  if (me.role !== "superadmin") throw new HttpError(403, "Apenas superadministradores podem excluir contas.");
  const id = c.req.param("id");
  const target = one<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Usuário não encontrado.");
  if (target.id === me.id) throw new HttpError(400, "Não é possível excluir a própria conta.");
  if (target.role === "superadmin") throw new HttpError(403, "Não é possível excluir um superadministrador.");

  const tx = db.transaction(() => {
    run("DELETE FROM sessions WHERE user_id = ?", id);
    run("DELETE FROM password_resets WHERE user_id = ?", id);
    run("DELETE FROM user_totp WHERE user_id = ?", id);
    run("DELETE FROM subscription_payments WHERE user_id = ?", id);
    run("DELETE FROM subscriptions WHERE user_id = ?", id);
    run("DELETE FROM coupon_redemptions WHERE user_id = ?", id);
    run("DELETE FROM coupon_grants WHERE user_id = ?", id);
    run("DELETE FROM login_tickets WHERE user_id = ?", id);
    run("DELETE FROM gamification_events WHERE user_id = ?", id);
    run("DELETE FROM gamification_achievements WHERE user_id = ?", id);
    run("DELETE FROM gamification_challenge_completions WHERE user_id = ?", id);
    run("DELETE FROM gamification_preferences WHERE user_id = ?", id);
    run("DELETE FROM collaborator_commissions WHERE user_id = ?", id);
    run("DELETE FROM admin_logs WHERE user_id = ?", id);
    run("DELETE FROM event_ticket_grants WHERE user_id = ?", id);
    // orders -> order_items
    const orderIds = q<{ id: string }>("SELECT id FROM orders WHERE user_id = ?", id).map((r) => r.id);
    for (const oid of orderIds) run("DELETE FROM order_items WHERE order_id = ?", oid);
    run("DELETE FROM orders WHERE user_id = ?", id);
    run("DELETE FROM profiles WHERE id = ?", id);
  });
  tx();
  audit(me, "user.delete", "profile", id, { email: target.email, role: target.role });
  return c.json({ ok: true });
});

admin.delete("/users/:id/subscriptions", async (c) => {
  const me = actor(c);
  if (me.role !== "superadmin" && me.role !== "admin") throw new HttpError(403, "Apenas administradores podem apagar o histórico de assinaturas.");
  const id = c.req.param("id");
  const target = one<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Usuário não encontrado.");

  const tx = db.transaction(() => {
    run("DELETE FROM subscription_payments WHERE user_id = ?", id);
    run("DELETE FROM subscriptions WHERE user_id = ?", id);
  });
  tx();
  audit(me, "user.subscription_history.delete", "profile", id, { email: target.email });
  return c.json({ ok: true });
});

/* ---------------------------------- orders -------------------------------- */

admin.get("/orders", async (c) => {
  const status = c.req.query("status");
  const search = `%${(c.req.query("q") ?? "").toLowerCase()}%`;
  const rows = q<any>(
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
  const order = one<any>("SELECT * FROM orders WHERE code = ?", code);
  if (!order) throw new HttpError(404, "Pedido não encontrado.");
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
    items: q<any>("SELECT * FROM order_items WHERE order_id = ?", order.id).map((i) => ({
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
  const order = one<any>("SELECT * FROM orders WHERE code = ?", code);
  if (!order) throw new HttpError(404, "Pedido não encontrado.");
  if (b.status !== undefined) {
    if (!ORDER_STATUSES.includes(b.status)) throw new HttpError(400, "Status inválido.");
    run("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?", b.status, now(), order.id);
    audit(actor(c), "order.status", "order", order.id, { from: order.status, to: b.status });
    if (isEventConfirmedStatus(b.status)) {
      grantEventTicketsForOrder({ id: order.id, user_id: order.user_id, total_cents: order.total_cents });
      grantSorteCreditsForOrder({ id: order.id, user_id: order.user_id });
    }
    if (b.status === "refunded" || b.status === "cancelled") {
      revokeEventTicketsForOrder(order.id);
      revokeSorteCreditsForOrder({ id: order.id, user_id: order.user_id });
    }
  }
  if (b.notes !== undefined) {
    const notes = str(b.notes, 2000);
    run("UPDATE orders SET notes = ?, updated_at = ? WHERE id = ?", notes, now(), order.id);
    audit(actor(c), "order.notes", "order", order.id, { notes });
  }
  return c.json({ ok: true });
});

admin.delete("/orders/:code", async (c) => {
  const code = c.req.param("code").toUpperCase();
  const order = one<any>("SELECT * FROM orders WHERE code = ?", code);
  if (!order) throw new HttpError(404, "Pedido não encontrado.");
  // Redemptions store the order id without a foreign key, so clear them with the order.
  run("DELETE FROM coupon_redemptions WHERE order_id = ?", order.id);
  run("DELETE FROM event_ticket_grants WHERE order_id = ?", order.id);
  run("DELETE FROM sorte_credits WHERE order_id = ?", order.id);
  run("DELETE FROM orders WHERE id = ?", order.id);
  audit(actor(c), "order.delete", "order", order.id, {
    code: order.code,
    status: order.status,
    totalCents: order.total_cents,
    customerEmail: order.customer_email,
  });
  return c.json({ ok: true });
});

/* ---------------------------- lucro individual ---------------------------- */

// Visão somente leitura: preço de venda, custo do distribuidor, margem e lucro
// líquido por unidade de cada pacote do catálogo, mais o painel do jogo Sorte.
admin.get("/unit-profit", async (c) => {
  const categories = q<any>("SELECT * FROM catalog_categories WHERE active = 1 ORDER BY sort_order, name");
  const products = q<any>("SELECT * FROM catalog_products WHERE active = 1 ORDER BY sort_order, name");
  const packages = q<any>("SELECT * FROM catalog_packages WHERE active = 1 ORDER BY quantity, sort_order");
  const rules = pricingRules();
  const taxesPercent = Math.max(0, Math.min(100, Number(rules.taxes_percent ?? 0)));

  const channels: Record<"instagram" | "tiktok", any[]> = { instagram: [], tiktok: [] };
  for (const channel of ["instagram", "tiktok"] as const) {
    for (const cat of categories) {
      const catProducts = products
        .filter((p) => p.category_id === cat.id)
        .map((p) => {
          const catPackages = packages
            .filter((pkg) => pkg.product_id === p.id)
            .map((pkg) => {
              const salePriceCents = basePrice(pkg);
              const cost = pkg.cost_cents === null || pkg.cost_cents === undefined ? null : Number(pkg.cost_cents);
              const extraFeeCents = Number(pkg.extra_fee_cents ?? 0);
              const netProfitCents = cost === null ? null : salePriceCents - cost - extraFeeCents;
              const marginPercent =
                netProfitCents === null || salePriceCents <= 0
                  ? null
                  : Math.round((netProfitCents / salePriceCents) * 1000) / 10;
              return {
                id: pkg.id,
                quantity: pkg.quantity,
                salePriceCents,
                salePrice: toBRL(salePriceCents),
                normalPriceCents: pkg.original_price_cents,
                normalPrice: toBRL(pkg.original_price_cents),
                offerApplied: false,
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

  return c.json({ channels, taxesPercent, offer: null, sorte: sorteProfitLocal() });
});

/* ---------------------------------- sorte --------------------------------- */

const SORTE_WINNING_KINDS = "('seguidores','curtidas','visualizacoes','secreto')";

admin.get("/sorte", async (c) => {
  const rows = q<any>(
    `SELECT s.id, s.prize_key, s.prize_kind, s.prize_label, s.fulfillment_status, s.fulfilled_at,
            s.admin_note, s.created_at, p.name AS user_name, p.email AS user_email,
            p.instagram AS user_instagram
       FROM sorte_spins s JOIN profiles p ON p.id = s.user_id
      WHERE s.prize_kind IN ${SORTE_WINNING_KINDS}
      ORDER BY s.created_at DESC LIMIT 300`,
  );
  const summary = one<any>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN fulfillment_status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
            COALESCE(SUM(CASE WHEN fulfillment_status = 'delivered' THEN 1 ELSE 0 END), 0) AS delivered,
            COALESCE(SUM(CASE WHEN prize_kind = 'secreto' THEN 1 ELSE 0 END), 0) AS secret
       FROM sorte_spins WHERE prize_kind IN ${SORTE_WINNING_KINDS}`,
  );
  const secretRows = q<any>("SELECT * FROM sorte_secret_prizes ORDER BY slot");
  const slices = listSorteSlices();
  const totalWeight = sorteWeightTotal(slices);
  const settings = getSettings();
  const creditConfig = sorteCreditConfig(settings);
  const subOfferConfig = sorteSubOfferConfig(settings);
  const recentRows = q<any>(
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
  const spin = one<any>("SELECT * FROM sorte_spins WHERE id = ?", id);
  if (!spin) throw new HttpError(404, "Giro não encontrado.");
  if (!isSorteFulfillmentStatus(b.status)) throw new HttpError(400, "Status inválido.");
  const note = b.note !== undefined ? str(b.note, 500) : spin.admin_note;
  const fulfilledAt = b.status === "delivered" ? spin.fulfilled_at ?? now() : null;
  run(
    "UPDATE sorte_spins SET fulfillment_status = ?, fulfilled_at = ?, admin_note = ? WHERE id = ?",
    b.status,
    fulfilledAt,
    note ?? null,
    id,
  );
  audit(actor(c), "sorte.spin.status", "sorte_spin", id, { from: spin.fulfillment_status, to: b.status });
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
    run(
      `INSERT INTO sorte_secret_prizes (slot, label, description, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(slot) DO UPDATE SET label = excluded.label, description = excluded.description, updated_at = excluded.updated_at`,
      slot,
      label,
      description ?? null,
      now(),
    );
  }
  audit(actor(c), "sorte.secret.update", "sorte_secret_prize", undefined, { slots: slots.length });
  return c.json({ ok: true });
});

admin.put("/sorte/wheel", async (c) => {
  const b = await bodyOf(c);
  const raw = Array.isArray(b.slices) ? b.slices : null;
  if (!raw) throw new HttpError(400, "Envie a lista de fatias da roleta.");
  if (raw.length < 1) throw new HttpError(400, "A roleta precisa de pelo menos 1 fatia.");
  if (raw.length > 200) throw new HttpError(400, "A roleta aceita no máximo 200 fatias.");
  const usedIds = new Set<string>();
  const slices: SorteSlice[] = raw.map((item: any, index: number) => {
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
  db.transaction(() => {
    run("DELETE FROM sorte_prizes");
    slices.forEach((slice, position) => {
      run(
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
    });
  })();
  audit(actor(c), "sorte.wheel.update", "sorte_prizes", undefined, { count: slices.length });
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
  saveSettings({
    [SORTE_SETTING_CREDIT_CENTS]: String(creditCents),
    [SORTE_SETTING_PACKS]: packs.join(","),
  });
  audit(actor(c), "sorte.credits.update", "platform_settings", undefined, { creditCents, packs });
  return c.json({ ok: true, creditCents, packs });
});

admin.put("/sorte/sub-offer", async (c) => {
  const b = await bodyOf(c);
  const enabled = b.enabled === true || b.enabled === 1 || b.enabled === "1";
  const percent = parseSorteSubOfferPercent(b.percent);
  if (percent === null) throw new HttpError(400, "Informe o desconto da oferta entre 1% e 90%.");
  const credits = parseSorteSubOfferCredits(b.credits);
  if (credits === null) throw new HttpError(400, "Informe de 1 a 1000 créditos na oferta.");
  saveSettings({
    [SORTE_SETTING_SUB_OFFER_ENABLED]: enabled ? "1" : "0",
    [SORTE_SETTING_SUB_OFFER_PERCENT]: String(percent),
    [SORTE_SETTING_SUB_OFFER_CREDITS]: String(credits),
  });
  audit(actor(c), "sorte.suboffer.update", "platform_settings", undefined, { enabled, percent, credits });
  return c.json({ ok: true, enabled, percent, credits });
});

admin.delete("/sorte/spins/:id", async (c) => {
  const id = c.req.param("id");
  const spin = one<any>("SELECT * FROM sorte_spins WHERE id = ?", id);
  if (!spin) throw new HttpError(404, "Giro não encontrado.");
  run("DELETE FROM sorte_spins WHERE id = ?", id);
  audit(actor(c), "sorte.spin.delete", "sorte_spin", id, { prizeKey: spin.prize_key, userId: spin.user_id });
  return c.json({ ok: true });
});

/* ------------------------------ subscriptions ----------------------------- */

admin.get("/subscriptions", async (c) => {
  const rows = q<any>(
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
  return c.json({
    subscriptions: rows.map((s) => ({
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
      payments: q<any>("SELECT * FROM subscription_payments WHERE subscription_id = ? ORDER BY created_at", s.id).map((p) => ({
        id: p.id,
        amount: toBRL(p.amount_cents),
        kind: p.kind,
        status: p.status,
        dueAt: p.due_at,
        paidAt: p.paid_at,
      })),
    })),
  });
});

admin.post("/subscriptions/:id/confirm", async (c) => {
  const id = c.req.param("id");
  const sub = one<any>("SELECT * FROM subscriptions WHERE id = ?", id);
  if (!sub) throw new HttpError(404, "Assinatura não encontrada.");
  if (sub.status === "active") throw new HttpError(400, "Assinatura já está ativa.");
  const t = now();
  const end = new Date(Date.now() + 30 * 86400_000).toISOString();

  const tx = one<any>("SELECT * FROM subscriptions WHERE user_id = ? AND status = 'active' AND id != ?", sub.user_id, id);
  // Cancel the previously active subscription BEFORE activating the new one,
  // otherwise the partial unique index idx_subs_one_active (one active per user)
  // is violated and the confirmation fails.
  if (tx) run("UPDATE subscriptions SET status = 'cancelled', cancelled_at = ? WHERE id = ?", t, tx.id);
  run(
    "UPDATE subscriptions SET status = 'active', started_at = ?, current_period_start = ?, current_period_end = ?, next_renewal_at = ?, cancelled_at = NULL WHERE id = ?",
    t,
    t,
    end,
    end,
    id,
  );
  run(
    "UPDATE subscription_payments SET status = 'confirmed', paid_at = ? WHERE subscription_id = ? AND status = 'pending' AND kind IN ('subscription','upgrade_upfront')",
    t,
    id,
  );
  audit(actor(c), "subscription.confirm", "subscription", id, { plan: sub.plan_id, previous: tx?.id ?? null });
  return c.json({ ok: true });
});

admin.post("/subscriptions/:id/cancel", async (c) => {
  const id = c.req.param("id");
  const sub = one<any>("SELECT * FROM subscriptions WHERE id = ?", id);
  if (!sub) throw new HttpError(404, "Assinatura não encontrada.");
  run("UPDATE subscriptions SET status = 'cancelled', cancelled_at = ? WHERE id = ?", now(), id);
  run("UPDATE subscription_payments SET status = 'cancelled' WHERE subscription_id = ? AND status = 'pending'", id);
  audit(actor(c), "subscription.cancel", "subscription", id);
  return c.json({ ok: true });
});

admin.delete("/subscriptions/:id", async (c) => {
  const me = actor(c);
  if (me.role !== "superadmin" && me.role !== "admin") throw new HttpError(403, "Apenas administradores podem apagar assinaturas.");
  const id = c.req.param("id");
  const sub = one<any>("SELECT * FROM subscriptions WHERE id = ?", id);
  if (!sub) throw new HttpError(404, "Assinatura não encontrada.");
  const tx = db.transaction(() => {
    run("DELETE FROM subscription_payments WHERE subscription_id = ?", id);
    run("DELETE FROM subscriptions WHERE id = ?", id);
  });
  tx();
  audit(me, "subscription.delete", "subscription", id, { userId: sub.user_id, planId: sub.plan_id });
  return c.json({ ok: true });
});

admin.patch("/payments/:id", async (c) => {
  const b = await bodyOf(c);
  const id = c.req.param("id");
  if (!one("SELECT id FROM subscription_payments WHERE id = ?", id)) throw new HttpError(404, "Pagamento não encontrado.");
  const status = ["pending", "confirmed", "failed", "refunded", "cancelled"].includes(b.status) ? b.status : "pending";
  run("UPDATE subscription_payments SET status = ?, paid_at = ? WHERE id = ?", status, status === "confirmed" ? now() : null, id);
  audit(actor(c), "payment.status", "subscription_payment", id, { status });
  return c.json({ ok: true });
});

/* --------------------------------- settings ------------------------------- */

admin.get("/settings", (c) => {
  const settings = getSettings();
  return c.json({ settings, rules: pricingRules() });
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
  saveSettings(patch);
  audit(actor(c), "settings.update", "platform_settings", "global", Object.keys(patch));
  return c.json({ settings: getSettings() });
});

admin.get("/logs", (c) => {
  return c.json({ logs: q<any>("SELECT * FROM admin_logs ORDER BY created_at DESC LIMIT 200") });
});

/* ------------------------------ two-factor auth ---------------------------- */

admin.get("/security", (c) => {
  const me = actor(c);
  const row = totpRow(me.id);
  return c.json({
    enabled: !!row && row.enabled === 1,
    pending: !!row && row.enabled === 0,
    backupCodesLeft: backupCodesLeft(me.id),
    account: me.email,
    issuer: getSettings().platform_name || "postsallay",
  });
});

admin.post("/security/setup", async (c) => {
  const me = actor(c);
  if (twoFactorEnabled(me.id)) {
    throw new HttpError(400, "A verificação em duas etapas já está ativa. Desative antes de configurar de novo.");
  }
  const secret = generateTotpSecret();
  run(
    `INSERT INTO user_totp (user_id, secret, enabled, backup_codes, created_at) VALUES (?, ?, 0, '[]', ?)
     ON CONFLICT(user_id) DO UPDATE SET secret = excluded.secret, enabled = 0, backup_codes = '[]', created_at = excluded.created_at`,
    me.id,
    secret,
    now(),
  );
  const issuer = getSettings().platform_name || "postsallay";
  audit(me, "security.2fa.setup", "profile", me.id);
  return c.json({ secret, otpauthUrl: otpauthUrl(issuer, me.email, secret), issuer, account: me.email });
});

admin.post("/security/enable", async (c) => {
  const me = actor(c);
  const b = await bodyOf(c);
  const row = totpRow(me.id);
  if (!row) throw new HttpError(400, "Inicie a configuração antes de confirmar o código.");
  if (row.enabled === 1) throw new HttpError(400, "A verificação em duas etapas já está ativa.");
  if (!verifyTotp(row.secret, str(b.code, 12))) {
    throw new HttpError(400, "Código inválido. Confira o app autenticador e informe o código atual de 6 dígitos.");
  }
  run("UPDATE user_totp SET enabled = 1, confirmed_at = ? WHERE user_id = ?", now(), me.id);
  const codes = issueBackupCodes(me.id);
  audit(me, "security.2fa.enable", "profile", me.id);
  return c.json({ enabled: true, backupCodes: codes });
});

admin.post("/security/disable", async (c) => {
  const me = actor(c);
  const b = await bodyOf(c);
  const row = totpRow(me.id);
  if (!row || row.enabled !== 1) throw new HttpError(400, "A verificação em duas etapas não está ativa.");
  const okPassword = await Bun.password.verify(String(b.password ?? ""), me.password_hash);
  if (!okPassword) throw new HttpError(401, "Senha incorreta.");
  if (!verifyTotp(row.secret, str(b.code, 12))) {
    throw new HttpError(401, "Código do app autenticador inválido.");
  }
  run("DELETE FROM user_totp WHERE user_id = ?", me.id);
  audit(me, "security.2fa.disable", "profile", me.id);
  return c.json({ enabled: false });
});

admin.post("/security/backup-codes", async (c) => {
  const me = actor(c);
  const b = await bodyOf(c);
  if (!twoFactorEnabled(me.id)) {
    throw new HttpError(400, "Ative a verificação em duas etapas primeiro.");
  }
  if (!checkSecondFactor(me.id, str(b.code, 24))) {
    throw new HttpError(401, "Código inválido. Use o app autenticador para gerar novos códigos de recuperação.");
  }
  const codes = issueBackupCodes(me.id);
  audit(me, "security.2fa.backup_codes", "profile", me.id, { count: codes.length });
  return c.json({ backupCodes: codes });
});

admin.get("/catalog-preview", async (c) => {
  const user = await requireAdmin(c);
  return c.json({ catalog: buildCatalog(user) });
});
