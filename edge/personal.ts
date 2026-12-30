// Plano Pessoal: o cliente escolhe a rede (Instagram ou TikTok), o modo
// (pacotes prontos ou personalizado), adiciona opções extras (+10% cada) e o
// servidor calcula o preço final a partir dos preços do catálogo da rede.
// No modo personalizado, o valor final recebe +10% do próprio plano.

import { now, uuid, type Db } from "./db";
import { HttpError } from "./auth";
import { activeSubscriptionWithDb, basePrice, toBRL, type PackageRow, type User } from "./core";
import { subscriptionPayloadWithDb } from "./commerce";

export const PERSONAL_PLAN_ID = "plan-pessoal";

export type PersonalNetwork = "instagram" | "tiktok";
type ServiceKey = "followers" | "likes" | "views";
type PersonalMode = "packages" | "custom";

const NETWORK_LABEL: Record<PersonalNetwork, string> = { instagram: "Instagram", tiktok: "TikTok" };

const SERVICES: { key: ServiceKey; label: string; slug: string; step: number; max: number }[] = [
  { key: "followers", label: "Seguidores", slug: "seguidores", step: 100, max: 10_000 },
  { key: "likes", label: "Curtidas", slug: "curtidas", step: 100, max: 10_000 },
  { key: "views", label: "Visualizações", slug: "visualizacoes", step: 1000, max: 100_000 },
];

const PACKAGE_PRESETS: { id: string; name: string; quantities: Record<ServiceKey, number> }[] = [
  { id: "pacote-1", name: "Pacote 1", quantities: { followers: 250, likes: 750, views: 7000 } },
  { id: "pacote-2", name: "Pacote 2", quantities: { followers: 500, likes: 1500, views: 15000 } },
  { id: "pacote-3", name: "Pacote 3", quantities: { followers: 1000, likes: 3000, views: 30000 } },
];

const ADDONS: { key: string; label: string; description: string }[] = [
  { key: "renewal", label: "Renovação inclusa", description: "Renovação automática do plano ao fim de cada período." },
  { key: "discounts", label: "Descontos exclusivos", description: "Descontos extras em pedidos do catálogo." },
  { key: "group", label: "Contato via grupo", description: "Atendimento e acompanhamento em grupo exclusivo." },
];

export const CUSTOM_FEE_PERCENT = 10;
export const ADDON_PERCENT = 10;

function normalizeNetwork(value: unknown): PersonalNetwork {
  const raw = String(value ?? "").toLowerCase();
  if (raw === "tiktok") return "tiktok";
  if (raw === "instagram") return "instagram";
  throw new HttpError(400, "Escolha Instagram ou TikTok.");
}

function normalizeMode(value: unknown): PersonalMode {
  const raw = String(value ?? "").toLowerCase();
  if (raw === "packages" || raw === "pacotes") return "packages";
  if (raw === "custom" || raw === "personalizado") return "custom";
  throw new HttpError(400, "Escolha Pacotes ou Personalizado.");
}

function normalizeAddons(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw.map(String) : [];
  return Array.from(new Set(list.filter((k) => ADDONS.some((a) => a.key === k))));
}

/** Preço por unidade (em centavos, pode ser fracionário) de cada serviço,
 *  tirado do menor pacote ativo do catálogo daquela rede. */
async function serviceRatesWithDb(db: Db, network: PersonalNetwork) {
  const rows = await db.all<PackageRow & { product_slug: string }>(
    `SELECT pk.*, p.slug AS product_slug
       FROM catalog_packages pk
       JOIN catalog_products p ON p.id = pk.product_id AND p.active = 1
       JOIN catalog_categories cc ON cc.id = p.category_id AND cc.active = 1
      WHERE pk.active = 1 AND (COALESCE(cc.channel, 'instagram') = ? OR cc.channel = 'all')
      ORDER BY pk.quantity ASC, pk.sort_order ASC`,
    network,
  );
  const out = {} as Record<ServiceKey, number | null>;
  for (const meta of SERVICES) {
    const pkg = rows.find((r) => String(r.product_slug).toLowerCase().endsWith(meta.slug) && r.quantity > 0);
    out[meta.key] = pkg ? basePrice(pkg) / pkg.quantity : null;
  }
  return out;
}

async function priceItemsWithDb(db: Db, network: PersonalNetwork, quantities: Record<ServiceKey, number>) {
  const rates = await serviceRatesWithDb(db, network);
  const items = [];
  for (const meta of SERVICES) {
    const quantity = Math.max(0, Math.round(Number(quantities[meta.key] ?? 0)));
    if (quantity <= 0) continue;
    const rate = rates[meta.key];
    if (rate === null) throw new HttpError(400, `${meta.label} indisponível para ${NETWORK_LABEL[network]} no momento.`);
    const totalCents = Math.round(quantity * rate);
    items.push({
      key: meta.key,
      label: meta.label,
      quantity,
      totalCents,
      total: toBRL(totalCents),
    });
  }
  return items;
}

export async function personalOptionsWithDb(db: Db, networkRaw: unknown) {
  const network = normalizeNetwork(networkRaw);
  const rates = await serviceRatesWithDb(db, network);
  const packages = [];
  for (const preset of PACKAGE_PRESETS) {
    const items = await priceItemsWithDb(db, network, preset.quantities);
    const baseCents = items.reduce((sum, item) => sum + item.totalCents, 0);
    packages.push({
      id: preset.id,
      name: preset.name,
      items: items.map((item) => ({ key: item.key, label: item.label, quantity: item.quantity })),
      baseCents,
      base: toBRL(baseCents),
      totalCents: baseCents,
      total: toBRL(baseCents),
    });
  }
  const services = SERVICES.map((meta) => {
    const rate = rates[meta.key];
    const sampleCents = rate === null ? null : Math.round(meta.step * rate);
    return {
      key: meta.key,
      label: meta.label,
      min: meta.step,
      step: meta.step,
      max: meta.max,
      available: rate !== null,
      rateCents: rate,
      sampleCents,
      sample: sampleCents === null ? null : toBRL(sampleCents),
      sampleQuantity: meta.step,
    };
  });
  return {
    network,
    networkLabel: NETWORK_LABEL[network],
    packages,
    custom: { feePercent: CUSTOM_FEE_PERCENT, services },
    addons: ADDONS.map((a) => ({ ...a, percent: ADDON_PERCENT })),
  };
}

export async function quotePersonalWithDb(db: Db, body: any) {
  const network = normalizeNetwork(body?.network);
  const mode = normalizeMode(body?.mode);
  const addons = normalizeAddons(body?.addons);

  let packageId: string | null = null;
  let packageName: string | null = null;
  let items: { key: string; label: string; quantity: number; totalCents: number; total: string }[] = [];

  if (mode === "packages") {
    const preset = PACKAGE_PRESETS.find((p) => p.id === String(body?.packageId ?? ""));
    if (!preset) throw new HttpError(400, "Escolha um dos 3 pacotes.");
    packageId = preset.id;
    packageName = preset.name;
    items = await priceItemsWithDb(db, network, preset.quantities);
  } else {
    const raw = body?.services ?? {};
    const quantities = {} as Record<ServiceKey, number>;
    for (const meta of SERVICES) {
      const value = Number(raw?.[meta.key] ?? 0);
      if (!Number.isFinite(value) || value < 0) {
        throw new HttpError(400, `Quantidade inválida de ${meta.label}.`);
      }
      const qty = Math.round(value);
      if (qty === 0) {
        quantities[meta.key] = 0;
        continue;
      }
      if (qty < meta.step || qty > meta.max || qty % meta.step !== 0) {
        throw new HttpError(
          400,
          `${meta.label}: escolha entre ${meta.step} e ${meta.max}, em passos de ${meta.step}.`,
        );
      }
      quantities[meta.key] = qty;
    }
    if (!SERVICES.some((m) => quantities[m.key] > 0)) {
      throw new HttpError(400, "Escolha pelo menos um serviço para o plano personalizado.");
    }
    items = await priceItemsWithDb(db, network, quantities);
  }

  const baseCents = items.reduce((sum, item) => sum + item.totalCents, 0);
  if (baseCents <= 0) throw new HttpError(400, "Não foi possível calcular o valor do plano.");

  const feePercent = mode === "custom" ? CUSTOM_FEE_PERCENT : 0;
  const feeCents = Math.round((baseCents * feePercent) / 100);
  const addonRows = ADDONS.filter((a) => addons.includes(a.key));
  const addonCentsEach = Math.round((baseCents * ADDON_PERCENT) / 100);
  const addonsQuote = addonRows.map((a) => ({
    key: a.key,
    label: a.label,
    description: a.description,
    percent: ADDON_PERCENT,
    amountCents: addonCentsEach,
    amount: toBRL(addonCentsEach),
  }));
  const totalCents = baseCents + feeCents + addonCentsEach * addonRows.length;
  const totalPercent = feePercent + ADDON_PERCENT * addonRows.length;

  const networkLabel = NETWORK_LABEL[network];
  const modeLabel = mode === "packages" ? `Pacote ${packageName?.replace("Pacote ", "") ?? ""}`.trim() : "Personalizado";
  const descriptionLines = [
    `Plano Pessoal · ${networkLabel} · ${modeLabel}`,
    ...items.map((i) => `${i.label}: ${i.quantity} — ${i.total}`),
  ];
  if (feePercent > 0) descriptionLines.push(`Taxa do plano personalizado (+${feePercent}%): ${toBRL(feeCents)}`);
  for (const a of addonsQuote) descriptionLines.push(`${a.label} (+${ADDON_PERCENT}%): ${a.amount}`);
  descriptionLines.push(`Total: ${toBRL(totalCents)}`);
  const description = descriptionLines.join("\n");

  return {
    network,
    networkLabel,
    mode,
    packageId,
    packageName,
    items,
    baseCents,
    base: toBRL(baseCents),
    feePercent,
    feeCents,
    fee: toBRL(feeCents),
    addons: addonsQuote,
    addonPercentTotal: ADDON_PERCENT * addonRows.length,
    totalPercent,
    totalCents,
    total: toBRL(totalCents),
    description,
  };
}

async function ensurePersonalPlanWithDb(db: Db) {
  const existing = await db.first<{ id: string }>("SELECT id FROM subscription_plans WHERE id = ?", PERSONAL_PLAN_ID);
  if (existing) return;
  await db.run(
    `INSERT OR IGNORE INTO subscription_plans
      (id, slug, name, tagline, price_cents, period, discount_percent, insurance_percent, benefits, badge, highlight, active, archived, sort_order, created_at)
     VALUES (?, 'pessoal', 'Plano Pessoal', 'Montado do seu jeito', 0, 'monthly', 0, 0, '[]', NULL, 0, 0, 1, 99, ?)`,
    PERSONAL_PLAN_ID,
    now(),
  );
}

export async function createPersonalSubscriptionWithDb(db: Db, user: User, body: any) {
  const quote = await quotePersonalWithDb(db, body);
  if (await activeSubscriptionWithDb(db, user.id)) {
    throw new HttpError(409, "Você já possui uma assinatura ativa. Use a renovação ou o upgrade na sua conta.");
  }
  const pending = await db.first("SELECT id FROM subscriptions WHERE user_id = ? AND status = 'pending_payment'", user.id);
  if (pending) throw new HttpError(409, "Você já possui uma assinatura aguardando confirmação de pagamento.");

  await ensurePersonalPlanWithDb(db);
  const id = uuid();
  const t = now();
  const addons = quote.addons.map((a) => a.key);
  const details = JSON.stringify({
    items: quote.items,
    baseCents: quote.baseCents,
    feePercent: quote.feePercent,
    feeCents: quote.feeCents,
    addons: quote.addons,
    totalCents: quote.totalCents,
  });
  await db.run(
    `INSERT INTO subscriptions
      (id, user_id, plan_id, status, change_type, price_cents, discount_percent, created_at,
       channel_preference, channel_preference_status, preference_prompt, preference_updated_at,
       personal_network, personal_mode, personal_package_id, personal_addons, personal_details, personal_description)
     VALUES (?, ?, ?, 'pending_payment', 'new', ?, 0, ?, ?, 'chosen', NULL, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    user.id,
    PERSONAL_PLAN_ID,
    quote.totalCents,
    t,
    quote.network,
    t,
    quote.network,
    quote.mode,
    quote.packageId,
    JSON.stringify(addons),
    details,
    quote.description,
  );
  await db.run(
    `INSERT INTO subscription_payments (id, subscription_id, user_id, amount_cents, kind, status, due_at, created_at)
     VALUES (?, ?, ?, ?, 'subscription', 'pending', ?, ?)`,
    uuid(),
    id,
    user.id,
    quote.totalCents,
    new Date(Date.now() + 3 * 86400_000).toISOString(),
    t,
  );
  return {
    ok: true,
    quote,
    subscription: await subscriptionPayloadWithDb(db, user.id),
    message:
      "Plano pessoal registrado com status aguardando pagamento. A equipe confirma o pagamento para ativar a assinatura.",
  };
}
