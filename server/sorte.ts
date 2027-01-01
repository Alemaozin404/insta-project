// Aba Sorte (servidor local): compra de créditos, giros da roleta e histórico.
// A compra de créditos gera um pedido normal; os créditos entram quando o
// atendimento confirma o pagamento (status pago/processando/concluído).

import { Hono } from "hono";
import { one, q, run, uuid, now } from "./db";
import { HttpError, activeSubscription, getSettings, orderCode, requireUser, toBRL, whatsappLink } from "./core";
import {
  DEFAULT_SORTE_SLICES,
  SORTE_GOALS,
  isSorteCreditPack,
  isSortePrizeKind,
  pickSorteFromSlices,
  sorteCreditConfig,
  sorteCreditsTotalCents,
  sorteDayPeriod,
  sorteGoalKey,
  sorteGoalLabel,
  sorteOddsFromSlices,
  sortePlanPeriod,
  sorteSecretSlot,
  sorteSubOfferConfig,
  sorteSubOfferPrice,
  type SorteGoal,
  type SortePrizeKind,
  type SorteSlice,
} from "./sorte-core";
import { buildSorteProfit, type SorteProfit } from "./sorte-profit-core";

/** Lucro individual da aba Sorte (servidor local). */
export function sorteProfitLocal(): SorteProfit {
  const slices = listSorteSlices();
  const catalog = q<any>(
    `SELECT c.slug, c.name, pkg.quantity, pkg.cost_cents
       FROM catalog_packages pkg
       JOIN catalog_products p ON p.id = pkg.product_id
       JOIN catalog_categories c ON c.id = p.category_id
      WHERE pkg.active = 1 AND p.active = 1 AND c.active = 1 AND pkg.cost_cents IS NOT NULL`,
  ).map((row) => ({ slug: String(row.slug ?? ""), name: String(row.name ?? ""), quantity: Number(row.quantity), costCents: Number(row.cost_cents) }));
  const spinGroups = q<any>(
    "SELECT prize_key, prize_kind, prize_label, COUNT(*) AS c FROM sorte_spins GROUP BY prize_key, prize_kind, prize_label",
  ).map((row) => ({ prizeKey: String(row.prize_key), kind: String(row.prize_kind), label: String(row.prize_label ?? ""), count: Number(row.c) }));
  const today = now().slice(0, 10);
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const totalsRow = one<any>(
    `SELECT COUNT(*) AS total, COUNT(DISTINCT user_id) AS players,
            COALESCE(SUM(CASE WHEN prize_kind IN ('seguidores','curtidas','visualizacoes','secreto') THEN 1 ELSE 0 END), 0) AS winning,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS today,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS week
       FROM sorte_spins`,
    today,
    since,
  );
  const prizesRow = one<any>(
    `SELECT COALESCE(SUM(CASE WHEN fulfillment_status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
            COALESCE(SUM(CASE WHEN fulfillment_status = 'delivered' THEN 1 ELSE 0 END), 0) AS delivered,
            COALESCE(SUM(CASE WHEN fulfillment_status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled
       FROM sorte_spins WHERE prize_kind IN ('seguidores','curtidas','visualizacoes','secreto')`,
  );
  const purch = one<any>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(credits), 0) AS credits, COALESCE(SUM(total_cents), 0) AS total_cents,
            COALESCE(SUM(CASE WHEN paid_at IS NOT NULL THEN credits ELSE 0 END), 0) AS paid_credits,
            COALESCE(SUM(CASE WHEN paid_at IS NOT NULL THEN total_cents ELSE 0 END), 0) AS paid_cents
       FROM sorte_credits`,
  );
  const wallet = one<any>("SELECT COALESCE(SUM(delta), 0) AS balance FROM sorte_credit_ledger");
  const { creditCents, packs } = sorteCreditConfig(getSettings());
  return buildSorteProfit({
    slices,
    creditCents,
    packs,
    catalog,
    spinGroups,
    totals: {
      spins: Number(totalsRow?.total ?? 0),
      players: Number(totalsRow?.players ?? 0),
      winning: Number(totalsRow?.winning ?? 0),
      today: Number(totalsRow?.today ?? 0),
      week: Number(totalsRow?.week ?? 0),
    },
    prizes: {
      pending: Number(prizesRow?.pending ?? 0),
      delivered: Number(prizesRow?.delivered ?? 0),
      cancelled: Number(prizesRow?.cancelled ?? 0),
    },
    purchases: {
      count: Number(purch?.count ?? 0),
      credits: Number(purch?.credits ?? 0),
      totalCents: Number(purch?.total_cents ?? 0),
      paidCredits: Number(purch?.paid_credits ?? 0),
      paidCents: Number(purch?.paid_cents ?? 0),
    },
    walletCredits: Number(wallet?.balance ?? 0),
  });
}

/**
 * Credita os giros grátis do plano no mês corrente. Cada assinatura ativa recebe
 * uma vez por mês (chave plano:<assinatura>:<AAAA-MM>). Devolve quantos créditos
 * foram creditados agora (0 quando já recebeu ou não tem plano com giros).
 */
export function grantPlanMonthlyCredits(userId: string): number {
  const sub = activeSubscription(userId);
  if (!sub) return 0;
  const plan = one<{ sorte_credits_month: number | null }>(
    "SELECT sorte_credits_month FROM subscription_plans WHERE id = ?",
    sub.plan_id,
  );
  const credits = Math.max(0, Math.floor(Number(plan?.sorte_credits_month ?? 0)));
  if (!credits) return 0;
  const ref = `plano:${sub.id}:${sortePlanPeriod()}`;
  const existing = one<{ id: string }>("SELECT id FROM sorte_credit_ledger WHERE reason = 'plano' AND ref = ? LIMIT 1", ref);
  if (existing) return 0;
  const changed = run(
    "INSERT OR IGNORE INTO sorte_credit_ledger (id, user_id, delta, reason, ref, created_at) VALUES (?, ?, ?, 'plano', ?, ?)",
    uuid(),
    userId,
    credits,
    ref,
    now(),
  );
  return changed.changes ? credits : 0;
}

/**
 * Credita o giro grátis do dia (1 crédito). Cada jogador recebe uma vez por dia
 * no fuso de São Paulo (chave diario:<id>:<AAAA-MM-DD>). Devolve 1 quando
 * creditou agora e 0 quando já recebeu hoje.
 */
export function grantDailyCredit(userId: string, date: Date = new Date()): number {
  const profile = one<{ nickname: string | null; bio: string | null }>(
    "SELECT nickname, bio FROM profiles WHERE id = ?",
    userId,
  );
  const complete = !!(profile?.nickname && profile?.bio);
  const amount = complete ? 2 : 1;
  const ref = `diario:${userId}:${sorteDayPeriod(date)}`;
  const existing = one<{ id: string }>(
    "SELECT id FROM sorte_credit_ledger WHERE reason = 'diario' AND ref = ? LIMIT 1",
    ref,
  );
  if (existing) return 0;
  const changed = run(
    "INSERT OR IGNORE INTO sorte_credit_ledger (id, user_id, delta, reason, ref, created_at) VALUES (?, ?, ?, 'diario', ?, ?)",
    uuid(),
    userId,
    amount,
    ref,
    now(),
  );
  return changed.changes ? amount : 0;
}

/** Situação do giro grátis diário do jogador. */
function dailyCreditOf(userId: string): { amount: number; claimedToday: boolean } {
  const profile = one<{ nickname: string | null; bio: string | null }>(
    "SELECT nickname, bio FROM profiles WHERE id = ?",
    userId,
  );
  const complete = !!(profile?.nickname && profile?.bio);
  const amount = complete ? 2 : 1;
  const ref = `diario:${userId}:${sorteDayPeriod()}`;
  const row = one<{ id: string }>(
    "SELECT id FROM sorte_credit_ledger WHERE reason = 'diario' AND ref = ? LIMIT 1",
    ref,
  );
  return { amount, claimedToday: !!row };
}

export type SorteSubOffer = {
  credits: number;
  discountPercent: number;
  originalCents: number;
  totalCents: number;
  original: string;
  total: string;
  expiresAt?: string;
};

/**
 * Oferta exclusiva de assinante disponível hoje (null quando não se aplica).
 * Vale depois de um giro "Perdeu a vez", uma compra por dia no fuso de São Paulo.
 */
const SORTE_OFFER_TTL_MS = 30 * 60 * 1000;

export function unlockSubscriberOffer(userId: string, date: Date = new Date()): void {
  const day = sorteDayPeriod(date);
  const ref = `oferta-unlock:${userId}:${day}`;
  const existing = one<{ id: string }>(
    "SELECT id FROM sorte_credit_ledger WHERE reason = 'oferta-unlock' AND ref = ? LIMIT 1",
    ref,
  );
  const t = now();
  if (existing) {
    run("UPDATE sorte_credit_ledger SET created_at = ? WHERE id = ?", t, existing.id);
  } else {
    run(
      "INSERT OR IGNORE INTO sorte_credit_ledger (id, user_id, delta, reason, ref, created_at) VALUES (?, ?, 0, 'oferta-unlock', ?, ?)",
      uuid(),
      userId,
      ref,
      t,
    );
  }
}

function subscriberOfferOf(userId: string): SorteSubOffer | null {
  if (!activeSubscription(userId)) return null;
  const settings = getSettings();
  const { enabled, percent, credits } = sorteSubOfferConfig(settings);
  if (!enabled) return null;
  const day = sorteDayPeriod();
  const unlock = one<{ created_at: string }>(
    "SELECT created_at FROM sorte_credit_ledger WHERE reason = 'oferta-unlock' AND ref = ? LIMIT 1",
    `oferta-unlock:${userId}:${day}`,
  );
  if (!unlock) return null;
  const unlockedAt = new Date(unlock.created_at).getTime();
  if (!Number.isFinite(unlockedAt) || Date.now() - unlockedAt > SORTE_OFFER_TTL_MS) return null;
  const ref = `oferta:${userId}:${day}`;
  const used = one<{ id: string }>(
    "SELECT id FROM sorte_credit_ledger WHERE reason = 'oferta' AND ref = ? LIMIT 1",
    ref,
  );
  if (used) return null;
  const { creditCents } = sorteCreditConfig(settings);
  const { originalCents, totalCents } = sorteSubOfferPrice(credits, percent, creditCents);
  return {
    credits,
    discountPercent: percent,
    originalCents,
    totalCents,
    original: toBRL(originalCents),
    total: toBRL(totalCents),
    expiresAt: new Date(unlockedAt + SORTE_OFFER_TTL_MS).toISOString(),
  };
}

/** Fatias da roleta salvas pelo admin; usa o padrão quando ainda não há nenhuma. */
export function listSorteSlices(): SorteSlice[] {
  const rows = q<any>("SELECT * FROM sorte_prizes ORDER BY position, created_at");
  if (rows.length === 0) return DEFAULT_SORTE_SLICES.map((slice) => ({ ...slice }));
  return rows.map((row) => ({
    id: String(row.id),
    kind: (isSortePrizeKind(row.kind) ? row.kind : "perdeu") as SortePrizeKind,
    label: String(row.label ?? ""),
    short: String(row.short ?? ""),
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
    weight: Number(row.weight ?? 0),
  }));
}

/** Total de giros normais do jogador (os prêmios de meta não entram na conta). */
function totalSpinsOf(userId: string): number {
  const row = one<{ c: number }>(
    "SELECT COUNT(*) AS c FROM sorte_spins WHERE user_id = ? AND prize_key NOT LIKE 'goal-%'",
    userId,
  );
  return Math.max(0, Number(row?.c ?? 0));
}

/**
 * Libera as metas de giros ainda não creditadas. Cada meta vira um prêmio
 * pendente de entrega no histórico e só é creditada uma vez por jogador.
 */
export function grantSorteGoals(userId: string): SorteGoal[] {
  const total = totalSpinsOf(userId);
  const claimedRows = q<{ spins_goal: number }>(
    "SELECT spins_goal FROM sorte_goal_rewards WHERE user_id = ?",
    userId,
  );
  const claimed = new Set(claimedRows.map((row) => Number(row.spins_goal)));
  const granted: SorteGoal[] = [];
  for (const goal of SORTE_GOALS) {
    if (total < goal.spins || claimed.has(goal.spins)) continue;
    const spinId = uuid();
    const t = now();
    const changed = run(
      "INSERT OR IGNORE INTO sorte_goal_rewards (user_id, spins_goal, spin_id, created_at) VALUES (?, ?, ?, ?)",
      userId,
      goal.spins,
      spinId,
      t,
    );
    if (!changed.changes) continue;
    run(
      "INSERT INTO sorte_spins (id, user_id, prize_key, prize_kind, prize_label, sector, credits_spent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      spinId,
      userId,
      sorteGoalKey(goal.spins),
      goal.kind,
      `${sorteGoalLabel(goal)} (meta de ${goal.spins} giros)`,
      0,
      0,
      t,
    );
    granted.push(goal);
  }
  return granted;
}

/** Metas com o progresso do jogador para exibir na aba Sorte. */
function sorteGoalsOf(userId: string, totalSpins: number) {
  const claimedRows = q<{ spins_goal: number }>(
    "SELECT spins_goal FROM sorte_goal_rewards WHERE user_id = ?",
    userId,
  );
  const claimed = new Set(claimedRows.map((row) => Number(row.spins_goal)));
  return SORTE_GOALS.map((goal) => ({
    spins: goal.spins,
    amount: goal.amount,
    kind: goal.kind,
    rewardLabel: sorteGoalLabel(goal),
    achieved: claimed.has(goal.spins),
    progress: Math.min(totalSpins, goal.spins),
  }));
}

function balanceOf(userId: string): number {
  const row = one<{ balance: number }>(
    "SELECT COALESCE(SUM(delta), 0) AS balance FROM sorte_credit_ledger WHERE user_id = ?",
    userId,
  );
  return Math.max(0, Number(row?.balance ?? 0));
}

function addLedger(userId: string, delta: number, reason: string, ref: string) {
  run(
    "INSERT INTO sorte_credit_ledger (id, user_id, delta, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    uuid(),
    userId,
    delta,
    reason,
    ref,
    now(),
  );
}

/** Libera os créditos de um pedido confirmado. Idempotente por pedido. */
export function grantSorteCreditsForOrder(order: { id: string; user_id?: string | null }) {
  if (!order?.id || !order.user_id) return;
  const purchase = one<{ id: string; user_id: string; credits: number }>(
    "SELECT id, user_id, credits FROM sorte_credits WHERE order_id = ? AND paid_at IS NULL",
    order.id,
  );
  if (!purchase) return;
  const changed = run(
    "UPDATE sorte_credits SET paid_at = ? WHERE id = ? AND paid_at IS NULL",
    now(),
    purchase.id,
  );
  if (!changed.changes) return;
  addLedger(purchase.user_id, Number(purchase.credits), "compra", purchase.id);

  // Bônus de indicação: 1 giro grátis para o padrinho, uma vez por indicado.
  try {
    const referred = one<{ referred_by: string | null }>(
      "SELECT referred_by FROM profiles WHERE id = ?",
      purchase.user_id,
    );
    const referrerId = referred?.referred_by;
    if (referrerId) {
      const bonusRef = `indicacao:${referrerId}:${purchase.user_id}`;
      const existing = one<{ id: string }>(
        "SELECT id FROM sorte_credit_ledger WHERE reason = 'indicacao' AND ref = ? LIMIT 1",
        bonusRef,
      );
      if (!existing) {
        addLedger(referrerId, 1, "indicacao", bonusRef);
      }
    }
  } catch {
    /* ignore */
  }
}

/** Revoga os créditos Sorte de um pedido estornado/cancelado. Idempotente. */
export function revokeSorteCreditsForOrder(order: { id: string; user_id?: string | null }) {
  if (!order?.id) return;
  const purchase = one<{ id: string; user_id: string; credits: number }>(
    "SELECT id, user_id, credits FROM sorte_credits WHERE order_id = ? AND paid_at IS NOT NULL",
    order.id,
  );
  if (!purchase) return;
  const changed = run(
    "UPDATE sorte_credits SET paid_at = NULL WHERE id = ? AND paid_at IS NOT NULL",
    purchase.id,
  );
  if (!changed.changes) return;
  addLedger(purchase.user_id, -Number(purchase.credits), "estorno", purchase.id);
}

export function sortePayload(userId: string) {
  const history = q<any>(
    "SELECT * FROM sorte_spins WHERE user_id = ? ORDER BY created_at DESC LIMIT 30",
    userId,
  ).map((row) => ({
    id: row.id,
    prizeKey: row.prize_key,
    kind: row.prize_kind,
    label: row.prize_label,
    sector: Number(row.sector),
    createdAt: row.created_at,
  }));

  const purchases = q<any>(
    `SELECT s.id, s.credits, s.total_cents, s.paid_at, s.created_at, o.code AS order_code, o.status AS order_status
       FROM sorte_credits s JOIN orders o ON o.id = s.order_id
      WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 20`,
    userId,
  ).map((row) => ({
    id: row.id,
    credits: Number(row.credits),
    totalCents: Number(row.total_cents),
    total: toBRL(Number(row.total_cents)),
    paid: !!row.paid_at,
    orderCode: row.order_code,
    orderStatus: row.order_status,
    createdAt: row.created_at,
  }));

  const settings = getSettings();
  const { creditCents, packs } = sorteCreditConfig(settings);
  const slices = listSorteSlices();
  const countOf = (kind: SortePrizeKind) => slices.filter((slice) => slice.kind === kind).length;
  const totalSpins = totalSpinsOf(userId);
  return {
    balance: balanceOf(userId),
    subscriber: !!activeSubscription(userId),
    totalSpins,
    goals: sorteGoalsOf(userId, totalSpins),
    dailyCredit: dailyCreditOf(userId),
    creditCents,
    packs: packs.map((credits) => ({
      credits,
      totalCents: sorteCreditsTotalCents(credits, creditCents),
      total: toBRL(sorteCreditsTotalCents(credits, creditCents)),
    })),
    odds: sorteOddsFromSlices(slices),
    wheel: slices.map((slice) => ({
      key: slice.id,
      kind: slice.kind,
      short: slice.short,
      label: slice.label,
    })),
    prizes: {
      seguidores: slices.filter((p) => p.kind === "seguidores").map((p) => p.label),
      curtidas: slices.filter((p) => p.kind === "curtidas").map((p) => p.label),
      visualizacoes: slices.filter((p) => p.kind === "visualizacoes").map((p) => p.label),
    },
    counts: {
      total: slices.length,
      seguidores: countOf("seguidores"),
      curtidas: countOf("curtidas"),
      visualizacoes: countOf("visualizacoes"),
      secreto: countOf("secreto"),
      jogarDeNovo: countOf("jogar-de-novo"),
      perdeu: countOf("perdeu"),
    },
    whatsappConfigured: !!whatsappLink(settings.whatsapp_number, "x"),
    planCredits: planCreditsOf(userId),
    history,
    purchases,
  };
}

/** Giros grátis do plano ativo do jogador (null quando não tem plano com giros). */
function planCreditsOf(userId: string): { perMonth: number; planName: string } | null {
  const sub = activeSubscription(userId);
  if (!sub) return null;
  const plan = one<{ name: string; sorte_credits_month: number | null }>(
    "SELECT name, sorte_credits_month FROM subscription_plans WHERE id = ?",
    sub.plan_id,
  );
  const perMonth = Math.max(0, Math.floor(Number(plan?.sorte_credits_month ?? 0)));
  if (!plan || !perMonth) return null;
  return { perMonth, planName: plan.name };
}

export const sorte = new Hono();

sorte.get("/me", async (c) => {
  const user = await requireUser(c);
  grantPlanMonthlyCredits(user.id);
  grantDailyCredit(user.id);
  grantSorteGoals(user.id);
  return c.json(sortePayload(user.id));
});

sorte.post("/spin", async (c) => {
  const user = await requireUser(c);
  grantPlanMonthlyCredits(user.id);
  grantDailyCredit(user.id);
  if (balanceOf(user.id) < 1) {
    throw new HttpError(402, "Você não tem créditos. Compre créditos para girar.");
  }

  const slices = listSorteSlices();
  const prize: SorteSlice = pickSorteFromSlices(slices);
  const spinId = uuid();
  const sectorIndex = slices.findIndex((slice) => slice.id === prize.id);
  const sector = sectorIndex < 0 ? 0 : sectorIndex;
  const t = now();

  // Prêmio secreto: mostra a definição cadastrada pelo atendimento.
  let prizeLabel = prize.label;
  let secretDescription: string | null = null;
  const secretSlot = sorteSecretSlot(prize.id);
  if (secretSlot) {
    const definition = one<{ label: string; description: string | null }>(
      "SELECT label, description FROM sorte_secret_prizes WHERE slot = ?",
      secretSlot,
    );
    if (definition?.label) prizeLabel = definition.label;
    secretDescription = definition?.description ?? null;
  }

  run(
    "INSERT INTO sorte_spins (id, user_id, prize_key, prize_kind, prize_label, sector, credits_spent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    spinId,
    user.id,
    prize.id,
    prize.kind,
    prizeLabel,
    sector,
    1,
    t,
  );
  addLedger(user.id, -1, "giro", spinId);

  // "Jogue de novo" devolve o crédito: o giro não custa nada.
  const replay = prize.kind === "jogar-de-novo";
  if (replay) addLedger(user.id, 1, "giro-gratis", spinId);

  const unlockedGoals = grantSorteGoals(user.id).map((goal) => ({
    spins: goal.spins,
    amount: goal.amount,
    label: sorteGoalLabel(goal),
  }));
  let offer = null;
  if (prize.kind === "perdeu") {
    unlockSubscriberOffer(user.id);
    offer = subscriberOfferOf(user.id);
  }

  return c.json({
    prize: {
      key: prize.id,
      kind: prize.kind,
      label: prizeLabel,
      description: secretDescription,
      sector,
      replay,
    },
    balance: balanceOf(user.id),
    unlockedGoals,
    offer,
    payload: sortePayload(user.id),
  });
});

sorte.post("/credits", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const credits = Number(body?.credits ?? 0);
  const useOffer = body?.offer === true;
  const settings = getSettings();
  const { creditCents, packs } = sorteCreditConfig(settings);
  let totalCents: number;
  let offerRef: string | null = null;
  if (useOffer) {
    if (!activeSubscription(user.id)) {
      throw new HttpError(403, "Esta oferta é exclusiva para assinantes.");
    }
    const offerConfig = sorteSubOfferConfig(settings);
    if (!offerConfig.enabled) {
      throw new HttpError(400, "A oferta para assinantes está desativada.");
    }
    if (credits !== offerConfig.credits) {
      throw new HttpError(400, "Pacote de oferta inválido.");
    }
    offerRef = `oferta:${user.id}:${sorteDayPeriod()}`;
    const unlock = one<{ created_at: string }>(
      "SELECT created_at FROM sorte_credit_ledger WHERE reason = 'oferta-unlock' AND ref = ? LIMIT 1",
      `oferta-unlock:${user.id}:${sorteDayPeriod()}`,
    );
    const unlockedAt = unlock ? new Date(unlock.created_at).getTime() : 0;
    if (!unlock || !Number.isFinite(unlockedAt) || Date.now() - unlockedAt > SORTE_OFFER_TTL_MS) {
      throw new HttpError(400, "A oferta expirou. Gire novamente para liberar uma nova.");
    }
    const changed = run(
      "INSERT OR IGNORE INTO sorte_credit_ledger (id, user_id, delta, reason, ref, created_at) VALUES (?, ?, 0, 'oferta', ?, ?)",
      uuid(),
      user.id,
      offerRef,
      now(),
    );
    if (!changed.changes) {
      throw new HttpError(400, "A oferta de hoje já foi usada.");
    }
    totalCents = sorteSubOfferPrice(credits, offerConfig.percent, creditCents).totalCents;
  } else {
    if (!isSorteCreditPack(credits, packs)) {
      throw new HttpError(400, "Escolha um pacote de créditos válido.");
    }
    totalCents = sorteCreditsTotalCents(credits, creditCents);
  }

  const code = orderCode();
  const id = uuid();
  const t = now();
  const message = [
    `Olá! Quero comprar ${credits} ${credits === 1 ? "crédito" : "créditos"} da aba Sorte.`,
    useOffer ? "Oferta exclusiva de assinante." : "",
    `Pedido: ${code}`,
    `Valor: ${toBRL(totalCents)}`,
    `Nome: ${user.name}`,
    `E-mail: ${user.email}`,
    user.instagram ? `Instagram: @${user.instagram}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const waUrl = whatsappLink(settings.whatsapp_number, message);

  try {
    run(
      `INSERT INTO orders (id, code, user_id, customer_name, customer_email, instagram, subtotal_cents,
        plan_discount_cents, coupon_discount_cents, discount_cents, subscription_discount_percent, plan_id, plan_name,
        coupon_id, coupon_code, total_cents, insurance_cents, status, notes, whatsapp_message, idempotency_key,
        created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, NULL, NULL, NULL, NULL, ?, 0, 'awaiting', ?, ?, NULL, ?, ?)`,
      id,
      code,
      user.id,
      user.name,
      user.email,
      user.instagram ?? "",
      totalCents,
      totalCents,
      `Sorte — ${useOffer ? "oferta de assinante: " : ""}${credits} ${credits === 1 ? "crédito" : "créditos"}`,
      message,
      t,
      t,
    );
    run(
      `INSERT INTO order_items (id, order_id, package_id, category_name, product_name, quantity,
        unit_original_cents, unit_final_cents, line_total_cents)
       VALUES (?, ?, NULL, 'Sorte', ?, ?, ?, ?, ?)`,
      uuid(),
      id,
      `${credits} ${credits === 1 ? "crédito de giro" : "créditos de giro"}${useOffer ? " (oferta de assinante)" : ""}`,
      credits,
      creditCents,
      creditCents,
      totalCents,
    );
    run(
      "INSERT INTO sorte_credits (id, user_id, order_id, credits, total_cents, paid_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)",
      uuid(),
      user.id,
      id,
      credits,
      totalCents,
      t,
    );
  } catch (err) {
    if (offerRef) run("DELETE FROM sorte_credit_ledger WHERE reason = 'oferta' AND ref = ?", offerRef);
    throw err;
  }

  return c.json({
    ok: true,
    orderCode: code,
    credits,
    totalCents,
    total: toBRL(totalCents),
    offer: useOffer,
    whatsappUrl: waUrl,
    whatsappConfigured: !!waUrl,
    message: waUrl
      ? "Pedido registrado. Finalize o pagamento no WhatsApp; os créditos entram após a confirmação."
      : "Pedido registrado. O WhatsApp comercial não está configurado; a equipe entra em contato por e-mail.",
    payload: sortePayload(user.id),
  });
});
