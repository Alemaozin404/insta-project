import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { one, q, run, uuid, now, db } from "./db";
import {
  HttpError,
  activePopups,
  activePromotions,
  activeSubscription,
  assertEmail,
  assertPassword,
  audit,
  buildCatalog,
  buildWhatsAppMessage,
  checkSecondFactor,
  computeUpgrade,
  computeOrder,
  createLoginTicket,
  createPasswordReset,
  createSession,
  deleteLoginTicket,
  currentUser,
  destroySession,
  getFaq,
  getSettings,
  isLocalRequest,
  normalizeInstagram,
  orderCode,
  ORDER_STATUS_LABELS,
  pendingSubscription,
  plans,
  pricePackage,
  pricingRules,
  publicPlan,
  publicUser,
  rateLimit,
  readLoginTicket,
  registerTicketAttempt,
  requireUser,
  SESSION_COOKIE,
  str,
  toBRL,
  twoFactorEnabled,
  whatsappLink,
  type User,
} from "./core";
import { cachedInstagram, lookupInstagram } from "./instagram";
import { bumpSiteVersion, getSiteVersion } from "./realtime";
import { grantEventTicketsForOrder, revokeEventTicketsForOrder } from "./events";
import { grantSorteCreditsForOrder, revokeSorteCreditsForOrder } from "./sorte";
import {
  createPixCharge,
  PixError,
  processMercadoPagoWebhook,
  type PixDb,
  type PixHooks,
} from "./pix-flow";
import { awardPayload, collectAward, currentAward } from "./collaborator-awards";

export const api = new Hono();

/* --------------------------------- helpers -------------------------------- */

function orderWithItems(orderId: string) {
  const order = one<any>("SELECT * FROM orders WHERE id = ?", orderId);
  if (!order) return null;
  const items = q<any>("SELECT * FROM order_items WHERE order_id = ?", orderId);
  return {
    id: order.id,
    code: order.code,
    status: order.status,
    statusLabel: ORDER_STATUS_LABELS[order.status as keyof typeof ORDER_STATUS_LABELS] ?? order.status,
    customerName: order.customer_name,
    customerEmail: order.customer_email,
    instagram: order.instagram,
    subtotalCents: order.subtotal_cents,
    subtotal: toBRL(order.subtotal_cents),
    planDiscountCents: order.plan_discount_cents,
    couponDiscountCents: order.coupon_discount_cents,
    discountCents: order.discount_cents,
    subscriptionDiscountPercent: order.subscription_discount_percent,
    planName: order.plan_name,
    couponCode: order.coupon_code,
    totalCents: order.total_cents,
    total: toBRL(order.total_cents),
    paymentStatus: order.payment_status ?? null,
    paymentId: order.payment_id ?? null,
    paidAt: order.paid_at ?? null,
    notes: order.notes,
    whatsappMessage: order.whatsapp_message,
    whatsappSentAt: order.whatsapp_sent_at,
    createdAt: order.created_at,
    items: items.map((i) => ({
      id: i.id,
      categoryName: i.category_name,
      productName: i.product_name,
      quantity: i.quantity,
      unitOriginalCents: i.unit_original_cents,
      unitFinalCents: i.unit_final_cents,
      lineTotalCents: i.line_total_cents,
      lineTotal: toBRL(i.line_total_cents),
      unitOriginal: toBRL(i.unit_original_cents),
      unitFinal: toBRL(i.unit_final_cents),
    })),
  };
}

function subscriptionPayload(userId: string) {
  const current = activeSubscription(userId);
  const pending = pendingSubscription(userId);
  const history = q<any>(
    `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 40`,
    userId,
  );
  const payments = q<any>(
    `SELECT * FROM subscription_payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`,
    userId,
  );
  const pendingPayments = pending
    ? q<any>("SELECT * FROM subscription_payments WHERE subscription_id = ? ORDER BY amount_cents DESC", pending.id)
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

/* -------------------------------- bootstrap ------------------------------- */

api.get("/bootstrap", async (c) => {
  const user = await currentUser(c);
  const token = getCookie(c, SESSION_COOKIE);
  let accountBlocked = false;
  if (token && !user) {
    const row = one<{ status: string }>(
      "SELECT u.status FROM sessions s JOIN profiles u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?",
      token,
      now(),
    );
    if (row?.status === "blocked") accountBlocked = true;
  }
  const sub = activeSubscription(user?.id);
  const settings = getSettings();
  return c.json({
    version: getSiteVersion(),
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
    catalog: buildCatalog(user),
    plans: plans().filter((p) => p.active).map(publicPlan),
    faq: getFaq(),
    promotions: activePromotions().map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      bannerText: p.banner_text,
      discountPercent: p.discount_percent,
      categoryId: p.category_id,
      endsAt: p.ends_at,
    })),
    popups: activePopups(sub),
    pricing: (() => {
      const r = pricingRules();
      return {
        essentialDiscount: r.essential_discount,
        premiumDiscount: r.premium_discount,
        allowStacking: !!r.allow_stacking,
        upgradeDiscount: r.upgrade_discount,
        upgradeUpfrontSplit: r.upgrade_upfront_split,
        taxesPercent: r.taxes_percent,
      };
    })(),
    user: user ? publicUser(user) : null,
    accountBlocked,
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

api.post("/auth/register", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  rateLimit(`register:${c.req.header("x-forwarded-for") ?? "local"}`, 8, 10 * 60_000);

  const name = str(body.name, 80);
  if (name.length < 3) throw new HttpError(400, "Informe seu nome completo.");
  const email = assertEmail(body.email);
  const password = assertPassword(body.password);
  if (body.confirmPassword !== undefined && body.confirmPassword !== password) {
    throw new HttpError(400, "As senhas não conferem.");
  }
  const instagram = normalizeInstagram(body.instagram);
  if (!instagram) throw new HttpError(400, "Informe um @ do Instagram válido (ex.: @seu.perfil).");

  if (one("SELECT id FROM profiles WHERE email = ?", email)) {
    throw new HttpError(409, "Já existe uma conta com este e-mail.");
  }

  const referralCode = String(body.referralCode ?? body.ref ?? "").trim();
  let referredBy: string | null = null;
  if (referralCode) {
    const referrer = one<{ id: string }>("SELECT id FROM profiles WHERE id = ?", referralCode);
    if (referrer) referredBy = referrer.id;
  }

  const id = uuid();
  const t = now();
  // Follower snapshot comes from the live lookup cache filled by /instagram/:handle.
  const snapshot = cachedInstagram(instagram);
  run(
    `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, instagram_changes,
        instagram_changed_at, instagram_followers, instagram_checked_at, referred_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'user', 'active', 1, ?, ?, ?, ?, ?, ?)`,
    id,
    name,
    email,
    await Bun.password.hash(password, { algorithm: "argon2id" }),
    instagram,
    t,
    snapshot?.followers ?? null,
    snapshot ? snapshot.fetchedAt : null,
    referredBy,
    t,
    t,
  );
  const user = one<User>("SELECT * FROM profiles WHERE id = ?", id)!;
  createSession(c, id);
  audit(user, "auth.register", "profile", id);
  return c.json({ user: publicUser(user) }, 201);
});

api.post("/auth/login", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  rateLimit(`login:${email}:${c.req.header("x-forwarded-for") ?? "local"}`, 8, 10 * 60_000);

  const user = one<User>("SELECT * FROM profiles WHERE email = ?", email);
  const ok = user ? await Bun.password.verify(String(body.password ?? ""), user.password_hash) : false;
  if (!user || !ok) {
    audit(null, "auth.login.failed", "profile", user?.id ?? undefined, { email });
    throw new HttpError(401, "E-mail ou senha inválidos.");
  }
  if (user.status !== "active") throw new HttpError(403, "Conta bloqueada. Fale com o atendimento.");

  // Admins (and anyone else) with an authenticator app get no session yet:
  // the password step returns a short-lived ticket for the TOTP step.
  if (twoFactorEnabled(user.id)) {
    const ticket = createLoginTicket(user.id);
    return c.json({
      twoFactorRequired: true,
      ticket: ticket.token,
      expiresAt: ticket.expiresAt,
      hint: "Abra o app autenticador e informe o código de 6 dígitos.",
    });
  }

  createSession(c, user.id);
  return c.json({ user: publicUser(user) });
});

api.post("/auth/login/2fa", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const token = str(body.ticket, 200);
  const code = str(body.code, 20);
  if (!token) throw new HttpError(400, "Sessão de verificação expirada. Entre novamente.");
  rateLimit(`2fa:${token}:${c.req.header("x-forwarded-for") ?? "local"}`, 6, 10 * 60_000);

  const ticket = readLoginTicket(token);
  if (!ticket) throw new HttpError(400, "Verificação expirada ou bloqueada. Entre novamente.");

  const user = one<User>("SELECT * FROM profiles WHERE id = ?", ticket.user_id);
  if (!user || user.status !== "active") {
    deleteLoginTicket(token);
    throw new HttpError(403, "Conta indisponível.");
  }

  const match = checkSecondFactor(user.id, code);
  if (!match) {
    registerTicketAttempt(token);
    throw new HttpError(401, "Código inválido. Verifique o app autenticador e tente novamente.");
  }

  deleteLoginTicket(token);
  createSession(c, user.id);
  audit(user, match === "backup" ? "auth.login.backup_code" : "auth.login.two_factor", "profile", user.id);
  return c.json({ user: publicUser(user), usedBackupCode: match === "backup" });
});

/* ------------------------------ instagram stats ---------------------------- */

api.get("/instagram/:handle", async (c) => {
  const handle = normalizeInstagram(c.req.param("handle"));
  if (!handle) throw new HttpError(400, "Informe um @ do Instagram válido (ex.: seu.perfil).");
  rateLimit(`instagram:${c.req.header("x-forwarded-for") ?? "local"}`, 40, 60_000);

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

api.post("/auth/logout", async (c) => {
  destroySession(c);
  return c.json({ ok: true });
});

api.get("/auth/me", async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ user: null, subscription: null });
  return c.json({ user: publicUser(user), subscription: subscriptionPayload(user.id) });
});

const COLLAB_CONFIRMED_STATUSES = ["paid", "processing", "completed"];
const COLLAB_PENDING_STATUSES = ["awaiting", "reviewing", "awaiting_payment"];

api.get("/collaborator/me", async (c) => {
  const user = await requireUser(c);
  const row = one<any>(
    `SELECT col.id, col.name, col.status, col.commission_percent,
            cp.code AS coupon_code, cp.type AS coupon_type, cp.value AS coupon_value,
            cp.status AS coupon_status, cp.description AS coupon_description, cp.ends_at,
            cp.category_id AS coupon_category_id, cp.channel AS coupon_channel
       FROM collaborators col JOIN coupons cp ON cp.id = col.coupon_id
      WHERE col.user_id = ?`,
    user.id,
  );
  if (!row) return c.json({ collaborator: null });

  const totals = (statuses: string[]) => {
    const placeholders = statuses.map(() => "?").join(",");
    return (
      one<{ cents: number; orders: number }>(
        `SELECT COALESCE(SUM(cc.commission_cents), 0) AS cents, COUNT(*) AS orders
           FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id
          WHERE cc.collaborator_id = ? AND o.status IN (${placeholders})`,
        row.id,
        ...statuses,
      ) ?? { cents: 0, orders: 0 }
    );
  };
  const confirmed = totals(COLLAB_CONFIRMED_STATUSES);
  const pending = totals(COLLAB_PENDING_STATUSES);
  const messages = q<any>(
    "SELECT id, title, body, created_at, read_at FROM collaborator_messages WHERE collaborator_id = ? ORDER BY created_at DESC LIMIT 100",
    row.id,
  );
  const unreadMessages = messages.filter((m) => !m.read_at).length;
  const award = currentAward(row.id);

  return c.json({
    collaborator: {
      name: row.name,
      status: row.status,
      commissionPercent: row.commission_percent,
      couponCode: row.coupon_code,
      couponDiscountLabel: row.coupon_type === "fixed" ? toBRL(row.coupon_value) : `${row.coupon_value}%`,
      couponStatus: row.coupon_status,
      couponDescription: row.coupon_description,
      couponEndsAt: row.ends_at,
      couponCategoryId: row.coupon_category_id ?? null,
      couponChannel: row.coupon_channel ?? null,
      faturamentoCents: confirmed.cents,
      faturamentoOrders: confirmed.orders,
      pendingCents: pending.cents,
      pendingOrders: pending.orders,
      unreadMessages,
      award: awardPayload(award),
      messages: messages.map((m) => ({
        id: m.id,
        title: m.title,
        body: m.body,
        createdAt: m.created_at,
        readAt: m.read_at ?? null,
      })),
    },
  });
});

api.patch("/collaborator/coupon", async (c) => {
  const user = await requireUser(c);
  const collab = one<{ id: string; coupon_id: string }>(
    "SELECT id, coupon_id FROM collaborators WHERE user_id = ?",
    user.id,
  );
  if (!collab) throw new HttpError(404, "Colaborador não encontrado.");
  const b = await c.req.json().catch(() => ({}));
  const catId = b?.categoryId === undefined ? undefined : (b.categoryId ? String(b.categoryId).trim() || null : null);
  if (catId) {
    const exists = one<{ id: string }>("SELECT id FROM catalog_categories WHERE id = ?", catId);
    if (!exists) throw new HttpError(400, "Categoria inválida.");
  }
  if (catId !== undefined) {
    run("UPDATE coupons SET category_id = ?, updated_at = ? WHERE id = ?", catId, now(), collab.coupon_id);
  }
  return c.json({ ok: true });
});

api.post("/collaborator/messages/:id/read", async (c) => {
  const user = await requireUser(c);
  const collaborator = one<{ id: string }>("SELECT id FROM collaborators WHERE user_id = ?", user.id);
  if (!collaborator) throw new HttpError(404, "Colaborador não encontrado.");
  const message = one<{ id: string; read_at: string | null }>(
    "SELECT id, read_at FROM collaborator_messages WHERE id = ? AND collaborator_id = ?",
    c.req.param("id"),
    collaborator.id,
  );
  if (!message) throw new HttpError(404, "Mensagem não encontrada.");
  if (!message.read_at) {
    run("UPDATE collaborator_messages SET read_at = ? WHERE id = ?", now(), message.id);
  }
  return c.json({ ok: true });
});

api.post("/collaborator/award/collect", async (c) => {
  const user = await requireUser(c);
  const collaborator = one<{ id: string }>("SELECT id FROM collaborators WHERE user_id = ?", user.id);
  if (!collaborator) throw new HttpError(404, "Colaborador não encontrado.");
  const award = collectAward(collaborator.id);
  if (!award) throw new HttpError(404, "Nenhum cupom de vencedor para coletar.");
  audit(user, "collaborator.award.collect", "collaborator", collaborator.id, {
    month: award.month,
    couponId: award.coupon_id,
  });
  return c.json({ ok: true, couponCode: award.coupon_code });
});

const PROFILE_AVATARS = new Set(["folha", "sol", "lua", "estrela", "fogo", "onda", "coracao", "raio"]);

api.patch("/auth/profile", async (c) => {
  const user = await requireUser(c);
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
    run(`UPDATE profiles SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`, ...params, now(), user.id);
    bumpSiteVersion();
  }
  return c.json({ user: publicUser({ ...user, ...patch }) });
});

api.patch("/auth/instagram", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const instagram = normalizeInstagram(body.instagram);
  if (!instagram) throw new HttpError(400, "Informe um @ válido (até 30 caracteres, letras, números, ponto e sublinhado).");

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
  const snapshot = cachedInstagram(instagram);
  run(
    "UPDATE profiles SET instagram = ?, instagram_changes = ?, instagram_changed_at = ?, instagram_followers = ?, instagram_checked_at = ?, updated_at = ? WHERE id = ?",
    instagram,
    changes,
    now(),
    snapshot?.followers ?? null,
    snapshot ? snapshot.fetchedAt : null,
    now(),
    user.id,
  );
  audit(user, "profile.instagram", "profile", user.id, { from: user.instagram, to: instagram });
  bumpSiteVersion();
  return c.json({ user: publicUser({ ...user, instagram, instagram_changes: changes }) });
});

api.post("/auth/password", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const ok = await Bun.password.verify(String(body.currentPassword ?? ""), user.password_hash);
  if (!ok) throw new HttpError(400, "Senha atual incorreta.");
  const password = assertPassword(body.newPassword);
  run(
    "UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?",
    await Bun.password.hash(password, { algorithm: "argon2id" }),
    now(),
    user.id,
  );
  run("DELETE FROM sessions WHERE user_id = ?", user.id);
  createSession(c, user.id);
  audit(user, "profile.password", "profile", user.id);
  return c.json({ ok: true });
});

api.post("/auth/forgot", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  rateLimit(`forgot:${email}`, 5, 15 * 60_000);
  rateLimit(`forgot-ip:${c.req.header("x-forwarded-for") ?? "local"}`, 20, 15 * 60_000);
  const user = one<User>("SELECT * FROM profiles WHERE email = ?", email);
  const settings = getSettings();

  // A reset token is only echoed back to loopback requests, and only when an
  // operator explicitly enabled the local helper. Public traffic never sees it.
  const localLinkEnabled = settings.show_reset_link === "1" && isLocalRequest(c.req.url);
  let resetUrl: string | null = null;

  if (user) {
    const reset = createPasswordReset(user.id);
    audit(user, "auth.forgot", "profile", user.id);
    if (localLinkEnabled) resetUrl = reset.resetUrl;
  }
  return c.json({
    ok: true,
    message: "Se existir uma conta com este e-mail, um link de redefinição foi gerado.",
    resetUrl,
    localLinkEnabled,
  });
});

api.post("/auth/reset", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const token = str(body.token, 200);
  const password = assertPassword(body.password);
  const row = one<{ user_id: string; expires_at: string; used_at: string | null }>(
    "SELECT * FROM password_resets WHERE token = ?",
    token,
  );
  if (!row || row.used_at || row.expires_at < now()) {
    throw new HttpError(400, "Link de redefinição inválido ou expirado. Solicite outro.");
  }
  run(
    "UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?",
    await Bun.password.hash(password, { algorithm: "argon2id" }),
    now(),
    row.user_id,
  );
  run("UPDATE password_resets SET used_at = ? WHERE token = ?", now(), token);
  run("DELETE FROM sessions WHERE user_id = ?", row.user_id);
  return c.json({ ok: true });
});

/* -------------------------------- checkout -------------------------------- */

api.post("/orders/preview", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const sub = activeSubscription(user.id);
  try {
    const computed = computeOrder(user, sub, body.items ?? [], body.couponCode, !!body.insurance);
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
        packageId: l.pkg!.id,
        categoryName: l.pkg!.category_name,
        productName: l.pkg!.product_name,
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

api.post("/orders", async (c) => {
  const user = await requireUser(c);
  if (!user.instagram) {
    throw new HttpError(409, "Cadastre seu @ do Instagram antes de finalizar o pedido.", {
      code: "instagram_required",
    });
  }
  const body = await c.req.json().catch(() => ({}));
  const settings = getSettings();
  const idempotencyKey =
    typeof body.idempotencyKey === "string" && body.idempotencyKey.trim().length >= 8
      ? body.idempotencyKey.trim().slice(0, 120)
      : null;

  // Cliques repetidos no checkout reutilizam o mesmo pedido já registrado.
  if (idempotencyKey) {
    const existing = one<any>(
      "SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?",
      user.id,
      idempotencyKey,
    );
    if (existing) {
      const url = whatsappLink(settings.whatsapp_number, existing.whatsapp_message);
      return c.json(
        {
          order: orderWithItems(existing.id),
          whatsappUrl: url,
          whatsappConfigured: !!url,
          duplicate: true,
          message: url
            ? "Pedido já registrado. Continue o atendimento no WhatsApp."
            : "Pedido já registrado. O WhatsApp comercial ainda não foi configurado — a equipe entrará em contato pelo e-mail informado.",
        },
        200,
      );
    }
  }

  const sub = activeSubscription(user.id);
  const insurance = !!body.insurance;
  const computed = computeOrder(user, sub, body.items ?? [], body.couponCode, insurance);

  const code = orderCode();
  const id = uuid();
  const t = now();
  const message = buildWhatsAppMessage({
    orderCode: code,
    name: user.name,
    email: user.email,
    instagram: user.instagram,
    lines: computed.lines.map((l) => ({
      category: l.pkg!.category_name,
      product: l.pkg!.product_name,
      quantity: l.pkg!.quantity * l.qty,
      original: l.lineBase,
      discount: l.lineBase - l.lineFinal,
      final: l.lineFinal,
    })),
    planName: sub?.plan_name ?? null,
    planDiscountPercent: computed.mode === "coupon" ? 0 : computed.planDiscountPercent,
    couponCode: computed.coupon?.code ?? null,
    total: computed.total,
    insuranceCents: computed.insuranceCents,
    insurancePercent: computed.insurancePercent,
    insuranceActivated: insurance,
    createdAt: t,
  });

  const waUrl = whatsappLink(settings.whatsapp_number, message);

  const tx = db.transaction(() => {
    run(
      `INSERT INTO orders (id, code, user_id, customer_name, customer_email, instagram, subtotal_cents,
        plan_discount_cents, coupon_discount_cents, discount_cents, subscription_discount_percent, plan_id, plan_name,
        coupon_id, coupon_code, total_cents, insurance_cents, status, notes, whatsapp_message, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting', ?, ?, ?, ?, ?)`,
      id,
      code,
      user.id,
      user.name,
      user.email,
      user.instagram,
      computed.subtotal,
      computed.planDiscountCents,
      computed.couponDiscountCents,
      computed.discountCents,
      computed.mode === "coupon" ? 0 : computed.planDiscountPercent,
      sub?.plan_id ?? null,
      sub?.plan_name ?? null,
      computed.coupon?.id ?? null,
      computed.coupon?.code ?? null,
      computed.total,
      computed.insuranceCents,
      computed.coupon?.requires_approval ? "Cupom de 100% aplicado — requer aprovação administrativa." : null,
      message,
      idempotencyKey,
      t,
      t,
    );

    for (const line of computed.lines) {
      run(
        `INSERT INTO order_items (id, order_id, package_id, category_name, product_name, quantity,
          unit_original_cents, unit_final_cents, line_total_cents, distributor_cost_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        uuid(),
        id,
        line.pkg!.id,
        line.pkg!.category_name,
        line.pkg!.product_name,
        line.pkg!.quantity * line.qty,
        line.base,
        Math.round(line.lineFinal / line.qty),
        line.lineFinal,
        /* Custo do distribuidor = custo do catálogo (sem as taxas adicionais). */
        line.qty * (line.pkg!.cost_cents ?? 0),
      );
    }

    if (computed.coupon) {
      // Revalidação atômica: o cupom pode ter sido suspenso, esgotado ou usado
      // entre o preview e a criação do pedido. A transação garante uma única
      // concessão do benefício mesmo com requisições concorrentes.
      const current = one<any>("SELECT * FROM coupons WHERE id = ?", computed.coupon.id);
      if (!current || !["active", "available", "released"].includes(current.status)) {
        throw new HttpError(400, "Este cupom não está mais disponível.");
      }
      if (current.canceled_at || current.suspended_at) {
        throw new HttpError(400, "Este cupom foi suspenso ou cancelado.");
      }
      if (current.ends_at && current.ends_at < t) throw new HttpError(400, "Este cupom expirou.");
      if (current.distribution) {
        const grant = one<{ status: string }>(
          "SELECT status FROM coupon_grants WHERE coupon_id = ? AND user_id = ?",
          current.id,
          user.id,
        );
        if (!grant || grant.status !== "available") {
          throw new HttpError(400, "Este cupom não está liberado para sua conta.");
        }
      }
      const usedNow = one<{ count: number }>(
        "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
        current.id,
        user.id,
      )?.count ?? 0;
      if (usedNow >= current.max_uses_per_user) throw new HttpError(400, "Você já utilizou este cupom.");
      if (current.max_uses !== null) {
        const totalNow = one<{ count: number }>(
          "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ?",
          current.id,
        )?.count ?? 0;
        if (totalNow >= current.max_uses) throw new HttpError(400, "Este cupom atingiu o limite de utilizações.");
      }

      run(
        "INSERT INTO coupon_redemptions (id, coupon_id, user_id, order_id, discount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        uuid(),
        computed.coupon.id,
        user.id,
        id,
        computed.couponDiscountCents,
        t,
      );
      if (computed.coupon.distribution) {
        const used = one<{ count: number }>(
          "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
          computed.coupon.id,
          user.id,
        )?.count ?? 0;
        if (used >= computed.coupon.max_uses_per_user) {
          run(
            "UPDATE coupon_grants SET status = 'redeemed', redeemed_at = ? WHERE coupon_id = ? AND user_id = ?",
            t,
            computed.coupon.id,
            user.id,
          );
        }
      }

      // Comissão do colaborador dono do cupom, calculada sobre o total pago.
      const collaborator = one<{ id: string; commission_percent: number; status: string }>(
        "SELECT id, commission_percent, status FROM collaborators WHERE coupon_id = ?",
        computed.coupon.id,
      );
      if (collaborator && collaborator.status === "active") {
        run(
          `INSERT OR IGNORE INTO collaborator_commissions
            (id, collaborator_id, order_id, user_id, order_total_cents, commission_cents, percent, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          uuid(),
          collaborator.id,
          id,
          user.id,
          computed.total,
          Math.round((computed.total * collaborator.commission_percent) / 100),
          collaborator.commission_percent,
          t,
        );
      }
    }
  });
  try {
    tx();
  } catch (error) {
    // Corrida entre duas requisições com a mesma chave: devolve o pedido já criado.
    if (idempotencyKey) {
      const existing = one<any>(
        "SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?",
        user.id,
        idempotencyKey,
      );
      if (existing) {
        const url = whatsappLink(settings.whatsapp_number, existing.whatsapp_message);
        return c.json(
          {
            order: orderWithItems(existing.id),
            whatsappUrl: url,
            whatsappConfigured: !!url,
            duplicate: true,
            message: url
              ? "Pedido já registrado. Continue o atendimento no WhatsApp."
              : "Pedido já registrado. A equipe entrará em contato pelo e-mail informado.",
          },
          200,
        );
      }
    }
    throw error;
  }

  bumpSiteVersion();
  return c.json(
    {
      order: orderWithItems(id),
      whatsappUrl: waUrl,
      whatsappConfigured: !!waUrl,
      message: waUrl
        ? "Pedido registrado. Continue o atendimento no WhatsApp."
        : "Pedido registrado. O WhatsApp comercial ainda não foi configurado — a equipe entrará em contato pelo e-mail informado.",
    },
    201,
  );
});

api.get("/orders", async (c) => {
  const user = await requireUser(c);
  const rows = q<any>("SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50", user.id);
  return c.json({ orders: rows.map((r) => orderWithItems(r.id)) });
});

api.get("/orders/:code", async (c) => {
  const user = await requireUser(c);
  const row = one<any>("SELECT id, user_id FROM orders WHERE code = ?", c.req.param("code").toUpperCase());
  if (!row) throw new HttpError(404, "Pedido não encontrado.");
  if (row.user_id !== user.id && user.role === "user") throw new HttpError(403, "Acesso negado.");
  return c.json({ order: orderWithItems(row.id) });
});

api.post("/orders/:code/whatsapp", async (c) => {
  const user = await requireUser(c);
  const row = one<any>("SELECT * FROM orders WHERE code = ?", c.req.param("code").toUpperCase());
  if (!row) throw new HttpError(404, "Pedido não encontrado.");
  if (row.user_id !== user.id && user.role === "user") throw new HttpError(403, "Acesso negado.");
  const url = whatsappLink(getSettings().whatsapp_number, row.whatsapp_message);
  if (!url) throw new HttpError(400, "WhatsApp comercial não configurado.");
  run("UPDATE orders SET whatsapp_sent_at = ? WHERE id = ?", now(), row.id);
  return c.json({ whatsappUrl: url });
});

/* ------------------------------ pagamento PIX ----------------------------- */

// Origem pública usada no webhook do Mercado Pago (nunca o Host da requisição).
const PIX_PUBLIC_ORIGIN = (process.env.APP_ORIGIN || "https://cineflux-7wtm2u.freebuff.site").replace(/\/+$/, "");

// O fluxo PIX vive em server/pix-flow.ts (o mesmo usado pela produção). Aqui
// ligamos o banco local síncrono e os efeitos colaterais do servidor local.
const pixDb: PixDb = {
  async first<T>(sql: string, ...p: unknown[]) {
    return one<T>(sql, ...(p as any[]));
  },
  async run(sql: string, ...p: unknown[]) {
    return run(sql, ...(p as any[]));
  },
};

const ensureOrderPaidEffects = async (order: any) => {
  grantEventTicketsForOrder({ id: order.id, user_id: order.user_id, total_cents: order.total_cents });
  grantSorteCreditsForOrder({ id: order.id, user_id: order.user_id });
};

const pixHooks: PixHooks = {
  getSettings: async () => getSettings(),
  onChanged: async () => {
    bumpSiteVersion();
  },
  ensureOrderPaidEffects,
  onOrderPaid: async (order) => {
    await ensureOrderPaidEffects(order);
    bumpSiteVersion();
  },
  onOrderRefunded: async (order) => {
    revokeEventTicketsForOrder(order.id);
    revokeSorteCreditsForOrder({ id: order.id, user_id: order.user_id });
    bumpSiteVersion();
  },
};

function asHttpError(err: unknown): never {
  if (err instanceof PixError) throw new HttpError(err.status, err.message);
  throw err;
}

api.post("/orders/:code/payment", async (c) => {
  const user = await requireUser(c);
  const result = await createPixCharge(
    pixDb,
    pixHooks,
    user,
    c.req.param("code"),
    `${PIX_PUBLIC_ORIGIN}/api/payments/mercadopago/webhook`,
  ).catch(asHttpError);
  return c.json(result);
});

// Webhook do Mercado Pago: sem sessão e sem origem (vem dos servidores do MP).
api.post("/payments/mercadopago/webhook", async (c) => {
  const body = await c.req.json().catch(() => ({} as any));
  const type = String(body?.type ?? body?.topic ?? c.req.query("type") ?? c.req.query("topic") ?? "");
  if (type && !["payment", "payments"].includes(type)) return c.json({ ok: true, ignored: true });
  const paymentId = String(body?.data?.id ?? c.req.query("data.id") ?? c.req.query("id") ?? "");
  const result = await processMercadoPagoWebhook(pixDb, pixHooks, {
    paymentId,
    signature: c.req.header("x-signature") ?? null,
    requestId: c.req.header("x-request-id") ?? null,
    origin: PIX_PUBLIC_ORIGIN,
  }).catch(asHttpError);
  return c.json(result);
});

/* ------------------------------- subscriptions ---------------------------- */

api.get("/subscriptions", async (c) => {
  const user = await requireUser(c);
  return c.json(subscriptionPayload(user.id));
});

api.post("/subscriptions/quote", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const target = one<any>("SELECT * FROM subscription_plans WHERE id = ? AND active = 1 AND archived = 0", body.planId);
  if (!target) throw new HttpError(404, "Plano indisponível.");
  const current = activeSubscription(user.id);
  if (!current) throw new HttpError(400, "Você não possui um plano ativo para fazer upgrade.");
  const terms = computeUpgrade(current.price_cents, target.price_cents, pricingRules());
  return c.json({
    currentPlan: current.plan_name,
    targetPlan: target.name,
    targetPrice: toBRL(target.price_cents),
    currentPrice: toBRL(current.price_cents),
    diff: toBRL(terms.diff),
    discountPercent: terms.discountPercent,
    discount: toBRL(terms.diff - terms.upgradePrice),
    upgradePrice: toBRL(terms.upgradePrice),
    upfront: toBRL(terms.upfront),
    balance: toBRL(terms.balance),
    nextCycle: current.current_period_end,
    direction: terms.direction,
    payable: terms.payable,
  });
});

api.post("/subscriptions", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const plan = one<any>("SELECT * FROM subscription_plans WHERE id = ? AND active = 1 AND archived = 0", body.planId);
  if (!plan) throw new HttpError(404, "Plano indisponível.");
  if (activeSubscription(user.id)) {
    throw new HttpError(409, "Você já possui uma assinatura ativa. Use o upgrade na sua conta.");
  }
  if (pendingSubscription(user.id)) {
    throw new HttpError(409, "Você já possui uma assinatura aguardando confirmação de pagamento.");
  }

  const id = uuid();
  const t = now();
  run(
    `INSERT INTO subscriptions (id, user_id, plan_id, status, change_type, price_cents, discount_percent, created_at)
     VALUES (?, ?, ?, 'pending_payment', 'new', ?, ?, ?)`,
    id,
    user.id,
    plan.id,
    plan.price_cents,
    plan.discount_percent,
    t,
  );
  run(
    `INSERT INTO subscription_payments (id, subscription_id, user_id, amount_cents, kind, status, due_at, created_at)
     VALUES (?, ?, ?, ?, 'subscription', 'pending', ?, ?)`,
    uuid(),
    id,
    user.id,
    plan.price_cents,
    new Date(Date.now() + 3 * 86400_000).toISOString(),
    t,
  );
  audit(user, "subscription.request", "subscription", id, { plan: plan.slug });
  bumpSiteVersion();
  return c.json(
    {
      ok: true,
      subscription: subscriptionPayload(user.id),
      message:
        "Assinatura registrada com status aguardando pagamento. Os benefícios são liberados após a confirmação da equipe.",
    },
    201,
  );
});

api.post("/subscriptions/upgrade", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const target = one<any>("SELECT * FROM subscription_plans WHERE id = ? AND active = 1 AND archived = 0", body.planId);
  if (!target) throw new HttpError(404, "Plano indisponível.");
  const current = activeSubscription(user.id);
  if (!current) throw new HttpError(400, "Você não possui um plano ativo para fazer upgrade.");
  if (current.plan_id === target.id) throw new HttpError(400, "Você já está neste plano.");
  if (pendingSubscription(user.id)) {
    throw new HttpError(409, "Já existe uma mudança de plano aguardando confirmação.");
  }

  const terms = computeUpgrade(current.price_cents, target.price_cents, pricingRules());
  const isUpgrade = terms.direction === "upgrade";
  const { upgradePrice, upfront, balance } = terms;

  const id = uuid();
  const t = now();
  const dueNext = current.current_period_end ?? new Date(Date.now() + 30 * 86400_000).toISOString();

  const tx = db.transaction(() => {
    run(
      `INSERT INTO subscriptions (id, user_id, plan_id, status, change_type, previous_subscription_id, price_cents,
        discount_percent, created_at)
       VALUES (?, ?, ?, 'pending_payment', ?, ?, ?, ?, ?)`,
      id,
      user.id,
      target.id,
      isUpgrade ? "upgrade" : "downgrade",
      current.id,
      target.price_cents,
      target.discount_percent,
      t,
    );
    if (isUpgrade && upfront > 0) {
      run(
        `INSERT INTO subscription_payments (id, subscription_id, user_id, amount_cents, kind, status, due_at, created_at)
         VALUES (?, ?, ?, ?, 'upgrade_upfront', 'pending', ?, ?)`,
        uuid(),
        id,
        user.id,
        upfront,
        t,
        t,
      );
    }
    if (isUpgrade && balance > 0) {
      run(
        `INSERT INTO subscription_payments (id, subscription_id, user_id, amount_cents, kind, status, due_at, created_at)
         VALUES (?, ?, ?, ?, 'upgrade_balance', 'pending', ?, ?)`,
        uuid(),
        id,
        user.id,
        balance,
        dueNext,
        t,
      );
    }
    if (!isUpgrade) {
      run(
        `INSERT INTO subscription_payments (id, subscription_id, user_id, amount_cents, kind, status, due_at, created_at)
         VALUES (?, ?, ?, ?, 'subscription', 'pending', ?, ?)`,
        uuid(),
        id,
        user.id,
        target.price_cents,
        dueNext,
        t,
      );
    }
  });
  tx();

  audit(user, "subscription.change_request", "subscription", id, {
    from: current.plan_slug,
    to: target.slug,
    upgradePrice,
    upfront,
  });
  bumpSiteVersion();

  return c.json(
    {
      ok: true,
      subscription: subscriptionPayload(user.id),
      message: isUpgrade
        ? `Upgrade solicitado. Entrada de ${toBRL(upfront)} agora e ${toBRL(balance)} na próxima mensalidade.`
        : "Downgrade solicitado. A mudança é aplicada na próxima renovação.",
    },
    201,
  );
});

api.post("/subscriptions/cancel", async (c) => {
  const user = await requireUser(c);
  const current = activeSubscription(user.id);
  if (!current) throw new HttpError(400, "Nenhuma assinatura ativa para cancelar.");
  if (current.cancelled_at) throw new HttpError(400, "Esta assinatura já foi cancelada.");
  run("UPDATE subscriptions SET cancelled_at = ? WHERE id = ?", now(), current.id);
  audit(user, "subscription.cancel", "subscription", current.id);
  bumpSiteVersion();
  return c.json({
    ok: true,
    message: "Assinatura cancelada. Os benefícios permanecem até o fim do período já contratado.",
    subscription: subscriptionPayload(user.id),
  });
});

api.get("/public/terms", (c) => {
  const s = getSettings();
  return c.json({
    terms: s.terms_text,
    privacy: s.privacy_text,
    rulesTitle: s.rules_title ?? "Regras e restrições",
    rulesText: s.rules_text ?? "",
    supportEmail: s.support_email,
  });
});
