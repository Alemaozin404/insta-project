// Sistema de eventos na borda (D1): tickets por compra confirmada e escolha do
// card (Instagram/TikTok). Ainda não há sorteio nem definição de ganhador.

import { Hono } from "hono";
import { now, uuid, type Db } from "./db";
import { HttpError, requireUserWithDb } from "./auth";
import { toBRL } from "./core";
import {
  eventInfo,
  isEventConfirmedStatus,
  nextEventKey,
  ticketsForOrder,
  upcomingEventKeys,
  type EventChannel,
} from "../server/events-core";

type EventOrder = { id: string; user_id?: string | null; total_cents?: number | null };

/** Cria os tickets de uma compra confirmada. Idempotente por order_id. */
export async function grantEventTicketsForOrderWithDb(db: Db, order: EventOrder) {
  if (!order?.id || !order?.user_id) return;
  const totalCents = Math.max(0, Math.floor(Number(order.total_cents) || 0));
  const tickets = ticketsForOrder(totalCents);
  await db.run(
    `INSERT OR IGNORE INTO event_ticket_grants
       (id, user_id, order_id, tickets, total_cents, channel, event_key, created_at, chosen_at)
     VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, NULL)`,
    uuid(),
    order.user_id,
    order.id,
    tickets,
    totalCents,
    now(),
  );
}

/** Revoga os tickets de um pedido (estorno/cancelamento). Idempotente. */
export async function revokeEventTicketsForOrderWithDb(db: Db, orderId: string) {
  if (!orderId) return;
  await db.run("DELETE FROM event_ticket_grants WHERE order_id = ?", orderId);
}

export async function eventsPayloadWithDb(db: Db, userId: string) {
  const upcomingKeys = upcomingEventKeys(new Date(), 2);
  const infos = upcomingKeys.map((key) => eventInfo(key));
  const placeholders = upcomingKeys.map(() => "?").join(", ");

  const poolRows = await db.all<any>(
    `SELECT g.event_key, g.channel, COALESCE(SUM(g.tickets), 0) AS tickets,
            COUNT(DISTINCT g.user_id) AS participants
       FROM event_ticket_grants g
       JOIN orders o ON o.id = g.order_id
       JOIN profiles p ON p.id = g.user_id
      WHERE g.event_key IN (${placeholders}) AND g.channel IS NOT NULL
        AND o.status IN ('paid','processing','completed') AND p.status = 'active'
      GROUP BY g.event_key, g.channel`,
    ...upcomingKeys,
  );
  const mineRows = await db.all<any>(
    `SELECT g.event_key, g.channel, COALESCE(SUM(g.tickets), 0) AS tickets
       FROM event_ticket_grants g
       JOIN orders o ON o.id = g.order_id
      WHERE g.user_id = ? AND g.event_key IN (${placeholders}) AND g.channel IS NOT NULL
        AND o.status IN ('paid','processing','completed')
      GROUP BY g.event_key, g.channel`,
    userId,
    ...upcomingKeys,
  );

  const poolFor = (key: string, channel: EventChannel) => {
    const row = poolRows.find((item) => item.event_key === key && item.channel === channel);
    return { tickets: Number(row?.tickets ?? 0), participants: Number(row?.participants ?? 0) };
  };
  const mineFor = (key: string, channel: EventChannel) => {
    const row = mineRows.find((item) => item.event_key === key && item.channel === channel);
    return Number(row?.tickets ?? 0);
  };

  const upcoming = infos.map((info) => ({
    key: info.key,
    label: info.label,
    date: info.date,
    endsAt: info.endsAt,
    prize: info.prize,
    pools: {
      instagram: poolFor(info.key, "instagram"),
      tiktok: poolFor(info.key, "tiktok"),
    },
    myTickets: {
      instagram: mineFor(info.key, "instagram"),
      tiktok: mineFor(info.key, "tiktok"),
    },
  }));

  const pendingRows = await db.all<any>(
    `SELECT g.id, g.tickets, g.total_cents, g.created_at, o.code AS order_code
       FROM event_ticket_grants g
       JOIN orders o ON o.id = g.order_id
      WHERE g.user_id = ? AND g.channel IS NULL
        AND o.status IN ('paid','processing','completed')
      ORDER BY g.created_at ASC`,
    userId,
  );
  const historyRows = await db.all<any>(
    `SELECT g.*, o.code AS order_code
       FROM event_ticket_grants g
       JOIN orders o ON o.id = g.order_id
      WHERE g.user_id = ? AND o.status IN ('paid','processing','completed')
      ORDER BY g.created_at DESC LIMIT 50`,
    userId,
  );

  return {
    now: now(),
    nextEvent: upcoming[0],
    upcoming,
    pending: pendingRows.map((row) => ({
      id: row.id,
      orderCode: row.order_code,
      tickets: Number(row.tickets ?? 0),
      totalCents: Number(row.total_cents ?? 0),
      total: toBRL(Number(row.total_cents ?? 0)),
      createdAt: row.created_at,
    })),
    pendingTickets: pendingRows.reduce((sum, row) => sum + Number(row.tickets ?? 0), 0),
    history: historyRows.map((row) => ({
      id: row.id,
      orderCode: row.order_code,
      tickets: Number(row.tickets ?? 0),
      channel: row.channel === "instagram" || row.channel === "tiktok" ? row.channel : null,
      eventKey: row.event_key ?? null,
      eventLabel: row.event_key ? eventInfo(row.event_key).label : null,
      createdAt: row.created_at,
      chosenAt: row.chosen_at ?? null,
    })),
  };
}

export const eventos = new Hono();

eventos.get("/me", async (c) => {
  const db = (c as any).db as Db | undefined;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  return c.json(await eventsPayloadWithDb(db, user.id));
});

eventos.post("/choose", async (c) => {
  const db = (c as any).db as Db | undefined;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const grantId = String(body?.grantId ?? "").trim();
  const channel: EventChannel | null =
    body?.channel === "tiktok" ? "tiktok" : body?.channel === "instagram" ? "instagram" : null;
  if (!grantId) throw new HttpError(400, "Tickets não encontrados.");
  if (!channel) throw new HttpError(400, "Escolha o card Instagram ou TikTok.");

  const grant = await db.first<any>(
    "SELECT * FROM event_ticket_grants WHERE id = ? AND user_id = ?",
    grantId,
    user.id,
  );
  if (!grant) throw new HttpError(404, "Tickets não encontrados.");
  if (grant.channel) throw new HttpError(409, "Estes tickets já foram escolhidos.");

  const order = await db.first<{ status: string }>("SELECT status FROM orders WHERE id = ?", grant.order_id);
  if (!order || !isEventConfirmedStatus(order.status)) {
    throw new HttpError(400, "Estes tickets ainda não estão liberados.");
  }

  const eventKey = nextEventKey(new Date());
  await db.run(
    "UPDATE event_ticket_grants SET channel = ?, event_key = ?, chosen_at = ? WHERE id = ? AND user_id = ? AND channel IS NULL",
    channel,
    eventKey,
    now(),
    grantId,
    user.id,
  );
  const label = channel === "tiktok" ? "TikTok" : "Instagram";
  return c.json({
    ok: true,
    message: `Todos os tickets desta compra foram para o card ${label}.`,
    events: await eventsPayloadWithDb(db, user.id),
  });
});
