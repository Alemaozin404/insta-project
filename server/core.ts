import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { one, q, run, uuid, now } from "./db";
import { generateBackupCode, hashBackupCode, normalizeBackupCode, verifyTotp } from "./totp";

export const SESSION_COOKIE = "postsallay_session";
const SESSION_DAYS = Number(process.env.SESSION_DAYS ?? 30);

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** True only for loopback hosts, used to keep dev-only helpers off public traffic. */
export function isLocalRequest(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

export class HttpError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/* ---------------------------------- money --------------------------------- */

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export const toBRL = (cents: number) => {
  const val = (cents || 0) / 100;
  if (val !== 0 && cents !== Math.trunc(cents)) {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(val);
  }
  return brl.format(val);
};

export function parseMoneyToCents(input: unknown): number | null {
  if (input === null || input === undefined || input === "") return null;
  if (typeof input === "number") return Number.isFinite(input) ? Math.round(input) : null;
  const raw = String(input).replace(/[^\d,.-]/g, "").trim();
  if (!raw) return null;
  if (raw.includes(",")) {
    const normalized = raw.replace(/\./g, "").replace(",", ".");
    const v = Number(normalized);
    // Arredonda em décimos de centavo para preservar custos fracionários (ex.: 0,002 R$).
    return Number.isFinite(v) ? Math.round(v * 1000) / 10 : null;
  }
  const v = Number(raw);
  return Number.isFinite(v) ? Math.round(v * 1000) / 10 : null;
}

/* -------------------------------- settings -------------------------------- */

export type Settings = Record<string, string>;

export function getSettings(): Settings {
  const rows = q<{ key: string; value: string }>("SELECT key, value FROM platform_settings");
  const out: Settings = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

export function getGamificationDefault(): { points: Record<string, number>; categories: string[] } {
  const pointsRow = one<{ value: string }>("SELECT value FROM gamification_settings WHERE id = 1");
  const parsed = pointsRow ? JSON.parse(pointsRow.value ?? "{}") : {};
  return {
    points: {
      explore: typeof parsed.explore === "number" ? parsed.explore : 10,
      order: typeof parsed.order === "number" ? parsed.order : 40,
      subscription: typeof parsed.subscription === "number" ? parsed.subscription : 60,
      profile: typeof parsed.profile === "number" ? parsed.profile : 20,
    },
    categories: ["explore", "order", "subscription", "profile"],
  };
}

export function saveSettings(patch: Record<string, string>) {
  const t = now();
  for (const [key, value] of Object.entries(patch)) {
    if (typeof value !== "string") continue;
    run(
      "INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      key,
      value,
      t,
    );
  }
}

export function getFaq(): { q: string; a: string }[] {
  const row = one<{ value: string }>("SELECT value FROM platform_settings WHERE key = 'faq_json'");
  try {
    const parsed = JSON.parse(row?.value ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((i) => i && i.q && i.a) : [];
  } catch {
    return [];
  }
}

/* ---------------------------------- users --------------------------------- */

export type User = {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  instagram: string | null;
  role: "user" | "admin" | "superadmin";
  status: "active" | "blocked";
  instagram_changes: number;
  instagram_changed_at: string | null;
  instagram_followers?: number | null;
  instagram_checked_at?: string | null;
  nickname?: string | null;
  bio?: string | null;
  avatar?: string | null;
  appearance?: string | null;
  created_at: string;
};

export const publicUser = (u: User) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  instagram: u.instagram,
  nickname: u.nickname ?? null,
  bio: u.bio ?? null,
  avatar: u.avatar ?? null,
  appearance: u.appearance === "classic" || u.appearance === "verde" ? u.appearance : null,
  role: u.role,
  status: u.status,
  instagramChanges: u.instagram_changes,
  instagramChangedAt: u.instagram_changed_at,
  instagramFollowers: u.instagram_followers ?? null,
  instagramCheckedAt: u.instagram_checked_at ?? null,
  createdAt: u.created_at,
});

export async function currentUser(c: Context): Promise<User | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const row = one<User>(
    `SELECT u.* FROM sessions s JOIN profiles u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?`,
    token,
    now(),
  );
  if (!row || row.status !== "active") return null;
  return row;
}

export async function requireUser(c: Context): Promise<User> {
  const user = await currentUser(c);
  if (!user) throw new HttpError(401, "Faça login para continuar.");
  return user;
}

export async function requireAdmin(c: Context): Promise<User> {
  const user = await requireUser(c);
  if (user.role !== "admin" && user.role !== "superadmin") {
    throw new HttpError(403, "Acesso restrito à administração.");
  }
  return user;
}

export function createSession(c: Context, userId: string) {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  run("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", token, userId, now(), expires.toISOString());
  const origin = c.req.header("origin");
  const host = c.req.header("host");
  const originHost = origin ? new URL(origin).hostname : "";
  const requestHost = host ? new URL(`http://${host}`).hostname : "";
  const crossSite = !!origin && !!host && originHost !== requestHost;
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: crossSite ? "None" : "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
    secure: crossSite ? true : new URL(c.req.url).protocol === "https:",
  });
}

export function destroySession(c: Context) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) run("DELETE FROM sessions WHERE token = ?", token);
  const origin = c.req.header("origin");
  const host = c.req.header("host");
  const originHost = origin ? new URL(origin).hostname : "";
  const requestHost = host ? new URL(`http://${host}`).hostname : "";
  const crossSite = !!origin && !!host && originHost !== requestHost;
  deleteCookie(c, SESSION_COOKIE, {
    path: "/",
    sameSite: crossSite ? "None" : "Lax",
    secure: crossSite ? true : new URL(c.req.url).protocol === "https:",
  });
}

/** Creates a single-use password reset token that expires in one hour. */
export function createPasswordReset(userId: string) {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex");
  const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString();
  run(
    "INSERT INTO password_resets (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    token,
    userId,
    now(),
    expiresAt,
  );
  return { token, expiresAt, resetUrl: `/redefinir-senha?token=${token}` };
}

/* ------------------------------ two-factor auth ---------------------------- */

export type TotpRow = {
  user_id: string;
  secret: string;
  enabled: number;
  backup_codes: string;
  created_at: string;
  confirmed_at: string | null;
};

export function totpRow(userId: string): TotpRow | null {
  return one<TotpRow>("SELECT * FROM user_totp WHERE user_id = ?", userId);
}

export function twoFactorEnabled(userId: string): boolean {
  const row = totpRow(userId);
  return !!row && row.enabled === 1;
}

function parseCodes(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed.filter((c) => typeof c === "string") : [];
  } catch {
    return [];
  }
}

export function backupCodesLeft(userId: string): number {
  return parseCodes(totpRow(userId)?.backup_codes ?? "[]").length;
}

export function issueBackupCodes(userId: string, count = 8): string[] {
  const codes = Array.from({ length: count }, () => generateBackupCode());
  run(
    "UPDATE user_totp SET backup_codes = ? WHERE user_id = ?",
    JSON.stringify(codes.map(hashBackupCode)),
    userId,
  );
  return codes;
}

/** Consumes a single recovery code, returning true only the first time. */
export function consumeBackupCode(userId: string, code: string): boolean {
  const row = totpRow(userId);
  if (!row) return false;
  const normalized = normalizeBackupCode(code);
  if (normalized.length < 6) return false;
  const hashes = parseCodes(row.backup_codes);
  const hash = hashBackupCode(code);
  if (!hashes.includes(hash)) return false;
  run(
    "UPDATE user_totp SET backup_codes = ? WHERE user_id = ?",
    JSON.stringify(hashes.filter((h) => h !== hash)),
    userId,
  );
  return true;
}

/**
 * Checks a second factor: a current TOTP code or one unused recovery code.
 * Returns which one matched so callers can tell the user to top up backups.
 */
export function checkSecondFactor(userId: string, code: string): "totp" | "backup" | null {
  const row = totpRow(userId);
  if (!row || row.enabled !== 1) return null;
  if (verifyTotp(row.secret, code)) return "totp";
  if (consumeBackupCode(userId, code)) return "backup";
  return null;
}

const LOGIN_TICKET_MS = 5 * 60_000;

/** Short-lived ticket between the password step and the authenticator step. */
export function createLoginTicket(userId: string) {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex");
  const expiresAt = new Date(Date.now() + LOGIN_TICKET_MS).toISOString();
  run(
    "INSERT INTO login_tickets (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    token,
    userId,
    now(),
    expiresAt,
  );
  run("DELETE FROM login_tickets WHERE expires_at < ?", now());
  return { token, expiresAt };
}

export function readLoginTicket(token: string) {
  const row = one<{ token: string; user_id: string; expires_at: string; attempts: number }>(
    "SELECT * FROM login_tickets WHERE token = ?",
    token,
  );
  if (!row) return null;
  if (row.expires_at < now()) {
    run("DELETE FROM login_tickets WHERE token = ?", token);
    return null;
  }
  if (row.attempts >= 5) {
    run("DELETE FROM login_tickets WHERE token = ?", token);
    return null;
  }
  return row;
}

export function registerTicketAttempt(token: string) {
  run("UPDATE login_tickets SET attempts = attempts + 1 WHERE token = ?", token);
}

export function deleteLoginTicket(token: string) {
  run("DELETE FROM login_tickets WHERE token = ?", token);
}

export function audit(actor: User | null, action: string, entity?: string, entityId?: string, details?: unknown) {
  run(
    "INSERT INTO admin_logs (id, user_id, actor_email, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    uuid(),
    actor?.id ?? null,
    actor?.email ?? null,
    action,
    entity ?? null,
    entityId ?? null,
    details === undefined ? null : JSON.stringify(details),
    now(),
  );
}

/* ------------------------------- rate limit ------------------------------- */

const buckets = new Map<string, { count: number; reset: number }>();

export function rateLimit(key: string, limit: number, windowMs: number) {
  const nowMs = Date.now();
  // Persistent (DB-backed) rate limit for multi-instance deployments.
  try {
    const row = one<{ count: number; reset: number }>("SELECT count, reset FROM rate_limits WHERE key = ?", key);
    if (!row || row.reset < nowMs) {
      run(
        "INSERT INTO rate_limits (key, count, reset) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset = excluded.reset",
        key,
        nowMs + windowMs,
      );
      return;
    }
    if (row.count >= limit) throw new HttpError(429, "Muitas tentativas. Aguarde alguns minutos e tente novamente.");
    run("UPDATE rate_limits SET count = count + 1 WHERE key = ?", key);
    // Opportunistic cleanup of expired entries.
    if (Math.random() < 0.01) run("DELETE FROM rate_limits WHERE reset < ?", nowMs);
    return;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    // Fallback to in-memory if DB unavailable.
  }
  const b = buckets.get(key);
  if (!b || b.reset < nowMs) {
    buckets.set(key, { count: 1, reset: nowMs + windowMs });
    return;
  }
  b.count++;
  if (b.count > limit) throw new HttpError(429, "Muitas tentativas. Aguarde alguns minutos e tente novamente.");
}

/* -------------------------------- validation ------------------------------- */

export const INSTAGRAM_RE = /^@?[a-zA-Z0-9._]{1,30}$/;

export function normalizeInstagram(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/+$/, "").replace(/^@/, "");
  if (!INSTAGRAM_RE.test(clean)) return null;
  if (clean.includes("..") || clean.endsWith(".")) return null;
  return clean.toLowerCase();
}

export function assertEmail(value: unknown): string {
  const email = String(value ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) throw new HttpError(400, "Informe um e-mail válido.");
  return email;
}

export function assertPassword(value: unknown): string {
  const password = String(value ?? "");
  if (password.length < 8) throw new HttpError(400, "A senha precisa ter no mínimo 8 caracteres.");
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new HttpError(400, "A senha precisa conter letras e números.");
  }
  return password;
}

export function str(value: unknown, max = 2000): string {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .trim()
    .slice(0, max);
}

export function bool(value: unknown): number {
  return value === true || value === 1 || value === "1" || value === "true" ? 1 : 0;
}

export function int(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

/* --------------------------------- upgrades -------------------------------- */

export type UpgradeTerms = {
  direction: "upgrade" | "downgrade";
  diff: number;
  discountPercent: number;
  upgradePrice: number;
  upfront: number;
  balance: number;
  payable: number;
};

/**
 * Upgrade/downgrade math in cents. The entry payment is a share of the discounted
 * difference and the rest is charged on the next invoice; both always sum back to
 * upgradePrice.
 */
export function computeUpgrade(
  currentPriceCents: number,
  targetPriceCents: number,
  rules: { upgrade_discount: number; upgrade_upfront_split: number },
): UpgradeTerms {
  const direction: "upgrade" | "downgrade" = targetPriceCents > currentPriceCents ? "upgrade" : "downgrade";
  const diff = Math.max(0, targetPriceCents - currentPriceCents);
  const discountPercent = Math.max(0, Math.min(100, rules.upgrade_discount));
  const split = Math.max(0, Math.min(100, rules.upgrade_upfront_split));
  const upgradePrice = Math.round((diff * (100 - discountPercent)) / 100);
  const upfront = direction === "upgrade" ? Math.round((upgradePrice * split) / 100) : 0;
  const balance = direction === "upgrade" ? upgradePrice - upfront : 0;
  return {
    direction,
    diff,
    discountPercent,
    upgradePrice,
    upfront,
    balance,
    payable: direction === "upgrade" ? upfront + balance : 0,
  };
}

/* ------------------------------- subscriptions ----------------------------- */

export type Plan = {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  price_cents: number;
  period: string;
  discount_percent: number;
  insurance_percent: number;
  sorte_credits_month: number | null;
  benefits: string;
  badge: string | null;
  highlight: number;
  active: number;
  archived: number;
  sort_order: number;
};

export type Subscription = {
  id: string;
  user_id: string;
  plan_id: string;
  status: string;
  change_type: string;
  price_cents: number;
  discount_percent: number;
  insurance_percent: number;
  current_period_start: string | null;
  current_period_end: string | null;
  next_renewal_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  plan_name: string;
  plan_slug: string;
};

export function activeSubscription(userId: string | null | undefined): Subscription | null {
  if (!userId) return null;
  const sub = one<Subscription>(
    `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug, p.insurance_percent AS insurance_percent
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.user_id = ? AND s.status = 'active' LIMIT 1`,
    userId,
  );
  if (!sub) return null;
  if (sub.current_period_end && sub.current_period_end < now()) {
    run(
      "UPDATE subscriptions SET status = ? WHERE id = ?",
      sub.cancelled_at ? "cancelled" : "expired",
      sub.id,
    );
    return null;
  }
  return sub;
}

export function pendingSubscription(userId: string) {
  return one<Subscription>(
    `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.user_id = ? AND s.status = 'pending_payment' LIMIT 1`,
    userId,
  );
}

export function plans() {
  return q<Plan>("SELECT * FROM subscription_plans WHERE archived = 0 ORDER BY sort_order, price_cents");
}

export function publicPlan(p: Plan) {
  let benefits: string[] = [];
  try {
    const parsed = JSON.parse(p.benefits);
    if (Array.isArray(parsed)) benefits = parsed.map(String);
  } catch {}
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    tagline: p.tagline,
    priceCents: p.price_cents,
    price: toBRL(p.price_cents),
    period: p.period,
    discountPercent: p.discount_percent,
    insurancePercent: p.insurance_percent ?? 15,
    sorteCreditsPerMonth: Math.max(0, Math.floor(Number(p.sorte_credits_month ?? 0))),
    benefits,
    badge: p.badge,
    highlight: !!p.highlight,
    active: !!p.active,
  };
}

export function pricingRules() {
  return one<{
    min_margin: number;
    target_margin: number;
    essential_discount: number;
    premium_discount: number;
    max_discount: number;
    upgrade_discount: number;
    upgrade_upfront_split: number;
    allow_stacking: number;
    allow_below_margin: number;
    taxes_percent: number;
  }>("SELECT * FROM pricing_rules WHERE id = 'default'")!;
}

/* --------------------------------- pricing -------------------------------- */

export type PackageRow = {
  id: string;
  product_id: string;
  quantity: number;
  original_price_cents: number;
  promo_price_cents: number | null;
  cost_cents: number | null;
  extra_fee_cents: number;
  essential_discount: number | null;
  premium_discount: number | null;
  active: number;
  is_new: number;
  is_offer: number;
  offer_ends_at: string | null;
  popularity: number;
  sort_order: number;
};

export function basePrice(pkg: PackageRow): number {
  if (pkg.promo_price_cents && pkg.promo_price_cents > 0 && pkg.promo_price_cents < pkg.original_price_cents) {
    return pkg.promo_price_cents;
  }
  return pkg.original_price_cents;
}

export function planDiscountFor(pkg: PackageRow, sub: Subscription | null): number {
  if (!sub) return 0;
  if (sub.plan_slug === "premium") return pkg.premium_discount ?? sub.discount_percent;
  if (sub.plan_slug === "essencial") return pkg.essential_discount ?? sub.discount_percent;
  return sub.discount_percent;
}

export function marginPercent(pkg: PackageRow, priceCents: number, taxesPercent: number): number | null {
  if (pkg.cost_cents === null || pkg.cost_cents === undefined) return null;
  const taxes = Math.round((priceCents * taxesPercent) / 100);
  const totalCost = pkg.cost_cents + pkg.extra_fee_cents + taxes;
  if (priceCents <= 0) return 0;
  return ((priceCents - totalCost) / priceCents) * 100;
}

export function pricePackage(pkg: PackageRow, sub: Subscription | null) {
  const base = basePrice(pkg);
  const discountPercent = Math.max(0, Math.min(90, planDiscountFor(pkg, sub)));
  const discountCents = Math.round((base * discountPercent) / 100);
  return { base, discountPercent, discountCents, final: base - discountCents };
}

/* --------------------------------- catalog -------------------------------- */

export function buildCatalog(user: User | null) {
  const sub = activeSubscription(user?.id);
  const categories = q<any>("SELECT * FROM catalog_categories WHERE active = 1 ORDER BY sort_order, name");
  const products = q<any>("SELECT * FROM catalog_products WHERE active = 1 ORDER BY sort_order, name");
  const packages = q<PackageRow>("SELECT * FROM catalog_packages WHERE active = 1 ORDER BY quantity, sort_order");

  return categories.map((cat) => ({
    id: cat.id,
    slug: cat.slug,
    name: cat.name,
    description: cat.description,
    icon: cat.icon,
    imageUrl: cat.image_url,
    products: products
      .filter((p) => p.category_id === cat.id)
      .map((p) => ({
        id: p.id,
        name: p.name,
        slug: p.slug,
        description: p.description,
        imageUrl: p.image_url,
        featured: !!p.featured,
        packages: packages
          .filter((pkg) => pkg.product_id === p.id)
          .map((pkg) => {
            const { base, final, discountPercent, discountCents } = pricePackage(pkg, sub);
            return {
              id: pkg.id,
              quantity: pkg.quantity,
              priceCents: final,
              price: toBRL(final),
              basePriceCents: base,
              basePrice: toBRL(base),
              originalPriceCents: pkg.original_price_cents,
              originalPrice: toBRL(pkg.original_price_cents),
              discountPercent,
              discountCents,
              isOffer: !!pkg.is_offer || (pkg.promo_price_cents ?? 0) > 0,
              isNew: !!pkg.is_new,
              popular: pkg.popularity >= 40,
              available: true,
              offerEndsAt: pkg.offer_ends_at,
            };
          }),
      })),
  }));
}

export function catalogItem(packageId: string) {
  return one<
    PackageRow & {
      product_name: string;
      product_id: string;
      category_id: string;
      category_name: string;
      category_slug: string;
    }
  >(
    `SELECT pkg.*, pr.name AS product_name, pr.category_id, cat.name AS category_name, cat.slug AS category_slug
       FROM catalog_packages pkg
       JOIN catalog_products pr ON pr.id = pkg.product_id
       JOIN catalog_categories cat ON cat.id = pr.category_id
      WHERE pkg.id = ?`,
    packageId,
  );
}

/* --------------------------------- popups --------------------------------- */

export function audienceMatches(audience: string, sub: Subscription | null): boolean {
  switch (audience) {
    case "subscribers":
      return !!sub;
    case "non_subscribers":
      return !sub;
    case "essential":
      return sub?.plan_slug === "essencial";
    case "premium":
      return sub?.plan_slug === "premium";
    default:
      return true;
  }
}

function withinWindow(startsAt: string | null, endsAt: string | null): boolean {
  const t = now();
  if (startsAt && startsAt > t) return false;
  if (endsAt && endsAt < t) return false;
  return true;
}

export function activePopups(sub: Subscription | null) {
  return q<any>(
    "SELECT * FROM popups WHERE status = 'active' ORDER BY priority DESC, created_at DESC",
  )
    .filter((p) => withinWindow(p.starts_at, p.ends_at) && audienceMatches(p.audience, sub))
    .map((p) => ({
      id: p.id,
      type: p.type,
      title: p.title,
      description: p.description,
      imageUrl: p.image_url,
      ctaLabel: p.cta_label,
      ctaUrl: p.cta_url,
      priority: p.priority,
      frequency: p.frequency,
      startsAt: p.starts_at,
      endsAt: p.ends_at,
      categoryId: p.category_id,
    }));
}

export function activePromotions() {
  return q<any>("SELECT * FROM promotions WHERE status = 'active' ORDER BY created_at DESC").filter((p) =>
    withinWindow(p.starts_at, p.ends_at),
  );
}

/* --------------------------------- coupons -------------------------------- */

export type CouponRow = {
  id: string;
  code: string;
  type: "percent" | "fixed";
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
  rarity: string | null;
  eligibility_json: string;
  released_at: string | null;
  suspended_at: string | null;
  canceled_at: string | null;
  updated_at: string | null;
};

export type OrderItemInput = {
  packageId: string;
  quantity: number;
};

export type PricedLine = {
  pkg: ReturnType<typeof catalogItem>;
  qty: number;
  base: number;
  lineBase: number;
  lineFinal: number;
};

export function couponDiscount(coupon: CouponRow, eligibleCents: number): number {
  if (eligibleCents <= 0) return 0;
  const raw = coupon.type === "fixed" ? coupon.value : Math.round((eligibleCents * coupon.value) / 100);
  return Math.max(0, Math.min(raw, eligibleCents));
}

/** Compra anterior = pedido que não foi cancelado nem reembolsado. */
export function hasPreviousPurchase(userId: string): boolean {
  return !!one<{ id: string }>(
    "SELECT id FROM orders WHERE user_id = ? AND status NOT IN ('cancelled','refunded') LIMIT 1",
    userId,
  );
}

export function validateCoupon(
  codeRaw: string,
  user: User,
  sub: Subscription | null,
  lines: PricedLine[],
): { coupon: CouponRow; discountBase: number; eligibleCents: number } {
  const code = String(codeRaw ?? "").trim().toUpperCase();
  if (!code) throw new HttpError(400, "Informe um cupom.");
  const coupon = one<CouponRow>("SELECT * FROM coupons WHERE UPPER(code) = ?", code);
  const usable = ["active", "available", "released"];
  if (!coupon || !usable.includes(coupon.status)) throw new HttpError(400, "Cupom inválido ou inativo.");
  if (coupon.canceled_at || coupon.status === "canceled") throw new HttpError(400, "Este cupom foi cancelado.");
  if (coupon.suspended_at || coupon.status === "suspended") throw new HttpError(400, "Este cupom está suspenso no momento.");
  if (coupon.starts_at && coupon.starts_at > now()) throw new HttpError(400, "Este cupom ainda não está válido.");
  if (coupon.ends_at && coupon.ends_at < now()) throw new HttpError(400, "Este cupom expirou.");

  // O cupom do colaborador só vale com a conta dele vinculada. Assim ele nunca
  // consegue usar o próprio cupom.
  const couponOwner = one<{ user_id: string | null }>(
    "SELECT user_id FROM collaborators WHERE coupon_id = ? LIMIT 1",
    coupon.id,
  );
  if (couponOwner) {
    if (!couponOwner.user_id) {
      throw new HttpError(400, "Este cupom está bloqueado até o colaborador vincular a conta dele.");
    }
    if (couponOwner.user_id === user.id) {
      throw new HttpError(400, "Você não pode usar o seu próprio cupom de colaborador.");
    }
  }

  // Cupons distribuídos pela administração só valem para quem recebeu uma liberação.
  if (coupon.distribution) {
    const grant = one<{ id: string; status: string }>(
      "SELECT id, status FROM coupon_grants WHERE coupon_id = ? AND user_id = ?",
      coupon.id,
      user.id,
    );
    if (!grant || grant.status !== "available") {
      throw new HttpError(400, "Este cupom ainda não foi liberado para sua conta.");
    }
  }

  if (coupon.required_plan_id && sub?.plan_id !== coupon.required_plan_id) {
    throw new HttpError(400, "Este cupom é exclusivo para assinantes de outro plano.");
  }
  if (coupon.eligible === "subscribers" && !sub) throw new HttpError(400, "Cupom exclusivo para assinantes.");
  if (coupon.eligible === "non_subscribers" && sub) throw new HttpError(400, "Cupom válido apenas para não assinantes.");

  // Cupons de primeira compra valem só até o primeiro pedido do usuário.
  if (coupon.first_purchase_only && hasPreviousPurchase(user.id)) {
    throw new HttpError(400, "Este cupom é exclusivo para a primeira compra.");
  }

  const subtotal = lines.reduce((a, l) => a + l.lineBase, 0);
  if (coupon.min_purchase_cents > 0 && subtotal < coupon.min_purchase_cents) {
    throw new HttpError(400, `Cupom válido a partir de ${toBRL(coupon.min_purchase_cents)}.`);
  }

  const used = one<{ c: number }>(
    "SELECT COUNT(*) AS c FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
    coupon.id,
    user.id,
  );
  if ((used?.c ?? 0) >= coupon.max_uses_per_user) {
    throw new HttpError(400, "Você já utilizou este cupom.");
  }
  if (coupon.max_uses !== null) {
    const total = one<{ c: number }>("SELECT COUNT(*) AS c FROM coupon_redemptions WHERE coupon_id = ?", coupon.id);
    if ((total?.c ?? 0) >= coupon.max_uses) throw new HttpError(400, "Este cupom atingiu o limite de utilizações.");
  }

  if (coupon.category_id) {
    const eligibleLines = lines.filter((l) => l.pkg!.category_id === coupon.category_id);
    if (!eligibleLines.length) throw new HttpError(400, "Este cupom não se aplica aos serviços selecionados.");
    const eligibleCents = eligibleLines.reduce((a, l) => a + l.lineBase, 0);
    return { coupon, discountBase: couponDiscount(coupon, eligibleCents), eligibleCents };
  }

  return { coupon, discountBase: couponDiscount(coupon, subtotal), eligibleCents: subtotal };
}

/* ------------------------------- order totals ------------------------------ */

function allocate(total: number, bases: number[]): number[] {
  const sum = bases.reduce((a, b) => a + b, 0);
  if (total <= 0 || sum <= 0) return bases.map(() => 0);
  const capped = Math.min(total, sum);
  const out = bases.map((b) => Math.floor((capped * b) / sum));
  let rest = capped - out.reduce((a, b) => a + b, 0);
  for (let i = 0; i < out.length && rest > 0; i++, rest--) out[i] += 1;
  return out;
}

export function computeOrder(
  user: User,
  sub: Subscription | null,
  rawItems: OrderItemInput[],
  couponCode?: string,
  insurance?: boolean,
) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) throw new HttpError(400, "Selecione ao menos um pacote.");
  if (rawItems.length > 20) throw new HttpError(400, "Muitos itens em um único pedido.");

  const lines: PricedLine[] = [];
  for (const item of rawItems) {
    const pkg = catalogItem(String(item?.packageId ?? ""));
    if (!pkg || !pkg.active) throw new HttpError(400, "Um dos pacotes selecionados não está disponível.");
    const qty = Math.max(1, Math.min(10, int(item?.quantity ?? 1, 1)));
    const base = basePrice(pkg);
    lines.push({ pkg, qty, base, lineBase: base * qty, lineFinal: base * qty });
  }

  const subtotal = lines.reduce((a, l) => a + l.lineBase, 0);
  const planDiscountPercent = sub ? Math.max(0, ...lines.map((l) => planDiscountFor(l.pkg!, sub))) : 0;

  let coupon: CouponRow | null = null;
  let rawCouponOnBase = 0;
  let rawCouponOnPlan = 0;
  let eligibleCents = 0;

  if (couponCode && couponCode.trim()) {
    const result = validateCoupon(couponCode, user, sub, lines);
    coupon = result.coupon;
    eligibleCents = result.eligibleCents;
    rawCouponOnBase = result.discountBase;
    const eligibleAfterPlan = lines
      .filter((l) => !coupon!.category_id || l.pkg!.category_id === coupon!.category_id)
      .reduce((a, l) => a + pricePackage(l.pkg!, sub).final * l.qty, 0);
    rawCouponOnPlan = couponDiscount(coupon, eligibleAfterPlan);
  }

  const planTotal = lines.reduce((a, l) => a + pricePackage(l.pkg!, sub).final * l.qty, 0);
  const rules = pricingRules();
  const planDiscountCents = subtotal - planTotal;

  let total = planTotal;
  let mode: "none" | "plan" | "coupon" = sub ? "plan" : "none";
  let couponDiscountCents = 0;
  let appliedCoupon: CouponRow | null = coupon;

  if (coupon) {
    // Cupom de recompensa de nível nunca empilha: vale o maior desconto.
    const stacking = rules.allow_stacking === 1 && !coupon.rarity;
    if (stacking) {
      couponDiscountCents = Math.min(rawCouponOnPlan, planTotal);
      total = planTotal - couponDiscountCents;
      mode = sub ? "plan" : "coupon";
    } else if (rawCouponOnBase > planDiscountCents) {
      couponDiscountCents = rawCouponOnBase;
      total = subtotal - rawCouponOnBase;
      mode = "coupon";
    } else {
      appliedCoupon = null;
      couponDiscountCents = 0;
      total = planTotal;
    }
  }

  total = Math.max(0, total);
  const insurancePercent = sub ? Math.max(0, Number(sub.insurance_percent ?? 15)) : 15;
  const insuranceCents = insurance ? Math.round(total * insurancePercent / 100) : 0;
  if (insurance) total = total + insuranceCents;
  const totalDiscount = subtotal - total;
  const bases = lines.map((l) => l.lineBase);
  const allocations = allocate(totalDiscount, bases);
  lines.forEach((l, i) => {
    l.lineFinal = l.lineBase - allocations[i];
  });

  const effectivePlanDiscount = mode === "coupon" && !rules.allow_stacking ? 0 : subtotal - planTotal;
  const effectiveCouponDiscount = totalDiscount - effectivePlanDiscount;

  return {
    lines,
    subtotal,
    planDiscountPercent,
    planDiscountCents: Math.max(0, effectivePlanDiscount),
    couponDiscountCents: Math.max(0, effectiveCouponDiscount),
    discountCents: totalDiscount,
    total,
    insuranceCents,
    insurancePercent,
    coupon: appliedCoupon,
    rejectedCoupon: coupon && !appliedCoupon ? coupon : null,
    plan: sub,
    mode,
    eligibleCents,
  };
}

/* ------------------------------ whatsapp message --------------------------- */

export function formatOrderDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      dateStyle: "short",
      timeStyle: "short",
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function buildWhatsAppMessage(input: {
  orderCode: string;
  name: string;
  email: string;
  instagram: string;
  lines: {
    category: string;
    product?: string;
    quantity: number;
    original: number;
    discount: number;
    final: number;
  }[];
  planName?: string | null;
  planDiscountPercent?: number;
  couponCode?: string | null;
  total: number;
  insuranceCents?: number;
  insurancePercent?: number;
  insuranceActivated?: boolean;
  createdAt?: string;
}): string {
  const items = input.lines
    .map((l, index) => {
      const unit = l.quantity > 0 ? Math.round(l.final / l.quantity) : l.final;
      return [
        `${index + 1}. ${l.product ?? l.category}`,
        `Serviço: ${l.category}`,
        `Quantidade: ${l.quantity.toLocaleString("pt-BR")}`,
        `Valor individual: ${toBRL(unit)}`,
        `Valor do item: ${toBRL(l.final)}`,
        `Preço original: ${toBRL(l.original)}`,
        l.discount > 0 ? `Desconto: ${toBRL(l.discount)}` : null,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");

  return [
    "Olá! Gostaria de finalizar o atendimento do meu pedido.",
    "",
    "CLIENTE:",
    `Nome: ${input.name}`,
    `Instagram: @${input.instagram}`,
    `E-mail: ${input.email}`,
    "",
    `PEDIDO: #${input.orderCode}`,
    `Código do pedido: #${input.orderCode}`,
    `Data do pedido: ${formatOrderDate(input.createdAt ?? now())}`,
    "",
    "ITENS:",
    items,
    "",
    "ASSINATURA:",
    `Plano: ${input.planName ?? "Sem assinatura"}`,
    `Desconto aplicado: ${input.planDiscountPercent ?? 0}%`,
    "",
    "CUPOM:",
    input.couponCode ? input.couponCode : "Sem cupom",
    "",
    `TOTAL: ${toBRL(input.total)}`,
    (() => {
      const activated = input.insuranceActivated ?? ((input.insuranceCents ?? 0) > 0);
      if (activated) {
        return `Seguro de reposição: ativado (${input.insurancePercent ?? 15}%) — ${toBRL(input.insuranceCents ?? 0)}`;
      }
      return "Seguro de reposição: não ativado";
    })(),
    "",
    "Aguardo atendimento para prosseguir.",
  ].join("\n");
}

export function whatsappLink(number: string, message: string): string | null {
  const digits = String(number ?? "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  const withCountry = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${withCountry}?text=${encodeURIComponent(message)}`;
}

export const ORDER_STATUSES = [
  "awaiting",
  "reviewing",
  "awaiting_payment",
  "paid",
  "processing",
  "completed",
  "cancelled",
  "refunded",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  awaiting: "Aguardando atendimento",
  reviewing: "Em análise",
  awaiting_payment: "Aguardando pagamento",
  paid: "Pago",
  processing: "Em processamento",
  completed: "Concluído",
  cancelled: "Cancelado",
  refunded: "Reembolsado",
};

export function orderCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}
