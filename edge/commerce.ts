// Etapa 3: pedidos, assinaturas e cupons na borda.
//
// Porte de `server/core.ts` (cálculo do pedido, mensagem do WhatsApp) e de
// `server/routes-public.ts` (checkout e assinaturas) para D1.
//
// A D1 não tem transações. Aqui a ordem é: validar tudo, gravar o pedido e os
// itens, gravar o cupom. Se um passo falha, o pedido é apagado (compensação).

import { now, uuid, type Db } from "./db";
import { HttpError } from "./auth";
import { markCheckoutConvertedWithDb } from "./engagement";
import {
  activeSubscription,
  activeSubscriptionWithDb,
  applyChannelOffer,
  basePrice,
  channelOfferWithDb,
  deliveryHoursForPlan,
  getSettings,
  getSettingsWithDb,
  noPlanDeliveryHours,
  noPlanDeliveryHoursWithDb,
  planDiscountFor,
  planPriceCents,
  pricePackage,
  pricingRules,
  pricingRulesWithDb,
  toBRL,
  whatsappLink,
  type Channel,
  type PackageRow,
  type Subscription,
  type User,
} from "./core";

let D: Db;
export function setCommerceDb(db: Db) {
  D = db;
}

// Funções WithDb para evitar uso de variável global em concorrência.

type CatalogItemChannel = CatalogItem & { category_channel?: string | null };

function channelOf(value: unknown): "instagram" | "tiktok" {
  return String(value ?? "").toLowerCase() === "tiktok" ? "tiktok" : "instagram";
}

async function validateCouponWithDb(
  db: Db,
  codeRaw: string,
  user: User,
  sub: Subscription | null,
  lines: PricedLine[],
  orderChannel: "instagram" | "tiktok",
): Promise<{ coupon: CouponRow; discountBase: number; eligibleCents: number }> {
  const code = String(codeRaw ?? "").trim().toUpperCase();
  if (!code) throw new HttpError(400, "Informe um cupom.");
  const coupon = await db.first<any>("SELECT * FROM coupons WHERE UPPER(code) = ?", code);
  const usable = ["active", "available", "released"];
  if (!coupon || !usable.includes(coupon.status)) throw new HttpError(400, "Cupom inválido ou inativo.");
  if (coupon.canceled_at || coupon.status === "canceled") throw new HttpError(400, "Este cupom foi cancelado.");
  if (coupon.suspended_at || coupon.status === "suspended") throw new HttpError(400, "Este cupom está suspenso no momento.");
  if (coupon.starts_at && coupon.starts_at > now()) throw new HttpError(400, "Este cupom ainda não está válido.");
  if (coupon.ends_at && coupon.ends_at < now()) throw new HttpError(400, "Este cupom expirou.");

  const couponChannel = String(coupon.channel ?? "instagram").toLowerCase();
  if (couponChannel !== "all" && couponChannel !== orderChannel) {
    throw new HttpError(
      400,
      orderChannel === "tiktok"
        ? "Este cupom é válido apenas para serviços do Instagram."
        : "Este cupom é válido apenas na loja TikTok.",
    );
  }

  // O cupom do colaborador só vale com a conta dele vinculada. Assim ele nunca
  // consegue usar o próprio cupom.
  const couponOwner = await db.first<{ user_id: string | null }>(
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

  if (coupon.distribution) {
    const grant = await db.first<{ id: string; status: string }>(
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

  if (coupon.first_purchase_only) {
    const prev = await db.first<{ id: string }>(
      "SELECT id FROM orders WHERE user_id = ? AND status NOT IN ('cancelled','refunded') LIMIT 1",
      user.id,
    );
    if (prev) throw new HttpError(400, "Este cupom é exclusivo para a primeira compra.");
  }

  const subtotal = lines.reduce((a, l) => a + l.lineBase, 0);
  if (coupon.min_purchase_cents > 0 && subtotal < coupon.min_purchase_cents) {
    throw new HttpError(400, `Cupom válido a partir de ${toBRL(coupon.min_purchase_cents)}.`);
  }

  const used = await db.first<{ c: number }>(
    "SELECT COUNT(*) AS c FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
    coupon.id,
    user.id,
  );
  if ((used?.c ?? 0) >= coupon.max_uses_per_user) {
    throw new HttpError(400, "Você já utilizou este cupom.");
  }
  if (coupon.max_uses !== null) {
    const total = await db.first<{ c: number }>(
      "SELECT COUNT(*) AS c FROM coupon_redemptions WHERE coupon_id = ?",
      coupon.id,
    );
    if ((total?.c ?? 0) >= coupon.max_uses) throw new HttpError(400, "Este cupom atingiu o limite de utilizações.");
  }

  if (coupon.category_id) {
    const eligibleLines = lines.filter((l) => l.pkg.category_id === coupon.category_id);
    if (!eligibleLines.length) throw new HttpError(400, "Este cupom não se aplica aos serviços selecionados.");
    const eligibleCents = eligibleLines.reduce((a, l) => a + l.lineBase, 0);
    return { coupon, discountBase: couponDiscount(coupon, eligibleCents), eligibleCents };
  }

  return { coupon, discountBase: couponDiscount(coupon, subtotal), eligibleCents: subtotal };
}

export async function computeOrderWithDb(
  db: Db,
  user: User,
  sub: Subscription | null,
  rawItems: any[],
  couponCode?: string,
  insurance?: boolean,
) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) throw new HttpError(400, "Selecione ao menos um pacote.");
  if (rawItems.length > 20) throw new HttpError(400, "Muitos itens em um único pedido.");

  const lines: PricedLine[] = [];
  let orderChannel: "instagram" | "tiktok" | null = null;
  const offerState = await channelOfferWithDb(db, "tiktok");
  const offerPercent = offerState?.active ? offerState.percent : 0;
  let offerDiscountCents = 0;
  for (const item of rawItems) {
    const pkg = await db.first<CatalogItemChannel>(
      `SELECT pkg.*, pr.name AS product_name, pr.category_id, cat.name AS category_name, cat.slug AS category_slug,
              cat.channel AS category_channel
         FROM catalog_packages pkg
         JOIN catalog_products pr ON pr.id = pkg.product_id
         JOIN catalog_categories cat ON cat.id = pr.category_id
        WHERE pkg.id = ?`,
      String(item?.packageId ?? ""),
    );
    if (!pkg || !pkg.active) throw new HttpError(400, "Um dos pacotes selecionados não está disponível.");
    const lineChannel = channelOf(pkg.category_channel);
    if (orderChannel && orderChannel !== lineChannel) {
      throw new HttpError(400, "Separe os serviços do Instagram e do TikTok em pedidos diferentes.");
    }
    orderChannel = lineChannel;
    const eff = applyChannelOffer(pkg, lineChannel, offerPercent);
    const qty = Math.max(1, Math.min(10, int(item?.quantity ?? 1, 1)));
    const base = basePrice(eff);
    offerDiscountCents += Math.max(0, eff.original_price_cents - base) * qty;
    lines.push({ pkg: eff, qty, base, lineBase: base * qty, lineFinal: base * qty });
  }
  const channel = orderChannel ?? "instagram";

  const subtotal = lines.reduce((a, l) => a + l.lineBase, 0);
  const planDiscountPercent = sub ? Math.max(0, ...lines.map((l) => planDiscountFor(l.pkg, sub))) : 0;

  let coupon: CouponRow | null = null;
  let rawCouponOnBase = 0;
  let rawCouponOnPlan = 0;
  let eligibleCents = 0;

  if (couponCode && couponCode.trim()) {
    const result = await validateCouponWithDb(db, couponCode, user, sub, lines, channel);
    coupon = result.coupon;
    eligibleCents = result.eligibleCents;
    rawCouponOnBase = result.discountBase;
    const eligibleAfterPlan = lines
      .filter((l) => !coupon!.category_id || l.pkg.category_id === coupon!.category_id)
      .reduce((a, l) => a + pricePackage(l.pkg, sub).final * l.qty, 0);
    rawCouponOnPlan = couponDiscount(coupon, eligibleAfterPlan);
  }

  const planTotal = lines.reduce((a, l) => a + pricePackage(l.pkg, sub).final * l.qty, 0);
  const rules = await db.first<any>("SELECT * FROM pricing_rules WHERE id = 'default'");
  if (!rules) throw new Error("Regras de preço não encontradas.");
  const planDiscountCents = subtotal - planTotal;

  let total = planTotal;
  let mode: "none" | "plan" | "coupon" = sub ? "plan" : "none";
  let couponDiscountCents = 0;
  let appliedCoupon: CouponRow | null = coupon;

  if (coupon) {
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
  const insuranceCents = insurance ? Math.round((total * insurancePercent) / 100) : 0;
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
    channel,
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
    offerDiscountCents: channel === "tiktok" ? offerDiscountCents : 0,
    offerPercent: channel === "tiktok" && offerPercent > 0 ? offerPercent : 0,
    offerName: channel === "tiktok" && offerState?.active ? offerState.name : null,
  };
}

export async function orderWithItemsWithDb(db: Db, orderId: string) {
  const order = await db.first<any>(
    "SELECT o.*, p.slug AS plan_slug, p.delivery_hours AS plan_delivery_hours FROM orders o LEFT JOIN subscription_plans p ON p.id = o.plan_id WHERE o.id = ?",
    orderId,
  );
  if (!order) return null;
  const items = await db.all<any>("SELECT * FROM order_items WHERE order_id = ?", orderId);
  const deliveryHours = order.plan_id
    ? deliveryHoursForPlan({ slug: order.plan_slug, delivery_hours: order.plan_delivery_hours })
    : await noPlanDeliveryHoursWithDb(db);
  const createdMs = Date.parse(order.created_at);
  return {
    id: order.id,
    code: order.code,
    status: order.status,
    statusLabel: ORDER_STATUS_LABELS[order.status as OrderStatus] ?? order.status,
    customerName: order.customer_name,
    customerEmail: order.customer_email,
    instagram: order.instagram,
    channel: order.channel ?? "instagram",
    subtotalCents: order.subtotal_cents,
    subtotal: toBRL(order.subtotal_cents),
    planDiscountCents: order.plan_discount_cents,
    couponDiscountCents: order.coupon_discount_cents,
    offerDiscountCents: Number(order.offer_discount_cents ?? 0),
    offerDiscount: toBRL(Number(order.offer_discount_cents ?? 0)),
    offerPercent: order.offer_percent ?? null,
    offerName: order.offer_name ?? null,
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
    deliveryHours,
    deliveryDeadline: Number.isFinite(createdMs)
      ? new Date(createdMs + deliveryHours * 3_600_000).toISOString()
      : null,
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

export async function createOrderWithDb(db: Db, user: User, body: any): Promise<CreatedOrder> {
  const settings = await getSettingsWithDb(db);
  const idempotencyKey =
    typeof body.idempotencyKey === "string" && body.idempotencyKey.trim().length >= 8
      ? body.idempotencyKey.trim().slice(0, 120)
      : null;

  if (idempotencyKey) {
    const existing = await duplicateOrderWithDb(db, user, idempotencyKey);
    if (existing) return existing;
  }

  const sub = await activeSubscriptionWithDb(db, user.id);
  const insurance = !!body.insurance;
  const computed = await computeOrderWithDb(db, user, sub, body.items ?? [], body.couponCode, insurance);
  if (!user.instagram) {
    throw new HttpError(
      409,
      computed.channel === "tiktok"
        ? "Cadastre seu @ do TikTok antes de finalizar o pedido."
        : "Cadastre seu @ do Instagram antes de finalizar o pedido.",
      { code: "instagram_required" },
    );
  }

  if (computed.coupon) {
    const current = await db.first<CouponRow>("SELECT * FROM coupons WHERE id = ?", computed.coupon.id);
    const usable = ["active", "available", "released"];
    if (!current || !usable.includes(current.status)) throw new HttpError(400, "Este cupom não está mais disponível.");
    if (current.canceled_at || current.suspended_at) throw new HttpError(400, "Este cupom foi suspenso ou cancelado.");
    if (current.ends_at && current.ends_at < now()) throw new HttpError(400, "Este cupom expirou.");
    if (current.distribution) {
      const grant = await db.first<{ status: string }>(
        "SELECT status FROM coupon_grants WHERE coupon_id = ? AND user_id = ?",
        current.id,
        user.id,
      );
      if (!grant || grant.status !== "available") {
        throw new HttpError(400, "Este cupom não está liberado para sua conta.");
      }
    }
    const usedNow =
      (await db.first<{ count: number }>(
        "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
        current.id,
        user.id,
      ))?.count ?? 0;
    if (usedNow >= current.max_uses_per_user) throw new HttpError(400, "Você já utilizou este cupom.");
    if (current.max_uses !== null) {
      const totalNow =
        (await db.first<{ count: number }>(
          "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ?",
          current.id,
        ))?.count ?? 0;
      if (totalNow >= current.max_uses) throw new HttpError(400, "Este cupom atingiu o limite de utilizações.");
    }
  }

  const affiliateCode =
    typeof body.affiliateCode === "string"
      ? body.affiliateCode.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 40)
      : "";
  const affiliateRow = affiliateCode
    ? await db.first<{
        id: string;
        collaborator_id: string;
        commission_percent: number;
        status: string;
        coupon_id: string;
        collaborator_status: string;
      }>(
        `SELECT a.id, a.collaborator_id, a.commission_percent, a.status, c.coupon_id,
                c.status AS collaborator_status
           FROM collaborator_affiliates a JOIN collaborators c ON c.id = a.collaborator_id
          WHERE UPPER(a.code) = ? LIMIT 1`,
        affiliateCode,
      )
    : null;
  const validAffiliate =
    affiliateRow &&
    affiliateRow.status === "active" &&
    affiliateRow.collaborator_status === "active" &&
    computed.coupon &&
    affiliateRow.coupon_id === computed.coupon.id
      ? affiliateRow
      : null;

  const code = orderCode();
  const id = uuid();
  const t = now();
  const message = buildWhatsAppMessage({
    orderCode: code,
    name: user.name,
    email: user.email,
    instagram: user.instagram,
    channel: computed.channel,
    lines: computed.lines.map((l) => ({
      category: l.pkg.category_name,
      product: l.pkg.product_name,
      quantity: l.pkg.quantity * l.qty,
      original: l.lineBase,
      discount: l.lineBase - l.lineFinal,
      final: l.lineFinal,
    })),
    planName: sub?.plan_name ?? null,
    planDiscountPercent: computed.mode === "coupon" ? 0 : computed.planDiscountPercent,
    couponCode: computed.coupon?.code ?? null,
    offerName: computed.offerName,
    offerPercent: computed.offerPercent,
    offerDiscountCents: computed.offerDiscountCents,
    total: computed.total,
    insuranceCents: computed.insuranceCents,
    insurancePercent: computed.insurancePercent,
    insuranceActivated: insurance,
    deliveryHours: sub
      ? deliveryHoursForPlan({ slug: sub.plan_slug, delivery_hours: sub.plan_delivery_hours })
      : await noPlanDeliveryHoursWithDb(db),
    createdAt: t,
  });

  const waUrl = whatsappLink(settings.whatsapp_number, message);

  await db.run(
    `INSERT INTO orders (id, code, user_id, customer_name, customer_email, instagram, subtotal_cents,
      plan_discount_cents, coupon_discount_cents, discount_cents, subscription_discount_percent, plan_id, plan_name,
      coupon_id, coupon_code, total_cents, insurance_cents, affiliate_id, status, notes, whatsapp_message, idempotency_key,
      created_at, updated_at, channel, offer_discount_cents, offer_percent, offer_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    validAffiliate?.id ?? null,
    computed.coupon?.requires_approval ? "Cupom de 100% aplicado — requer aprovação administrativa." : null,
    message,
    idempotencyKey,
    t,
    t,
    (computed as any).channel ?? "instagram",
    computed.offerDiscountCents ?? 0,
    computed.offerPercent ?? 0,
    computed.offerName ?? null,
  );
  await markCheckoutConvertedWithDb(db, user.id);

  try {
    for (const line of computed.lines) {
      await db.run(
        `INSERT INTO order_items (id, order_id, package_id, category_name, product_name, quantity,
          unit_original_cents, unit_final_cents, line_total_cents, distributor_cost_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        uuid(),
        id,
        line.pkg.id,
        line.pkg.category_name,
        line.pkg.product_name,
        line.pkg.quantity * line.qty,
        line.base,
        Math.round(line.lineFinal / line.qty),
        line.lineFinal,
        line.qty * (line.pkg.cost_cents ?? 0),
      );
    }

    if (computed.coupon) {
      await db.run(
        "INSERT INTO coupon_redemptions (id, coupon_id, user_id, order_id, discount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        uuid(),
        computed.coupon.id,
        user.id,
        id,
        computed.couponDiscountCents,
        t,
      );
      if (computed.coupon.distribution) {
        const used =
          (await db.first<{ count: number }>(
            "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
            computed.coupon.id,
            user.id,
          ))?.count ?? 0;
        if (used >= computed.coupon.max_uses_per_user) {
          await db.run(
            "UPDATE coupon_grants SET status = 'redeemed', redeemed_at = ? WHERE coupon_id = ? AND user_id = ?",
            t,
            computed.coupon.id,
            user.id,
          );
        }
      }

      const collaborator = await db.first<{ id: string; commission_percent: number; status: string }>(
        "SELECT id, commission_percent, status FROM collaborators WHERE coupon_id = ?",
        computed.coupon.id,
      );
      if (collaborator && collaborator.status === "active") {
        const collaboratorCommission = Math.round((computed.total * collaborator.commission_percent) / 100);
        await db.run(
          `INSERT OR IGNORE INTO collaborator_commissions
            (id, collaborator_id, order_id, user_id, order_total_cents, commission_cents, percent, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          uuid(),
          collaborator.id,
          id,
          user.id,
          computed.total,
          collaboratorCommission,
          collaborator.commission_percent,
          t,
        );
      }
    }
  } catch (error) {
    await db.run("DELETE FROM orders WHERE id = ?", id).catch(() => {});
    if (idempotencyKey) {
      const existing = await duplicateOrderWithDb(db, user, idempotencyKey);
      if (existing) return existing;
    }
    throw error;
  }

  return {
    order: await orderWithItemsWithDb(db, id),
    whatsappUrl: waUrl,
    whatsappConfigured: !!waUrl,
    message: waUrl
      ? "Pedido registrado. Continue o atendimento no WhatsApp."
      : "Pedido registrado. O WhatsApp comercial ainda não foi configurado — a equipe entrará em contato pelo e-mail informado.",
  };
}

async function duplicateOrderWithDb(db: Db, user: User, idempotencyKey: string): Promise<CreatedOrder | null> {
  const existing = await db.first<any>(
    "SELECT id, whatsapp_message FROM orders WHERE user_id = ? AND idempotency_key = ?",
    user.id,
    idempotencyKey,
  );
  if (!existing) return null;
  const settings = await getSettingsWithDb(db);
  const url = whatsappLink(settings.whatsapp_number, existing.whatsapp_message);
  return {
    order: await orderWithItemsWithDb(db, existing.id),
    whatsappUrl: url,
    whatsappConfigured: !!url,
    duplicate: true,
    message: url
      ? "Pedido já registrado. Continue o atendimento no WhatsApp."
      : "Pedido já registrado. O WhatsApp comercial ainda não foi configurado — a equipe entrará em contato pelo e-mail informado.",
  };
}


/* --------------------------------- helpers -------------------------------- */

export function int(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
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

/* --------------------------------- catalog -------------------------------- */

export type CatalogItem = PackageRow & {
  product_name: string;
  category_id: string;
  category_name: string;
  category_slug: string;
  category_channel?: string | null;
};

export function catalogItem(packageId: string): Promise<CatalogItem | null> {
  return D.first<CatalogItem>(
    `SELECT pkg.*, pr.name AS product_name, pr.category_id, cat.name AS category_name, cat.slug AS category_slug,
            cat.channel AS category_channel
       FROM catalog_packages pkg
       JOIN catalog_products pr ON pr.id = pkg.product_id
       JOIN catalog_categories cat ON cat.id = pr.category_id
      WHERE pkg.id = ?`,
    packageId,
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

export type OrderItemInput = { packageId: string; quantity: number };

export type PricedLine = {
  pkg: CatalogItem;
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
export async function hasPreviousPurchase(userId: string): Promise<boolean> {
  const row = await D.first<{ id: string }>(
    "SELECT id FROM orders WHERE user_id = ? AND status NOT IN ('cancelled','refunded') LIMIT 1",
    userId,
  );
  return !!row;
}

export async function validateCoupon(
  codeRaw: string,
  user: User,
  sub: Subscription | null,
  lines: PricedLine[],
): Promise<{ coupon: CouponRow; discountBase: number; eligibleCents: number }> {
  const code = String(codeRaw ?? "").trim().toUpperCase();
  if (!code) throw new HttpError(400, "Informe um cupom.");
  const coupon = await D.first<CouponRow>("SELECT * FROM coupons WHERE UPPER(code) = ?", code);
  const usable = ["active", "available", "released"];
  if (!coupon || !usable.includes(coupon.status)) throw new HttpError(400, "Cupom inválido ou inativo.");
  if (coupon.canceled_at || coupon.status === "canceled") throw new HttpError(400, "Este cupom foi cancelado.");
  if (coupon.suspended_at || coupon.status === "suspended") throw new HttpError(400, "Este cupom está suspenso no momento.");
  if (coupon.starts_at && coupon.starts_at > now()) throw new HttpError(400, "Este cupom ainda não está válido.");
  if (coupon.ends_at && coupon.ends_at < now()) throw new HttpError(400, "Este cupom expirou.");

  // Cupons distribuídos pela administração só valem para quem recebeu uma liberação.
  if (coupon.distribution) {
    const grant = await D.first<{ id: string; status: string }>(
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

  if (coupon.first_purchase_only && (await hasPreviousPurchase(user.id))) {
    throw new HttpError(400, "Este cupom é exclusivo para a primeira compra.");
  }

  const subtotal = lines.reduce((a, l) => a + l.lineBase, 0);
  if (coupon.min_purchase_cents > 0 && subtotal < coupon.min_purchase_cents) {
    throw new HttpError(400, `Cupom válido a partir de ${toBRL(coupon.min_purchase_cents)}.`);
  }

  const used = await D.first<{ c: number }>(
    "SELECT COUNT(*) AS c FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
    coupon.id,
    user.id,
  );
  if ((used?.c ?? 0) >= coupon.max_uses_per_user) {
    throw new HttpError(400, "Você já utilizou este cupom.");
  }
  if (coupon.max_uses !== null) {
    const total = await D.first<{ c: number }>(
      "SELECT COUNT(*) AS c FROM coupon_redemptions WHERE coupon_id = ?",
      coupon.id,
    );
    if ((total?.c ?? 0) >= coupon.max_uses) throw new HttpError(400, "Este cupom atingiu o limite de utilizações.");
  }

  if (coupon.category_id) {
    const eligibleLines = lines.filter((l) => l.pkg.category_id === coupon.category_id);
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

export async function computeOrder(
  user: User,
  sub: Subscription | null,
  rawItems: OrderItemInput[],
  couponCode?: string,
  insurance?: boolean,
) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) throw new HttpError(400, "Selecione ao menos um pacote.");
  if (rawItems.length > 20) throw new HttpError(400, "Muitos itens em um único pedido.");

  const lines: PricedLine[] = [];
  const offerState = await channelOfferWithDb(D, "tiktok");
  const offerPercent = offerState?.active ? offerState.percent : 0;
  let offerDiscountCents = 0;
  for (const item of rawItems) {
    const found = await catalogItem(String(item?.packageId ?? ""));
    if (!found || !found.active) throw new HttpError(400, "Um dos pacotes selecionados não está disponível.");
    const pkg = applyChannelOffer(found, channelOf(found.category_channel), offerPercent);
    const qty = Math.max(1, Math.min(10, int(item?.quantity ?? 1, 1)));
    const base = basePrice(pkg);
    offerDiscountCents += Math.max(0, pkg.original_price_cents - base) * qty;
    lines.push({ pkg, qty, base, lineBase: base * qty, lineFinal: base * qty });
  }

  const subtotal = lines.reduce((a, l) => a + l.lineBase, 0);
  const planDiscountPercent = sub ? Math.max(0, ...lines.map((l) => planDiscountFor(l.pkg, sub))) : 0;

  let coupon: CouponRow | null = null;
  let rawCouponOnBase = 0;
  let rawCouponOnPlan = 0;
  let eligibleCents = 0;

  if (couponCode && couponCode.trim()) {
    const result = await validateCoupon(couponCode, user, sub, lines);
    coupon = result.coupon;
    eligibleCents = result.eligibleCents;
    rawCouponOnBase = result.discountBase;
    const eligibleAfterPlan = lines
      .filter((l) => !coupon!.category_id || l.pkg.category_id === coupon!.category_id)
      .reduce((a, l) => a + pricePackage(l.pkg, sub).final * l.qty, 0);
    rawCouponOnPlan = couponDiscount(coupon, eligibleAfterPlan);
  }

  const planTotal = lines.reduce((a, l) => a + pricePackage(l.pkg, sub).final * l.qty, 0);
  const rules = await pricingRules();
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
  const insuranceCents = insurance ? Math.round((total * insurancePercent) / 100) : 0;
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
    offerDiscountCents,
    offerPercent: offerPercent > 0 ? offerPercent : 0,
    offerName: offerState?.active ? offerState.name : null,
  };
}

/* ------------------------------ whatsapp message --------------------------- */

export function buildWhatsAppMessage(input: {
  orderCode: string;
  name: string;
  email: string;
  instagram: string;
  channel?: "instagram" | "tiktok";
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
  offerName?: string | null;
  offerPercent?: number;
  offerDiscountCents?: number;
  total: number;
  insuranceCents?: number;
  insurancePercent?: number;
  insuranceActivated?: boolean;
  deliveryHours?: number;
  createdAt?: string;
}): string {
  const isTiktok = input.channel === "tiktok";
  const network = isTiktok ? "TikTok" : "Instagram";
  const items = input.lines
    .map((l, index) => {
      const unit = l.quantity > 0 ? Math.round(l.final / l.quantity) : l.final;
      // Nos pacotes pequenos do TikTok o valor por unidade fica abaixo de R$ 0,01;
      // nesse caso mostramos só o valor do item para não arredondar errado.
      const showUnit = !isTiktok || l.quantity <= 0 || l.final / l.quantity >= 100;
      return [
        `${index + 1}. ${l.product ?? l.category}`,
        `Serviço: ${l.category}`,
        `Quantidade: ${l.quantity.toLocaleString("pt-BR")}`,
        showUnit ? `Valor individual: ${toBRL(unit)}` : null,
        `Valor do item: ${toBRL(l.final)}`,
        `Preço original: ${toBRL(l.original)}`,
        l.discount > 0 ? `Desconto: ${toBRL(l.discount)}` : null,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
  return [
    isTiktok
      ? "Olá! Gostaria de finalizar o atendimento do meu pedido TikTok."
      : "Olá! Gostaria de finalizar o atendimento do meu pedido.",
    "",
    "CLIENTE:",
    `Nome: ${input.name}`,
    `${network}: @${input.instagram}`,
    `E-mail: ${input.email}`,
    "",
    `LOJA: ${network}`,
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
    ...(input.offerDiscountCents && input.offerDiscountCents > 0
      ? [
          "",
          "OFERTA AUTOMÁTICA:",
          `${input.offerName ?? "Oferta automática"} (${input.offerPercent ?? 0}%): -${toBRL(input.offerDiscountCents)}`,
        ]
      : []),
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
    "",
    `Prazo de entrega: até ${input.deliveryHours ?? 24} horas`,
    "",
    "Aguardo atendimento para prosseguir.",
  ].join("\n");
}

/* --------------------------------- orders --------------------------------- */

export async function orderWithItems(orderId: string) {
  const order = await D.first<any>(
    "SELECT o.*, p.slug AS plan_slug, p.delivery_hours AS plan_delivery_hours FROM orders o LEFT JOIN subscription_plans p ON p.id = o.plan_id WHERE o.id = ?",
    orderId,
  );
  if (!order) return null;
  const items = await D.all<any>("SELECT * FROM order_items WHERE order_id = ?", orderId);
  const deliveryHours = order.plan_id
    ? deliveryHoursForPlan({ slug: order.plan_slug, delivery_hours: order.plan_delivery_hours })
    : await noPlanDeliveryHours();
  const createdMs = Date.parse(order.created_at);
  return {
    id: order.id,
    code: order.code,
    status: order.status,
    statusLabel: ORDER_STATUS_LABELS[order.status as OrderStatus] ?? order.status,
    customerName: order.customer_name,
    customerEmail: order.customer_email,
    instagram: order.instagram,
    channel: order.channel ?? "instagram",
    subtotalCents: order.subtotal_cents,
    subtotal: toBRL(order.subtotal_cents),
    planDiscountCents: order.plan_discount_cents,
    couponDiscountCents: order.coupon_discount_cents,
    offerDiscountCents: Number(order.offer_discount_cents ?? 0),
    offerDiscount: toBRL(Number(order.offer_discount_cents ?? 0)),
    offerPercent: order.offer_percent ?? null,
    offerName: order.offer_name ?? null,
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
    deliveryHours,
    deliveryDeadline: Number.isFinite(createdMs)
      ? new Date(createdMs + deliveryHours * 3_600_000).toISOString()
      : null,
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

type CreatedOrder = {
  order: Awaited<ReturnType<typeof orderWithItems>>;
  whatsappUrl: string | null;
  whatsappConfigured: boolean;
  duplicate?: boolean;
  message: string;
};

async function duplicateOrder(user: User, idempotencyKey: string): Promise<CreatedOrder | null> {
  const existing = await D.first<any>(
    "SELECT id, whatsapp_message FROM orders WHERE user_id = ? AND idempotency_key = ?",
    user.id,
    idempotencyKey,
  );
  if (!existing) return null;
  const settings = await getSettings();
  const url = whatsappLink(settings.whatsapp_number, existing.whatsapp_message);
  return {
    order: await orderWithItems(existing.id),
    whatsappUrl: url,
    whatsappConfigured: !!url,
    duplicate: true,
    message: url
      ? "Pedido já registrado. Continue o atendimento no WhatsApp."
      : "Pedido já registrado. O WhatsApp comercial ainda não foi configurado — a equipe entrará em contato pelo e-mail informado.",
  };
}

export async function createOrder(user: User, body: any): Promise<CreatedOrder> {
  if (!user.instagram) {
    throw new HttpError(409, "Cadastre seu @ do Instagram antes de finalizar o pedido.", {
      code: "instagram_required",
    });
  }
  const settings = await getSettings();
  const idempotencyKey =
    typeof body.idempotencyKey === "string" && body.idempotencyKey.trim().length >= 8
      ? body.idempotencyKey.trim().slice(0, 120)
      : null;

  // Cliques repetidos no checkout reutilizam o mesmo pedido já registrado.
  if (idempotencyKey) {
    const existing = await duplicateOrder(user, idempotencyKey);
    if (existing) return existing;
  }

  const sub = await activeSubscription(user.id);
  const insurance = !!body.insurance;
  const computed = await computeOrder(user, sub, body.items ?? [], body.couponCode, insurance);

  // Revalidação antes de gravar: o cupom pode ter sido suspenso ou esgotado.
  if (computed.coupon) {
    const current = await D.first<CouponRow>("SELECT * FROM coupons WHERE id = ?", computed.coupon.id);
    const usable = ["active", "available", "released"];
    if (!current || !usable.includes(current.status)) throw new HttpError(400, "Este cupom não está mais disponível.");
    if (current.canceled_at || current.suspended_at) throw new HttpError(400, "Este cupom foi suspenso ou cancelado.");
    if (current.ends_at && current.ends_at < now()) throw new HttpError(400, "Este cupom expirou.");
    if (current.distribution) {
      const grant = await D.first<{ status: string }>(
        "SELECT status FROM coupon_grants WHERE coupon_id = ? AND user_id = ?",
        current.id,
        user.id,
      );
      if (!grant || grant.status !== "available") {
        throw new HttpError(400, "Este cupom não está liberado para sua conta.");
      }
    }
    const usedNow =
      (await D.first<{ count: number }>(
        "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
        current.id,
        user.id,
      ))?.count ?? 0;
    if (usedNow >= current.max_uses_per_user) throw new HttpError(400, "Você já utilizou este cupom.");
    if (current.max_uses !== null) {
      const totalNow =
        (await D.first<{ count: number }>(
          "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ?",
          current.id,
        ))?.count ?? 0;
      if (totalNow >= current.max_uses) throw new HttpError(400, "Este cupom atingiu o limite de utilizações.");
    }
  }

  // Afiliado do colaborador: só vale quando o cupom do pedido é o cupom do
  // colaborador ao qual o afiliado pertence e ambos estão ativos.
  const affiliateCode =
    typeof body.affiliateCode === "string"
      ? body.affiliateCode.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 40)
      : "";
  const affiliateRow = affiliateCode
    ? await D.first<{
        id: string;
        collaborator_id: string;
        commission_percent: number;
        status: string;
        coupon_id: string;
        collaborator_status: string;
      }>(
        `SELECT a.id, a.collaborator_id, a.commission_percent, a.status, c.coupon_id,
                c.status AS collaborator_status
           FROM collaborator_affiliates a JOIN collaborators c ON c.id = a.collaborator_id
          WHERE UPPER(a.code) = ? LIMIT 1`,
        affiliateCode,
      )
    : null;
  const validAffiliate =
    affiliateRow &&
    affiliateRow.status === "active" &&
    affiliateRow.collaborator_status === "active" &&
    computed.coupon &&
    affiliateRow.coupon_id === computed.coupon.id
      ? affiliateRow
      : null;

  const code = orderCode();
  const id = uuid();
  const t = now();
  const message = buildWhatsAppMessage({
    orderCode: code,
    name: user.name,
    email: user.email,
    instagram: user.instagram,
    lines: computed.lines.map((l) => ({
      category: l.pkg.category_name,
      product: l.pkg.product_name,
      quantity: l.pkg.quantity * l.qty,
      original: l.lineBase,
      discount: l.lineBase - l.lineFinal,
      final: l.lineFinal,
    })),
    planName: sub?.plan_name ?? null,
    planDiscountPercent: computed.mode === "coupon" ? 0 : computed.planDiscountPercent,
    couponCode: computed.coupon?.code ?? null,
    offerName: computed.offerName,
    offerPercent: computed.offerPercent,
    offerDiscountCents: computed.offerDiscountCents,
    total: computed.total,
    insuranceCents: computed.insuranceCents,
    insurancePercent: computed.insurancePercent,
    insuranceActivated: insurance,
    deliveryHours: sub
      ? deliveryHoursForPlan({ slug: sub.plan_slug, delivery_hours: sub.plan_delivery_hours })
      : await noPlanDeliveryHours(),
    createdAt: t,
  });

  const waUrl = whatsappLink(settings.whatsapp_number, message);

  await D.run(
    `INSERT INTO orders (id, code, user_id, customer_name, customer_email, instagram, subtotal_cents,
      plan_discount_cents, coupon_discount_cents, discount_cents, subscription_discount_percent, plan_id, plan_name,
      coupon_id, coupon_code, total_cents, insurance_cents, affiliate_id, status, notes, whatsapp_message, idempotency_key,
      created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting', ?, ?, ?, ?, ?)`,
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
    validAffiliate?.id ?? null,
    computed.coupon?.requires_approval ? "Cupom de 100% aplicado — requer aprovação administrativa." : null,
    message,
    idempotencyKey,
    t,
    t,
  );

  try {
    for (const line of computed.lines) {
      await D.run(
        `INSERT INTO order_items (id, order_id, package_id, category_name, product_name, quantity,
          unit_original_cents, unit_final_cents, line_total_cents, distributor_cost_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        uuid(),
        id,
        line.pkg.id,
        line.pkg.category_name,
        line.pkg.product_name,
        line.pkg.quantity * line.qty,
        line.base,
        Math.round(line.lineFinal / line.qty),
        line.lineFinal,
        /* Custo do distribuidor = custo do catálogo (sem as taxas adicionais). */
        line.qty * (line.pkg.cost_cents ?? 0),
      );
    }

    if (computed.coupon) {
      await D.run(
        "INSERT INTO coupon_redemptions (id, coupon_id, user_id, order_id, discount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        uuid(),
        computed.coupon.id,
        user.id,
        id,
        computed.couponDiscountCents,
        t,
      );
      if (computed.coupon.distribution) {
        const used =
          (await D.first<{ count: number }>(
            "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
            computed.coupon.id,
            user.id,
          ))?.count ?? 0;
        if (used >= computed.coupon.max_uses_per_user) {
          await D.run(
            "UPDATE coupon_grants SET status = 'redeemed', redeemed_at = ? WHERE coupon_id = ? AND user_id = ?",
            t,
            computed.coupon.id,
            user.id,
          );
        }
      }

      // Comissão do colaborador dono do cupom, calculada sobre o total pago.
      const collaborator = await D.first<{ id: string; commission_percent: number; status: string }>(
        "SELECT id, commission_percent, status FROM collaborators WHERE coupon_id = ?",
        computed.coupon.id,
      );
      if (collaborator && collaborator.status === "active") {
        const collaboratorCommission = Math.round((computed.total * collaborator.commission_percent) / 100);
        await D.run(
          `INSERT OR IGNORE INTO collaborator_commissions
            (id, collaborator_id, order_id, user_id, order_total_cents, commission_cents, percent, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          uuid(),
          collaborator.id,
          id,
          user.id,
          computed.total,
          collaboratorCommission,
          collaborator.commission_percent,
          t,
        );
        // O afiliado não recebe dinheiro: ele ganha cupons a cada 5 vendas e
        // prêmios liberados pelo colaborador. O pedido guarda `affiliate_id`
        // para contar as vendas dele. A tabela `affiliate_commissions` fica
        // apenas com o histórico antigo.
      }
    }
  } catch (error) {
    // Compensação: sem transações na D1, apagar o pedido desfaz tudo (cascata).
    await D.run("DELETE FROM orders WHERE id = ?", id).catch(() => {});
    if (idempotencyKey) {
      const existing = await duplicateOrder(user, idempotencyKey);
      if (existing) return existing;
    }
    throw error;
  }

  return {
    order: await orderWithItems(id),
    whatsappUrl: waUrl,
    whatsappConfigured: !!waUrl,
    message: waUrl
      ? "Pedido registrado. Continue o atendimento no WhatsApp."
      : "Pedido registrado. O WhatsApp comercial ainda não foi configurado — a equipe entrará em contato pelo e-mail informado.",
  };
}

/* ------------------------------- subscriptions ---------------------------- */

export async function subscriptionPayloadWithDb(db: Db, userId: string) {
  const [current, pending, history, payments] = await Promise.all([
    activeSubscriptionWithDb(db, userId),
    db.first<Subscription>(
      `SELECT s.*, p.name AS plan_name, p.slug AS plan_slug, p.insurance_percent AS insurance_percent
         FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
        WHERE s.user_id = ? AND s.status = 'pending_payment' LIMIT 1`,
      userId,
    ),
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
          channelPreference: current.channel_preference ?? null,
          channelPreferenceStatus: current.channel_preference_status ?? null,
          channelPreferencePrev: current.channel_preference_prev ?? null,
          preferencePrompt: current.preference_prompt ?? null,
          preferenceUpdatedAt: current.preference_updated_at ?? null,
          personalNetwork: current.personal_network ?? null,
          personalMode: current.personal_mode ?? null,
          personalDescription: current.personal_description ?? null,
          isPersonal: current.plan_id === "plan-pessoal",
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
          personalNetwork: pending.personal_network ?? null,
          personalMode: pending.personal_mode ?? null,
          personalDescription: pending.personal_description ?? null,
          isPersonal: pending.plan_id === "plan-pessoal",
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

export async function planByIdWithDb(db: Db, id: unknown) {
  return db.first<any>("SELECT * FROM subscription_plans WHERE id = ? AND active = 1 AND archived = 0", String(id ?? ""));
}

export async function requestSubscriptionWithDb(
  db: Db,
  user: User,
  planId: unknown,
  channel: Channel = "instagram",
) {
  const plan = await planByIdWithDb(db, planId);
  if (!plan) throw new HttpError(404, "Plano indisponível.");
  const priceCents = planPriceCents(plan, channel);
  if (await activeSubscriptionWithDb(db, user.id)) {
    throw new HttpError(409, "Você já possui uma assinatura ativa. Use o upgrade na sua conta.");
  }
  const pending = await db.first("SELECT id FROM subscriptions WHERE user_id = ? AND status = 'pending_payment'", user.id);
  if (pending) throw new HttpError(409, "Você já possui uma assinatura aguardando confirmação de pagamento.");

  const id = uuid();
  const t = now();
  await db.run(
    `INSERT INTO subscriptions (id, user_id, plan_id, status, change_type, price_cents, discount_percent, created_at)
     VALUES (?, ?, ?, 'pending_payment', 'new', ?, ?, ?)`,
    id,
    user.id,
    plan.id,
    priceCents,
    plan.discount_percent,
    t,
  );
  await db.run(
    `INSERT INTO subscription_payments (id, subscription_id, user_id, amount_cents, kind, status, due_at, created_at)
     VALUES (?, ?, ?, ?, 'subscription', 'pending', ?, ?)`,
    uuid(),
    id,
    user.id,
    priceCents,
    new Date(Date.now() + 3 * 86400_000).toISOString(),
    t,
  );
  return {
    ok: true,
    subscription: await subscriptionPayloadWithDb(db, user.id),
    message:
      "Assinatura registrada com status aguardando pagamento. Os benefícios são liberados após a confirmação da equipe.",
  };
}

export async function upgradeSubscriptionWithDb(
  db: Db,
  user: User,
  planId: unknown,
  channel: Channel = "instagram",
) {
  const target = await planByIdWithDb(db, planId);
  if (!target) throw new HttpError(404, "Plano indisponível.");
  const targetPrice = planPriceCents(target, channel);
  const current = await activeSubscriptionWithDb(db, user.id);
  if (!current) throw new HttpError(400, "Você não possui um plano ativo para fazer upgrade.");
  if (current.plan_id === target.id) throw new HttpError(400, "Você já está neste plano.");
  const pending = await db.first("SELECT id FROM subscriptions WHERE user_id = ? AND status = 'pending_payment'", user.id);
  if (pending) throw new HttpError(409, "Já existe uma mudança de plano aguardando confirmação.");

  const terms = computeUpgrade(current.price_cents, targetPrice, await pricingRulesWithDb(db));
  const isUpgrade = terms.direction === "upgrade";
  const { upfront, balance } = terms;

  const id = uuid();
  const t = now();
  const dueNext = current.current_period_end ?? new Date(Date.now() + 30 * 86400_000).toISOString();

  await db.run(
    `INSERT INTO subscriptions (id, user_id, plan_id, status, change_type, previous_subscription_id, price_cents,
      discount_percent, created_at)
     VALUES (?, ?, ?, 'pending_payment', ?, ?, ?, ?, ?)`,
    id,
    user.id,
    target.id,
    isUpgrade ? "upgrade" : "downgrade",
    current.id,
    targetPrice,
    target.discount_percent,
    t,
  );
  if (isUpgrade && upfront > 0) {
    await db.run(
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
    await db.run(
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
    await db.run(
      `INSERT INTO subscription_payments (id, subscription_id, user_id, amount_cents, kind, status, due_at, created_at)
       VALUES (?, ?, ?, ?, 'subscription', 'pending', ?, ?)`,
      uuid(),
      id,
      user.id,
      targetPrice,
      dueNext,
      t,
    );
  }

  return {
    ok: true,
    subscription: await subscriptionPayloadWithDb(db, user.id),
    message: isUpgrade
      ? `Upgrade solicitado. Entrada de ${toBRL(upfront)} agora e ${toBRL(balance)} na próxima mensalidade.`
      : "Downgrade solicitado. A mudança é aplicada na próxima renovação.",
  };
}

export async function quoteUpgradeWithDb(
  db: Db,
  user: User,
  planId: unknown,
  channel: Channel = "instagram",
) {
  const target = await planByIdWithDb(db, planId);
  if (!target) throw new HttpError(404, "Plano indisponível.");
  const current = await activeSubscriptionWithDb(db, user.id);
  if (!current) throw new HttpError(400, "Você não possui um plano ativo para fazer upgrade.");
  const targetPrice = planPriceCents(target, channel);
  const terms = computeUpgrade(current.price_cents, targetPrice, await pricingRulesWithDb(db));
  return {
    currentPlan: current.plan_name,
    targetPlan: target.name,
    targetPrice: toBRL(targetPrice),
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
  };
}

export async function cancelSubscriptionWithDb(db: Db, user: User) {
  const current = await activeSubscriptionWithDb(db, user.id);
  if (!current) throw new HttpError(400, "Nenhuma assinatura ativa para cancelar.");
  if (current.cancelled_at) throw new HttpError(400, "Esta assinatura já foi cancelada.");
  await db.run("UPDATE subscriptions SET cancelled_at = ? WHERE id = ?", now(), current.id);
  return {
    ok: true,
    message: "Assinatura cancelada. Os benefícios permanecem até o fim do período já contratado.",
    subscription: await subscriptionPayloadWithDb(db, user.id),
  };
}

export async function renewSubscriptionWithDb(db: Db, user: User) {
  const current = await activeSubscriptionWithDb(db, user.id);
  if (!current) throw new HttpError(400, "Você não tem uma assinatura ativa para renovar.");
  const isPersonal = current.plan_id === "plan-pessoal";
  const plan = isPersonal ? null : await planByIdWithDb(db, current.plan_id);
  if (!isPersonal && !plan) throw new HttpError(404, "Plano indisponível.");
  const pending = await db.first(
    "SELECT id FROM subscriptions WHERE user_id = ? AND status = 'pending_payment'",
    user.id,
  );
  if (pending) throw new HttpError(409, "Já existe uma renovação ou mudança aguardando confirmação.");

  // A renovação mantém o preço contratado, mesmo que o canal mude depois.
  const priceCents = current.price_cents;
  const discountPercent = isPersonal ? 0 : plan!.discount_percent;
  const id = uuid();
  const t = now();
  const due = current.current_period_end ?? new Date(Date.now() + 30 * 86400_000).toISOString();
  await db.run(
    `INSERT INTO subscriptions (id, user_id, plan_id, status, change_type, previous_subscription_id, price_cents,
      discount_percent, created_at, personal_network, personal_mode, personal_package_id, personal_addons,
      personal_details, personal_description)
     VALUES (?, ?, ?, 'pending_payment', 'renewal', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    user.id,
    current.plan_id,
    current.id,
    priceCents,
    discountPercent,
    t,
    current.personal_network ?? null,
    current.personal_mode ?? null,
    current.personal_package_id ?? null,
    current.personal_addons ?? null,
    current.personal_details ?? null,
    current.personal_description ?? null,
  );
  await db.run(
    `INSERT INTO subscription_payments (id, subscription_id, user_id, amount_cents, kind, status, due_at, created_at)
     VALUES (?, ?, ?, ?, 'subscription', 'pending', ?, ?)`,
    uuid(),
    id,
    user.id,
    priceCents,
    due,
    t,
  );
  return {
    ok: true,
    subscription: await subscriptionPayloadWithDb(db, user.id),
    message:
      "Renovação solicitada. Sua assinatura atual continua ativa até o vencimento; a equipe confirma o pagamento para liberar o próximo período.",
  };
}

const NETWORK_LABEL: Record<string, string> = { instagram: "Instagram", tiktok: "TikTok" };

/** Responde ao pop-up de rede: escolha inicial, ou manter/trocar na renovação. */
export async function setSubscriptionPreferenceWithDb(db: Db, user: User, body: any) {
  const current = await activeSubscriptionWithDb(db, user.id);
  if (!current) throw new HttpError(400, "Você não tem uma assinatura ativa.");
  const t = now();
  const mode = body?.mode === "keep" ? "keep" : "choose";
  const channel = body?.channel === "tiktok" ? "tiktok" : body?.channel === "instagram" ? "instagram" : null;
  const previousChoice = current.channel_preference ?? null;

  if (mode === "keep") {
    if (!previousChoice || current.preference_prompt !== "renewal") {
      throw new HttpError(400, "Não há uma opção anterior para manter nesta renovação.");
    }
    await db.run(
      "UPDATE subscriptions SET channel_preference_status = 'kept', preference_prompt = NULL, preference_updated_at = ? WHERE id = ?",
      t,
      current.id,
    );
    return {
      ok: true,
      subscription: await subscriptionPayloadWithDb(db, user.id),
      message: `Opção mantida: ${NETWORK_LABEL[previousChoice] ?? previousChoice}.`,
    };
  }

  if (!channel) throw new HttpError(400, "Escolha Instagram ou TikTok.");
  let status: "chosen" | "kept" | "changed" = "chosen";
  if (current.preference_prompt === "renewal" && previousChoice) {
    status = channel === previousChoice ? "kept" : "changed";
  }
  const prev = status === "changed" ? previousChoice : current.channel_preference_prev ?? null;
  await db.run(
    "UPDATE subscriptions SET channel_preference = ?, channel_preference_prev = ?, channel_preference_status = ?, preference_prompt = NULL, preference_updated_at = ? WHERE id = ?",
    channel,
    prev,
    status,
    t,
    current.id,
  );
  return {
    ok: true,
    subscription: await subscriptionPayloadWithDb(db, user.id),
    message:
      status === "changed"
        ? `Opção alterada para ${NETWORK_LABEL[channel]}.`
        : status === "kept"
          ? `Opção mantida: ${NETWORK_LABEL[channel]}.`
          : `Opção salva: ${NETWORK_LABEL[channel]}.`,
  };
}

/* --------------------------------- upgrade -------------------------------- */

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
 * Upgrade/downgrade em centavos. A entrada é uma parte da diferença com desconto
 * e o restante entra na próxima mensalidade; a soma sempre fecha.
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
