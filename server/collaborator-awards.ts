import { one, q, run, uuid, now, db } from "./db";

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
function awardCode(month: string): string {
  const base = `TOP25${month.replace("-", "")}`;
  if (!one("SELECT id FROM coupons WHERE UPPER(code) = ?", base)) return base;
  for (let i = 0; i < 5; i += 1) {
    const candidate = `${base}${randomCode()}`;
    if (!one("SELECT id FROM coupons WHERE UPPER(code) = ?", candidate)) return candidate;
  }
  return `${base}${randomCode(8)}`;
}

/** Fecha um mês e entrega o cupom ao vencedor, se aquele mês ainda não tiver prêmio. */
function settleMonth(month: string): void {
  if (one("SELECT id FROM collaborator_month_awards WHERE month = ?", month)) return;

  const winner = one<Winner>(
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
  const code = awardCode(month);

  const tx = db.transaction(() => {
    run(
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
    run(
      "INSERT INTO coupon_grants (id, coupon_id, user_id, status, issued_at) VALUES (?, ?, ?, 'available', ?)",
      uuid(),
      couponId,
      winner.user_id,
      t,
    );
    run(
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
  });
  tx();
}

/**
 * Fecha todos os meses já encerrados que ainda estão sem prêmio, do mais recente
 * para o mais antigo. Roda quando um colaborador abre a aba dele. Cada mês tem um
 * vencedor só (chave única do mês), então repetir a chamada não duplica prêmio.
 */
export function settlePendingMonths(): number {
  let closed = 0;
  const pending = q<{ month: string }>(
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
      settleMonth(row.month);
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

function findAward(collaboratorId: string): AwardRow | null {
  return one<AwardRow>(
    `SELECT a.id, a.month, a.collaborator_id, a.coupon_id, a.granted_at, a.collected_at,
            cp.code AS coupon_code, cp.value AS coupon_value, cp.ends_at
       FROM collaborator_month_awards a JOIN coupons cp ON cp.id = a.coupon_id
      WHERE a.collaborator_id = ?
      ORDER BY a.month DESC LIMIT 1`,
    collaboratorId,
  );
}

/** Prêmio mais recente do colaborador (fecha os meses pendentes antes de responder). */
export function currentAward(collaboratorId: string): AwardRow | null {
  settlePendingMonths();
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
export function collectAward(collaboratorId: string): AwardRow | null {
  const row = findAward(collaboratorId);
  if (!row) return null;
  if (!row.collected_at) {
    const t = now();
    run("UPDATE collaborator_month_awards SET collected_at = ? WHERE id = ?", t, row.id);
    row.collected_at = t;
  }
  return row;
}
