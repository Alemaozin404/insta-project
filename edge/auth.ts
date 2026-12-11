// Autenticação, sessão por cookie e utilidades na borda.
//
// Espelha o comportamento do backend Bun, trocando o banco síncrono por D1.

import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { now, uuid, type Db } from "./db";
import type { User } from "./core";

let D: Db;
export function setAuthDb(db: Db) {
  D = db;
}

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

export async function createSession(c: Context, userId: string) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await D.run(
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

export async function destroySession(c: Context) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await D.run("DELETE FROM sessions WHERE token = ?", token);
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

export async function requireUser(c: Context): Promise<User> {
  const user = await currentUser(c);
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
export async function rateLimit(key: string, limit: number, windowMs: number) {
  const nowMs = Date.now();
  const row = await D.first<{ count: number; reset: number }>(
    "SELECT count, reset FROM rate_limits WHERE key = ?",
    key,
  );
  if (!row || row.reset < nowMs) {
    await D.run(
      "INSERT INTO rate_limits (key, count, reset) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset = excluded.reset",
      key,
      nowMs + windowMs,
    );
    return;
  }
  if (row.count >= limit) {
    throw new HttpError(429, "Muitas tentativas. Aguarde alguns minutos e tente novamente.");
  }
  await D.run("UPDATE rate_limits SET count = count + 1 WHERE key = ?", key);
}

export async function audit(
  actor: User | null,
  action: string,
  entity?: string,
  entityId?: string,
  details?: unknown,
) {
  await D.run(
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
