// Notificações push no aparelho (Web Push padrão, compatível com Google/FCM,
// Mozilla, Apple e demais serviços de push dos navegadores).
//
// Usa VAPID (RFC 8292) + criptografia aes128gcm (RFC 8291) via web-push-neo,
// que roda em Cloudflare Workers sem polyfills de Node.

import { generateVAPIDKeys, sendNotification, type PushSubscription } from "web-push-neo";
import { now, uuid, type Db } from "./db";

const VAPID_SUBJECT = "mailto:suporte@postsallay.com";

export type StoredPushSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

let cachedKeys: { publicKey: string; privateKey: string } | null = null;

export async function getVapidKeys(db: Db): Promise<{ publicKey: string; privateKey: string }> {
  if (cachedKeys) return cachedKeys;
  const pub = await db.first<{ value: string }>(
    "SELECT value FROM platform_settings WHERE key = 'vapid_public_key'",
  );
  const priv = await db.first<{ value: string }>(
    "SELECT value FROM platform_settings WHERE key = 'vapid_private_key'",
  );
  if (pub?.value && priv?.value) {
    cachedKeys = { publicKey: pub.value, privateKey: priv.value };
    return cachedKeys;
  }
  const keys = await generateVAPIDKeys();
  const t = now();
  await db.run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    "vapid_public_key",
    keys.publicKey,
    t,
  );
  await db.run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    "vapid_private_key",
    keys.privateKey,
    t,
  );
  cachedKeys = { publicKey: keys.publicKey, privateKey: keys.privateKey };
  return cachedKeys;
}

export async function savePushSubscription(
  db: Db,
  userId: string,
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
) {
  const t = now();
  const existing = await db.first<{ id: string }>(
    "SELECT id FROM push_subscriptions WHERE endpoint = ?",
    sub.endpoint,
  );
  if (existing) {
    await db.run(
      "UPDATE push_subscriptions SET user_id = ?, p256dh = ?, auth = ?, updated_at = ? WHERE endpoint = ?",
      userId,
      sub.keys.p256dh,
      sub.keys.auth,
      t,
      sub.endpoint,
    );
    return existing.id;
  }
  const id = uuid();
  await db.run(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    userId,
    sub.endpoint,
    sub.keys.p256dh,
    sub.keys.auth,
    t,
    t,
  );
  return id;
}

export async function removePushSubscription(db: Db, endpoint: string) {
  if (!endpoint) return;
  await db.run("DELETE FROM push_subscriptions WHERE endpoint = ?", endpoint);
}

export async function removePushSubscriptionsForUser(db: Db, userId: string) {
  await db.run("DELETE FROM push_subscriptions WHERE user_id = ?", userId);
}

export async function sendPushToUser(
  db: Db,
  userId: string,
  payload: { title: string; body?: string | null; link?: string | null; type?: string },
) {
  try {
    const vapid = await getVapidKeys(db);
    const rows = await db.all<{ endpoint: string; p256dh: string; auth: string }>(
      "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?",
      userId,
    );
    if (!rows.length) return;
    const message = JSON.stringify({
      title: payload.title,
      body: payload.body ?? undefined,
      link: payload.link ?? undefined,
      type: payload.type ?? "info",
    });
    for (const row of rows) {
      const subscription: PushSubscription = {
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth },
      };
      try {
        await sendNotification(subscription, message, {
          vapidDetails: {
            subject: VAPID_SUBJECT,
            publicKey: vapid.publicKey,
            privateKey: vapid.privateKey,
          },
        });
      } catch (err: any) {
        const status = err?.statusCode ?? err?.status ?? 0;
        if (status === 404 || status === 410 || status === 403) {
          await db.run("DELETE FROM push_subscriptions WHERE endpoint = ?", row.endpoint).catch(() => {});
        }
      }
    }
  } catch {
    // push é best-effort: nunca quebra o fluxo principal
  }
}

export async function sendPushToAll(
  db: Db,
  payload: { title: string; body?: string | null; link?: string | null; type?: string },
) {
  try {
    const rows = await db.all<{ user_id: string }>(
      "SELECT DISTINCT user_id FROM push_subscriptions",
    );
    for (const r of rows) {
      await sendPushToUser(db, r.user_id, payload);
    }
  } catch {
    // ignore
  }
}
