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
  activePromotions,
  activeSubscription,
  buildCatalog,
  deliveryHoursByPlan,
  getFaq,
  getSettings,
  noPlanDeliveryHours,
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
import { hashPassword, verifyPassword } from "./passwords";
import {
  cancelSubscription,
  computeOrder,
  createOrder,
  orderWithItems,
  quoteUpgrade,
  requestSubscription,
  setCommerceDb,
  subscriptionPayload,
  upgradeSubscription,
} from "./commerce";
import { cartTouch, couponsMine, setCouponsDb } from "./coupons";
import { gamification, setGamificationDb } from "./gamification";
import { collaborators, setCollaboratorsDb } from "./collaborators";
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
/** Imposto padrão incluído nos preços, enquanto ninguém define no painel. */
const DEFAULT_TAXES_PERCENT = 6;
let ready: Promise<void> | null = null;

async function prepare(db: Db) {
  const marker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", SEED_MARKER)
    .catch(() => null);

  if (!marker) {
    for (const sql of SCHEMA_SQL) await db.exec(sql);
    for (const sql of SEED_SQL) await db.exec(sql);

    await db.run(
      "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
      SEED_MARKER,
      now(),
    );
  }

  // Uma vez só: liga o imposto padrão quando a plataforma ainda está em zero.
  const taxMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", TAX_MARKER)
    .catch(() => null);
  if (!taxMarker) {
    await db.run(
      "UPDATE pricing_rules SET taxes_percent = ?, updated_at = ? WHERE id = 'default' AND taxes_percent = 0",
      DEFAULT_TAXES_PERCENT,
      now(),
    );
    await db.run(
      "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
      TAX_MARKER,
      now(),
    );
  }

  // Uma vez só: o prazo de entrega passa a ficar na tabela de planos, editável
  // no painel. Os valores que estavam no código viram o padrão de cada plano.
  const deliveryMarker = await db
    .first<{ name: string }>("SELECT name FROM schema_migrations WHERE name = ?", DELIVERY_MARKER)
    .catch(() => null);
  if (deliveryMarker) return;

  await db.run("ALTER TABLE subscription_plans ADD COLUMN delivery_hours INTEGER").catch(() => null);
  await db.run(
    "UPDATE subscription_plans SET delivery_hours = 12 WHERE slug = 'essencial' AND delivery_hours IS NULL",
  );
  await db.run(
    "UPDATE subscription_plans SET delivery_hours = 6 WHERE slug = 'premium' AND delivery_hours IS NULL",
  );
  await db.run(
    "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM schema_migrations), ?, ?)",
    DELIVERY_MARKER,
    now(),
  );
}

async function boot(env: Bindings): Promise<Db> {
  const db = makeDb(env.DB);
  setDb(db);
  setAuthDb(db);
  setCommerceDb(db);
  setCouponsDb(db);
  setGamificationDb(db);
  setCollaboratorsDb(db);
  setAdminDb(db);
  setGamificationAdminDb(db);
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

// O banco precisa estar pronto em toda rota da API. Sem isso, uma instância
// fria atendia /api/admin/* sem `setDb` e devolvia 500.
app.use("/api/*", async (c, next) => {
  await boot(c.env);
  await next();
});

app.get("/api/health", (c) => c.json({ ok: true, at: now(), edge: true }));

/* -------------------------------- bootstrap ------------------------------- */

app.get("/api/bootstrap", async (c) => {
  await boot(c.env);
  const user = await currentUser(c);
  const sub = user ? await activeSubscription(user.id) : null;
  const [settings, catalog, planRows, planDeliveryHours, withoutPlanHours, rules, faq, promotions, popups] =
    await Promise.all([
      getSettings(),
      buildCatalog(user, sub),
      plans(),
      deliveryHoursByPlan(),
      noPlanDeliveryHours(),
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

  // Contas antigas (argon2id do Bun) continuam com o hash original: no Workers
  // a verificação usa 64 MiB de memória e somar o rehash na mesma requisição
  // pode derrubar a instância (502). Um passo pesado por login é o limite seguro.

  await createSession(c, user.id);
  return c.json({ user: publicUser(user) });
});

app.get("/api/auth/me", async (c) => {
  const db = await boot(c.env);
  const user = await currentUser(c);
  if (!user) return c.json({ user: null, subscription: null });
  return c.json({ user: publicUser(user), subscription: await subscriptionPayload(user.id) });
});

app.post("/api/auth/logout", async (c) => {
  await boot(c.env);
  await destroySession(c);
  return c.json({ ok: true });
});

const randomToken = (bytes = 24) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

app.post("/api/auth/forgot", async (c) => {
  const db = await boot(c.env);
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  await rateLimit(`forgot:${email}`, 5, 15 * 60_000);
  await rateLimit(`forgot-ip:${clientIp(c)}`, 20, 15 * 60_000);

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
    await audit(user, "auth.forgot", "profile", user.id, {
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
  const db = await boot(c.env);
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

/* -------------------------------- checkout -------------------------------- */

app.post("/api/orders/preview", async (c) => {
  await boot(c.env);
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const sub = await activeSubscription(user.id);
  try {
    const computed = await computeOrder(user, sub, body.items ?? [], body.couponCode, !!body.insurance);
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
  await boot(c.env);
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const created = await createOrder(user, body);
  return c.json(created, created.duplicate ? 200 : 201);
});

app.get("/api/orders", async (c) => {
  const db = await boot(c.env);
  const user = await requireUser(c);
  const rows = await db.all<{ id: string }>(
    "SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50",
    user.id,
  );
  const orders = [];
  for (const row of rows) orders.push(await orderWithItems(row.id));
  return c.json({ orders });
});

app.get("/api/orders/:code", async (c) => {
  const db = await boot(c.env);
  const user = await requireUser(c);
  const row = await db.first<{ id: string; user_id: string }>(
    "SELECT id, user_id FROM orders WHERE code = ?",
    c.req.param("code").toUpperCase(),
  );
  if (!row) throw new HttpError(404, "Pedido não encontrado.");
  if (row.user_id !== user.id && user.role === "user") throw new HttpError(403, "Acesso negado.");
  return c.json({ order: await orderWithItems(row.id) });
});

app.post("/api/orders/:code/whatsapp", async (c) => {
  const db = await boot(c.env);
  const user = await requireUser(c);
  const row = await db.first<any>("SELECT * FROM orders WHERE code = ?", c.req.param("code").toUpperCase());
  if (!row) throw new HttpError(404, "Pedido não encontrado.");
  if (row.user_id !== user.id && user.role === "user") throw new HttpError(403, "Acesso negado.");
  const url = whatsappLink((await getSettings()).whatsapp_number, row.whatsapp_message);
  if (!url) throw new HttpError(400, "WhatsApp comercial não configurado.");
  await db.run("UPDATE orders SET whatsapp_sent_at = ? WHERE id = ?", now(), row.id);
  return c.json({ whatsappUrl: url });
});

/* ------------------------------ subscriptions ----------------------------- */

app.get("/api/subscriptions", async (c) => {
  await boot(c.env);
  const user = await requireUser(c);
  return c.json(await subscriptionPayload(user.id));
});

app.post("/api/subscriptions/quote", async (c) => {
  await boot(c.env);
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  return c.json(await quoteUpgrade(user, body.planId));
});

app.post("/api/subscriptions", async (c) => {
  await boot(c.env);
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  return c.json(await requestSubscription(user, body.planId), 201);
});

app.post("/api/subscriptions/upgrade", async (c) => {
  await boot(c.env);
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  return c.json(await upgradeSubscription(user, body.planId), 201);
});

app.post("/api/subscriptions/cancel", async (c) => {
  await boot(c.env);
  const user = await requireUser(c);
  return c.json(await cancelSubscription(user));
});

/* --------------------------------- coupons -------------------------------- */

app.get("/api/coupons/mine", async (c) => {
  await boot(c.env);
  const user = await requireUser(c);
  return c.json(await couponsMine(user.id));
});

/* --------------------------- link do colaborador -------------------------- */

// Confere o cupom que veio no link do colaborador (/c/CODIGO).
app.get("/api/ref/:code", async (c) => {
  const db = await boot(c.env);
  const code = String(c.req.param("code") ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 40);
  if (!code) return c.json({ ok: false, error: "Cupom inválido." }, 404);
  await rateLimit(`ref:${clientIp(c)}`, 60, 60_000);

  const row = await db.first<any>(
    `SELECT c.code, c.status, c.starts_at, c.ends_at, c.type, c.value,
            col.name AS collaborator_name, col.status AS collaborator_status
       FROM coupons c LEFT JOIN collaborators col ON col.coupon_id = c.id
      WHERE UPPER(c.code) = ? LIMIT 1`,
    code,
  );
  if (!row) return c.json({ ok: false, code, error: "Cupom não encontrado." }, 404);

  const today = now().slice(0, 10);
  const inWindow = (!row.starts_at || row.starts_at <= today) && (!row.ends_at || row.ends_at >= today);
  const collaboratorActive = row.collaborator_name ? row.collaborator_status === "active" : true;
  const active = row.status === "active" && inWindow && collaboratorActive;

  return c.json({
    ok: active,
    code: row.code,
    collaboratorName: row.collaborator_name ?? null,
    discountLabel: row.type === "fixed" ? toBRL(row.value) : `${row.value}%`,
    error: active ? null : "Este cupom não está ativo.",
  });
});

app.post("/api/cart/touch", async (c) => {
  await boot(c.env);
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  return c.json(await cartTouch(user.id, body?.active === true));
});

app.get("/api/instagram/:handle", async (c) => {
  await boot(c.env);
  const handle = normalizeInstagram(c.req.param("handle"));
  if (!handle) throw new HttpError(400, "Informe um @ do Instagram válido (ex.: seu.perfil).");
  await rateLimit(`instagram:${clientIp(c)}`, 40, 60_000);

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
