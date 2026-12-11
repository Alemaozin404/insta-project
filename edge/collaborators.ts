// Etapa 4: aba do colaborador e prêmio mensal na borda.
//
// Porte de `server/collaborator-awards.ts` e de `server/routes-public.ts`
// (rotas `/collaborator/*`) para D1.
//
// A D1 não tem transações. O fechamento do mês grava o cupom, a concessão e o
// registro do prêmio em sequência; se o registro do mês falhar (outro pedido
// fechou o mesmo mês), o cupom é apagado. A chave única do mês garante um
// vencedor só.

import { Hono } from "hono";
import { now, uuid, type Db } from "./db";
import { HttpError, audit, requireUser } from "./auth";
import { toBRL } from "./core";

let D: Db;
export function setCollaboratorsDb(db: Db) {
  D = db;
}

export const collaborators = new Hono();

const COLLAB_CONFIRMED_STATUSES = ["paid", "processing", "completed"];
const COLLAB_PENDING_STATUSES = ["awaiting", "reviewing", "awaiting_payment"];

/* ---------------------------------- prêmio ---------------------------------
   Todo mês o colaborador que mais vende ganha um cupom exclusivo de 25%, de uso
   único, preso à conta dele (coupon_grants). Ao abrir a aba, o colaborador fecha
   todos os meses encerrados que ainda estão sem prêmio. Idempotente pela chave
   única do mês, então cada mês tem um vencedor só.
--------------------------------------------------------------------------- */

const AWARD_PERCENT = 25;

const MONTHS_PT = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

function saoPauloYearMonth(date = new Date()): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")?.value ?? "1970");
  const month = Number(parts.find((p) => p.type === "month")?.value ?? "1");
  return { year, month };
}

/** Mês atual no fuso de São Paulo. Ex.: 2026-12. Meses abaixo dele já fecharam. */
function currentMonthKey(): string {
  const { year, month } = saoPauloYearMonth();
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function monthLabel(key: string): string {
  const [year, month] = key.split("-");
  const name = MONTHS_PT[Number(month) - 1];
  return name ? `${name} de ${year}` : key;
}

/** O cupom vale até o fim do último dia do mês seguinte ao fechamento. */
function awardEndsAt(): string {
  const { year, month } = saoPauloYearMonth();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
  return `${lastDay}T23:59:59.000Z`;
}

function randomCode(size = 4): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return Array.from(bytes)
    .map((b) => alphabet[b % alphabet.length])
    .join("");
}

type Winner = {
  collaborator_id: string;
  user_id: string | null;
  sales: number;
  orders: number;
};

/** Código legível do mês; só ganha um sufixo aleatório se já existir. */
async function awardCode(month: string): Promise<string> {
  const base = `TOP25${month.replace("-", "")}`;
  if (!(await D.first("SELECT id FROM coupons WHERE UPPER(code) = ?", base))) return base;
  for (let i = 0; i < 5; i += 1) {
    const candidate = `${base}${randomCode()}`;
    if (!(await D.first("SELECT id FROM coupons WHERE UPPER(code) = ?", candidate))) return candidate;
  }
  return `${base}${randomCode(8)}`;
}

/** Fecha um mês e entrega o cupom ao vencedor, se aquele mês ainda não tiver prêmio. */
async function settleMonth(month: string): Promise<void> {
  if (await D.first("SELECT id FROM collaborator_month_awards WHERE month = ?", month)) return;

  const winner = await D.first<Winner>(
    `SELECT cc.collaborator_id, c.user_id,
            COALESCE(SUM(cc.order_total_cents), 0) AS sales,
            COUNT(*) AS orders
       FROM collaborator_commissions cc
       JOIN orders o ON o.id = cc.order_id
       JOIN collaborators c ON c.id = cc.collaborator_id
      WHERE o.status IN ('paid','processing','completed')
        AND strftime('%Y-%m', substr(o.created_at, 1, 19), '-3 hours') = ?
      GROUP BY cc.collaborator_id
      ORDER BY sales DESC, orders DESC, c.created_at ASC
      LIMIT 1`,
    month,
  );

  if (!winner || winner.sales <= 0) return;
  // Sem conta vinculada o vencedor não conseguiria usar o cupom: não gera prêmio.
  if (!winner.user_id) return;

  const t = now();
  const couponId = uuid();
  const awardId = uuid();
  const code = await awardCode(month);

  await D.run(
    `INSERT INTO coupons (id, code, type, value, starts_at, ends_at, max_uses, max_uses_per_user, min_purchase_cents,
      category_id, required_plan_id, eligible, requires_approval, first_purchase_only, status, description, campaign_name,
      benefit_type, special_benefit, distribution, eligibility_json, created_at, updated_at)
     VALUES (?, ?, 'percent', ?, NULL, ?, 1, 1, 0, NULL, NULL, 'all', 0, 0, 'active', ?, 'Colaborador do mês',
      'percent', NULL, 'individual', '{}', ?, ?)`,
    couponId,
    code,
    AWARD_PERCENT,
    awardEndsAt(),
    `Prêmio de ${AWARD_PERCENT}% para o colaborador que mais vendeu em ${monthLabel(month)}`,
    t,
    t,
  );
  await D.run(
    "INSERT OR IGNORE INTO coupon_grants (id, coupon_id, user_id, status, issued_at) VALUES (?, ?, ?, 'available', ?)",
    uuid(),
    couponId,
    winner.user_id,
    t,
  );

  try {
    await D.run(
      `INSERT INTO collaborator_month_awards (id, month, collaborator_id, coupon_id, sales_cents, orders, granted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      awardId,
      month,
      winner.collaborator_id,
      couponId,
      winner.sales,
      winner.orders,
      t,
    );
  } catch (err) {
    // Outra chamada fechou o mês primeiro: desfaz o cupom e a concessão.
    await D.run("DELETE FROM coupon_grants WHERE coupon_id = ?", couponId);
    await D.run("DELETE FROM coupons WHERE id = ?", couponId);
    throw err;
  }
}

/**
 * Fecha todos os meses já encerrados que ainda estão sem prêmio, do mais recente
 * para o mais antigo. Roda quando um colaborador abre a aba dele. Cada mês tem um
 * vencedor só (chave única do mês), então repetir a chamada não duplica prêmio.
 */
export async function settlePendingMonths(): Promise<number> {
  let closed = 0;
  const pending = await D.all<{ month: string }>(
    `SELECT month FROM (
       SELECT DISTINCT strftime('%Y-%m', substr(o.created_at, 1, 19), '-3 hours') AS month
         FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id
        WHERE o.status IN ('paid','processing','completed')
     )
      WHERE month IS NOT NULL AND month < ?
        AND month NOT IN (SELECT month FROM collaborator_month_awards)
      ORDER BY month DESC LIMIT 12`,
    currentMonthKey(),
  );
  for (const row of pending) {
    try {
      await settleMonth(row.month);
      closed += 1;
    } catch (err) {
      console.error(`Falha ao fechar o prêmio de ${row.month}:`, err);
    }
  }
  return closed;
}

export type AwardRow = {
  id: string;
  month: string;
  collaborator_id: string;
  coupon_id: string;
  coupon_code: string;
  coupon_value: number;
  ends_at: string | null;
  granted_at: string;
  collected_at: string | null;
};

async function findAward(collaboratorId: string): Promise<AwardRow | null> {
  return D.first<AwardRow>(
    `SELECT a.id, a.month, a.collaborator_id, a.coupon_id, a.granted_at, a.collected_at,
            cp.code AS coupon_code, cp.value AS coupon_value, cp.ends_at
       FROM collaborator_month_awards a JOIN coupons cp ON cp.id = a.coupon_id
      WHERE a.collaborator_id = ?
      ORDER BY a.month DESC LIMIT 1`,
    collaboratorId,
  );
}

/** Prêmio mais recente do colaborador (fecha os meses pendentes antes de responder). */
async function currentAward(collaboratorId: string): Promise<AwardRow | null> {
  await settlePendingMonths();
  return findAward(collaboratorId);
}

export function awardPayload(row: AwardRow | null) {
  if (!row) return null;
  return {
    month: row.month,
    monthLabel: monthLabel(row.month),
    couponCode: row.coupon_code,
    discountLabel: `${row.coupon_value}%`,
    endsAt: row.ends_at,
    collectedAt: row.collected_at,
  };
}

/** Marca o prêmio como coletado (o cupom já fica liberado na conta). */
export async function collectAward(collaboratorId: string): Promise<AwardRow | null> {
  const row = await findAward(collaboratorId);
  if (!row) return null;
  if (!row.collected_at) {
    const t = now();
    await D.run("UPDATE collaborator_month_awards SET collected_at = ? WHERE id = ?", t, row.id);
    row.collected_at = t;
  }
  return row;
}

/* --------------------------------- rotas ---------------------------------- */

collaborators.get("/me", async (c) => {
  const user = await requireUser(c);
  const row = await D.first<any>(
    `SELECT col.id, col.name, col.status, col.commission_percent,
            cp.code AS coupon_code, cp.type AS coupon_type, cp.value AS coupon_value,
            cp.status AS coupon_status, cp.description AS coupon_description, cp.ends_at
       FROM collaborators col JOIN coupons cp ON cp.id = col.coupon_id
      WHERE col.user_id = ?`,
    user.id,
  );
  if (!row) return c.json({ collaborator: null });

  const totals = async (statuses: string[]) => {
    const placeholders = statuses.map(() => "?").join(",");
    return (
      (await D.first<{ cents: number; orders: number }>(
        `SELECT COALESCE(SUM(cc.commission_cents), 0) AS cents, COUNT(*) AS orders
           FROM collaborator_commissions cc JOIN orders o ON o.id = cc.order_id
          WHERE cc.collaborator_id = ? AND o.status IN (${placeholders})`,
        row.id,
        ...statuses,
      )) ?? { cents: 0, orders: 0 }
    );
  };
  const [confirmed, pending, messages, award] = await Promise.all([
    totals(COLLAB_CONFIRMED_STATUSES),
    totals(COLLAB_PENDING_STATUSES),
    D.all<any>(
      "SELECT id, title, body, created_at, read_at FROM collaborator_messages WHERE collaborator_id = ? ORDER BY created_at DESC LIMIT 100",
      row.id,
    ),
    currentAward(row.id),
  ]);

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
      faturamentoCents: confirmed.cents,
      faturamentoOrders: confirmed.orders,
      pendingCents: pending.cents,
      pendingOrders: pending.orders,
      unreadMessages: messages.filter((m) => !m.read_at).length,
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

collaborators.post("/messages/:id/read", async (c) => {
  const user = await requireUser(c);
  const collaborator = await D.first<{ id: string }>(
    "SELECT id FROM collaborators WHERE user_id = ?",
    user.id,
  );
  if (!collaborator) throw new HttpError(404, "Colaborador não encontrado.");
  const message = await D.first<{ id: string; read_at: string | null }>(
    "SELECT id, read_at FROM collaborator_messages WHERE id = ? AND collaborator_id = ?",
    c.req.param("id"),
    collaborator.id,
  );
  if (!message) throw new HttpError(404, "Mensagem não encontrada.");
  if (!message.read_at) {
    await D.run("UPDATE collaborator_messages SET read_at = ? WHERE id = ?", now(), message.id);
  }
  return c.json({ ok: true });
});

collaborators.post("/award/collect", async (c) => {
  const user = await requireUser(c);
  const collaborator = await D.first<{ id: string }>(
    "SELECT id FROM collaborators WHERE user_id = ?",
    user.id,
  );
  if (!collaborator) throw new HttpError(404, "Colaborador não encontrado.");
  const award = await collectAward(collaborator.id);
  if (!award) throw new HttpError(404, "Nenhum cupom de vencedor para coletar.");
  await audit(user, "collaborator.award.collect", "collaborator", collaborator.id, {
    month: award.month,
    couponId: award.coupon_id,
  });
  return c.json({ ok: true, couponCode: award.coupon_code });
});
