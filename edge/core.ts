// Regras públicas portadas do backend Bun para D1.
//
// Cada função que lê o banco é assíncrona. As funções puras (preço, catálogo,
// formatação) continuam síncronas.

import { now, type Db } from "./db";

let D: Db;
export function setDb(db: Db) {
  D = db;
}

// Funções WithDb para evitar uso de variável global em concorrência.

export async function activeSubscriptionWithDb(db: Db, userId: string | null | undefined): Promise<Subscription | null> {
  if (!userId) return null;
  const sub = await db.first<Subscription>(
    `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug, p.insurance_percent AS insurance_percent,
            p.delivery_hours AS plan_delivery_hours
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.user_id = ? AND s.status = 'active' LIMIT 1`,
    userId,
  );
  if (!sub) return null;
  if (sub.current_period_end && sub.current_period_end < now()) {
    await db.run(
      "UPDATE subscriptions SET status = ? WHERE id = ?",
      sub.cancelled_at ? "cancelled" : "expired",
      sub.id,
    );
    return null;
  }
  return sub;
}

export async function pendingSubscriptionWithDb(db: Db, userId: string): Promise<Subscription | null> {
  return db.first<Subscription>(
    `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug, p.insurance_percent AS insurance_percent
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.user_id = ? AND s.status = 'pending_payment' LIMIT 1`,
    userId,
  );
}

export async function getSettingsWithDb(db: Db): Promise<Settings> {
  const rows = await db.all<{ key: string; value: string }>("SELECT key, value FROM platform_settings");
  const out: Settings = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

export async function getFaqWithDb(db: Db): Promise<{ q: string; a: string }[]> {
  const row = await db.first<{ value: string }>("SELECT value FROM platform_settings WHERE key = 'faq_json'");
  try {
    const parsed = JSON.parse(row?.value ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((i: any) => i && i.q && i.a) : [];
  } catch {
    return [];
  }
}

export async function plansWithDb(db: Db): Promise<Plan[]> {
  return db.all<Plan>("SELECT * FROM subscription_plans WHERE archived = 0 ORDER BY sort_order, price_cents");
}

export async function deliveryHoursByPlanWithDb(db: Db): Promise<Record<string, number>> {
  const rows = await db.all<{ slug: string; delivery_hours: number | null }>(
    "SELECT slug, delivery_hours FROM subscription_plans",
  );
  const out: Record<string, number> = {};
  for (const r of rows) out[r.slug] = deliveryHoursForPlan(r);
  return out;
}

export async function noPlanDeliveryHoursWithDb(db: Db): Promise<number> {
  const row = await db.first<{ value: string }>(
    "SELECT value FROM platform_settings WHERE key = 'no_plan_delivery_hours'",
  );
  const hours = Number(row?.value);
  return Number.isFinite(hours) && hours >= 1 ? Math.trunc(hours) : NO_PLAN_DELIVERY_HOURS;
}

export async function pricingRulesWithDb(db: Db): Promise<PricingRules> {
  const row = await db.first<PricingRules>("SELECT * FROM pricing_rules WHERE id = 'default'");
  if (!row) throw new Error("Regras de preço não encontradas.");
  return row;
}

export type Channel = "instagram" | "tiktok";
export function normalizeChannel(value: unknown): Channel {
  return String(value ?? "").toLowerCase() === "tiktok" ? "tiktok" : "instagram";
}

// Ofertas automáticas por canal (ex.: 15% OFF no TikTok todo sábado e
// domingo). A regra vem do banco, editável no painel, não do código.
const BRASILIA_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

export type ChannelOfferRow = {
  id: string;
  channel: string;
  name: string;
  description: string | null;
  percent: number;
  starts_at: string | null;
  ends_at: string | null;
  weekdays: string | null;
  active: number;
  created_at: string;
  updated_at: string;
};

export type ChannelOfferState = {
  id: string;
  name: string;
  description: string | null;
  percent: number;
  active: boolean;
  endsAt: string | null;
  nextStartsAt: string | null;
  weekdays: number[];
};

export function parseOfferWeekdays(raw: string | null | undefined): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.map((d) => Number(d)).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort();
  } catch {
    return [];
  }
}

function brDayStartMs(ms: number): number {
  const local = new Date(ms - BRASILIA_UTC_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + BRASILIA_UTC_OFFSET_MS;
}

function brWeekday(ms: number): number {
  return new Date(ms - BRASILIA_UTC_OFFSET_MS).getUTCDay();
}

function offerEndFromMs(weekdays: number[], endsMs: number | null, startMs: number): number | null {
  if (weekdays.length === 0) return endsMs;
  const dayStart = brDayStartMs(startMs);
  for (let k = 1; k <= 15; k += 1) {
    const nextDay = dayStart + k * 86400_000;
    if (!weekdays.includes(brWeekday(nextDay))) {
      return endsMs !== null && endsMs < nextDay ? endsMs : nextDay;
    }
  }
  return endsMs;
}

/** Avalia uma oferta numa data: ativa agora? quando termina? quando volta? */
export function evaluateOffer(row: ChannelOfferRow, at: Date = new Date()) {
  const percent = Math.max(0, Math.min(90, Math.round(Number(row.percent) || 0)));
  const weekdays = parseOfferWeekdays(row.weekdays);
  const startsMs = row.starts_at ? Date.parse(row.starts_at) : null;
  const endsMs = row.ends_at ? Date.parse(row.ends_at) : null;
  const nowMs = at.getTime();
  const validRange = (ms: number) =>
    (startsMs === null || !Number.isFinite(startsMs) || ms >= startsMs) &&
    (endsMs === null || !Number.isFinite(endsMs) || ms < endsMs) &&
    (weekdays.length === 0 || weekdays.includes(brWeekday(ms)));

  if (Number(row.active) === 1 && percent > 0 && validRange(nowMs)) {
    const endMs = offerEndFromMs(weekdays, endsMs !== null && Number.isFinite(endsMs) ? endsMs : null, nowMs);
    return {
      percent,
      weekdays,
      active: true as const,
      endsAt: endMs !== null ? new Date(endMs).toISOString() : null,
      nextStartsAt: null as string | null,
    };
  }

  if (Number(row.active) !== 1 || percent <= 0) {
    return { percent, weekdays, active: false as const, endsAt: null, nextStartsAt: null };
  }

  const todayStart = brDayStartMs(nowMs);
  for (let k = 0; k <= 30; k += 1) {
    const dayStart = todayStart + k * 86400_000;
    const candidate = Math.max(dayStart, nowMs, startsMs !== null && Number.isFinite(startsMs) ? startsMs : 0);
    if (candidate >= dayStart + 86400_000) continue;
    if (weekdays.length > 0 && !weekdays.includes(brWeekday(dayStart))) continue;
    if (endsMs !== null && Number.isFinite(endsMs) && candidate >= endsMs) continue;
    const endMs = offerEndFromMs(weekdays, endsMs !== null && Number.isFinite(endsMs) ? endsMs : null, candidate);
    return {
      percent,
      weekdays,
      active: false as const,
      endsAt: endMs !== null ? new Date(endMs).toISOString() : null,
      nextStartsAt: new Date(candidate).toISOString(),
    };
  }
  return { percent, weekdays, active: false as const, endsAt: null, nextStartsAt: null };
}

/** Oferta automática que vale para o canal agora, ou a próxima a começar. */
export async function channelOfferWithDb(
  db: Db,
  channel: Channel,
  at: Date = new Date(),
): Promise<ChannelOfferState | null> {
  const rows = await db.all<ChannelOfferRow>(
    "SELECT * FROM channel_offers WHERE channel = ? AND active = 1 ORDER BY created_at DESC",
    channel,
  );
  if (rows.length === 0) return null;
  const evaluated = rows.map((row) => ({ row, ...evaluateOffer(row, at) }));
  const active = evaluated.find((e) => e.active);
  const chosen = active ?? evaluated
    .filter((e) => e.nextStartsAt)
    .sort((a, b) => Date.parse(a.nextStartsAt!) - Date.parse(b.nextStartsAt!))[0];
  if (!chosen) return null;
  return {
    id: chosen.row.id,
    name: chosen.row.name,
    description: chosen.row.description,
    percent: chosen.percent,
    active: chosen.active,
    endsAt: chosen.endsAt,
    nextStartsAt: chosen.nextStartsAt,
    weekdays: chosen.weekdays,
  };
}

/** Compatibilidade: oferta de fim de semana do TikTok (sábado e domingo). */
export function isTikTokWeekendOfferActive(at: Date = new Date()): boolean {
  const day = new Date(at.getTime() - BRASILIA_UTC_OFFSET_MS).getUTCDay();
  return day === 0 || day === 6;
}

/** Aplica a oferta do canal sem gravar no banco: o preço normal vira o "de"
    riscado e o preço com o percentual da oferta vira o atual. */
export function applyChannelOffer<T extends PackageRow>(
  pkg: T,
  channel: Channel,
  percent: number = 0,
): T {
  if (channel !== "tiktok" || !pkg.active) return pkg;
  const p = Math.max(0, Math.min(90, Math.round(Number(percent) || 0)));
  if (p <= 0) return pkg;
  const offerPrice = Math.round((pkg.original_price_cents * (100 - p)) / 100);
  if (offerPrice <= 0 || offerPrice >= pkg.original_price_cents) return pkg;
  return { ...pkg, promo_price_cents: offerPrice, is_offer: 1 };
}

export async function buildCatalogWithDb(
  db: Db,
  user: User | null,
  knownSub?: Subscription | null,
  channel: Channel = "instagram",
) {
  const [sub, categories, products, packages, offer] = await Promise.all([
    knownSub === undefined ? activeSubscriptionWithDb(db, user?.id) : Promise.resolve(knownSub),
    db.all<any>(
      "SELECT * FROM catalog_categories WHERE active = 1 AND (COALESCE(channel, 'instagram') = ? OR channel = 'all') ORDER BY sort_order, name",
      channel,
    ),
    db.all<any>("SELECT * FROM catalog_products WHERE active = 1 ORDER BY sort_order, name"),
    db.all<PackageRow>("SELECT * FROM catalog_packages WHERE active = 1 ORDER BY quantity, sort_order"),
    channelOfferWithDb(db, channel),
  ]);
  const offerPercent = offer?.active ? offer.percent : 0;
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
            const eff = applyChannelOffer(pkg, channel, offerPercent);
            const { base, final, discountPercent, discountCents } = pricePackage(eff, sub);
            return {
              id: eff.id,
              quantity: eff.quantity,
              priceCents: final,
              price: toBRL(final),
              basePriceCents: base,
              basePrice: toBRL(base),
              originalPriceCents: eff.original_price_cents,
              originalPrice: toBRL(eff.original_price_cents),
              discountPercent,
              discountCents,
              isOffer: !!eff.is_offer || (eff.promo_price_cents ?? 0) > 0,
              isNew: !!eff.is_new,
              popular: eff.popularity >= 40,
              available: true,
              offerEndsAt: eff.offer_ends_at,
            };
          }),
      })),
  }));
}

export async function activeSubscription(userId: string | null | undefined): Promise<Subscription | null> {
  return activeSubscriptionWithDb(D, userId);
}

export async function subscriptionPayloadWithDb(db: Db, userId: string) {
  const sub = await activeSubscriptionWithDb(db, userId);
  const pending = await pendingSubscriptionWithDb(db, userId);
  return { subscription: sub, pending };
}

export async function quoteUpgradeWithDb(db: Db, user: User, planId: string) {
  const sub = await activeSubscriptionWithDb(db, user.id);
  return quoteUpgradeWithDbImpl(db, user, sub, planId);
}

export async function requestSubscriptionWithDb(db: Db, user: User, planId: string) {
  await db.run(
    "INSERT INTO subscriptions (id, user_id, plan_id, status, price_cents, discount_percent, insurance_percent, current_period_start, created_at) VALUES (?, ?, ?, 'pending_payment', (SELECT price_cents FROM subscription_plans WHERE id = ?), 0, 0, ?, ?)",
    uuid(),
    user.id,
    planId,
    planId,
    now(),
    now(),
  );
  return { ok: true };
}

export async function upgradeSubscriptionWithDb(db: Db, user: User, planId: string) {
  const sub = await activeSubscriptionWithDb(db, user.id);
  if (!sub) throw new HttpError(400, "Você não tem uma assinatura ativa.");
  await db.run(
    "UPDATE subscriptions SET plan_id = ?, change_type = 'upgrade', updated_at = ? WHERE id = ?",
    planId,
    now(),
    sub.id,
  );
  return { ok: true };
}

export async function cancelSubscriptionWithDb(db: Db, user: User) {
  const sub = await activeSubscriptionWithDb(db, user.id);
  if (!sub) throw new HttpError(400, "Você não tem uma assinatura ativa.");
  await db.run(
    "UPDATE subscriptions SET status = 'cancelled', cancelled_at = ? WHERE id = ?",
    now(),
    sub.id,
  );
  return { ok: true };
}


const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export const toBRL = (cents: number) => {
  const val = (cents || 0) / 100;
  if (val !== 0 && cents !== Math.trunc(cents)) {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }).format(val);
  }
  return brl.format(val);
};

export function whatsappLink(number: string, message: string): string | null {
  const digits = String(number ?? "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  const withCountry = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${withCountry}?text=${encodeURIComponent(message)}`;
}

export type Settings = Record<string, string>;

export async function getSettings(): Promise<Settings> {
  const rows = await D.all<{ key: string; value: string }>("SELECT key, value FROM platform_settings");
  const out: Settings = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

export async function getFaq(): Promise<{ q: string; a: string }[]> {
  const row = await D.first<{ value: string }>("SELECT value FROM platform_settings WHERE key = 'faq_json'");
  try {
    const parsed = JSON.parse(row?.value ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((i: any) => i && i.q && i.a) : [];
  } catch {
    return [];
  }
}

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

export type Subscription = {
  id: string;
  user_id: string;
  plan_id: string;
  status: string;
  change_type: string | null;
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
  plan_delivery_hours?: number | null;
  channel_preference?: string | null;
  channel_preference_status?: string | null;
  channel_preference_prev?: string | null;
  preference_prompt?: string | null;
  preference_updated_at?: string | null;
  personal_network?: string | null;
  personal_mode?: string | null;
  personal_package_id?: string | null;
  personal_addons?: string | null;
  personal_details?: string | null;
  personal_description?: string | null;
};

export async function activeSubscriptionWithDb(db: Db, userId: string | null | undefined): Promise<Subscription | null> {
  if (!userId) return null;
  const sub = await db.first<Subscription>(
    `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug, p.insurance_percent AS insurance_percent,
            p.delivery_hours AS plan_delivery_hours
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.user_id = ? AND s.status = 'active' LIMIT 1`,
    userId,
  );
  if (!sub) return null;
  if (sub.current_period_end && sub.current_period_end < now()) {
    await db.run(
      "UPDATE subscriptions SET status = ? WHERE id = ?",
      sub.cancelled_at ? "cancelled" : "expired",
      sub.id,
    );
    return null;
  }
  return sub;
}

export async function pendingSubscription(userId: string): Promise<Subscription | null> {
  return D.first<Subscription>(
    `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug, p.insurance_percent AS insurance_percent
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.user_id = ? AND s.status = 'pending_payment' LIMIT 1`,
    userId,
  );
}

export type Plan = {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  price_cents: number;
  period: string;
  discount_percent: number;
  insurance_percent: number | null;
  delivery_hours: number | null;
  sorte_credits_month: number | null;
  benefits: string;
  badge: string | null;
  highlight: number;
  active: number;
  archived: number;
  sort_order: number;
};

/** Prazo de entrega em horas: sem plano é o maior prazo, plano reduz.
    O painel de planos grava `delivery_hours`. Quem ainda não tem valor gravado
    cai no padrão: Essencial 12 horas, Premium 6 e qualquer outro plano 24. */
export const NO_PLAN_DELIVERY_HOURS = 24;
export const PLAN_DELIVERY_HOURS: Record<string, number> = { essencial: 12, premium: 6 };

export function deliveryHoursForPlan(
  plan: { slug: string | null | undefined; delivery_hours?: number | null } | null | undefined,
): number {
  if (!plan?.slug) return NO_PLAN_DELIVERY_HOURS;
  const own = Number(plan.delivery_hours);
  if (Number.isFinite(own) && own >= 1) return Math.trunc(own);
  return PLAN_DELIVERY_HOURS[plan.slug] ?? NO_PLAN_DELIVERY_HOURS;
}

/** Prazo de quem não tem plano, editável no painel. Sem valor salvo, 24 horas. */
export async function noPlanDeliveryHours(): Promise<number> {
  const row = await D.first<{ value: string }>(
    "SELECT value FROM platform_settings WHERE key = 'no_plan_delivery_hours'",
  );
  const hours = Number(row?.value);
  return Number.isFinite(hours) && hours >= 1 ? Math.trunc(hours) : NO_PLAN_DELIVERY_HOURS;
}

/** Prazo por slug para todos os planos, inclusive os arquivados: quem já
    assina um plano arquivado continua com o prazo dele no checkout. */
export async function deliveryHoursByPlan(): Promise<Record<string, number>> {
  const rows = await D.all<{ slug: string; delivery_hours: number | null }>(
    "SELECT slug, delivery_hours FROM subscription_plans",
  );
  const out: Record<string, number> = {};
  for (const r of rows) out[r.slug] = deliveryHoursForPlan(r);
  return out;
}

export async function plans(): Promise<Plan[]> {
  return D.all<Plan>("SELECT * FROM subscription_plans WHERE archived = 0 ORDER BY sort_order, price_cents");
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
    deliveryHours: deliveryHoursForPlan(p),
    sorteCreditsPerMonth: Math.max(0, Math.floor(Number(p.sorte_credits_month ?? 0))),
    benefits,
    badge: p.badge,
    highlight: !!p.highlight,
    active: !!p.active,
  };
}

/** Pacotes dos planos no canal TikTok. No Instagram vale a tabela do banco. */
export const TIKTOK_PLAN_OVERRIDES: Record<string, { priceCents: number; benefits: string[] }> = {
  essencial: {
    priceCents: 4499,
    benefits: ["100 seguidores", "500 curtidas", "5.000 visualizações", "2 giros grátis na Sorte por mês"],
  },
  premium: {
    priceCents: 9990,
    benefits: ["500 seguidores", "500 curtidas", "10.000 visualizações", "5 giros grátis na Sorte por mês"],
  },
};

export function planForChannel(plan: Plan, channel: Channel): Plan {
  const override = channel === "tiktok" ? TIKTOK_PLAN_OVERRIDES[plan.slug] : undefined;
  if (!override) return plan;
  return { ...plan, price_cents: override.priceCents, benefits: JSON.stringify(override.benefits) };
}

export function planPriceCents(
  plan: { slug: string; price_cents: number },
  channel: Channel,
): number {
  const override = channel === "tiktok" ? TIKTOK_PLAN_OVERRIDES[plan.slug] : undefined;
  return override ? override.priceCents : plan.price_cents;
}

export type PricingRules = {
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
};

export async function pricingRules(): Promise<PricingRules> {
  const row = await D.first<PricingRules>("SELECT * FROM pricing_rules WHERE id = 'default'");
  if (!row) throw new Error("Regras de preço não encontradas.");
  return row;
}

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

export function pricePackage(pkg: PackageRow, sub: Subscription | null) {
  const base = basePrice(pkg);
  const discountPercent = Math.max(0, Math.min(90, planDiscountFor(pkg, sub)));
  const discountCents = Math.round((base * discountPercent) / 100);
  return { base, discountPercent, discountCents, final: base - discountCents };
}

export async function buildCatalog(user: User | null, knownSub?: Subscription | null) {
  // A D1 cobra uma ida ao banco por consulta: rodar em paralelo corta a latência.
  const [sub, categories, products, packages] = await Promise.all([
    knownSub === undefined ? activeSubscription(user?.id) : Promise.resolve(knownSub),
    D.all<any>("SELECT * FROM catalog_categories WHERE active = 1 ORDER BY sort_order, name"),
    D.all<any>("SELECT * FROM catalog_products WHERE active = 1 ORDER BY sort_order, name"),
    D.all<PackageRow>("SELECT * FROM catalog_packages WHERE active = 1 ORDER BY quantity, sort_order"),
  ]);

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

function withinWindow(startsAt: string | null, endsAt: string | null): boolean {
  const t = now();
  if (startsAt && startsAt > t) return false;
  if (endsAt && endsAt < t) return false;
  return true;
}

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

export async function activePopups(sub: Subscription | null) {
  const rows = await D.all<any>("SELECT * FROM popups WHERE status = 'active' ORDER BY priority DESC, created_at DESC");
  return rows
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

export async function activePromotions() {
  const rows = await D.all<any>("SELECT * FROM promotions WHERE status = 'active' ORDER BY created_at DESC");
  return rows.filter((p) => withinWindow(p.starts_at, p.ends_at));
}

export const TIKTOK_WEEKEND_PROMO_ID = "tt-promo-fim-de-semana";
export async function activePromotionsWithDb(db: Db, channel: Channel = "instagram") {
  const rows = await db.all<any>(
    "SELECT * FROM promotions WHERE status = 'active' AND (COALESCE(channel, 'instagram') = ? OR channel = 'all') ORDER BY created_at DESC",
    channel,
  );
  return rows.filter((p) => {
    // O banner de fim de semana agora vem da oferta automática (channel_offers).
    if (p.id === TIKTOK_WEEKEND_PROMO_ID) return false;
    return withinWindow(p.starts_at, p.ends_at);
  });
}

export async function activePopupsWithDb(db: Db, sub: Subscription | null, channel: Channel = "instagram") {
  const rows = await db.all<any>(
    "SELECT * FROM popups WHERE status = 'active' AND (COALESCE(channel, 'instagram') = ? OR channel = 'all') ORDER BY priority DESC, created_at DESC",
    channel,
  );
  return rows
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
