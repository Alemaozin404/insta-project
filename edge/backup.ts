// Backup do banco na borda (D1).
//
// Sem cron disponível, o backup automático roda uma vez por dia, na primeira
// requisição à API depois de 24 horas do último backup. Cada cópia é um JSON
// com as tabelas principais gravado na própria tabela db_backups; as 7 últimas
// ficam guardadas. O admin vê o status (inclusive falhas) e baixa a cópia.

import { now, uuid, type Db } from "./db";

export const BACKUP_TABLES = [
  "profiles",
  "orders",
  "order_items",
  "subscriptions",
  "subscription_plans",
  "subscription_payments",
  "coupons",
  "coupon_grants",
  "coupon_redemptions",
  "catalog_categories",
  "catalog_products",
  "catalog_packages",
  "pricing_rules",
  "platform_settings",
  "promotions",
  "popups",
  "channel_offers",
  "cart_activity",
  "checkout_touches",
  "collaborators",
  "collaborator_affiliates",
  "collaborator_commissions",
  "event_ticket_grants",
] as const;

const MAX_ROWS_PER_TABLE = 4000;
const KEEP_BACKUPS = 7;
const AUTO_INTERVAL_MS = 24 * 60 * 60 * 1000;

async function setSetting(db: Db, key: string, value: string) {
  await db.run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    key,
    value,
    now(),
  );
}

export type BackupResult = {
  ok: boolean;
  id?: string;
  kind?: string;
  createdAt?: string;
  rowCount?: number;
  sizeBytes?: number;
  error?: string;
};

export async function runBackupWithDb(db: Db, kind: "auto" | "manual" = "manual"): Promise<BackupResult> {
  const t = now();
  const id = uuid();
  try {
    const dump: Record<string, any[]> = {};
    let rowCount = 0;
    for (const table of BACKUP_TABLES) {
      try {
        const rows = await db.all<any>(`SELECT * FROM ${table} LIMIT ${MAX_ROWS_PER_TABLE}`);
        dump[table] = rows;
        rowCount += rows.length;
      } catch {
        // Tabela ausente em versões antigas: o backup continua com as demais.
      }
    }
    const payload = JSON.stringify({ version: 1, createdAt: t, tables: dump });
    const sizeBytes = payload.length;
    await db.run(
      `INSERT INTO db_backups (id, kind, tables_json, row_count, size_bytes, status, error, created_at)
       VALUES (?, ?, ?, ?, ?, 'ok', NULL, ?)`,
      id,
      kind,
      payload,
      rowCount,
      sizeBytes,
      t,
    );
    await db.run(
      `DELETE FROM db_backups WHERE id NOT IN (SELECT id FROM db_backups ORDER BY created_at DESC LIMIT ${KEEP_BACKUPS})`,
    );
    await setSetting(db, "last_auto_backup_at", t);
    await setSetting(db, "last_auto_backup_status", "ok");
    await setSetting(db, "last_auto_backup_error", "");
    await setSetting(db, "last_auto_backup_id", id);
    return { ok: true, id, kind, createdAt: t, rowCount, sizeBytes };
  } catch (err) {
    const message = String((err as Error)?.message ?? err).slice(0, 300);
    const existing = await db
      .first<{ id: string }>("SELECT id FROM db_backups WHERE status = 'failed' ORDER BY created_at DESC LIMIT 1")
      .catch(() => null);
    if (existing) {
      await db
        .run("UPDATE db_backups SET error = ?, created_at = ?, kind = ? WHERE id = ?", message, t, kind, existing.id)
        .catch(() => {});
    } else {
      await db
        .run(
          `INSERT INTO db_backups (id, kind, tables_json, row_count, size_bytes, status, error, created_at)
           VALUES (?, ?, '{}', 0, 0, 'failed', ?, ?)`,
          id,
          kind,
          message,
          t,
        )
        .catch(() => {});
    }
    await setSetting(db, "last_auto_backup_at", t).catch(() => {});
    await setSetting(db, "last_auto_backup_status", "failed").catch(() => {});
    await setSetting(db, "last_auto_backup_error", message).catch(() => {});
    return { ok: false, error: message, createdAt: t };
  }
}

/** Roda o backup automático se já passaram 24 h do último. Nunca lança. */
export async function maybeAutoBackupWithDb(db: Db): Promise<void> {
  try {
    const row = await db.first<{ value: string }>(
      "SELECT value FROM platform_settings WHERE key = 'last_auto_backup_at'",
    );
    const last = row?.value ? Date.parse(row.value) : 0;
    if (Number.isFinite(last) && Date.now() - last < AUTO_INTERVAL_MS) return;
    await runBackupWithDb(db, "auto");
  } catch {
    // Nunca derruba a requisição por causa do backup.
  }
}

export async function backupOverviewWithDb(db: Db) {
  const settings = await db.all<{ key: string; value: string }>(
    "SELECT key, value FROM platform_settings WHERE key LIKE 'last_auto_backup_%'",
  );
  const map: Record<string, string> = {};
  for (const s of settings) map[s.key] = s.value;

  const rows = await db.all<any>(
    "SELECT id, kind, row_count, size_bytes, status, error, created_at FROM db_backups ORDER BY created_at DESC LIMIT 10",
  );
  const lastOk = rows.find((r) => r.status === "ok");
  const lastAutoAt = map.last_auto_backup_at ?? null;
  const status = map.last_auto_backup_status ?? null;
  const lastMs = lastAutoAt ? Date.parse(lastAutoAt) : 0;
  const overdue = !lastMs || Date.now() - lastMs > 26 * 60 * 60 * 1000;
  const healthy = status === "ok" && !overdue;

  return {
    backups: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      rowCount: Number(r.row_count),
      sizeBytes: Number(r.size_bytes),
      status: r.status,
      error: r.error,
      createdAt: r.created_at,
    })),
    lastAuto: {
      at: lastAutoAt,
      status,
      error: map.last_auto_backup_error || null,
      id: map.last_auto_backup_id || null,
    },
    lastOkAt: lastOk?.created_at ?? null,
    healthy,
    overdue,
    keep: KEEP_BACKUPS,
  };
}

export async function backupContentWithDb(db: Db, id: string) {
  return db.first<any>("SELECT id, kind, tables_json, row_count, size_bytes, created_at FROM db_backups WHERE id = ?", id);
}
