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
  channelOfferWithDb,
  deliveryHoursForPlan,
  normalizeChannel,
  deliveryHoursByPlanWithDb,
  getFaqWithDb,
  getSettingsWithDb,
  noPlanDeliveryHoursWithDb,
  plansWithDb,
  planForChannel,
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
  ORDER_STATUS_LABELS,
  cancelSubscriptionWithDb,
  computeOrderWithDb,
  createOrderWithDb,
  orderWithItems,
  quoteUpgradeWithDb,
  renewSubscriptionWithDb,
  requestSubscriptionWithDb,
  setCommerceDb,
  setSubscriptionPreferenceWithDb,
  subscriptionPayloadWithDb,
  upgradeSubscriptionWithDb,
} from "./commerce";
import { recordEventWithDb, touchCheckoutWithDb } from "./engagement";
import {
  PERSONAL_PLAN_ID,
  createPersonalSubscriptionWithDb,
  personalOptionsWithDb,
  quotePersonalWithDb,
} from "./personal";
import { maybeAutoBackupWithDb } from "./backup";
import { cartTouchWithDb, couponsMineWithDb, setCouponsDb } from "./coupons";
import { gamification, setGamificationDb } from "./gamification";
import { collaborators, setCollaboratorsDb } from "./collaborators";
import { affiliates, setAffiliatesDb } from "./affiliates";
import { eventos } from "./events";
import { sorte } from "./sorte";
import { admin, setAdminDb } from "./admin";
import { setNotificationsDb } from "./notifications";
import { getSiteVersion, bumpSiteVersion } from "./realtime";
import { getVapidKeys, savePushSubscription, removePushSubscription, sendPushToUser } from "./push";
import { maybeAutoNotifyWithDb } from "./auto-notify";
import {
  listNotificationsWithDb,
  unreadCountWithDb,
  markNotificationReadWithDb,
  markAllNotificationsReadWithDb,
} from "./notifications";
import { gamificationAdmin, setGamificationAdminDb } from "./admin-gamification";
import { cachedInstagram, lookupInstagram } from "../server/instagram";
import {
  DEFAULT_SORTE_SLICES,
  SORTE_SETTING_CREDIT_CENTS,
  SORTE_VIEWS_BOOST,
  parseSorteCreditCents,
} from "../server/sorte-core";
import { emailConfigured, passwordResetEmail, publicOrigin, sendEmail } from "./email";
import { createPixForOrderWithDb, handleMercadoPagoWebhookWithDb } from "./payments";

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
const PIX_MARKER = "pix_payments_v1";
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

  // Pagamento PIX automático: colunas de pagamento no pedido.
  const pixMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", PIX_MARKER)
    .catch(() => null);
  if (!pixMarker) {
    if (signal?.aborted) return;
    for (const sql of [
      "ALTER TABLE orders ADD COLUMN payment_provider TEXT",
      "ALTER TABLE orders ADD COLUMN payment_id TEXT",
      "ALTER TABLE orders ADD COLUMN payment_method TEXT",
      "ALTER TABLE orders ADD COLUMN payment_status TEXT",
      "ALTER TABLE orders ADD COLUMN pix_qr_code TEXT",
      "ALTER TABLE orders ADD COLUMN pix_qr_code_base64 TEXT",
      "ALTER TABLE orders ADD COLUMN pix_ticket_url TEXT",
      "ALTER TABLE orders ADD COLUMN pix_expires_at TEXT",
      "ALTER TABLE orders ADD COLUMN paid_at TEXT",
      "CREATE INDEX IF NOT EXISTS idx_orders_payment ON orders(payment_id)",
    ]) {
      if (signal?.aborted) return;
      try {
        await db.exec(sql);
      } catch {
        // coluna ou índice já existe
      }
    }
    await db
      .run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        PIX_MARKER,
        now(),
      )
      .catch(() => null);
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

  // Preços do TikTok atualizados: os valores informados são o custo do
  // distribuidor; o preço de venda mantém a margem atual (75%), ou seja,
  // custo x 5, com taxa adicional de 5% sobre o preço de venda.
  const tiktokPricesV5Marker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "tiktok_prices_v5")
    .catch(() => null);
  if (!tiktokPricesV5Marker) {
    if (signal?.aborted) return;
    const tables: Record<string, { quantities: number[]; costs: number[] }> = {
      "tiktok-seguidores": {
        quantities: [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
        costs: [141, 283, 424, 566, 707, 849, 990, 1132, 1273, 1415],
      },
      "tiktok-visualizacoes": {
        quantities: [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000],
        costs: [54, 108, 162, 216, 270, 324, 378, 432, 486, 540],
      },
      "tiktok-curtidas": {
        quantities: [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
        costs: [44, 89, 134, 179, 224, 268, 313, 358, 403, 448],
      },
    };
    try {
      const t = now();
      for (const [slug, table] of Object.entries(tables)) {
        for (let i = 0; i < table.quantities.length; i += 1) {
          const qty = table.quantities[i];
          const cost = table.costs[i];
          const price = cost * 5;
          await db.run(
            `UPDATE catalog_packages
                SET original_price_cents = ?, promo_price_cents = NULL, cost_cents = ?,
                    extra_fee_cents = ?, is_offer = 0, active = 1, updated_at = ?
              WHERE id = ?`,
            price,
            cost,
            Math.round(price * 0.05),
            t,
            `tt-pkg-${slug}-${qty}`,
          );
        }
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "tiktok_prices_v5",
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

  // Ofertas automáticas editáveis no painel: a oferta de fim de semana do
  // TikTok deixa de ser regra fixa no código e vira um registro no banco.
  const offersMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "channel_offers_v1")
    .catch(() => null);
  if (!offersMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec(`CREATE TABLE IF NOT EXISTS channel_offers (
        id TEXT PRIMARY KEY,
        channel TEXT NOT NULL DEFAULT 'tiktok',
        name TEXT NOT NULL,
        description TEXT,
        percent INTEGER NOT NULL DEFAULT 15,
        starts_at TEXT,
        ends_at TEXT,
        weekdays TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await db.run(
        `INSERT OR IGNORE INTO channel_offers
           (id, channel, name, description, percent, starts_at, ends_at, weekdays, active, created_at, updated_at)
         VALUES ('offer-tt-weekend', 'tiktok', 'Oferta de fim de semana', '15% de desconto automático em todos os serviços do TikTok, todo sábado e domingo.', 15, NULL, NULL, '[0,6]', 1, ?, ?)`,
        t,
        t,
      );
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "channel_offers_v1",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Desconto da oferta gravado no pedido, checkout parado, medição e backup.
  const opsMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "monetization_ops_v1")
    .catch(() => null);
  if (!opsMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      for (const sql of [
        "ALTER TABLE orders ADD COLUMN offer_discount_cents INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE orders ADD COLUMN offer_percent INTEGER",
        "ALTER TABLE orders ADD COLUMN offer_name TEXT",
      ]) {
        try {
          await db.exec(sql);
        } catch {
          // coluna já existe
        }
      }
      for (const sql of [
        `CREATE TABLE IF NOT EXISTS checkout_touches (
          user_id TEXT PRIMARY KEY,
          channel TEXT NOT NULL DEFAULT 'instagram',
          items_json TEXT NOT NULL,
          subtotal_cents INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          converted_at TEXT,
          reminded_at TEXT,
          dismissed_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS analytics_events (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          channel TEXT,
          path TEXT,
          package_id TEXT,
          category_id TEXT,
          created_at TEXT NOT NULL
        )`,
        "CREATE INDEX IF NOT EXISTS idx_analytics_events_name ON analytics_events(name, created_at)",
        `CREATE TABLE IF NOT EXISTS db_backups (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL DEFAULT 'auto',
          tables_json TEXT NOT NULL,
          row_count INTEGER NOT NULL DEFAULT 0,
          size_bytes INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'ok',
          error TEXT,
          created_at TEXT NOT NULL
        )`,
      ]) {
        await db.exec(sql);
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "monetization_ops_v1",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Preferência de rede do assinante (Instagram ou TikTok): escolha inicial e
  // confirmação/troca na renovação. Assinaturas ativas antigas ganham o pop-up
  // uma vez para escolher.
  const prefMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "subscription_preference_v1")
    .catch(() => null);
  if (!prefMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      for (const sql of [
        "ALTER TABLE subscriptions ADD COLUMN channel_preference TEXT",
        "ALTER TABLE subscriptions ADD COLUMN channel_preference_status TEXT",
        "ALTER TABLE subscriptions ADD COLUMN channel_preference_prev TEXT",
        "ALTER TABLE subscriptions ADD COLUMN preference_prompt TEXT",
        "ALTER TABLE subscriptions ADD COLUMN preference_updated_at TEXT",
      ]) {
        try {
          await db.exec(sql);
        } catch {
          // coluna já existe
        }
      }
      await db.run(
        "UPDATE subscriptions SET preference_prompt = 'initial' WHERE status = 'active' AND channel_preference IS NULL AND preference_prompt IS NULL",
      );
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "subscription_preference_v1",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Plano Pessoal: dados da montagem (rede, modo, pacote/serviços, opções
  // adicionais e descrição legível) guardados na própria assinatura.
  const personalMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "personal_plans_v1")
    .catch(() => null);
  if (!personalMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      for (const sql of [
        "ALTER TABLE subscriptions ADD COLUMN personal_network TEXT",
        "ALTER TABLE subscriptions ADD COLUMN personal_mode TEXT",
        "ALTER TABLE subscriptions ADD COLUMN personal_package_id TEXT",
        "ALTER TABLE subscriptions ADD COLUMN personal_addons TEXT",
        "ALTER TABLE subscriptions ADD COLUMN personal_details TEXT",
        "ALTER TABLE subscriptions ADD COLUMN personal_description TEXT",
      ]) {
        try {
          await db.exec(sql);
        } catch {
          // coluna já existe
        }
      }
      await db.run(
        `INSERT OR IGNORE INTO subscription_plans
          (id, slug, name, tagline, price_cents, period, discount_percent, insurance_percent, benefits, badge, highlight, active, archived, sort_order, created_at)
         VALUES (?, 'pessoal', 'Plano Pessoal', 'Montado do seu jeito', 0, 'monthly', 0, 0, '[]', NULL, 0, 0, 1, 99, ?)`,
        PERSONAL_PLAN_ID,
        t,
      );
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "personal_plans_v1",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Notificações in-app para o usuário (ofertas, pedidos, carrinho, novidades).
  const notificationsMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "notifications_v1")
    .catch(() => null);
  if (!notificationsMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec(`CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        type TEXT NOT NULL DEFAULT 'info',
        title TEXT NOT NULL,
        body TEXT,
        link TEXT,
        channel TEXT,
        read_at TEXT,
        created_at TEXT NOT NULL
      )`);
      await db.exec("CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at)");
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "notifications_v1",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Assinaturas de push no aparelho (Web Push).
  const pushMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "push_subscriptions_v1")
    .catch(() => null);
  if (!pushMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec(`CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await db.exec("CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id)");
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "push_subscriptions_v1",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Agente de IA do painel (OpenRouter): configuração, histórico e modelos.
  const agentMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "admin_agent_v1")
    .catch(() => null);
  if (!agentMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec(`CREATE TABLE IF NOT EXISTS agent_config (
        id TEXT PRIMARY KEY,
        api_key TEXT,
        model TEXT,
        agent_name TEXT,
        personality TEXT,
        extra_prompt TEXT,
        updated_at TEXT NOT NULL
      )`);
      await db.exec(`CREATE TABLE IF NOT EXISTS agent_messages (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        model TEXT,
        tokens INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )`);
      await db.exec("CREATE INDEX IF NOT EXISTS idx_agent_messages_created ON agent_messages(created_at)");
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "admin_agent_v1",
        t,
      );
    } catch (err) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Agente: modelo reserva opcional para troca automática quando o principal falha.
  const agentFallbackMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "admin_agent_v2")
    .catch(() => null);
  if (!agentFallbackMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      try {
        await db.exec("ALTER TABLE agent_config ADD COLUMN fallback_model TEXT");
      } catch (err: any) {
        if (!/duplicate column/i.test(String(err?.message ?? ""))) throw err;
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "admin_agent_v2",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Agente administradora: registro das ações (pendências de confirmação e histórico).
  const agentActionsMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "admin_agent_v3")
    .catch(() => null);
  if (!agentActionsMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec(`CREATE TABLE IF NOT EXISTS agent_actions (
        id TEXT PRIMARY KEY,
        tool TEXT NOT NULL,
        args_json TEXT,
        status TEXT NOT NULL,
        summary TEXT,
        result_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT
      )`);
      await db.exec("CREATE INDEX IF NOT EXISTS idx_agent_actions_created ON agent_actions(created_at)");
      try {
        await db.exec("ALTER TABLE agent_messages ADD COLUMN actions_json TEXT");
      } catch (err: any) {
        if (!/duplicate column/i.test(String(err?.message ?? ""))) throw err;
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "admin_agent_v3",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Agente administradora: zera pendências antigas de confirmação. Nenhuma
  // ação preparada antes desta limpeza deve ser executada depois.
  const agentPendingCleanupMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "admin_agent_v5")
    .catch(() => null);
  if (!agentPendingCleanupMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec("CREATE TABLE IF NOT EXISTS agent_actions (id TEXT PRIMARY KEY, tool TEXT NOT NULL, args_json TEXT, status TEXT NOT NULL, summary TEXT, result_json TEXT, created_at TEXT NOT NULL, updated_at TEXT)");
      await db.run(
        "UPDATE agent_actions SET status = 'expired', updated_at = ? WHERE status = 'pending'",
        t,
      );
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "admin_agent_v5",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Agente administradora: memória de longo prazo da Allay (fatos, preferências,
  // desejos, emoções e vontades que ela guarda sobre a loja e o operador).
  const agentMemoryMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "admin_agent_v6")
    .catch(() => null);
  if (!agentMemoryMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec(`CREATE TABLE IF NOT EXISTS agent_memories (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        tags TEXT,
        importance INTEGER NOT NULL DEFAULT 5,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await db.exec("CREATE INDEX IF NOT EXISTS idx_agent_memories_created ON agent_memories(created_at)");
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "admin_agent_v6",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // O pop-up de lançamento das aparências foi removido do site.
  const removeAppearanceEventMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "remove_appearance_event_v1")
    .catch(() => null);
  if (!removeAppearanceEventMarker) {
    if (signal?.aborted) return;
    try {
      await db.run("DELETE FROM popups WHERE id = ?", "evento-todos-temas-aparencias");
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "remove_appearance_event_v1",
        now(),
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Perfil pessoal: apelido, bio, avatar e aparência por usuário.
  const profilePersonalMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "profile_personal_v1")
    .catch(() => null);
  if (!profilePersonalMarker) {
    if (signal?.aborted) return;
    for (const sql of [
      "ALTER TABLE profiles ADD COLUMN nickname TEXT",
      "ALTER TABLE profiles ADD COLUMN bio TEXT",
      "ALTER TABLE profiles ADD COLUMN avatar TEXT",
      "ALTER TABLE profiles ADD COLUMN appearance TEXT",
    ]) {
      try {
        await db.exec(sql);
      } catch (err: any) {
        const msg = err?.message ?? "";
        if (/duplicate column/i.test(msg)) continue;
        if (signal?.aborted || msg.includes("has since ended")) return;
        throw err;
      }
    }
    try {
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "profile_personal_v1",
        now(),
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Sistema de eventos: tickets por compra confirmada e escolha do card.
  const eventSystemMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "event_system_v1")
    .catch(() => null);
  if (!eventSystemMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      for (const sql of [
        `CREATE TABLE IF NOT EXISTS event_ticket_grants (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
          tickets INTEGER NOT NULL,
          total_cents INTEGER NOT NULL DEFAULT 0,
          channel TEXT,
          event_key TEXT,
          created_at TEXT NOT NULL,
          chosen_at TEXT
        )`,
        "CREATE INDEX IF NOT EXISTS idx_event_ticket_grants_user ON event_ticket_grants(user_id, created_at)",
        "CREATE INDEX IF NOT EXISTS idx_event_ticket_grants_event ON event_ticket_grants(event_key, channel)",
      ]) {
        if (signal?.aborted) return;
        await db.exec(sql);
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "event_system_v1",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Aba Sorte: créditos comprados, extrato de créditos e giros da roleta.
  const sorteMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "sorte_v1")
    .catch(() => null);
  if (!sorteMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      for (const sql of [
        `CREATE TABLE IF NOT EXISTS sorte_credits (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          order_id TEXT NOT NULL UNIQUE,
          credits INTEGER NOT NULL,
          total_cents INTEGER NOT NULL,
          paid_at TEXT,
          created_at TEXT NOT NULL
        )`,
        "CREATE INDEX IF NOT EXISTS idx_sorte_credits_user ON sorte_credits(user_id, created_at)",
        `CREATE TABLE IF NOT EXISTS sorte_credit_ledger (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          delta INTEGER NOT NULL,
          reason TEXT NOT NULL,
          ref TEXT,
          created_at TEXT NOT NULL
        )`,
        "CREATE INDEX IF NOT EXISTS idx_sorte_credit_ledger_user ON sorte_credit_ledger(user_id, created_at)",
        `CREATE TABLE IF NOT EXISTS sorte_spins (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          prize_key TEXT NOT NULL,
          prize_kind TEXT NOT NULL,
          prize_label TEXT NOT NULL,
          sector INTEGER NOT NULL,
          credits_spent INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        )`,
        "CREATE INDEX IF NOT EXISTS idx_sorte_spins_user ON sorte_spins(user_id, created_at)",
      ]) {
        if (signal?.aborted) return;
        await db.exec(sql);
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "sorte_v1",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Sorte: status de entrega dos giros premiados e definição dos 3 prêmios secretos.
  const sorteAdminMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "sorte_admin_v1")
    .catch(() => null);
  if (!sorteAdminMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec(`CREATE TABLE IF NOT EXISTS sorte_secret_prizes (
        slot INTEGER PRIMARY KEY,
        label TEXT NOT NULL,
        description TEXT,
        updated_at TEXT NOT NULL
      )`);
      for (const sql of [
        "ALTER TABLE sorte_spins ADD COLUMN fulfillment_status TEXT NOT NULL DEFAULT 'pending'",
        "ALTER TABLE sorte_spins ADD COLUMN fulfilled_at TEXT",
        "ALTER TABLE sorte_spins ADD COLUMN admin_note TEXT",
        "CREATE INDEX IF NOT EXISTS idx_sorte_spins_prize ON sorte_spins(prize_kind, created_at)",
      ]) {
        if (signal?.aborted) return;
        try {
          await db.exec(sql);
        } catch (err: any) {
          const msg = err?.message ?? "";
          if (/duplicate column/i.test(msg)) continue;
          if (signal?.aborted || msg.includes("has since ended")) return;
          throw err;
        }
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "sorte_admin_v1",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Sorte: roleta editável e probabilidades dos prêmios.
  const sorteWheelMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "sorte_wheel_v1")
    .catch(() => null);
  if (!sorteWheelMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec(`CREATE TABLE IF NOT EXISTS sorte_prizes (
        id TEXT PRIMARY KEY,
        position INTEGER NOT NULL,
        kind TEXT NOT NULL,
        label TEXT NOT NULL,
        short TEXT NOT NULL,
        amount INTEGER,
        weight REAL NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      const existing = await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM sorte_prizes").catch(() => null);
      if (!existing || Number(existing.c) === 0) {
        for (const [index, slice] of DEFAULT_SORTE_SLICES.entries()) {
          if (signal?.aborted) return;
          await db.run(
            "INSERT INTO sorte_prizes (id, position, kind, label, short, amount, weight, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            slice.id,
            index,
            slice.kind,
            slice.label,
            slice.short,
            slice.amount,
            slice.weight,
            t,
            t,
          );
        }
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "sorte_wheel_v1",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Sorte: giros grátis mensais nos planos Essencial (2) e Premium (5).
  const sortePlanCreditsMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "sorte_plan_credits_v1")
    .catch(() => null);
  if (!sortePlanCreditsMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec("ALTER TABLE subscription_plans ADD COLUMN sorte_credits_month INTEGER NOT NULL DEFAULT 0").catch(() => null);
      const grant: Array<[string, number, string]> = [
        ["essencial", 2, "2 giros grátis na Sorte por mês"],
        ["premium", 5, "5 giros grátis na Sorte por mês"],
      ];
      for (const [slug, credits, text] of grant) {
        if (signal?.aborted) return;
        await db.run(
          "UPDATE subscription_plans SET sorte_credits_month = ? WHERE slug = ? AND COALESCE(sorte_credits_month, 0) = 0",
          credits,
          slug,
        );
        const row = await db.first<{ id: string; benefits: string }>(
          "SELECT id, benefits FROM subscription_plans WHERE slug = ?",
          slug,
        );
        if (!row) continue;
        let list: string[] = [];
        try {
          const parsed = JSON.parse(row.benefits || "[]");
          if (Array.isArray(parsed)) list = parsed.map(String);
        } catch {}
        if (!list.some((b) => /giros? grátis/i.test(b))) {
          list.push(text);
          await db.run("UPDATE subscription_plans SET benefits = ? WHERE id = ?", JSON.stringify(list), row.id);
        }
      }
      await db
        .exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_sorte_credit_ledger_plan ON sorte_credit_ledger(ref) WHERE reason = 'plano'")
        .catch(() => null);
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "sorte_plan_credits_v1",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Sorte: metas de giros e visualizações mais fáceis de pegar.
  const sorteGoalsMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "sorte_goals_v1")
    .catch(() => null);
  if (!sorteGoalsMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db.exec(`CREATE TABLE IF NOT EXISTS sorte_goal_rewards (
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        spins_goal INTEGER NOT NULL,
        spin_id TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, spins_goal)
      )`);
      await db
        .run(
          "UPDATE sorte_prizes SET weight = weight * ?, updated_at = ? WHERE kind = 'visualizacoes' AND weight > 0",
          SORTE_VIEWS_BOOST,
          t,
        )
        .catch(() => null);
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "sorte_goals_v1",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Sorte: 1 giro grátis por dia para cada jogador.
  const sorteDailyMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "sorte_daily_credit_v1")
    .catch(() => null);
  if (!sorteDailyMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db
        .exec(
          "CREATE UNIQUE INDEX IF NOT EXISTS idx_sorte_credit_ledger_daily ON sorte_credit_ledger(ref) WHERE reason = 'diario'",
        )
        .catch(() => null);
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "sorte_daily_credit_v1",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Sorte: preço do giro 25% menor (reduz o valor salvo no painel, se houver).
  const sorteCreditPriceMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "sorte_credit_price_25_off_v1")
    .catch(() => null);
  if (!sorteCreditPriceMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      const row = await db
        .first<{ value: string }>("SELECT value FROM platform_settings WHERE key = ?", SORTE_SETTING_CREDIT_CENTS)
        .catch(() => null);
      const current = parseSorteCreditCents(row?.value);
      if (current) {
        await db.run(
          "UPDATE platform_settings SET value = ? WHERE key = ?",
          String(Math.round(current * 0.75)),
          SORTE_SETTING_CREDIT_CENTS,
        );
      }
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "sorte_credit_price_25_off_v1",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Sorte: oferta de assinante depois do giro (uma por dia).
  const sorteSubOfferMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", "sorte_sub_offer_v1")
    .catch(() => null);
  if (!sorteSubOfferMarker) {
    if (signal?.aborted) return;
    try {
      const t = now();
      await db
        .exec(
          "CREATE UNIQUE INDEX IF NOT EXISTS idx_sorte_credit_ledger_offer ON sorte_credit_ledger(ref) WHERE reason = 'oferta'",
        )
        .catch(() => null);
      await db.run(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
        "sorte_sub_offer_v1",
        t,
      );
    } catch (err: any) {
      if (signal?.aborted || err?.message?.includes("has since ended")) return;
      throw err;
    }
  }

  // Sorte: coluna referred_by em profiles (bônus de indicação).
  await db.run("ALTER TABLE profiles ADD COLUMN referred_by TEXT").catch(() => null);
  // Sorte: índice único para oferta-unlock (prazo da oferta).
  await db
    .exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_sorte_credit_ledger_offer_unlock ON sorte_credit_ledger(ref) WHERE reason = 'oferta-unlock'",
    )
    .catch(() => null);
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
  setNotificationsDb(db);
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
  await maybeAutoBackupWithDb(db);
  await maybeAutoNotifyWithDb(db).catch(() => {});
  await next();
});

app.get("/api/health", (c) => {
  const db = (c as any).db as Db | undefined;
  if (!db) return c.json({ ok: false, error: "Banco indisponível." }, 503);
  return c.json({ ok: true, at: now(), edge: true });
});

// Sinal leve de sincronização: o site consulta a cada 1s e, se a versão mudou,
// re-busca o bootstrap completo.
app.get("/api/sync", async (c) => {
  const db = (c as any).db as Db | undefined;
  if (!db) return c.json({ ok: false, error: "Banco indisponível." }, 503);
  const version = await getSiteVersion(db).catch(() => "0");
  c.header("Cache-Control", "no-store");
  return c.json({ version, at: now() });
});

// Atualização em tempo real via Server-Sent Events.
app.get("/api/events", async (c) => {
  const db = (c as any).db as Db | undefined;
  if (!db) return c.json({ ok: false, error: "Banco indisponível." }, 503);
  const encoder = new TextEncoder();
  let last = "0";
  const stream = new ReadableStream({
    async start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          /* ignore */
        }
      };
      try {
        last = await getSiteVersion(db);
        send(`data: ${JSON.stringify({ version: last })}\n\n`);
      } catch {
        /* ignore */
      }
      const interval = setInterval(async () => {
        try {
          const v = await getSiteVersion(db);
          if (v !== last) {
            last = v;
            send(`data: ${JSON.stringify({ version: v })}\n\n`);
          } else {
            // Sinal de vida a cada 1s: o servidor confirma que o site está em dia.
            send(`: sync\n\n`);
          }
        } catch {
          /* ignore */
        }
      }, 1000);
      const signal = (c as any).req?.raw?.signal ?? (c as any).req?.signal;
      const cleanup = () => {
        clearInterval(interval);
        try {
          controller.close();
        } catch {
          /* ignore */
        }
      };
      if (signal) {
        if (signal.aborted) cleanup();
        else signal.addEventListener("abort", cleanup, { once: true });
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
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
  const offer = await channelOfferWithDb(db, channel);

  return c.json({
    channel,
    version: await getSiteVersion(db).catch(() => "0"),
    settings: {
      appearance: settings.appearance === "classic" ? "classic" : "verde",
      homeChannel: settings.home_channel === "tiktok" ? "tiktok" : "instagram",
      platformName: settings.platform_name,
      logoUrl: settings.logo_url,
      faviconUrl: settings.favicon_url,
      colorPrimary: settings.color_primary,
      colorAccent: settings.color_accent,
      colorHighlight: settings.color_highlight,
      whatsappConfigured: !!whatsappLink(settings.whatsapp_number, "x"),
      pixEnabled: settings.pix_enabled === "1" && !!String(settings.mercadopago_access_token ?? "").trim(),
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
      rulesTitle: settings.rules_title ?? "Regras e restrições",
      rulesText: settings.rules_text ?? "",
    },
    catalog,
    offer,
    plans: planRows.filter((p) => p.active).map((p) => publicPlan(planForChannel(p, channel))),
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
          channelPreference: sub.channel_preference ?? null,
          channelPreferenceStatus: sub.channel_preference_status ?? null,
          channelPreferencePrev: sub.channel_preference_prev ?? null,
          preferencePrompt: sub.preference_prompt ?? null,
          preferenceUpdatedAt: sub.preference_updated_at ?? null,
          personalNetwork: sub.personal_network ?? null,
          personalMode: sub.personal_mode ?? null,
          personalDescription: sub.personal_description ?? null,
          isPersonal: sub.plan_id === PERSONAL_PLAN_ID,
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

  // Bônus de indicação: se veio um código de indicação válido, vincula ao padrinho.
  const referralCode = String(body.referralCode ?? body.ref ?? "").trim();
  let referredBy: string | null = null;
  if (referralCode) {
    const referrer = await db.first<{ id: string }>("SELECT id FROM profiles WHERE id = ?", referralCode);
    if (referrer && referrer.id !== "" && referrer.id !== null) referredBy = referrer.id;
  }

  const id = uuid();
  const t = now();
  await db.run(
    `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, instagram_changes,
        instagram_changed_at, instagram_followers, instagram_checked_at, referred_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'user', 'active', 1, ?, NULL, NULL, ?, ?, ?)`,
    id,
    name,
    email,
    await hashPassword(password),
    instagram,
    t,
    referredBy,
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

const PROFILE_AVATARS = new Set(["folha", "sol", "lua", "estrela", "fogo", "onda", "coracao", "raio"]);

app.patch("/api/auth/profile", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const patch: {
    name?: string;
    nickname?: string | null;
    bio?: string | null;
    avatar?: string | null;
    appearance?: "verde" | "classic" | null;
  } = {};
  if (body.name !== undefined) {
    const name = str(body.name, 80);
    if (name.length < 3) throw new HttpError(400, "Informe seu nome completo.");
    patch.name = name;
  }
  if (body.nickname !== undefined) {
    const nickname = str(body.nickname, 24).replace(/\s+/g, " ").trim();
    if (nickname && (nickname.length < 2 || !/^[\p{L}\p{N} ._-]+$/u.test(nickname))) {
      throw new HttpError(400, "Apelido inválido. Use de 2 a 24 letras, números, ponto, hífen ou sublinhado.");
    }
    patch.nickname = nickname || null;
  }
  if (body.bio !== undefined) {
    const bio = str(body.bio, 160).trim();
    patch.bio = bio || null;
  }
  if (body.avatar !== undefined) {
    const avatar = body.avatar == null ? "" : String(body.avatar).trim();
    if (avatar && !PROFILE_AVATARS.has(avatar)) throw new HttpError(400, "Avatar inválido.");
    patch.avatar = avatar || null;
  }
  if (body.appearance !== undefined) {
    const raw = body.appearance == null ? "" : String(body.appearance).trim();
    if (raw && raw !== "verde" && raw !== "classic") throw new HttpError(400, "Aparência inválida.");
    patch.appearance = raw === "verde" || raw === "classic" ? raw : null;
  }
  const fields: [keyof typeof patch, keyof typeof user][] = [
    ["name", "name"],
    ["nickname", "nickname"],
    ["bio", "bio"],
    ["avatar", "avatar"],
    ["appearance", "appearance"],
  ];
  const sets: string[] = [];
  const params: any[] = [];
  for (const [key, column] of fields) {
    if (patch[key] !== undefined && patch[key] !== ((user as any)[column] ?? null)) {
      sets.push(`${column} = ?`);
      params.push(patch[key]);
    }
  }
  if (sets.length) {
    await db.run(`UPDATE profiles SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`, ...params, now(), user.id);
    await bumpSiteVersion(db).catch(() => {});
  }
  return c.json({ user: publicUser({ ...user, ...patch }) });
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
  await bumpSiteVersion(db).catch(() => {});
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
      offerName: computed.offerName,
      offerPercent: computed.offerPercent,
      offerDiscountCents: computed.offerDiscountCents,
      offerDiscount: toBRL(computed.offerDiscountCents),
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
  if (!created.duplicate) await bumpSiteVersion(db).catch(() => {});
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

// Acompanhamento público pelo código: sem login, sem dados pessoais nem a
// mensagem do WhatsApp. Serve para o cliente ver o status e o histórico.
app.get("/api/orders/public/:code", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  await rateLimitWithDb(db, `order-public:${clientIp(c)}`, 60, 60_000);
  const code = c.req.param("code").toUpperCase().slice(0, 20);
  const order = await db.first<any>("SELECT * FROM orders WHERE code = ?", code);
  if (!order) throw new HttpError(404, "Pedido não encontrado.");
  const items = await db.all<any>("SELECT * FROM order_items WHERE order_id = ?", order.id);
  const plan = order.plan_id
    ? await db.first<{ slug: string; delivery_hours: number | null }>(
        "SELECT slug, delivery_hours FROM subscription_plans WHERE id = ?",
        order.plan_id,
      )
    : null;
  const deliveryHours = plan
    ? deliveryHoursForPlan(plan)
    : await noPlanDeliveryHoursWithDb(db);
  const createdMs = Date.parse(order.created_at);
  return c.json({
    order: {
      code: order.code,
      status: order.status,
      statusLabel: ORDER_STATUS_LABELS[order.status as keyof typeof ORDER_STATUS_LABELS] ?? order.status,
      channel: order.channel ?? "instagram",
      customerName: order.customer_name,
      instagram: order.instagram,
      subtotalCents: order.subtotal_cents,
      subtotal: toBRL(order.subtotal_cents),
      planDiscountCents: order.plan_discount_cents,
      planDiscount: toBRL(order.plan_discount_cents),
      couponDiscountCents: order.coupon_discount_cents,
      couponDiscount: toBRL(order.coupon_discount_cents),
      couponCode: order.coupon_code,
      offerDiscountCents: Number(order.offer_discount_cents ?? 0),
      offerDiscount: toBRL(Number(order.offer_discount_cents ?? 0)),
      offerPercent: order.offer_percent ?? null,
      offerName: order.offer_name ?? null,
      subscriptionDiscountPercent: order.subscription_discount_percent,
      planName: order.plan_name,
      totalCents: order.total_cents,
      total: toBRL(order.total_cents),
      paymentStatus: order.payment_status ?? null,
      paidAt: order.paid_at ?? null,
      createdAt: order.created_at,
      deliveryHours,
      deliveryDeadline: Number.isFinite(createdMs)
        ? new Date(createdMs + deliveryHours * 3_600_000).toISOString()
        : null,
      items: items.map((i) => ({
        id: i.id,
        categoryName: i.category_name,
        productName: i.product_name,
        quantity: i.quantity,
        unitFinalCents: i.unit_final_cents,
        lineTotalCents: i.line_total_cents,
        lineTotal: toBRL(i.line_total_cents),
      })),
    },
  });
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

/* ------------------------------ pagamento PIX ----------------------------- */

// Gera (ou reaproveita) a cobrança PIX do pedido. Só o dono do pedido (ou admin).
app.post("/api/orders/:code/payment", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const notificationUrl = `${publicOrigin(c.env as any)}/api/payments/mercadopago/webhook`;
  const result = await createPixForOrderWithDb(db, user, c.req.param("code"), notificationUrl);
  return c.json(result);
});

// Webhook do Mercado Pago: sem sessão e sem origem (vem dos servidores do MP).
app.post("/api/payments/mercadopago/webhook", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const body = await c.req.json().catch(() => ({} as any));
  const type = String(body?.type ?? body?.topic ?? c.req.query("type") ?? c.req.query("topic") ?? "");
  if (type && !["payment", "payments"].includes(type)) return c.json({ ok: true, ignored: true });
  const paymentId = String(body?.data?.id ?? c.req.query("data.id") ?? c.req.query("id") ?? "");
  const result = await handleMercadoPagoWebhookWithDb(db, c.env as any, {
    paymentId,
    signature: c.req.header("x-signature") ?? null,
    requestId: c.req.header("x-request-id") ?? null,
    origin: publicOrigin(c.env as any),
  });
  return c.json(result);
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
  const channel = normalizeChannel(c.req.header("x-channel") ?? c.req.query("channel"));
  return c.json(await quoteUpgradeWithDb(db, user, body.planId, channel));
});

app.post("/api/subscriptions", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const channel = normalizeChannel(c.req.header("x-channel") ?? c.req.query("channel"));
  const reqSub = await requestSubscriptionWithDb(db, user, body.planId, channel);
  await bumpSiteVersion(db).catch(() => {});
  return c.json(reqSub, 201);
});

app.post("/api/subscriptions/upgrade", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const channel = normalizeChannel(c.req.header("x-channel") ?? c.req.query("channel"));
  const upSub = await upgradeSubscriptionWithDb(db, user, body.planId, channel);
  await bumpSiteVersion(db).catch(() => {});
  return c.json(upSub, 201);
});

app.post("/api/subscriptions/cancel", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const canSub = await cancelSubscriptionWithDb(db, user);
  await bumpSiteVersion(db).catch(() => {});
  return c.json(canSub);
});

app.post("/api/subscriptions/renew", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const renSub = await renewSubscriptionWithDb(db, user);
  await bumpSiteVersion(db).catch(() => {});
  return c.json(renSub, 201);
});

app.post("/api/subscriptions/preference", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const prefSub = await setSubscriptionPreferenceWithDb(db, user, body);
  await bumpSiteVersion(db).catch(() => {});
  return c.json(prefSub);
});

app.get("/api/subscriptions/personal/options", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  return c.json(await personalOptionsWithDb(db, c.req.query("network") ?? c.req.header("x-channel")));
});

app.post("/api/subscriptions/personal/quote", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const body = await c.req.json().catch(() => ({}));
  return c.json({ ok: true, quote: await quotePersonalWithDb(db, body) });
});

app.post("/api/subscriptions/personal", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const persSub = await createPersonalSubscriptionWithDb(db, user, body);
  await bumpSiteVersion(db).catch(() => {});
  return c.json(persSub, 201);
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

app.post("/api/checkout/touch", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  return c.json(await touchCheckoutWithDb(db, user.id, body.items, body.channel));
});

app.post("/api/events", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  try {
    await rateLimitWithDb(db, `events:${clientIp(c)}`, 240, 60_000);
  } catch {
    return c.json({ ok: false }, 429);
  }
  const body = await c.req.json().catch(() => ({}));
  return c.json(await recordEventWithDb(db, body));
});

app.post("/api/cart/touch", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const result = await cartTouchWithDb(db, user.id, body?.active === true);
  if (result.changed) await bumpSiteVersion(db).catch(() => {});
  return c.json(result);
});

/* ------------------------------ notificações ------------------------------ */

app.get("/api/notifications", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const [notifications, unread] = await Promise.all([
    listNotificationsWithDb(db, user.id, 40),
    unreadCountWithDb(db, user.id),
  ]);
  return c.json({ notifications, unread });
});

app.post("/api/notifications/:id/read", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  await markNotificationReadWithDb(db, user.id, c.req.param("id"));
  return c.json({ ok: true });
});

app.post("/api/notifications/read-all", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  await markAllNotificationsReadWithDb(db, user.id);
  return c.json({ ok: true });
});

/* ------------------------------ push no aparelho --------------------------- */

app.get("/api/push/vapid-public-key", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const keys = await getVapidKeys(db);
  return c.json({ publicKey: keys.publicKey });
});

app.post("/api/push/subscribe", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const endpoint = String(body?.endpoint ?? "").trim();
  const p256dh = String(body?.keys?.p256dh ?? "").trim();
  const auth = String(body?.keys?.auth ?? "").trim();
  if (!endpoint || !p256dh || !auth) throw new HttpError(400, "Assinatura de push inválida.");
  await savePushSubscription(db, user.id, { endpoint, keys: { p256dh, auth } });
  return c.json({ ok: true });
});

app.post("/api/push/unsubscribe", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  await removePushSubscription(db, String(body?.endpoint ?? ""));
  return c.json({ ok: true });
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
app.route("/api/eventos", eventos);
app.route("/api/sorte", sorte);

/* -------------------------------- admin ----------------------------------- */

app.route("/api/admin/gamification", gamificationAdmin);
app.route("/api/admin", admin);

/* --------------------------------- payloads -------------------------------- */

app.all("/api/*", (c) => c.json({ error: "Rota não encontrada." }, 404));

/* ------------------ prévia bonita dos links compartilhados ---------------- */

const SHARE_IMAGE = "/og-image.jpg";
const SHARE_BRAND = "postsallay — Seguidores, curtidas e views";
const SHARE_DESC =
  "Impulsione seu Instagram e seu TikTok com entrega rápida, preço baixo e atendimento humano.";

function escapeMeta(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Troca título, descrição e Open Graph da SPA para o link ficar bonito no WhatsApp. */
function rewriteShareHtml(html: string, origin: string, pageUrl: string, title: string, description: string) {
  const safeTitle = escapeMeta(title);
  const safeDesc = escapeMeta(description);
  const image = `${origin}${SHARE_IMAGE}`;
  let out = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
  out = out.replace(
    /<meta\s+name=["']description["'][^>]*>/i,
    `<meta name="description" content="${safeDesc}" />`,
  );
  // Remove as tags sociais antigas para não duplicar.
  out = out.replace(/<meta\s+(?:property|name)=["'](?:og:[^"']*|twitter:[^"']*)["'][^>]*>\s*/gi, "");
  const tags = [
    `<link rel="canonical" href="${pageUrl}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="postsallay" />`,
    `<meta property="og:locale" content="pt_BR" />`,
    `<meta property="og:title" content="${safeTitle}" />`,
    `<meta property="og:description" content="${safeDesc}" />`,
    `<meta property="og:url" content="${pageUrl}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:image:secure_url" content="${image}" />`,
    `<meta property="og:image:type" content="image/jpeg" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="postsallay — seguidores, curtidas e views para Instagram e TikTok" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${safeTitle}" />`,
    `<meta name="twitter:description" content="${safeDesc}" />`,
    `<meta name="twitter:image" content="${image}" />`,
  ].join("\n");
  return out.replace("</head>", `${tags}\n</head>`);
}

async function serveSharePage(
  c: any,
  kind: "home" | "coupon" | "affiliate" | "invite",
  titleIn?: string,
  descIn?: string,
) {
  const origin = new URL(c.req.url).origin;
  const pageUrl = c.req.url.split("#")[0];
  let title = titleIn ?? SHARE_BRAND;
  let description = descIn ?? SHARE_DESC;

  const code = String(c.req.param("code") ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 40);
  const db = (c as any).db as Db | undefined;

  if (db && code && kind !== "home") {
    try {
      const coupon = await db.first<any>(
        kind === "affiliate"
          ? `SELECT cp.code, cp.type, cp.value FROM collaborator_affiliates a
               JOIN collaborators col ON col.id = a.collaborator_id
               JOIN coupons cp ON cp.id = col.coupon_id
              WHERE UPPER(a.code) = ? LIMIT 1`
          : `SELECT c.code, c.type, c.value, col.name AS collaborator_name, col.status AS collaborator_status
               FROM coupons c LEFT JOIN collaborators col ON col.coupon_id = c.id
              WHERE UPPER(c.code) = ? LIMIT 1`,
        code,
      );
      if (coupon) {
        const label = coupon.type === "fixed" ? toBRL(coupon.value) : `${coupon.value}%`;
        if (kind === "invite" && coupon.collaborator_name) {
          title = `Seja afiliado de ${coupon.collaborator_name} na postsallay`;
          description = `Divulgue seu link, aplique o cupom ${coupon.code} e ganhe comissão nas vendas. Cadastre-se em segundos.`;
        } else {
          title = `${label} de desconto na postsallay`;
          description = `Abra o link, aplique o cupom ${coupon.code} e economize em seguidores, curtidas e visualizações para Instagram e TikTok. Entrega rápida e segura.`;
        }
      }
    } catch {
      /* segue com o texto padrão */
    }
  }

  const fallback = () => c.env.ASSETS.fetch(c.req.raw);
  try {
    const res = await c.env.ASSETS.fetch(new Request(`${origin}/index.html`, { headers: c.req.raw.headers }));
    if (!res.ok) return fallback();
    const html = await res.text();
    if (!/<\/head>/i.test(html)) return fallback();
    return new Response(rewriteShareHtml(html, origin, pageUrl, title, description), {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=300",
      },
    });
  } catch {
    return fallback();
  }
}

app.get("/", (c) => serveSharePage(c, "home"));
app.get("/c/:code", (c) => serveSharePage(c, "coupon"));
app.get("/a/:code", (c) => serveSharePage(c, "affiliate"));
app.get("/afiliado/:code", (c) => serveSharePage(c, "invite"));

// Página própria e indexável do TikTok: mesma SPA, com título, descrição e
// Open Graph próprios para buscadores e links compartilhados.
const TIKTOK_SEO_TITLE = "postsallay — Serviços para TikTok";
const TIKTOK_SEO_DESC =
  "Seguidores, curtidas e visualizações para TikTok com oferta de fim de semana e atendimento humano. Veja preços e pacotes da loja TikTok.";

function rewriteTikTokHtml(html: string, origin: string) {
  let out = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${TIKTOK_SEO_TITLE}</title>`);
  if (/<meta\s+name=["']description["'][^>]*>/i.test(out)) {
    out = out.replace(
      /<meta\s+name=["']description["'][^>]*>/i,
      `<meta name="description" content="${TIKTOK_SEO_DESC}" />`,
    );
  } else {
    out = out.replace("</head>", `<meta name="description" content="${TIKTOK_SEO_DESC}" />\n</head>`);
  }
  const extras = [
    `<link rel="canonical" href="${origin}/tiktok" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${TIKTOK_SEO_TITLE}" />`,
    `<meta property="og:description" content="${TIKTOK_SEO_DESC}" />`,
    `<meta property="og:url" content="${origin}/tiktok" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ].join("\n");
  return out.replace("</head>", `${extras}\n</head>`);
}

app.get("/tiktok", async (c) => {
  try {
    const origin = new URL(c.req.url).origin;
    const res = await c.env.ASSETS.fetch(new Request(`${origin}/index.html`, { headers: c.req.raw.headers }));
    if (!res.ok) return c.env.ASSETS.fetch(c.req.raw);
    const html = await res.text();
    const body = /<\/head>/i.test(html) ? rewriteTikTokHtml(html, origin) : html;
    return new Response(body, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" },
    });
  } catch {
    return c.env.ASSETS.fetch(c.req.raw);
  }
});

// Todo o resto é o site (assets estáticos + SPA).
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch(request: Request, env: Bindings) {
    return app.fetch(request, env);
  },
};

export { app, SESSION_COOKIE };
