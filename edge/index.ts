// API na borda (Cloudflare Workers + D1).
//
// Etapa 1: camada de banco e rotas públicas de leitura.
// O site atual continua no ar; este worker roda no ambiente de preview.

import { Hono } from "hono";
import { makeDb, now, type Db } from "./db";
import { SCHEMA_SQL, SEED_SQL } from "./generated";
import {
  activePopups,
  activePromotions,
  activeSubscription,
  buildCatalog,
  getFaq,
  getSettings,
  plans,
  pricingRules,
  publicPlan,
  publicUser,
  setDb,
  whatsappLink,
} from "./core";

type Bindings = {
  DB: any;
  ASSETS: { fetch: (request: Request) => Promise<Response> };
};

const SEED_MARKER = "edge_d1_schema_v1";
let ready: Promise<void> | null = null;

async function prepare(db: Db) {
  const marker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", SEED_MARKER)
    .catch(() => null);
  if (marker) return;

  for (const sql of SCHEMA_SQL) await db.exec(sql);
  for (const sql of SEED_SQL) await db.exec(sql);

  await db.run(
    "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
    SEED_MARKER,
    now(),
  );
}

async function boot(env: Bindings): Promise<Db> {
  const db = makeDb(env.DB);
  setDb(db);
  if (!ready) ready = prepare(db).catch((err) => {
    ready = null;
    throw err;
  });
  await ready;
  return db;
}

const app = new Hono<{ Bindings: Bindings }>();

app.onError((err, c) => {
  console.error("[edge]", c.req.path, err?.message ?? err);
  return c.json({ error: err?.message ?? String(err), path: c.req.path }, 500);
});

app.get("/api/health", (c) => c.json({ ok: true, at: now(), edge: true }));

app.get("/api/bootstrap", async (c) => {
  await boot(c.env);
  const [settings, catalog, planRows, rules, faq, promotions, popups] = await Promise.all([
    getSettings(),
    buildCatalog(null),
    plans(),
    pricingRules(),
    getFaq(),
    activePromotions(),
    activePopups(null),
  ]);

  return c.json({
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
    },
    user: null,
    accountBlocked: false,
    subscription: null,
  });
});

app.all("/api/*", (c) => c.json({ error: "Rota não encontrada." }, 404));

// Todo o resto é o site (assets estáticos + SPA).
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch(request: Request, env: Bindings) {
    return app.fetch(request, env);
  },
};

// Usado apenas pelos testes locais com fake D1.
export { app, publicUser, activeSubscription };
