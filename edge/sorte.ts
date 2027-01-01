// Aba Sorte na borda (D1): compra de créditos, giros da roleta e histórico.
// A compra gera um pedido normal; os créditos entram quando o atendimento
// confirma o pagamento (status pago/processando/concluído).

import { Hono } from "hono";
import { now, uuid, type Db } from "./db";
import { createNotificationWithDb } from "./notifications";
import { HttpError, requireUserWithDb } from "./auth";
import { activeSubscriptionWithDb, getSettingsWithDb, toBRL, whatsappLink } from "./core";
import { orderCode } from "./commerce";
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
} from "../server/sorte-core";
import { buildSorteProfit, type SorteProfit } from "../server/sorte-profit-core";

/** Lucro individual da aba Sorte (borda / D1). */
export async function sorteProfitWithDb(db: Db): Promise<SorteProfit> {
  const slices = await listSorteSlicesWithDb(db);
  const catalogRows = await db.all<any>(
    `SELECT c.slug, c.name, pkg.quantity, pkg.cost_cents
       FROM catalog_packages pkg
       JOIN catalog_products p ON p.id = pkg.product_id
       JOIN catalog_categories c ON c.id = p.category_id
      WHERE pkg.active = 1 AND p.active = 1 AND c.active = 1 AND pkg.cost_cents IS NOT NULL`,
  );
  const spinRows = await db.all<any>(
    "SELECT prize_key, prize_kind, prize_label, COUNT(*) AS c FROM sorte_spins GROUP BY prize_key, prize_kind, prize_label",
  );
  const today = now().slice(0, 10);
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const totalsRow = await db.first<any>(
    `SELECT COUNT(*) AS total, COUNT(DISTINCT user_id) AS players,
            COALESCE(SUM(CASE WHEN prize_kind IN ('seguidores','curtidas','visualizacoes','secreto') THEN 1 ELSE 0 END), 0) AS winning,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS today,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS week
       FROM sorte_spins`,
    today,
    since,
  );
  const prizesRow = await db.first<any>(
    `SELECT COALESCE(SUM(CASE WHEN fulfillment_status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
            COALESCE(SUM(CASE WHEN fulfillment_status = 'delivered' THEN 1 ELSE 0 END), 0) AS delivered,
            COALESCE(SUM(CASE WHEN fulfillment_status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled
       FROM sorte_spins WHERE prize_kind IN ('seguidores','curtidas','visualizacoes','secreto')`,
  );
  const purch = await db.first<any>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(credits), 0) AS credits, COALESCE(SUM(total_cents), 0) AS total_cents,
            COALESCE(SUM(CASE WHEN paid_at IS NOT NULL THEN credits ELSE 0 END), 0) AS paid_credits,
            COALESCE(SUM(CASE WHEN paid_at IS NOT NULL THEN total_cents ELSE 0 END), 0) AS paid_cents
       FROM sorte_credits`,
  );
  const wallet = await db.first<any>("SELECT COALESCE(SUM(delta), 0) AS balance FROM sorte_credit_ledger");
  const { creditCents, packs } = sorteCreditConfig(await getSettingsWithDb(db));
  return buildSorteProfit({
    slices,
    creditCents,
    packs,
    catalog: catalogRows.map((row) => ({ slug: String(row.slug ?? ""), name: String(row.name ?? ""), quantity: Number(row.quantity), costCents: Number(row.cost_cents) })),
    spinGroups: spinRows.map((row) => ({ prizeKey: String(row.prize_key), kind: String(row.prize_kind), label: String(row.prize_label ?? ""), count: Number(row.c) })),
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
 * Credita os giros grátis do plano no mês corrente (uma vez por assinatura e mês).
 * Devolve quantos créditos foram creditados agora.
 */
export async function grantPlanMonthlyCreditsWithDb(db: Db, userId: string): Promise<number> {
  const sub = await activeSubscriptionWithDb(db, userId);
  if (!sub) return 0;
  const plan = await db.first<{ sorte_credits_month: number | null }>(
    "SELECT sorte_credits_month FROM subscription_plans WHERE id = ?",
    sub.plan_id,
  );
  const credits = Math.max(0, Math.floor(Number(plan?.sorte_credits_month ?? 0)));
  if (!credits) return 0;
  const ref = `plano:${sub.id}:${sortePlanPeriod()}`;
  const existing = await db.first<{ id: string }>(
    "SELECT id FROM sorte_credit_ledger WHERE reason = 'plano' AND ref = ? LIMIT 1",
    ref,
  );
  if (existing) return 0;
  const changed = await db.run(
    "INSERT OR IGNORE INTO sorte_credit_ledger (id, user_id, delta, reason, ref, created_at) VALUES (?, ?, ?, 'plano', ?, ?)",
    uuid(),
    userId,
    credits,
    ref,
    now(),
  );
  return changed.changes ? credits : 0;
}

/** Giros grátis do plano ativo do jogador (null quando não tem plano com giros). */
async function planCreditsOfWithDb(db: Db, userId: string): Promise<{ perMonth: number; planName: string } | null> {
  const sub = await activeSubscriptionWithDb(db, userId);
  if (!sub) return null;
  const plan = await db.first<{ name: string; sorte_credits_month: number | null }>(
    "SELECT name, sorte_credits_month FROM subscription_plans WHERE id = ?",
    sub.plan_id,
  );
  const perMonth = Math.max(0, Math.floor(Number(plan?.sorte_credits_month ?? 0)));
  if (!plan || !perMonth) return null;
  return { perMonth, planName: plan.name };
}

/**
 * Credita o giro grátis do dia (1 crédito). Cada jogador recebe uma vez por dia
 * no fuso de São Paulo (chave diario:<id>:<AAAA-MM-DD>). Devolve 1 quando
 * creditou agora e 0 quando já recebeu hoje.
 */
export async function grantDailyCreditWithDb(db: Db, userId: string, date: Date = new Date()): Promise<number> {
  const profile = await db.first<{ nickname: string | null; bio: string | null }>(
    "SELECT nickname, bio FROM profiles WHERE id = ?",
    userId,
  );
  const complete = !!(profile?.nickname && profile?.bio);
  const amount = complete ? 2 : 1;
  const ref = `diario:${userId}:${sorteDayPeriod(date)}`;
  const existing = await db.first<{ id: string }>(
    "SELECT id FROM sorte_credit_ledger WHERE reason = 'diario' AND ref = ? LIMIT 1",
    ref,
  );
  if (existing) return 0;
  const changed = await db.run(
    "INSERT OR IGNORE INTO sorte_credit_ledger (id, user_id, delta, reason, ref, created_at) VALUES (?, ?, ?, 'diario', ?, ?)",
    uuid(),
    userId,
    amount,
    ref,
    now(),
  );
  if (changed.changes) {
    try {
      await createNotificationWithDb(db, {
        userId,
        type: "sorte",
        title: "Giro grátis disponível",
        body:
          amount > 1
            ? `Seu perfil completo rendeu ${amount} giros grátis hoje. Aproveite na aba Sorte.`
            : "Seu giro grátis do dia já está na sua conta. Aproveite na aba Sorte.",
        link: "/sorte",
      });
    } catch {
      /* ignore */
    }
  }
  return changed.changes ? amount : 0;
}

/** Situação do giro grátis diário do jogador. */
async function dailyCreditOfWithDb(db: Db, userId: string): Promise<{ amount: number; claimedToday: boolean }> {
  const profile = await db.first<{ nickname: string | null; bio: string | null }>(
    "SELECT nickname, bio FROM profiles WHERE id = ?",
    userId,
  );
  const complete = !!(profile?.nickname && profile?.bio);
  const amount = complete ? 2 : 1;
  const ref = `diario:${userId}:${sorteDayPeriod()}`;
  const row = await db.first<{ id: string }>(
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

export async function unlockSubscriberOfferWithDb(db: Db, userId: string, date: Date = new Date()): Promise<void> {
  const day = sorteDayPeriod(date);
  const ref = `oferta-unlock:${userId}:${day}`;
  const existing = await db.first<{ id: string }>(
    "SELECT id FROM sorte_credit_ledger WHERE reason = 'oferta-unlock' AND ref = ? LIMIT 1",
    ref,
  );
  const t = now();
  if (existing) {
    await db.run("UPDATE sorte_credit_ledger SET created_at = ? WHERE id = ?", t, existing.id);
  } else {
    await db.run(
      "INSERT OR IGNORE INTO sorte_credit_ledger (id, user_id, delta, reason, ref, created_at) VALUES (?, ?, 0, 'oferta-unlock', ?, ?)",
      uuid(),
      userId,
      ref,
      t,
    );
  }
}

async function subscriberOfferOfWithDb(db: Db, userId: string): Promise<SorteSubOffer | null> {
  if (!(await activeSubscriptionWithDb(db, userId))) return null;
  const settings = await getSettingsWithDb(db);
  const { enabled, percent, credits } = sorteSubOfferConfig(settings);
  if (!enabled) return null;
  const day = sorteDayPeriod();
  const unlockRef = `oferta-unlock:${userId}:${day}`;
  const unlock = await db.first<{ id: string; created_at: string }>(
    "SELECT id, created_at FROM sorte_credit_ledger WHERE reason = 'oferta-unlock' AND ref = ? LIMIT 1",
    unlockRef,
  );
  if (!unlock) return null;
  const unlockedAt = new Date(unlock.created_at).getTime();
  if (!Number.isFinite(unlockedAt) || Date.now() - unlockedAt > SORTE_OFFER_TTL_MS) return null;
  const ref = `oferta:${userId}:${day}`;
  const used = await db.first<{ id: string }>(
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
export async function listSorteSlicesWithDb(db: Db): Promise<SorteSlice[]> {
  const rows = await db.all<any>("SELECT * FROM sorte_prizes ORDER BY position, created_at");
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
async function totalSpinsWithDb(db: Db, userId: string): Promise<number> {
  const row = await db.first<{ c: number }>(
    "SELECT COUNT(*) AS c FROM sorte_spins WHERE user_id = ? AND prize_key NOT LIKE 'goal-%'",
    userId,
  );
  return Math.max(0, Number(row?.c ?? 0));
}

/**
 * Libera as metas de giros ainda não creditadas. Cada meta vira um prêmio
 * pendente de entrega no histórico e só é creditada uma vez por jogador.
 */
export async function grantSorteGoalsWithDb(db: Db, userId: string): Promise<SorteGoal[]> {
  const total = await totalSpinsWithDb(db, userId);
  const claimedRows = await db.all<{ spins_goal: number }>(
    "SELECT spins_goal FROM sorte_goal_rewards WHERE user_id = ?",
    userId,
  );
  const claimed = new Set(claimedRows.map((row) => Number(row.spins_goal)));
  const granted: SorteGoal[] = [];
  for (const goal of SORTE_GOALS) {
    if (total < goal.spins || claimed.has(goal.spins)) continue;
    const spinId = uuid();
    const t = now();
    const changed = await db.run(
      "INSERT OR IGNORE INTO sorte_goal_rewards (user_id, spins_goal, spin_id, created_at) VALUES (?, ?, ?, ?)",
      userId,
      goal.spins,
      spinId,
      t,
    );
    if (!changed.changes) continue;
    await db.run(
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
    try {
      await createNotificationWithDb(db, {
        userId,
        type: "sorte",
        title: "Meta alcançada!",
        body: `${sorteGoalLabel(goal)} liberados como prêmio da meta de ${goal.spins} giros.`,
        link: "/sorte",
      });
    } catch {
      /* ignore */
    }
  }
  return granted;
}

/** Metas com o progresso do jogador para exibir na aba Sorte. */
async function sorteGoalsWithDb(db: Db, userId: string, totalSpins: number) {
  const claimedRows = await db.all<{ spins_goal: number }>(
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

async function balanceWithDb(db: Db, userId: string): Promise<number> {
  const row = await db.first<{ balance: number }>(
    "SELECT COALESCE(SUM(delta), 0) AS balance FROM sorte_credit_ledger WHERE user_id = ?",
    userId,
  );
  return Math.max(0, Number(row?.balance ?? 0));
}

async function addLedgerWithDb(db: Db, userId: string, delta: number, reason: string, ref: string) {
  await db.run(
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
export async function grantSorteCreditsForOrderWithDb(db: Db, order: { id: string; user_id?: string | null }) {
  if (!order?.id || !order.user_id) return;
  const purchase = await db.first<{ id: string; user_id: string; credits: number }>(
    "SELECT id, user_id, credits FROM sorte_credits WHERE order_id = ? AND paid_at IS NULL",
    order.id,
  );
  if (!purchase) return;
  const changed = await db.run(
    "UPDATE sorte_credits SET paid_at = ? WHERE id = ? AND paid_at IS NULL",
    now(),
    purchase.id,
  );
  if (!changed.changes) return;
  await addLedgerWithDb(db, purchase.user_id, Number(purchase.credits), "compra", purchase.id);

  // Bônus de indicação: 1 giro grátis para o padrinho, uma vez por indicado.
  try {
    const referred = await db.first<{ referred_by: string | null }>(
      "SELECT referred_by FROM profiles WHERE id = ?",
      purchase.user_id,
    );
    const referrerId = referred?.referred_by;
    if (referrerId) {
      const bonusRef = `indicacao:${referrerId}:${purchase.user_id}`;
      const existing = await db.first<{ id: string }>(
        "SELECT id FROM sorte_credit_ledger WHERE reason = 'indicacao' AND ref = ? LIMIT 1",
        bonusRef,
      );
      if (!existing) {
        await addLedgerWithDb(db, referrerId, 1, "indicacao", bonusRef);
        await createNotificationWithDb(db, {
          userId: referrerId,
          type: "sorte",
          title: "Bônus de indicação",
          body: "Um amigo que você indicou comprou créditos. Você ganhou 1 giro grátis.",
          link: "/sorte",
        }).catch(() => {});
      }
    }
  } catch {
    /* ignore */
  }
}

/** Revoga os créditos Sorte de um pedido estornado/cancelado. Idempotente. */
export async function revokeSorteCreditsForOrderWithDb(db: Db, order: { id: string; user_id?: string | null }) {
  if (!order?.id) return;
  const purchase = await db.first<{ id: string; user_id: string; credits: number }>(
    "SELECT id, user_id, credits FROM sorte_credits WHERE order_id = ? AND paid_at IS NOT NULL",
    order.id,
  );
  if (!purchase) return;
  const changed = await db.run(
    "UPDATE sorte_credits SET paid_at = NULL WHERE id = ? AND paid_at IS NOT NULL",
    purchase.id,
  );
  if (!changed.changes) return;
  await addLedgerWithDb(db, purchase.user_id, -Number(purchase.credits), "estorno", purchase.id);
}

export async function sortePayloadWithDb(db: Db, userId: string) {
  const historyRows = await db.all<any>(
    "SELECT * FROM sorte_spins WHERE user_id = ? ORDER BY created_at DESC LIMIT 30",
    userId,
  );
  const purchaseRows = await db.all<any>(
    `SELECT s.id, s.credits, s.total_cents, s.paid_at, s.created_at, o.code AS order_code, o.status AS order_status
       FROM sorte_credits s JOIN orders o ON o.id = s.order_id
      WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 20`,
    userId,
  );
  const settings = await getSettingsWithDb(db);
  const { creditCents, packs } = sorteCreditConfig(settings);
  const slices = await listSorteSlicesWithDb(db);
  const countOf = (kind: SortePrizeKind) => slices.filter((slice) => slice.kind === kind).length;
  const totalSpins = await totalSpinsWithDb(db, userId);

  return {
    balance: await balanceWithDb(db, userId),
    subscriber: !!(await activeSubscriptionWithDb(db, userId)),
    totalSpins,
    goals: await sorteGoalsWithDb(db, userId, totalSpins),
    dailyCredit: await dailyCreditOfWithDb(db, userId),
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
    planCredits: await planCreditsOfWithDb(db, userId),
    history: historyRows.map((row) => ({
      id: row.id,
      prizeKey: row.prize_key,
      kind: row.prize_kind,
      label: row.prize_label,
      sector: Number(row.sector),
      createdAt: row.created_at,
    })),
    purchases: purchaseRows.map((row) => ({
      id: row.id,
      credits: Number(row.credits),
      totalCents: Number(row.total_cents),
      total: toBRL(Number(row.total_cents)),
      paid: !!row.paid_at,
      orderCode: row.order_code,
      orderStatus: row.order_status,
      createdAt: row.created_at,
    })),
  };
}

export const sorte = new Hono();

sorte.get("/me", async (c) => {
  const db = (c as any).db as Db | undefined;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  await grantPlanMonthlyCreditsWithDb(db, user.id);
  await grantDailyCreditWithDb(db, user.id);
  await grantSorteGoalsWithDb(db, user.id);
  return c.json(await sortePayloadWithDb(db, user.id));
});

sorte.post("/spin", async (c) => {
  const db = (c as any).db as Db | undefined;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  await grantPlanMonthlyCreditsWithDb(db, user.id);
  await grantDailyCreditWithDb(db, user.id);
  if ((await balanceWithDb(db, user.id)) < 1) {
    throw new HttpError(402, "Você não tem créditos. Compre créditos para girar.");
  }

  const slices = await listSorteSlicesWithDb(db);
  const prize: SorteSlice = pickSorteFromSlices(slices);
  const spinId = uuid();
  const sectorIndex = slices.findIndex((slice) => slice.id === prize.id);
  const sector = sectorIndex < 0 ? 0 : sectorIndex;

  // Prêmio secreto: mostra a definição cadastrada pelo atendimento.
  let prizeLabel = prize.label;
  let secretDescription: string | null = null;
  const secretSlot = sorteSecretSlot(prize.id);
  if (secretSlot) {
    const definition = await db.first<{ label: string; description: string | null }>(
      "SELECT label, description FROM sorte_secret_prizes WHERE slot = ?",
      secretSlot,
    );
    if (definition?.label) prizeLabel = definition.label;
    secretDescription = definition?.description ?? null;
  }

  await db.run(
    "INSERT INTO sorte_spins (id, user_id, prize_key, prize_kind, prize_label, sector, credits_spent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    spinId,
    user.id,
    prize.id,
    prize.kind,
    prizeLabel,
    sector,
    1,
    now(),
  );
  await addLedgerWithDb(db, user.id, -1, "giro", spinId);

  // "Jogue de novo" devolve o crédito: o giro não custa nada.
  const replay = prize.kind === "jogar-de-novo";
  if (replay) await addLedgerWithDb(db, user.id, 1, "giro-gratis", spinId);

  const unlockedGoals = (await grantSorteGoalsWithDb(db, user.id)).map((goal) => ({
    spins: goal.spins,
    amount: goal.amount,
    label: sorteGoalLabel(goal),
  }));
  let offer = null;
  if (prize.kind === "perdeu") {
    await unlockSubscriberOfferWithDb(db, user.id);
    offer = await subscriberOfferOfWithDb(db, user.id);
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
    balance: await balanceWithDb(db, user.id),
    unlockedGoals,
    offer,
    payload: await sortePayloadWithDb(db, user.id),
  });
});

sorte.post("/credits", async (c) => {
  const db = (c as any).db as Db | undefined;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const credits = Number(body?.credits ?? 0);
  const useOffer = body?.offer === true;
  const buyingSettings = await getSettingsWithDb(db);
  const { creditCents, packs } = sorteCreditConfig(buyingSettings);
  let totalCents: number;
  let offerRef: string | null = null;
  if (useOffer) {
    if (!(await activeSubscriptionWithDb(db, user.id))) {
      throw new HttpError(403, "Esta oferta é exclusiva para assinantes.");
    }
    const offerConfig = sorteSubOfferConfig(buyingSettings);
    if (!offerConfig.enabled) {
      throw new HttpError(400, "A oferta para assinantes está desativada.");
    }
    if (credits !== offerConfig.credits) {
      throw new HttpError(400, "Pacote de oferta inválido.");
    }
    offerRef = `oferta:${user.id}:${sorteDayPeriod()}`;
    const unlock = await db.first<{ created_at: string }>(
      "SELECT created_at FROM sorte_credit_ledger WHERE reason = 'oferta-unlock' AND ref = ? LIMIT 1",
      `oferta-unlock:${user.id}:${sorteDayPeriod()}`,
    );
    const unlockedAt = unlock ? new Date(unlock.created_at).getTime() : 0;
    if (!unlock || !Number.isFinite(unlockedAt) || Date.now() - unlockedAt > SORTE_OFFER_TTL_MS) {
      throw new HttpError(400, "A oferta expirou. Gire novamente para liberar uma nova.");
    }
    const changed = await db.run(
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
  const waUrl = whatsappLink(buyingSettings.whatsapp_number, message);

  try {
    await db.run(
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
    await db.run(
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
    await db.run(
      "INSERT INTO sorte_credits (id, user_id, order_id, credits, total_cents, paid_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)",
      uuid(),
      user.id,
      id,
      credits,
      totalCents,
      t,
    );
  } catch (err) {
    if (offerRef) {
      await db.run("DELETE FROM sorte_credit_ledger WHERE reason = 'oferta' AND ref = ?", offerRef).catch(() => null);
    }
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
    payload: await sortePayloadWithDb(db, user.id),
  });
});
