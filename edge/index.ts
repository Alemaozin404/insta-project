// API na borda (Cloudflare Workers + D1).
//
// Etapa 1: camada de banco e rotas públicas de leitura.
// Etapa 2: cadastro, login, sessão por cookie e perfil.
// Etapa 3: pedidos, assinaturas e cupons.
// Etapa 4: gamificação, colaboradores e prêmio mensal.
// Etapa 5: administração.

import { Hono } from "hono";
import { makeDb, now, uuid, type Db } from "./db";
import { SCHEMA_SQL, SEED_SQL } from "./generated";
import {
  activePopups,
  activePopupsWithDb,
  activePromotions,
  activePromotionsWithDb,
  activeSubscriptionWithDb,
  buildCatalogWithDb,
  normalizeChannel,
  deliveryHoursByPlanWithDb,
  getFaqWithDb,
  getSettingsWithDb,
  noPlanDeliveryHoursWithDb,
  plansWithDb,
  pricingRulesWithDb,
  publicPlan,
  publicUser,
  setDb,
  toBRL,
  whatsappLink,
  type User,
} from "./core";
import {
  HttpError,
  SESSION_COOKIE,
  assertEmail,
  assertPassword,
  auditWithDb,
  clientIp,
  createSessionWithDb,
  currentUserWithDb,
  destroySessionWithDb,
  normalizeInstagram,
  rateLimitWithDb,
  requireUserWithDb,
  setAuthDb,
  str,
  twoFactorEnabledWithDb,
} from "./auth";
import { hashPassword, verifyPassword } from "./passwords";
import {
  cancelSubscriptionWithDb,
  computeOrderWithDb,
  createOrderWithDb,
  orderWithItems,
  quoteUpgradeWithDb,
  requestSubscriptionWithDb,
  setCommerceDb,
  subscriptionPayloadWithDb,
  upgradeSubscriptionWithDb,
} from "./commerce";
import { cartTouchWithDb, couponsMineWithDb, setCouponsDb } from "./coupons";
import { gamification, setGamificationDb } from "./gamification";
import { collaborators, setCollaboratorsDb } from "./collaborators";
import { affiliates, setAffiliatesDb } from "./affiliates";
import { admin, setAdminDb } from "./admin";
import { gamificationAdmin, setGamificationAdminDb } from "./admin-gamification";
import { cachedInstagram, lookupInstagram } from "../server/instagram";
import { emailConfigured, passwordResetEmail, publicOrigin, sendEmail } from "./email";

type Bindings = {
  DB: any;
  ASSETS: { fetch: (request: Request) => Promise<Response> };
  BREVO_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_FROM_NAME?: string;
  APP_ORIGIN?: string;
};

const SEED_MARKER = "edge_d1_schema_v1";
const TAX_MARKER = "taxes_default_6";
const DELIVERY_MARKER = "plan_delivery_hours_v1";
const AFFILIATE_MARKER = "collaborator_affiliates_v1";
const AFFILIATE_REWARDS_MARKER = "affiliate_rewards_v1";
const TIKTOK_CHANNEL_MARKER = "tiktok_channel_v1";
/** Imposto padrão incluído nos preços, enquanto ninguém define no painel. */
const DEFAULT_TAXES_PERCENT = 6;
async function prepare(db: Db, signal?: AbortSignal) {
  const marker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", SEED_MARKER)
    .catch(() => null);

  if (!marker) {
    for (const sql of SCHEMA_SQL) {
      if (signal?.aborted) return;
      try {
        await db.exec(sql);
      } catch (err) {
        if (signal?.aborted || err?.message?.includes("has since ended")) return;
        throw err;
      }
    }
    for (const sql of SEED_SQL) {
      if (signal?.aborted) return;
      try {
        await db.exec(sql);
      } catch (err) {
        if (signal?.aborted || err?.message?.includes("has since ended")) return;
        throw err;
      }
    }
    try {
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        SEED_MARKER,
        now(),
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  const taxMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", TAX_MARKER)
    .catch(() => null);
  if (!taxMarker) {
    if (signal?.aborted) return;
    await db.run(
      "UPDATE pricing_rules SET taxes_percent = ?, updated_at = ? WHERE id = 'default' AND taxes_percent = 0",
      DEFAULT_TAXES_PERCENT,
      now(),
    ).catch((err) => {
      if (!signal?.aborted && !err?.message?.includes("has since ended")) throw err;
    });
    await db.run(
      "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
      TAX_MARKER,
      now(),
    ).catch((err) => {
      if (!signal?.aborted && !err?.message?.includes("has since ended")) throw err;
    });
  }

  const deliveryMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", DELIVERY_MARKER)
    .catch(() => null);
  if (!deliveryMarker) {
    if (signal?.aborted) return;
    await db.run("ALTER TABLE subscription_plans ADD COLUMN delivery_hours INTEGER").catch(() => null);
    await db.run("UPDATE subscription_plans SET delivery_hours = 12 WHERE slug = 'essencial' AND delivery_hours IS NULL").catch((err) => {
      if (!signal?.aborted && !err?.message?.includes("has since ended")) throw err;
    });
    await db.run("UPDATE subscription_plans SET delivery_hours = 6 WHERE slug = 'premium' AND delivery_hours IS NULL").catch((err) => {
      if (!signal?.aborted && !err?.message?.includes("has since ended")) throw err;
    });
    await db.run(
      "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
      DELIVERY_MARKER,
      now(),
    ).catch((err) => {
      if (!signal?.aborted && !err?.message?.includes("has since ended")) throw err;
    });
  }

  const affiliateMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", AFFILIATE_MARKER)
    .catch(() => null);
  if (!affiliateMarker) {
    if (signal?.aborted) return;
    for (const sql of [
      `CREATE TABLE IF NOT EXISTS collaborator_affiliates (
        id TEXT PRIMARY KEY,
        collaborator_id TEXT NOT NULL REFERENCES collaborators(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        code TEXT NOT NULL UNIQUE,
        commission_percent REAL NOT NULL DEFAULT 5,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (collaborator_id, user_id)
      )`,
      "CREATE INDEX IF NOT EXISTS idx_affiliates_collaborator ON collaborator_affiliates(collaborator_id)",
      "CREATE INDEX IF NOT EXISTS idx_affiliates_user ON collaborator_affiliates(user_id)",
      `CREATE TABLE IF NOT EXISTS affiliate_commissions (
        id TEXT PRIMARY KEY,
        affiliate_id TEXT NOT NULL REFERENCES collaborator_affiliates(id) ON DELETE CASCADE,
        collaborator_id TEXT NOT NULL,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        user_id TEXT,
        order_total_cents INTEGER NOT NULL,
        base_cents INTEGER NOT NULL,
        commission_cents INTEGER NOT NULL,
        percent REAL NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (affiliate_id, order_id)
      )`,
      "CREATE INDEX IF NOT EXISTS idx_affiliate_commissions_affiliate ON affiliate_commissions(affiliate_id)",
      "CREATE INDEX IF NOT EXISTS idx_affiliate_commissions_order ON affiliate_commissions(order_id)",
    ]) {
      if (signal?.aborted) return;
      try {
        await db.exec(sql);
      } catch (err) {
        if (signal?.aborted || err?.message?.includes("has since ended")) return;
        throw err;
      }
    }
    await db.run("ALTER TABLE orders ADD COLUMN affiliate_id TEXT").catch(() => null);
    await db.run(
      "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
      AFFILIATE_MARKER,
      now(),
    ).catch((err) => {
      if (!signal?.aborted && !err?.message?.includes("has since ended")) throw err;
    });
  }

  const rewardsMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", AFFILIATE_REWARDS_MARKER)
    .catch(() => null);
  if (!rewardsMarker) {
    if (signal?.aborted) return;
    for (const sql of [
      `CREATE TABLE IF NOT EXISTS affiliate_milestones (
        id TEXT PRIMARY KEY,
        affiliate_id TEXT NOT NULL REFERENCES collaborator_affiliates(id) ON DELETE CASCADE,
        milestone INTEGER NOT NULL,
        percent INTEGER NOT NULL,
        coupon_id TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        UNIQUE (affiliate_id, milestone)
      )`,
      "CREATE INDEX IF NOT EXISTS idx_affiliate_milestones_affiliate ON affiliate_milestones(affiliate_id)",
      `CREATE TABLE IF NOT EXISTS affiliate_prizes (
        id TEXT PRIMARY KEY,
        affiliate_id TEXT NOT NULL REFERENCES collaborator_affiliates(id) ON DELETE CASCADE,
        collaborator_id TEXT NOT NULL,
        goal INTEGER NOT NULL,
        prize_type TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'released',
        released_at TEXT,
        claimed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (affiliate_id, goal)
      )`,
      "CREATE INDEX IF NOT EXISTS idx_affiliate_prizes_affiliate ON affiliate_prizes(affiliate_id)",
      "CREATE INDEX IF NOT EXISTS idx_orders_affiliate ON orders(affiliate_id)",
    ]) {
      if (signal?.aborted) return;
      try {
        await db.exec(sql);
      } catch (err) {
        if (signal?.aborted || err?.message?.includes("has since ended")) return;
        throw err;
      }
    }
    await db.run(
      "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
      AFFILIATE_REWARDS_MARKER,
      now(),
    ).catch((err) => {
      if (!signal?.aborted && !err?.message?.includes("has since ended")) throw err;
    });
  }

  const tiktokMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", TIKTOK_CHANNEL_MARKER)
    .catch(() => null);
  if (!tiktokMarker) {
    if (signal?.aborted) return;
    for (const sql of [
      "ALTER TABLE catalog_categories ADD COLUMN channel TEXT NOT NULL DEFAULT 'instagram'",
      "ALTER TABLE coupons ADD COLUMN channel TEXT NOT NULL DEFAULT 'instagram'",
      "ALTER TABLE promotions ADD COLUMN channel TEXT NOT NULL DEFAULT 'instagram'",
      "ALTER TABLE popups ADD COLUMN channel TEXT NOT NULL DEFAULT 'instagram'",
      "ALTER TABLE orders ADD COLUMN channel TEXT NOT NULL DEFAULT 'instagram'",
    ]) {
      if (signal?.aborted) return;
      try {
        await db.exec(sql);
      } catch {
        // coluna já existe
      }
    }

    const t = now();
    const categories = [
      {
        slug: "tiktok-seguidores",
        name: "Seguidores",
        description: "Aumente sua audiência no TikTok com pacotes progressivos.",
        icon: "users",
        product: "Seguidores no TikTok",
        quantities: [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
        prices: [690, 1290, 1890, 2490, 3090, 3690, 4290, 4890, 5490, 6090],
        costs: [350, 650, 950, 1250, 1550, 1850, 2150, 2450, 2750, 3050],
      },
      {
        slug: "tiktok-curtidas",
        name: "Curtidas",
        description: "Mais engajamento nos seus vídeos do TikTok.",
        icon: "heart",
        product: "Curtidas no TikTok",
        quantities: [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
        prices: [80, 150, 220, 290, 360, 430, 500, 570, 640, 710],
        costs: [25, 50, 75, 100, 125, 150, 175, 200, 225, 250],
      },
      {
        slug: "tiktok-visualizacoes",
        name: "Visualizações",
        description: "Impulsione a entrega dos seus vídeos no TikTok.",
        icon: "play",
        product: "Visualizações no TikTok",
        quantities: [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000],
        prices: [49, 89, 129, 169, 209, 249, 289, 329, 369, 409],
        costs: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
      },
    ];
    try {
      for (let ci = 0; ci < categories.length; ci += 1) {
        const cat = categories[ci];
        const catId = `tt-cat-${cat.slug}`;
        const prodId = `tt-prod-${cat.slug}`;
        await db.run(
          `INSERT OR IGNORE INTO catalog_categories (id, slug, name, description, icon, image_url, sort_order, active, created_at, channel)
           VALUES (?, ?, ?, ?, ?, NULL, ?, 1, ?, 'tiktok')`,
          catId,
          cat.slug,
          cat.name,
          cat.description,
          cat.icon,
          ci,
          t,
        );
        await db.run(
          `INSERT OR IGNORE INTO catalog_products (id, category_id, name, slug, description, image_url, active, featured, sort_order, created_at)
           VALUES (?, ?, ?, ?, ?, NULL, 1, ?, 0, ?)`,
          prodId,
          catId,
          cat.product,
          cat.slug,
          cat.description,
          ci === 0 ? 1 : 0,
          t,
        );
        for (let i = 0; i < cat.quantities.length; i += 1) {
          const quantity = cat.quantities[i];
          const price = cat.prices[i];
          const offer = quantity === (ci === 2 ? 5000 : 500);
          const promo = offer ? Math.round(price * 0.9) : null;
          await db.run(
            `INSERT OR IGNORE INTO catalog_packages
               (id, product_id, quantity, original_price_cents, promo_price_cents, cost_cents, extra_fee_cents,
                essential_discount, premium_discount, active, is_new, is_offer, offer_ends_at, popularity, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?, NULL, ?, ?, ?, ?)`,
            `tt-pkg-${cat.slug}-${quantity}`,
            prodId,
            quantity,
            price,
            promo,
            cat.costs[i],
            Math.round(price * 0.05),
            quantity === 100 ? 1 : 0,
            offer ? 1 : 0,
            quantity,
            i,
            t,
            t,
          );
        }
      }

      await db.run(
        `INSERT OR IGNORE INTO promotions (id, name, description, banner_text, category_id, discount_percent, starts_at, ends_at, max_uses, uses, audience, status, created_at, channel)
         VALUES ('tt-promo-seguidores', 'Semana TikTok', 'Desconto especial nos pacotes de seguidores do TikTok.', '10% OFF em pacotes TikTok selecionados', 'tt-cat-tiktok-seguidores', 10, NULL, NULL, NULL, 0, 'all', 'active', ?, 'tiktok')`,
        t,
      );
      await db.run(
        `INSERT OR IGNORE INTO promotions (id, name, description, banner_text, category_id, discount_percent, starts_at, ends_at, max_uses, uses, audience, status, created_at, channel)
         VALUES ('tt-promo-visualizacoes', 'Vídeos em alta', 'Impulsione suas visualizações no TikTok com oferta especial.', 'Até 15% OFF em visualizações TikTok', 'tt-cat-tiktok-visualizacoes', 15, NULL, NULL, NULL, 0, 'all', 'active', ?, 'tiktok')`,
        t,
      );

      await db.run(
        `INSERT OR IGNORE INTO coupons
           (id, code, type, value, starts_at, ends_at, max_uses, max_uses_per_user, min_purchase_cents, category_id,
            required_plan_id, eligible, requires_approval, first_purchase_only, status, description, campaign_name,
            benefit_type, special_benefit, distribution, eligibility_json, created_at, updated_at, channel)
         VALUES ('tt-coupon-10', 'TIKTOK10', 'percent', 10, NULL, NULL, NULL, 1, 0, NULL, NULL, 'all', 0, 0, 'active',
                 '10% de desconto nos serviços TikTok', 'Cupom TikTok', 'percent', NULL, NULL, '{}', ?, ?, 'tiktok')`,
        t,
        t,
      );
      await db.run(
        `INSERT OR IGNORE INTO coupons
           (id, code, type, value, starts_at, ends_at, max_uses, max_uses_per_user, min_purchase_cents, category_id,
            required_plan_id, eligible, requires_approval, first_purchase_only, status, description, campaign_name,
            benefit_type, special_benefit, distribution, eligibility_json, created_at, updated_at, channel)
         VALUES ('tt-coupon-15', 'TIKTOK15', 'percent', 15, NULL, NULL, NULL, 1, 3000, NULL, NULL, 'all', 0, 0, 'active',
                 '15% de desconto em pedidos TikTok acima de R$ 30', 'Cupom TikTok', 'percent', NULL, NULL, '{}', ?, ?, 'tiktok')`,
        t,
        t,
      );

      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        TIKTOK_CHANNEL_MARKER,
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Preços do catálogo TikTok: valor da tabela como preço promocional e o
  // dobro como preço normal ("de" riscado). Roda uma vez; depois o painel manda.
  const igNoDiscountsMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "instagram_no_discounts_v1")
    .catch(() => null);
  if (!igNoDiscountsMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      // Instagram não tem desconto de oferta: mantém o preço atual e remove o
      // preço riscado, a marcação de oferta e as promoções ativas do canal.
      await db.run(
        `UPDATE catalog_packages
            SET original_price_cents = CASE
                  WHEN promo_price_cents IS NOT NULL AND promo_price_cents > 0 THEN promo_price_cents
                  ELSE original_price_cents
                END,
                promo_price_cents = NULL,
                is_offer = 0,
                updated_at = ?
          WHERE product_id IN (
            SELECT p.id FROM catalog_products p
              JOIN catalog_categories c ON c.id = p.category_id
             WHERE c.channel = 'instagram'
          )`,
        t,
      );
      await db.run(
        "UPDATE promotions SET status = 'inactive' WHERE channel = 'instagram' AND status = 'active'",
      );
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "instagram_no_discounts_v1",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  const tiktokPricesMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "tiktok_prices_v2")
    .catch(() => null);
  if (!tiktokPricesMarker) {
    if (signal?.aborted) return;
    const tables: Record<string, { quantities: number[]; prices: number[] }> = {
      "tiktok-seguidores": {
        quantities: [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
        prices: [141, 283, 424, 566, 707, 849, 990, 1132, 1273, 1415],
      },
      "tiktok-visualizacoes": {
        quantities: [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000],
        prices: [54, 108, 162, 216, 270, 324, 378, 432, 486, 540],
      },
      "tiktok-curtidas": {
        quantities: [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
        prices: [44, 89, 134, 179, 224, 268, 313, 358, 403, 448],
      },
    };
    try {
      const t = now();
      for (const [slug, table] of Object.entries(tables)) {
        for (let i = 0; i < table.quantities.length; i += 1) {
          const qty = table.quantities[i];
          const price = table.prices[i];
          await db.run(
            `UPDATE catalog_packages
                SET original_price_cents = ?, promo_price_cents = ?, cost_cents = ?, extra_fee_cents = ?,
                    is_offer = 1, active = 1, updated_at = ?
              WHERE id = ?`,
            price * 2,
            price,
            Math.round(price * 0.5),
            Math.round(price * 0.05),
            t,
            `tt-pkg-${slug}-${qty}`,
          );
        }
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "tiktok_prices_v2",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Preços normais do TikTok: o dobro da tabela, sem preço promocional nem
  // marcação de oferta. Roda uma vez; depois o painel manda.
  const tiktokPricesV3Marker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "tiktok_prices_v3")
    .catch(() => null);
  if (!tiktokPricesV3Marker) {
    if (signal?.aborted) return;
    const tables: Record<string, { quantities: number[]; prices: number[] }> = {
      "tiktok-seguidores": {
        quantities: [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
        prices: [141, 283, 424, 566, 707, 849, 990, 1132, 1273, 1415],
      },
      "tiktok-visualizacoes": {
        quantities: [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000],
        prices: [54, 108, 162, 216, 270, 324, 378, 432, 486, 540],
      },
      "tiktok-curtidas": {
        quantities: [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
        prices: [44, 89, 134, 179, 224, 268, 313, 358, 403, 448],
      },
    };
    try {
      const t = now();
      for (const [slug, table] of Object.entries(tables)) {
        for (let i = 0; i < table.quantities.length; i += 1) {
          const qty = table.quantities[i];
          const price = table.prices[i];
          await db.run(
            `UPDATE catalog_packages
                SET original_price_cents = ?, promo_price_cents = NULL, is_offer = 0,
                    cost_cents = ?, extra_fee_cents = ?, active = 1, updated_at = ?
              WHERE id = ?`,
            price * 2,
            Math.round(price * 0.5),
            Math.round(price * 0.05),
            t,
            `tt-pkg-${slug}-${qty}`,
          );
        }
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "tiktok_prices_v3",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Preços normais do TikTok com aumento permanente de 25% (tabela × 2,5).
  // A oferta de 15% do fim de semana é aplicada em memória, só sábado e domingo.
  const tiktokPricesV4Marker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "tiktok_prices_v4")
    .catch(() => null);
  if (!tiktokPricesV4Marker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.run(
        `UPDATE catalog_packages
            SET original_price_cents = CAST((original_price_cents * 5 + 2) / 4 AS INTEGER),
                promo_price_cents = NULL,
                is_offer = 0,
                updated_at = ?
          WHERE product_id IN (
            SELECT p.id FROM catalog_products p
              JOIN catalog_categories c ON c.id = p.category_id
             WHERE c.channel = 'tiktok'
          )`,
        t,
      );
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "tiktok_prices_v4",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Oferta de fim de semana do TikTok: um único banner de 15% OFF, visível só
  // no sábado e no domingo. As promoções antigas do TikTok saem do ar.
  const tiktokWeekendMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "tiktok_weekend_offer_v1")
    .catch(() => null);
  if (!tiktokWeekendMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.run(
        "UPDATE promotions SET status = 'inactive' WHERE channel = 'tiktok' AND id IN ('tt-promo-seguidores', 'tt-promo-visualizacoes')",
      );
      await db.run(
        `INSERT OR REPLACE INTO promotions
           (id, name, description, banner_text, category_id, discount_percent, starts_at, ends_at, max_uses, uses, audience, status, created_at, channel)
         VALUES ('tt-promo-fim-de-semana', 'Oferta de fim de semana', '15% de desconto automático em todos os serviços do TikTok, todo sábado e domingo.', '15% OFF em todo o TikTok sábado e domingo', NULL, 15, NULL, NULL, NULL, 0, 'all', 'active', ?, 'tiktok')`,
        t,
      );
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "tiktok_weekend_offer_v1",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }
}

const app = new Hono<{ Bindings: Bindings }>();

app.onError((err: any, c) => {
  const signal = (c as any).req?.signal;
  const aborted =
    signal?.aborted === true ||
    err?.name === "AbortError" ||
    err?.name === "CanceledError" ||
    err?.message?.includes("has since ended") ||
    err?.message?.includes("cross request");

  if (aborted) {
    console.warn("[edge] requisição cancelada, ignorando erro.");
    return;
  }

  const sendError = (statusCode: number, message: string, details?: unknown) => {
    const body = details !== undefined
      ? JSON.stringify({ error: message, details })
      : JSON.stringify({ error: message });
    try {
      return c.body(body, statusCode as any, { "content-type": "application/json; charset=utf-8" });
    } catch (sendErr) {
      if (signal?.aborted || sendErr?.message?.includes("has since ended")) {
        console.warn("[edge] envio de erro cancelado, ignorando.");
        return;
      }
      throw sendErr;
    }
  };

  if (err instanceof HttpError) {
    return sendError(err.status, err.message, err.details);
  }
  console.error("[edge]", c.req.path, err?.message ?? err);
  return sendError(500, err?.message ?? "Erro interno. Tente novamente em instantes.");
});

app.use("/api/*", async (c, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    if (origin) {
      const host = c.req.header("host");
      let sameOrigin = false;
      try {
        sameOrigin = new URL(origin).host === host;
      } catch {
        sameOrigin = false;
      }
      if (!sameOrigin) return c.json({ error: "Origem não permitida." }, 403);
    }
  }
  await next();
});

// Banco por requisição, sem variável global compartilhada entre requests.
app.use("/api/*", async (c, next) => {
  const signal = (c as any).req?.signal;
  const db = makeDb(c.env.DB);
  setDb(db);
  setAuthDb(db);
  setCommerceDb(db);
  setCouponsDb(db);
  setGamificationDb(db);
  setCollaboratorsDb(db);
  setAffiliatesDb(db);
  setAdminDb(db);
  setGamificationAdminDb(db);
  try {
    await prepare(db, signal);
  } catch (err) {
    const aborted =
      signal?.aborted === true ||
      err?.name === "AbortError" ||
      err?.name === "CanceledError" ||
      err?.message?.includes("has since ended") ||
      err?.message?.includes("cross request");
    if (aborted) {
      console.warn("[edge] prepare cancelado, ignorando.");
      return;
    }
    throw err;
  }
  (c as any).db = db;
  await next();
});

app.get("/api/health", (c) => {
  const db = (c as any).db as Db | undefined;
  if (!db) return c.json({ ok: false, error: "Banco indisponível." }, 503);
  return c.json({ ok: true, at: now(), edge: true });
});

/* -------------------------------- bootstrap ------------------------------- */

app.get("/api/bootstrap", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  try {
  const channel = normalizeChannel(c.req.header("x-channel") ?? c.req.query("channel"));
  const user = await currentUserWithDb(db, c);
  const sub = user ? await activeSubscriptionWithDb(db, user.id) : null;

  const settings = await getSettingsWithDb(db);
  const catalog = await buildCatalogWithDb(db, user, sub, channel);
  const planRows = await plansWithDb(db);
  const planDeliveryHours = await deliveryHoursByPlanWithDb(db);
  const withoutPlanHours = await noPlanDeliveryHoursWithDb(db);
  const rules = await pricingRulesWithDb(db);
  const faq = await getFaqWithDb(db);
  const promotions = await activePromotionsWithDb(db, channel);
  const popups = await activePopupsWithDb(db, sub, channel);

  return c.json({
    channel,
    settings: {
      platformName: settings.platform_name,
      logoUrl: settings.logo_url,
      faviconUrl: settings.favicon_url,
      colorPrimary: settings.color_primary,
      colorAccent: settings.color_accent,
      colorHighlight: settings.color_highlight,
      whatsappConfigured: !!whatsappLink(settings.whatsapp_number, "x"),
      supportEmail: settings.support_email,
      instagramUrl: settings.instagram_url,
      tiktokUrl: settings.tiktok_url,
      heroEyebrow: settings.hero_eyebrow,
      heroTitle: settings.hero_title,
      heroSubtitle: settings.hero_subtitle,
      heroPrimaryLabel: settings.hero_primary_label,
      heroSecondaryLabel: settings.hero_secondary_label,
      heroBadge: settings.hero_badge,
      heroImageUrl: settings.hero_image_url,
      noticeBar: settings.notice_bar,
      seoTitle: settings.seo_title,
      seoDescription: settings.seo_description,
      checkoutNotice: settings.checkout_notice,
      terms: settings.terms_text,
      privacy: settings.privacy_text,
    },
    catalog,
    plans: planRows.filter((p) => p.active).map(publicPlan),
    faq,
    promotions: promotions.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      bannerText: p.banner_text,
      discountPercent: p.discount_percent,
      categoryId: p.category_id,
      endsAt: p.ends_at,
    })),
    popups,
    pricing: {
      essentialDiscount: rules.essential_discount,
      premiumDiscount: rules.premium_discount,
      allowStacking: !!rules.allow_stacking,
      upgradeDiscount: rules.upgrade_discount,
      upgradeUpfrontSplit: rules.upgrade_upfront_split,
      taxesPercent: rules.taxes_percent,
      deliveryHours: {
        withoutPlan: withoutPlanHours,
        byPlanSlug: planDeliveryHours,
      },
    },
    user: user ? publicUser(user) : null,
    accountBlocked: false,
    subscription: sub
      ? {
          planName: sub.plan_name,
          planSlug: sub.plan_slug,
          planId: sub.plan_id,
          discountPercent: sub.discount_percent,
          periodEnd: sub.current_period_end,
        }
      : null,
  });
  } catch (err) {
    const signal = (c as any).req?.signal;
    if (signal?.aborted === true) {
      console.warn("[edge] bootstrap cancelado, ignorando.");
      return;
    }
    throw err;
  }
});

/* ---------------------------------- auth ---------------------------------- */

app.post("/api/auth/register", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const body = await c.req.json().catch(() => ({}));
  await rateLimitWithDb(db, `register:${clientIp(c)}`, 8, 10 * 60_000);

  const name = str(body.name, 80);
  if (name.length < 3) throw new HttpError(400, "Informe seu nome completo.");
  const email = assertEmail(body.email);
  const password = assertPassword(body.password);
  if (body.confirmPassword !== undefined && body.confirmPassword !== password) {
    throw new HttpError(400, "As senhas não conferem.");
  }
  const instagram = normalizeInstagram(body.instagram);
  if (!instagram) throw new HttpError(400, "Informe um @ do Instagram válido (ex.: @seu.perfil).");

  if (await db.first("SELECT id FROM profiles WHERE email = ?", email)) {
    throw new HttpError(409, "Já existe uma conta com este e-mail.");
  }

  const id = uuid();
  const t = now();
  await db.run(
    `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, instagram_changes,
        instagram_changed_at, instagram_followers, instagram_checked_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'user', 'active', 1, ?, NULL, NULL, ?, ?)`,
    id,
    name,
    email,
    await hashPassword(password),
    instagram,
    t,
    t,
    t,
  );
  const user = await db.first<User>("SELECT * FROM profiles WHERE id = ?", id);
  if (!user) throw new HttpError(500, "Não foi possível criar a conta.");

  await createSessionWithDb(db, c, id);
  await auditWithDb(db, user, "auth.register", "profile", id);
  return c.json({ user: publicUser(user) }, 201);
});

app.post("/api/auth/login", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  await rateLimitWithDb(db, `login:${email}:${clientIp(c)}`, 8, 10 * 60_000);

  const user = await db.first<User>("SELECT * FROM profiles WHERE email = ?", email);
  const ok = user ? await verifyPassword(user.password_hash, String(body.password ?? "")) : false;
  if (!user || !ok) {
    await auditWithDb(db, null, "auth.login.failed", "profile", user?.id, { email });
    throw new HttpError(401, "E-mail ou senha inválidos.");
  }
  if (user.status !== "active") throw new HttpError(403, "Conta bloqueada. Fale com o atendimento.");

  // Sem bypass de 2FA: contas com autenticador ainda não entram nesta versão.
  if (await twoFactorEnabledWithDb(db, user.id)) {
    throw new HttpError(
      409,
      "Sua conta usa código do autenticador. A verificação de dois fatores ainda não está disponível nesta versão.",
    );
  }

  // Contas antigas (argon2id do Bun) continuam com o hash original: no Workers
  // a verificação usa 64 MiB de memória e somar o rehash na mesma requisição
  // pode derrubar a instância (502). Um passo pesado por login é o limite seguro.

  await createSessionWithDb(db, c, user.id);
  return c.json({ user: publicUser(user) });
});

app.get("/api/auth/me", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  let user: User | null;
  try {
    user = await currentUserWithDb(db, c);
  } catch (err) {
    const signal = (c as any).req?.signal;
    if (signal?.aborted === true) {
      console.warn("[edge] auth/me cancelado, ignorando.");
      return;
    }
    throw err;
  }
  if (!user) return c.json({ user: null, subscription: null });
  const subscription = await subscriptionPayloadWithDb(db, user.id);
  return c.json({ user: publicUser(user), subscription });
});

app.post("/api/auth/logout", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  await destroySessionWithDb(db, c);
  return c.json({ ok: true });
});

const randomToken = (bytes = 24) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

app.post("/api/auth/forgot", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  await rateLimitWithDb(db, `forgot:${email}`, 5, 15 * 60_000);
  await rateLimitWithDb(db, `forgot-ip:${clientIp(c)}`, 20, 15 * 60_000);

  const user = await db.first<User>("SELECT * FROM profiles WHERE email = ?", email);
  if (user) {
    const token = randomToken();
    await db.run(
      "INSERT INTO password_resets (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
      token,
      user.id,
      now(),
      new Date(Date.now() + 60 * 60_000).toISOString(),
    );

    // O link só sai por e-mail, nunca na resposta HTTP.
    const link = `${publicOrigin(c.env)}/redefinir-senha?token=${token}`;
    const mail = passwordResetEmail(user.name, link);
    const result = await sendEmail(c.env, { to: user.email, ...mail });
    if (!result.ok && !result.skipped) {
      console.error("[auth.forgot] falha no envio do e-mail", result.status, result.error);
    }
    await auditWithDb(db, user, "auth.forgot", "profile", user.id, {
      channel: result.ok ? "email" : result.skipped ? "email-not-configured" : "email-failed",
    });
  }

  return c.json({
    ok: true,
    message: "Se existir uma conta com este e-mail, um link de redefinição foi enviado.",
    resetUrl: null,
    localLinkEnabled: false,
    emailDeliveryConfigured: emailConfigured(c.env),
  });
});

app.post("/api/auth/reset", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const body = await c.req.json().catch(() => ({}));
  const token = str(body.token, 200);
  const password = assertPassword(body.password);

  const row = await db.first<{ user_id: string; expires_at: string; used_at: string | null }>(
    "SELECT * FROM password_resets WHERE token = ?",
    token,
  );
  if (!row || row.used_at || row.expires_at < now()) {
    throw new HttpError(400, "Link de redefinição inválido ou expirado. Solicite outro.");
  }

  // Senha nova usa PBKDF2: leve e sem o custo de 64 MiB do argon2 das contas antigas.
  await db.run(
    "UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?",
    await hashPassword(password),
    now(),
    row.user_id,
  );
  await db.run("UPDATE password_resets SET used_at = ? WHERE token = ?", now(), token);
  await db.run("DELETE FROM sessions WHERE user_id = ?", row.user_id);
  return c.json({ ok: true });
});

app.patch("/api/auth/profile", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const name = str(body.name, 80);
  if (name.length < 3) throw new HttpError(400, "Informe seu nome completo.");
  await db.run("UPDATE profiles SET name = ?, updated_at = ? WHERE id = ?", name, now(), user.id);
  return c.json({ user: publicUser({ ...user, name }) });
});

app.patch("/api/auth/instagram", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const instagram = normalizeInstagram(body.instagram);
  if (!instagram) {
    throw new HttpError(400, "Informe um @ válido (até 30 caracteres, letras, números, ponto e sublinhado).");
  }
  if (user.instagram === instagram) return c.json({ user: publicUser(user) });

  const windowDays = 30;
  const maxChanges = 3;
  const lastChange = user.instagram_changed_at ? new Date(user.instagram_changed_at).getTime() : 0;
  const recentWindow = Date.now() - lastChange < windowDays * 86400_000;
  if (user.instagram && recentWindow && user.instagram_changes >= maxChanges) {
    throw new HttpError(
      429,
      `Limite de ${maxChanges} alterações de @ a cada ${windowDays} dias atingido. Fale com o atendimento.`,
    );
  }
  const changes = recentWindow ? user.instagram_changes + 1 : 1;
  await db.run(
    "UPDATE profiles SET instagram = ?, instagram_changes = ?, instagram_changed_at = ?, updated_at = ? WHERE id = ?",
    instagram,
    changes,
    now(),
    now(),
    user.id,
  );
  await auditWithDb(db, user, "profile.instagram", "profile", user.id, { from: user.instagram, to: instagram });
  return c.json({ user: publicUser({ ...user, instagram, instagram_changes: changes }) });
});

app.post("/api/auth/password", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const ok = await verifyPassword(user.password_hash, String(body.currentPassword ?? ""));
  if (!ok) throw new HttpError(400, "Senha atual incorreta.");

  const password = assertPassword(body.newPassword);
  await db.run(
    "UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?",
    await hashPassword(password),
    now(),
    user.id,
  );
  await db.run("DELETE FROM sessions WHERE user_id = ?", user.id);
  await createSessionWithDb(db, c, user.id);
  await auditWithDb(db, user, "profile.password", "profile", user.id);
  return c.json({ ok: true });
});

/* -------------------------------- checkout -------------------------------- */

app.post("/api/orders/preview", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const sub = await activeSubscriptionWithDb(db, user.id);
  try {
    const computed = await computeOrderWithDb(db, user, sub, body.items ?? [], body.couponCode, !!body.insurance);
    return c.json({
      ok: true,
      subtotal: toBRL(computed.subtotal),
      subtotalCents: computed.subtotal,
      planDiscount: toBRL(computed.planDiscountCents),
      planDiscountPercent: computed.planDiscountPercent,
      couponDiscount: toBRL(computed.couponDiscountCents),
      couponCode: computed.coupon?.code ?? null,
      couponHint: computed.rejectedCoupon
        ? "O desconto do plano é mais vantajoso que o cupom, então o cupom não foi aplicado."
        : null,
      total: toBRL(computed.total),
      totalCents: computed.total,
      insuranceCents: computed.insuranceCents,
      insurancePercent: computed.insurancePercent,
      planName: sub?.plan_name ?? null,
      items: computed.lines.map((l) => ({
        packageId: l.pkg.id,
        categoryName: l.pkg.category_name,
        productName: l.pkg.product_name,
        quantity: l.qty,
        unitBase: toBRL(l.base),
        unitFinal: toBRL(Math.round(l.lineFinal / l.qty)),
        lineTotal: toBRL(l.lineFinal),
      })),
    });
  } catch (error) {
    if (error instanceof HttpError) {
      return c.json({ ok: false, error: error.message }, 200);
    }
    throw error;
  }
});

app.post("/api/orders", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const created = await createOrderWithDb(db, user, body);
  return c.json(created, created.duplicate ? 200 : 201);
});

app.get("/api/orders", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const rows = await db.all<{ id: string }>(
    "SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50",
    user.id,
  );
  const orders = [];
  for (const row of rows) orders.push(await orderWithItems(row.id));
  return c.json({ orders });
});

app.get("/api/orders/:code", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const row = await db.first<{ id: string; user_id: string }>(
    "SELECT id, user_id FROM orders WHERE code = ?",
    c.req.param("code").toUpperCase(),
  );
  if (!row) throw new HttpError(404, "Pedido não encontrado.");
  if (row.user_id !== user.id && user.role === "user") throw new HttpError(403, "Acesso negado.");
  return c.json({ order: await orderWithItems(row.id) });
});

app.post("/api/orders/:code/whatsapp", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const row = await db.first<any>("SELECT * FROM orders WHERE code = ?", c.req.param("code").toUpperCase());
  if (!row) throw new HttpError(404, "Pedido não encontrado.");
  if (row.user_id !== user.id && user.role === "user") throw new HttpError(403, "Acesso negado.");
  const url = whatsappLink((await getSettingsWithDb(db)).whatsapp_number, row.whatsapp_message);
  if (!url) throw new HttpError(400, "WhatsApp comercial não configurado.");
  await db.run("UPDATE orders SET whatsapp_sent_at = ? WHERE id = ?", now(), row.id);
  return c.json({ whatsappUrl: url });
});

/* ------------------------------ subscriptions ----------------------------- */

app.get("/api/subscriptions", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  return c.json(await subscriptionPayloadWithDb(db, user.id));
});

app.post("/api/subscriptions/quote", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  return c.json(await quoteUpgradeWithDb(db, user, body.planId));
});

app.post("/api/subscriptions", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  return c.json(await requestSubscriptionWithDb(db, user, body.planId), 201);
});

app.post("/api/subscriptions/upgrade", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  return c.json(await upgradeSubscriptionWithDb(db, user, body.planId), 201);
});

app.post("/api/subscriptions/cancel", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  return c.json(await cancelSubscriptionWithDb(db, user));
});

/* --------------------------------- coupons -------------------------------- */

app.get("/api/coupons/mine", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  if (!user) return c.json({ ok: false, error: "Não autenticado." }, 401);
  const channel = normalizeChannel(c.req.header("x-channel") ?? c.req.query("channel"));
  return c.json(await couponsMineWithDb(db, user.id, channel));
});

/* --------------------------- link do colaborador -------------------------- */

// Confere o cupom que veio no link do colaborador (/c/CODIGO).
app.get("/api/ref/:code", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const code = String(c.req.param("code") ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 40);
  if (!code) return c.json({ ok: false, error: "Cupom inválido." }, 404);
  await rateLimitWithDb(db, `ref:${clientIp(c)}`, 60, 60_000);

  const today = now().slice(0, 10);

  // Primeiro confere se o código é de um afiliado: o link aplica o cupom do
  // colaborador e registra o afiliado no pedido.
  const aff = await db.first<any>(
    `SELECT a.code, a.status AS affiliate_status, col.name AS collaborator_name,
            col.status AS collaborator_status, cp.code AS coupon_code, cp.status AS coupon_status,
            cp.starts_at, cp.ends_at, cp.type, cp.value, p.name AS affiliate_name
       FROM collaborator_affiliates a
       JOIN collaborators col ON col.id = a.collaborator_id
       JOIN coupons cp ON cp.id = col.coupon_id
       JOIN profiles p ON p.id = a.user_id
      WHERE UPPER(a.code) = ? LIMIT 1`,
    code,
  );
  if (aff) {
    const inWindow =
      (!aff.starts_at || aff.starts_at <= today) && (!aff.ends_at || aff.ends_at >= today);
    const active =
      aff.affiliate_status === "active" &&
      aff.collaborator_status === "active" &&
      aff.coupon_status === "active" &&
      inWindow;
    return c.json({
      ok: active,
      kind: "affiliate",
      code: aff.code,
      affiliateCode: aff.code,
      affiliateName: aff.affiliate_name,
      couponCode: aff.coupon_code,
      collaboratorName: aff.collaborator_name,
      discountLabel: aff.type === "fixed" ? toBRL(aff.value) : `${aff.value}%`,
      error: active ? null : "Este link de afiliado não está ativo.",
    });
  }

  const row = await db.first<any>(
    `SELECT c.code, c.status, c.starts_at, c.ends_at, c.type, c.value,
            col.name AS collaborator_name, col.status AS collaborator_status
       FROM coupons c LEFT JOIN collaborators col ON col.coupon_id = c.id
      WHERE UPPER(c.code) = ? LIMIT 1`,
    code,
  );
  if (!row) return c.json({ ok: false, code, error: "Cupom não encontrado." }, 404);

  const inWindow = (!row.starts_at || row.starts_at <= today) && (!row.ends_at || row.ends_at >= today);
  const collaboratorActive = row.collaborator_name ? row.collaborator_status === "active" : true;
  const active = row.status === "active" && inWindow && collaboratorActive;

  return c.json({
    ok: active,
    kind: "collaborator",
    code: row.code,
    couponCode: row.code,
    collaboratorName: row.collaborator_name ?? null,
    discountLabel: row.type === "fixed" ? toBRL(row.value) : `${row.value}%`,
    error: active ? null : "Este cupom não está ativo.",
  });
});

app.post("/api/cart/touch", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  return c.json(await cartTouchWithDb(db, user.id, body?.active === true));
});

app.get("/api/instagram/:handle", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const handle = normalizeInstagram(c.req.param("handle"));
  if (!handle) throw new HttpError(400, "Informe um @ do Instagram válido (ex.: seu.perfil).");
  await rateLimitWithDb(db, `instagram:${clientIp(c)}`, 40, 60_000);

  const cached = cachedInstagram(handle);
  const profile = cached ?? (await lookupInstagram(handle));
  if (!profile) {
    return c.json({
      available: false,
      username: handle,
      checkedAt: now(),
      message:
        "O Instagram não liberou a consulta pública agora (limite de requisições). Tente novamente em alguns instantes — seu @ continua válido para o cadastro.",
    });
  }
  return c.json({ available: true, ...profile, cached: !!cached });
});

/* ------------------------------ gamification ------------------------------ */

app.route("/api/gamification", gamification);

/* ------------------------------ colaboradores ----------------------------- */

app.route("/api/collaborator", collaborators);
app.route("/api/affiliate", affiliates);

/* -------------------------------- admin ----------------------------------- */

app.route("/api/admin/gamification", gamificationAdmin);
app.route("/api/admin", admin);

/* --------------------------------- payloads -------------------------------- */

app.all("/api/*", (c) => c.json({ error: "Rota não encontrada." }, 404));

// Todo o resto é o site (assets estáticos + SPA).
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch(request: Request, env: Bindings) {
    return app.fetch(request, env);
  },
};

export { app, SESSION_COOKIE };
