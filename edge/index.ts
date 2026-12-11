// API na borda (Cloudflare Workers + D1).
//
// Etapa 1: camada de banco e rotas públicas de leitura.
// Etapa 2: cadastro, login, sessão por cookie e perfil.

import { Hono } from "hono";
import { makeDb, now, uuid, type Db } from "./db";
import { SCHEMA_SQL, SEED_SQL } from "./generated";
import {
  activePopups,
  activePromotions,
  activeSubscription,
  buildCatalog,
  getFaq,
  getSettings,
  pendingSubscription,
  plans,
  pricingRules,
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
  audit,
  clientIp,
  createSession,
  currentUser,
  destroySession,
  normalizeInstagram,
  rateLimit,
  requireUser,
  setAuthDb,
  str,
  twoFactorEnabled,
} from "./auth";
import { hashPassword, isLegacyArgon2, verifyPassword } from "./passwords";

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
  setAuthDb(db);
  if (!ready) {
    ready = prepare(db).catch((err) => {
      ready = null;
      throw err;
    });
  }
  await ready;
  return db;
}

const app = new Hono<{ Bindings: Bindings }>();

app.onError((err, c) => {
  if (err instanceof HttpError) {
    return c.json({ error: err.message, details: err.details ?? null }, err.status as any);
  }
  console.error("[edge]", c.req.path, err?.message ?? err);
  return c.json({ error: err?.message ?? "Erro interno. Tente novamente em instantes." }, 500);
});

// Mutações só da própria origem. O site e a API vivem no mesmo domínio.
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

app.get("/api/health", (c) => c.json({ ok: true, at: now(), edge: true }));

/* -------------------------------- bootstrap ------------------------------- */

app.get("/api/bootstrap", async (c) => {
  await boot(c.env);
  const user = await currentUser(c);
  const sub = user ? await activeSubscription(user.id) : null;
  const [settings, catalog, planRows, rules, faq, promotions, popups] = await Promise.all([
    getSettings(),
    buildCatalog(user, sub),
    plans(),
    pricingRules(),
    getFaq(),
    activePromotions(),
    activePopups(sub),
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
});

/* ---------------------------------- auth ---------------------------------- */

app.post("/api/auth/register", async (c) => {
  const db = await boot(c.env);
  const body = await c.req.json().catch(() => ({}));
  await rateLimit(`register:${clientIp(c)}`, 8, 10 * 60_000);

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

  await createSession(c, id);
  await audit(user, "auth.register", "profile", id);
  return c.json({ user: publicUser(user) }, 201);
});

app.post("/api/auth/login", async (c) => {
  const db = await boot(c.env);
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  await rateLimit(`login:${email}:${clientIp(c)}`, 8, 10 * 60_000);

  const user = await db.first<User>("SELECT * FROM profiles WHERE email = ?", email);
  const ok = user ? await verifyPassword(user.password_hash, String(body.password ?? "")) : false;
  if (!user || !ok) {
    await audit(null, "auth.login.failed", "profile", user?.id, { email });
    throw new HttpError(401, "E-mail ou senha inválidos.");
  }
  if (user.status !== "active") throw new HttpError(403, "Conta bloqueada. Fale com o atendimento.");

  // Sem bypass de 2FA: contas com autenticador ainda não entram nesta versão.
  if (await twoFactorEnabled(user.id)) {
    throw new HttpError(
      409,
      "Sua conta usa código do autenticador. A verificação de dois fatores ainda não está disponível nesta versão.",
    );
  }

  // Rehash de contas antigas (argon2id do Bun) para o formato novo.
  if (isLegacyArgon2(user.password_hash)) {
    await db.run("UPDATE profiles SET password_hash = ? WHERE id = ?", await hashPassword(String(body.password)), user.id);
  }

  await createSession(c, user.id);
  return c.json({ user: publicUser(user) });
});

app.get("/api/auth/me", async (c) => {
  const db = await boot(c.env);
  const user = await currentUser(c);
  if (!user) return c.json({ user: null, subscription: null });
  return c.json({ user: publicUser(user), subscription: await subscriptionPayload(db, user.id) });
});

app.post("/api/auth/logout", async (c) => {
  await boot(c.env);
  await destroySession(c);
  return c.json({ ok: true });
});

app.patch("/api/auth/profile", async (c) => {
  const db = await boot(c.env);
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const name = str(body.name, 80);
  if (name.length < 3) throw new HttpError(400, "Informe seu nome completo.");
  await db.run("UPDATE profiles SET name = ?, updated_at = ? WHERE id = ?", name, now(), user.id);
  return c.json({ user: publicUser({ ...user, name }) });
});

app.patch("/api/auth/instagram", async (c) => {
  const db = await boot(c.env);
  const user = await requireUser(c);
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
  await audit(user, "profile.instagram", "profile", user.id, { from: user.instagram, to: instagram });
  return c.json({ user: publicUser({ ...user, instagram, instagram_changes: changes }) });
});

app.post("/api/auth/password", async (c) => {
  const db = await boot(c.env);
  const user = await requireUser(c);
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
  await createSession(c, user.id);
  await audit(user, "profile.password", "profile", user.id);
  return c.json({ ok: true });
});

/* --------------------------------- payloads -------------------------------- */

async function subscriptionPayload(db: Db, userId: string) {
  const [current, pending, history, payments] = await Promise.all([
    activeSubscription(userId),
    pendingSubscription(userId),
    db.all<any>(
      `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug
         FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
        WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 40`,
      userId,
    ),
    db.all<any>("SELECT * FROM subscription_payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 40", userId),
  ]);
  const pendingPayments = pending
    ? await db.all<any>(
        "SELECT * FROM subscription_payments WHERE subscription_id = ? ORDER BY amount_cents DESC",
        pending.id,
      )
    : [];

  return {
    current: current
      ? {
          id: current.id,
          planName: current.plan_name,
          planSlug: current.plan_slug,
          planId: current.plan_id,
          priceCents: current.price_cents,
          price: toBRL(current.price_cents),
          discountPercent: current.discount_percent,
          status: current.status,
          startedAt: current.current_period_start,
          periodEnd: current.current_period_end,
          nextRenewalAt: current.next_renewal_at,
          cancelledAt: current.cancelled_at,
        }
      : null,
    pending: pending
      ? {
          id: pending.id,
          planId: pending.plan_id,
          planName: pending.plan_name,
          planSlug: pending.plan_slug,
          changeType: pending.change_type,
          priceCents: pending.price_cents,
          price: toBRL(pending.price_cents),
          status: pending.status,
          createdAt: pending.created_at,
          payments: pendingPayments.map((p) => ({
            id: p.id,
            amountCents: p.amount_cents,
            amount: toBRL(p.amount_cents),
            kind: p.kind,
            status: p.status,
            dueAt: p.due_at,
          })),
        }
      : null,
    history: history.map((h) => ({
      id: h.id,
      planName: h.plan_name,
      planSlug: h.plan_slug,
      status: h.status,
      changeType: h.change_type,
      price: toBRL(h.price_cents),
      startedAt: h.current_period_start,
      periodEnd: h.current_period_end,
      cancelledAt: h.cancelled_at,
      createdAt: h.created_at,
    })),
    payments: payments.map((p) => ({
      id: p.id,
      amount: toBRL(p.amount_cents),
      kind: p.kind,
      status: p.status,
      dueAt: p.due_at,
      paidAt: p.paid_at,
      createdAt: p.created_at,
    })),
  };
}

app.all("/api/*", (c) => c.json({ error: "Rota não encontrada." }, 404));

// Todo o resto é o site (assets estáticos + SPA).
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch(request: Request, env: Bindings) {
    return app.fetch(request, env);
  },
};

export { app, SESSION_COOKIE };
