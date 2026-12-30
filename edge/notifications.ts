// Notificações do usuário: ofertas, pedidos, carrinho, novidades e etc.
// Armazenadas em `notifications` e lidas pelo sino no cabeçalho.

import { now, uuid, type Db } from "./db";
import { HttpError } from "./auth";
import { sendPushToUser } from "./push";

let D: Db;
export function setNotificationsDb(db: Db) {
  D = db;
}

export type NotificationRow = {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  channel: string | null;
  read_at: string | null;
  created_at: string;
};

export type NotificationView = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  channel: string | null;
  read: boolean;
  createdAt: string;
};

function mapView(row: any): NotificationView {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body ?? null,
    link: row.link ?? null,
    channel: row.channel ?? null,
    read: !!row.read_at,
    createdAt: row.created_at,
  };
}

export async function createNotificationWithDb(
  db: Db,
  input: {
    userId: string;
    type: string;
    title: string;
    body?: string | null;
    link?: string | null;
    channel?: string | null;
  },
) {
  const t = now();
  const id = uuid();
  await db.run(
    `INSERT INTO notifications (id, user_id, type, title, body, link, channel, read_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    id,
    input.userId,
    String(input.type || "info").slice(0, 40),
    String(input.title).slice(0, 160),
    input.body ? String(input.body).slice(0, 1000) : null,
    input.link ? String(input.link).slice(0, 300) : null,
    input.channel ?? null,
    t,
  );
  // Push no aparelho (best-effort, nunca bloqueia nem quebra a criação).
  try {
    await sendPushToUser(db, input.userId, {
      type: String(input.type || "info"),
      title: String(input.title).slice(0, 160),
      body: input.body ? String(input.body).slice(0, 1000) : null,
      link: input.link ? String(input.link).slice(0, 300) : null,
    });
  } catch {
    /* ignore */
  }
  return id;
}

export async function broadcastNotificationWithDb(
  db: Db,
  input: {
    type: string;
    title: string;
    body?: string | null;
    link?: string | null;
    channel?: string | null;
    userIds?: string[] | null;
  },
) {
  let userIds = input.userIds ?? null;
  if (!userIds) {
    const rows = await db.all<{ id: string }>(
      "SELECT id FROM profiles WHERE status = 'active'",
    );
    userIds = rows.map((r) => r.id);
  }
  const ids: string[] = [];
  for (const uid of userIds) {
    try {
      const id = await createNotificationWithDb(db, {
        userId: uid,
        type: input.type,
        title: input.title,
        body: input.body,
        link: input.link,
        channel: input.channel,
      });
      ids.push(id);
    } catch {
      // segue para os demais
    }
  }
  return { count: ids.length };
}

export async function listNotificationsWithDb(db: Db, userId: string, limit = 30) {
  const rows = await db.all<any>(
    `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    userId,
    Math.max(1, Math.min(100, limit)),
  );
  return rows.map(mapView);
}

export async function unreadCountWithDb(db: Db, userId: string) {
  const row = await db.first<{ c: number }>(
    "SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL",
    userId,
  );
  return Number(row?.c ?? 0);
}

export async function markNotificationReadWithDb(db: Db, userId: string, id: string) {
  await db.run(
    "UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL",
    now(),
    id,
    userId,
  );
  return { ok: true };
}

export async function markAllNotificationsReadWithDb(db: Db, userId: string) {
  await db.run(
    "UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL",
    now(),
    userId,
  );
  return { ok: true };
}

// compatibilidade com variável global
export async function listNotifications(userId: string, limit = 30) {
  return listNotificationsWithDb(D, userId, limit);
}
export async function unreadCount(userId: string) {
  return unreadCountWithDb(D, userId);
}
export async function markNotificationRead(userId: string, id: string) {
  return markNotificationReadWithDb(D, userId, id);
}
export async function markAllNotificationsRead(userId: string) {
  return markAllNotificationsReadWithDb(D, userId);
}
export async function createNotification(input: Parameters<typeof createNotificationWithDb>[1]) {
  return createNotificationWithDb(D, input);
}
export async function broadcastNotification(input: Parameters<typeof broadcastNotificationWithDb>[1]) {
  return broadcastNotificationWithDb(D, input);
}
