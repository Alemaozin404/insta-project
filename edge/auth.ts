// Autenticação, sessão por cookie e utilidades na borda.
//
// Espelha o comportamento do backend Bun, trocando o banco síncrono por D1.

import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { now, uuid, type Db } from "./db";
import type { User } from "./core";

// Variável global mantida apenas para compatibilidade com chamadas existentes.
// As funções nova assinatura recebem db como parâmetro.
let D: Db;
export function setAuthDb(db: Db) {
  D = db;
}

export async function currentUserWithDb(db: Db, c: Context): Promise<User | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;

  const signal = (c as any).req?.signal;
  try {
    const row = await db.first<User>(
      `SELECT u.* FROM sessions s JOIN profiles u ON u.id = s.user_id
        WHERE s.token = ? AND s.expires_at > ?`,
      token,
      now(),
    );
    if (!row || row.status !== "active") return null;
    return row;
  } catch (err) {
    if (signal?.aborted || err?.message?.includes("has since ended")) {
      return null;
    }
    throw err;
  }
}

export async function requireUserWithDb(db: Db, c: Context): Promise<User> {
  let user: User | null;
  try {
    user = await currentUserWithDb(db, c);
  } catch (err) {
    if (err instanceof Error && err.message === "D1 currentUser timeout") {
      throw new HttpError(401, "Faça login para continuar.");
    }
    throw err;
  }
  if (!user) throw new HttpError(401, "Faça login para continuar.");
  return user;
}

export async function createSessionWithDb(db: Db, c: Context, userId: string) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await db.run(
    "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    token,
    userId,
    now(),
    expires.toISOString(),
  );
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
    secure: new URL(c.req.url).protocol === "https:",
  });
}

export async function destroySessionWithDb(db: Db, c: Context) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await db.run("DELETE FROM sessions WHERE token = ?", token);
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export async function rateLimitWithDb(db: Db, key: string, limit: number, windowMs: number) {
  const nowMs = Date.now();
  const row = await db.first<{ count: number; reset: number }>(
    "SELECT count, reset FROM rate_limits WHERE key = ?",
    key,
  );
  if (!row || row.reset < nowMs) {
    await db.run(
      "INSERT INTO rate_limits (key, count, reset) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset = excluded.reset",
      key,
      nowMs + windowMs,
    );
    return;
  }
  if (row.count >= limit) {
    throw new HttpError(429, "Muitas tentativas. Aguarde alguns minutos e tente novamente.");
  }
  await db.run("UPDATE rate_limits SET count = count + 1 WHERE key = ?", key);
}

export async function auditWithDb(
  db: Db,
  actor: User | null,
  action: string,
  entity?: string,
  entityId?: string,
  details?: unknown,
) {
  await db.run(
    "INSERT INTO admin_logs (id, user_id, actor_email, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    uuid(),
    actor?.id ?? null,
    actor?.email ?? null,
    action,
    entity ?? null,
    entityId ?? null,
    details === undefined ? null : JSON.stringify(details),
    now(),
  );
}

export async function twoFactorEnabledWithDb(db: Db, userId: string): Promise<boolean> {
  const row = await db.first<{ enabled: number }>("SELECT enabled FROM user_totp WHERE user_id = ?", userId);
  return !!row?.enabled;
}

// Backward compatibility: as funções antigas usam D global.
// Elas são mantidas para não quebrar chamadas existentes.
// As novas funções (WithDb) são preferidas quando db é disponível.

export class HttpError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const SESSION_COOKIE = "postsallay_session";
const SESSION_DAYS = 30;

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export async function createSessionWithDb(db: Db, c: Context, userId: string) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await db.run(
    "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    token,
    userId,
    now(),
    expires.toISOString(),
  );
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
    secure: new URL(c.req.url).protocol === "https:",
  });
}
export async function destroySessionWithDb(db: Db, c: Context) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await db.run("DELETE FROM sessions WHERE token = ?", token);
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export async function createSessionWithDb(db: Db, c: Context, userId: string) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await db.run(
    "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    token,
    userId,
    now(),
    expires.toISOString(),
  );
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
    secure: new URL(c.req.url).protocol === "https:",
  });
}
export async function destroySessionWithDb(db: Db, c: Context) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await db.run("DELETE FROM sessions WHERE token = ?", token);
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export async function currentUser(c: Context): Promise<User | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;

  const row = await D.first<User>(
    `SELECT u.* FROM sessions s JOIN profiles u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > ?`,
    token,
    now(),
  );
  if (!row || row.status !== "active") return null;
  return row;
}

export async function currentUserWithDb(db: Db, c: Context): Promise<User | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const row = await db.first<User>(
    `SELECT u.* FROM sessions s JOIN profiles u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > ?`,
    token,
    now(),
  );
  if (!row || row.status !== "active") return null;
  return row;
}

export async function requireUser(c: Context): Promise<User> {
  let user: User | null;
  try {
    user = await currentUser(c);
  } catch (err) {
    // Timeout ou erro de D1 durante currentUser:
    // trata como "não logado" para não quebrar a requisição.
    if (err instanceof Error && err.message === "D1 currentUser timeout") {
      throw new HttpError(401, "Faça login para continuar.");
    }
    throw err;
  }
  if (!user) throw new HttpError(401, "Faça login para continuar.");
  return user;
}

export async function requireAdmin(c: Context): Promise<User> {
  const user = await requireUser(c);
  if (user.role !== "admin" && user.role !== "superadmin") {
    throw new HttpError(403, "Acesso restrito à administração.");
  }
  return user;
}

/** Limite de tentativas gravado no banco (vale entre instâncias). */
export async function rateLimitWithDb(db: Db, key: string, limit: number, windowMs: number) {
  const nowMs = Date.now();
  const row = await db.first<{ count: number; reset: number }>(
    "SELECT count, reset FROM rate_limits WHERE key = ?",
    key,
  );
  if (!row || row.reset < nowMs) {
    await db.run(
      "INSERT INTO rate_limits (key, count, reset) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset = excluded.reset",
      key,
      nowMs + windowMs,
    );
    return;
  }
  if (row.count >= limit) {
    throw new HttpError(429, "Muitas tentativas. Aguarde alguns minutos e tente novamente.");
  }
  await db.run("UPDATE rate_limits SET count = count + 1 WHERE key = ?", key);
}

export async function auditWithDb(
  db: Db,
  actor: User | null,
  action: string,
  entity?: string,
  entityId?: string,
  details?: unknown,
) {
  await db.run(
    "INSERT INTO admin_logs (id, user_id, actor_email, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    uuid(),
    actor?.id ?? null,
    actor?.email ?? null,
    action,
    entity ?? null,
    entityId ?? null,
    details === undefined ? null : JSON.stringify(details),
    now(),
  );
}

export async function audit(
  actor: User | null,
  action: string,
  entity?: string,
  entityId?: string,
  details?: unknown,
) {
  return auditWithDb(D, actor, action, entity, entityId, details);
}

export const INSTAGRAM_RE = /^@?[a-zA-Z0-9._]{1,30}$/;

export function normalizeInstagram(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/\/+$/, "")
    .replace(/^@/, "");
  if (!INSTAGRAM_RE.test(clean)) return null;
  if (clean.includes("..") || clean.endsWith(".")) return null;
  return clean.toLowerCase();
}

export function assertEmail(value: unknown): string {
  const email = String(value ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) throw new HttpError(400, "Informe um e-mail válido.");
  return email;
}

export function assertPassword(value: unknown): string {
  const password = String(value ?? "");
  if (password.length < 8) throw new HttpError(400, "A senha precisa ter no mínimo 8 caracteres.");
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new HttpError(400, "A senha precisa conter letras e números.");
  }
  return password;
}

export function str(value: unknown, max = 2000): string {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .trim()
    .slice(0, max);
}

/** Código do visitante para o limite por IP (a borda preenche `cf-connecting-ip`). */
export const clientIp = (c: Context) =>
  c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "desconhecido";

export async function twoFactorEnabled(userId: string): Promise<boolean> {
  const row = await D.first<{ enabled: number }>("SELECT enabled FROM user_totp WHERE user_id = ?", userId);
  return !!row?.enabled;
}
