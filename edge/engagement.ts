// Engajamento: checkout parado (retomada) e medição simples de visitas e vendas.
// Sem cookies de terceiros: os eventos são gravados no próprio banco.

import { now, uuid, type Db } from "./db";
import { HttpError } from "./auth";
import { applyChannelOffer, channelOfferWithDb, normalizeChannel, toBRL } from "./core";
import { emailConfigured, checkoutReminderEmail, publicOrigin, sendEmail, type EmailBindings } from "./email";

/* ----------------------------- checkout parado ----------------------------- */

/** Registra a chegada ao checkout com os itens. Cada nova visita reinicia a
    tentativa (converted_at volta a nulo). */
export async function touchCheckoutWithDb(
  db: Db,
  userId: string,
  rawItems: unknown,
  channelRaw?: unknown,
) {
  const items = Array.isArray(rawItems) ? rawItems.slice(0, 20) : [];
  if (items.length === 0) return { ok: true, empty: true };
  const channel = normalizeChannel(channelRaw);
  const offer = channel === "tiktok" ? await channelOfferWithDb(db, "tiktok") : null;
  const offerPercent = offer?.active ? offer.percent : 0;

  const summary: { packageId: string; label: string; productName: string; quantity: number; lineTotalCents: number }[] = [];
  let subtotalCents = 0;
  let realChannel: "instagram" | "tiktok" = channel;

  for (const raw of items as any[]) {
    const packageId = String(raw?.packageId ?? "");
    if (!packageId) continue;
    const pkg = await db.first<any>(
      `SELECT pkg.*, pr.name AS product_name, cat.name AS category_name, cat.channel AS category_channel
         FROM catalog_packages pkg
         JOIN catalog_products pr ON pr.id = pkg.product_id
         JOIN catalog_categories cat ON cat.id = pr.category_id
        WHERE pkg.id = ? AND pkg.active = 1`,
      packageId,
    );
    if (!pkg) continue;
    const lineChannel = normalizeChannel(pkg.category_channel);
    realChannel = lineChannel;
    const eff = applyChannelOffer(pkg, lineChannel, offerPercent);
    const base = eff.promo_price_cents && eff.promo_price_cents > 0 && eff.promo_price_cents < eff.original_price_cents
      ? eff.promo_price_cents
      : eff.original_price_cents;
    const qty = Math.max(1, Math.min(10, Math.trunc(Number(raw?.quantity) || 1)));
    const lineTotalCents = base * qty;
    subtotalCents += lineTotalCents;
    summary.push({
      packageId,
      label: `${pkg.quantity * qty} ${pkg.category_name}`,
      productName: pkg.product_name,
      quantity: pkg.quantity * qty,
      lineTotalCents,
    });
  }

  if (summary.length === 0) return { ok: true, empty: true };
  const t = now();
  await db.run(
    `INSERT INTO checkout_touches (user_id, channel, items_json, subtotal_cents, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       channel = excluded.channel,
       items_json = excluded.items_json,
       subtotal_cents = excluded.subtotal_cents,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at,
       converted_at = NULL,
       reminded_at = NULL,
       dismissed_at = NULL`,
    userId,
    realChannel,
    JSON.stringify(summary),
    subtotalCents,
    t,
    t,
  );
  return { ok: true, subtotalCents };
}

export async function markCheckoutConvertedWithDb(db: Db, userId: string) {
  const t = now();
  await db.run(
    "UPDATE checkout_touches SET converted_at = ?, updated_at = ? WHERE user_id = ? AND converted_at IS NULL",
    t,
    t,
    userId,
  ).catch(() => {});
}

const IDLE_MINUTES = 10;

export async function listAbandonedCheckoutsWithDb(db: Db, idleMinutes = IDLE_MINUTES) {
  const cutoff = new Date(Date.now() - idleMinutes * 60_000).toISOString();
  const rows = await db.all<any>(
    `SELECT t.user_id, t.channel, t.items_json, t.subtotal_cents, t.created_at, t.updated_at, t.reminded_at,
            p.name AS user_name, p.email, p.instagram
       FROM checkout_touches t JOIN profiles p ON p.id = t.user_id
      WHERE t.converted_at IS NULL AND t.dismissed_at IS NULL AND t.updated_at < ?
      ORDER BY t.updated_at DESC LIMIT 100`,
    cutoff,
  );
  return rows.map((r) => {
    let items: any[] = [];
    try {
      const parsed = JSON.parse(r.items_json || "[]");
      items = Array.isArray(parsed) ? parsed : [];
    } catch {
      items = [];
    }
    const minutes = Math.max(0, Math.round((Date.now() - Date.parse(r.updated_at)) / 60_000));
    return {
      userId: r.user_id,
      userName: r.user_name,
      email: r.email,
      instagram: r.instagram,
      channel: r.channel ?? "instagram",
      items,
      subtotalCents: r.subtotal_cents,
      subtotal: toBRL(r.subtotal_cents),
      idleMinutes: minutes,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      remindedAt: r.reminded_at,
    };
  });
}

export async function remindCheckoutWithDb(db: Db, env: EmailBindings, userId: string) {
  const row = await db.first<any>(
    `SELECT t.*, p.name AS user_name, p.email
       FROM checkout_touches t JOIN profiles p ON p.id = t.user_id
      WHERE t.user_id = ? AND t.converted_at IS NULL AND t.dismissed_at IS NULL`,
    userId,
  );
  if (!row) throw new HttpError(404, "Checkout não encontrado ou já finalizado.");
  if (!emailConfigured(env)) {
    return { ok: false, skipped: true, message: "Configure o envio de e-mail (Brevo) para mandar lembretes." };
  }
  let items: any[] = [];
  try {
    const parsed = JSON.parse(row.items_json || "[]");
    items = Array.isArray(parsed) ? parsed : [];
  } catch {
    items = [];
  }
  const link = `${publicOrigin(env)}/checkout`;
  const summary = items.map((i) => `${i.label} — ${toBRL(i.lineTotalCents)}`).join("\n");
  const mail = checkoutReminderEmail(row.user_name || "cliente", link, summary || toBRL(row.subtotal_cents));
  const result = await sendEmail(env, { to: row.email, ...mail });
  if (result.ok) {
    await db.run("UPDATE checkout_touches SET reminded_at = ? WHERE user_id = ?", now(), userId);
  }
  return {
    ok: result.ok,
    skipped: !!result.skipped,
    error: result.error,
    message: result.ok ? "Lembrete enviado por e-mail." : "Não foi possível enviar o lembrete.",
  };
}

export async function dismissCheckoutWithDb(db: Db, userId: string) {
  await db.run("UPDATE checkout_touches SET dismissed_at = ? WHERE user_id = ?", now(), userId);
  return { ok: true };
}

/* ------------------------------- medição ---------------------------------- */

const EVENT_NAMES = new Set(["page_view", "channel_click", "catalog_view", "checkout_view", "add_to_cart", "tiktok_cta"]);

export async function recordEventWithDb(db: Db, body: any) {
  const name = String(body?.name ?? "").slice(0, 40);
  if (!EVENT_NAMES.has(name)) return { ok: false, ignored: true };
  const channel = normalizeChannel(body?.channel);
  const path = String(body?.path ?? "").slice(0, 200);
  const packageId = body?.packageId ? String(body.packageId).slice(0, 80) : null;
  const categoryId = body?.categoryId ? String(body.categoryId).slice(0, 80) : null;
  await db.run(
    "INSERT INTO analytics_events (id, name, channel, path, package_id, category_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    uuid(),
    name,
    channel,
    path,
    packageId,
    categoryId,
    now(),
  );
  return { ok: true };
}

export async function analyticsSummaryWithDb(db: Db, daysRaw: unknown) {
  const days = Math.max(1, Math.min(90, Math.trunc(Number(daysRaw) || 14)));
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const count = async (sql: string, ...params: any[]) =>
    Number((await db.first<{ c: number }>(sql, ...params))?.c ?? 0);

  const [visits, channelClicks, checkoutViews, addToCart, ordersCount, ordersRevenue, tiktokClicks] = await Promise.all([
    count("SELECT COUNT(*) AS c FROM analytics_events WHERE name = 'page_view' AND created_at > ?", since),
    count("SELECT COUNT(*) AS c FROM analytics_events WHERE name = 'channel_click' AND created_at > ?", since),
    count("SELECT COUNT(*) AS c FROM analytics_events WHERE name = 'checkout_view' AND created_at > ?", since),
    count("SELECT COUNT(*) AS c FROM analytics_events WHERE name = 'add_to_cart' AND created_at > ?", since),
    count("SELECT COUNT(*) AS c FROM orders WHERE created_at > ?", since),
    count("SELECT COALESCE(SUM(total_cents),0) AS c FROM orders WHERE created_at > ? AND status NOT IN ('cancelled','refunded')", since),
    count(
      "SELECT COUNT(*) AS c FROM analytics_events WHERE name IN ('channel_click','tiktok_cta') AND channel = 'instagram' AND created_at > ?",
      since,
    ),
  ]);

  const [dailyViews, byChannelRows, topRows, abandoned] = await Promise.all([
    db.all<any>(
      "SELECT substr(created_at,1,10) AS day, COUNT(*) AS c FROM analytics_events WHERE name = 'page_view' AND created_at > ? GROUP BY day ORDER BY day",
      since,
    ),
    db.all<any>(
      `SELECT COALESCE(channel, 'instagram') AS channel, COUNT(*) AS orders, COALESCE(SUM(total_cents),0) AS cents
         FROM orders WHERE created_at > ? GROUP BY COALESCE(channel, 'instagram')`,
      since,
    ),
    db.all<any>(
      `SELECT COALESCE(o.channel, 'instagram') AS channel, oi.category_name AS category, oi.product_name AS product,
              SUM(oi.quantity) AS quantity, COALESCE(SUM(oi.line_total_cents),0) AS cents, COUNT(DISTINCT o.id) AS orders
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.created_at > ? AND o.status NOT IN ('cancelled','refunded')
        GROUP BY COALESCE(o.channel, 'instagram'), oi.category_name, oi.product_name
        ORDER BY quantity DESC LIMIT 12`,
      since,
    ),
    count(
      "SELECT COUNT(*) AS c FROM checkout_touches WHERE converted_at IS NULL AND dismissed_at IS NULL AND updated_at < ?",
      new Date(Date.now() - IDLE_MINUTES * 60_000).toISOString(),
    ),
  ]);

  const byChannel = ["instagram", "tiktok"].map((ch) => {
    const row = byChannelRows.find((r) => r.channel === ch);
    const orders = Number(row?.orders ?? 0);
    const revenueCents = Number(row?.cents ?? 0);
    return { channel: ch, orders, revenueCents, revenue: toBRL(revenueCents) };
  });

  return {
    days,
    since,
    cards: {
      visits,
      channelClicks,
      tiktokClicks,
      checkoutViews,
      addToCart,
      orders: ordersCount,
      revenueCents: ordersRevenue,
      revenue: toBRL(ordersRevenue),
      conversionPercent: visits > 0 ? Math.round((ordersCount / visits) * 1000) / 10 : 0,
      abandoned,
    },
    dailyViews: dailyViews.map((r) => ({ day: r.day, value: Number(r.c) })),
    byChannel,
    topProducts: topRows.map((r) => ({
      channel: r.channel,
      category: r.category,
      product: r.product,
      quantity: Number(r.quantity),
      orders: Number(r.orders),
      revenueCents: Number(r.cents ?? 0),
      revenue: toBRL(Number(r.cents ?? 0)),
    })),
  };
}
