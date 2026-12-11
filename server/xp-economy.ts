/**
 * Economia de XP do UMEE — funções puras, sem banco.
 *
 * Regra central: XP concedido = menor valor entre o XP da atividade elegível,
 * o limite diário restante, o limite semanal restante e o limite da categoria.
 * O total já conquistado nunca é recalculado nem reduzido.
 */

export type EconomySettings = {
  dailyCap: number;
  weeklyCap: number;
  timezone: string;
  weekStartsOn: number;
  categoryCaps: Record<string, number>;
  activities: Record<string, boolean>;
  suspendedUntil: string | null;
};

export type XpUsage = {
  daily: number;
  weekly: number;
  categories: Record<string, number>;
};

export type GrantDecision = {
  granted: number;
  dailyRemaining: number;
  weeklyRemaining: number;
  categoryRemaining: number;
  limited: "daily" | "weekly" | "category" | "suspended" | "inactive" | null;
};

export const DEFAULT_ECONOMY: EconomySettings = {
  dailyCap: 120,
  weeklyCap: 500,
  timezone: "America/Sao_Paulo",
  weekStartsOn: 1,
  categoryCaps: {},
  activities: { explore: true, order: true, subscription: true, profile: true },
  suspendedUntil: null,
};

const FALLBACK_TIMEZONE = "America/Sao_Paulo";

export function validTimeZone(input: unknown): string {
  const value = String(input ?? "").trim();
  if (!value || value.length > 60) return FALLBACK_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    return FALLBACK_TIMEZONE;
  }
}

export function weekStartDay(input: unknown): number {
  const day = Math.round(Number(input));
  return Number.isFinite(day) && day >= 0 && day <= 6 ? day : 1;
}

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function localParts(date: Date, timeZone: string): Parts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const map: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

function offsetAt(date: Date, timeZone: string): number {
  const parts = localParts(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Converte uma data de calendário local (fuso) para o instante UTC correspondente. */
export function zonedToUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  timeZone = FALLBACK_TIMEZONE,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  let offset = offsetAt(new Date(guess), timeZone);
  let result = guess - offset;
  const nextOffset = offsetAt(new Date(result), timeZone);
  if (nextOffset !== offset) {
    offset = nextOffset;
    result = guess - offset;
  }
  return new Date(result);
}

function shiftCalendar(year: number, month: number, day: number, deltaDays: number) {
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

export function dayBounds(nowIso: string, timeZone: string): { start: string; end: string } {
  const tz = validTimeZone(timeZone);
  const nowDate = new Date(nowIso);
  const local = localParts(nowDate, tz);
  const start = zonedToUtc(local.year, local.month, local.day, 0, 0, 0, tz);
  const next = shiftCalendar(local.year, local.month, local.day, 1);
  const end = zonedToUtc(next.year, next.month, next.day, 0, 0, 0, tz);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function weekBounds(
  nowIso: string,
  timeZone: string,
  weekStartsOn: number,
): { start: string; end: string; weekday: number } {
  const tz = validTimeZone(timeZone);
  const startsOn = weekStartDay(weekStartsOn);
  const nowDate = new Date(nowIso);
  const local = localParts(nowDate, tz);
  const weekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
  const delta = (weekday - startsOn + 7) % 7;
  const first = shiftCalendar(local.year, local.month, local.day, -delta);
  const last = shiftCalendar(first.year, first.month, first.day, 7);
  const start = zonedToUtc(first.year, first.month, first.day, 0, 0, 0, tz);
  const end = zonedToUtc(last.year, last.month, last.day, 0, 0, 0, tz);
  return { start: start.toISOString(), end: end.toISOString(), weekday };
}

export function clampWeeklyCap(input: unknown): number {
  const value = Math.round(Number(input));
  if (!Number.isFinite(value)) return DEFAULT_ECONOMY.weeklyCap;
  return Math.max(0, Math.min(20_000, value));
}

export const CATEGORY_IDS = ["explore", "order", "subscription", "profile"] as const;

export function sanitizeCategoryCaps(input: unknown): Record<string, number> {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const id of CATEGORY_IDS) {
    const value = Math.round(Number(raw[id]));
    if (Number.isFinite(value) && value > 0) out[id] = Math.min(10_000, value);
  }
  return out;
}

export function sanitizeActivities(input: unknown): Record<string, boolean> {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out: Record<string, boolean> = {};
  for (const id of CATEGORY_IDS) out[id] = raw[id] !== false;
  return out;
}

export function sanitizeSuspendedUntil(input: unknown): string | null {
  if (typeof input !== "string" || !input) return null;
  const time = Date.parse(input);
  if (!Number.isFinite(time)) return null;
  return new Date(time).toISOString();
}

export function isSuspended(settings: EconomySettings, nowIso = new Date().toISOString()): boolean {
  if (!settings.suspendedUntil) return false;
  const until = Date.parse(settings.suspendedUntil);
  if (!Number.isFinite(until)) return false;
  return until > Date.parse(nowIso);
}

function round(value: number): number {
  return Math.max(0, Math.round(Number(value) || 0));
}

/**
 * Aplica os limites de forma combinada. `usage` já inclui todo XP concedido no dia
 * e na semana (eventos, conquistas e desafios), além das categorias do dia.
 */
export function decideGrant(
  requested: number,
  settings: EconomySettings,
  usage: XpUsage,
  kind: string,
  nowIso = new Date().toISOString(),
): GrantDecision {
  const wanted = round(requested);
  const dailyRemaining = Math.max(0, round(settings.dailyCap) - round(usage.daily));
  const weeklyRemaining = Math.max(0, round(settings.weeklyCap) - round(usage.weekly));
  const categoryCap = round(settings.categoryCaps?.[kind] ?? 0);
  const categoryUsed = round(usage.categories?.[kind] ?? 0);
  const categoryRemaining = categoryCap > 0 ? Math.max(0, categoryCap - categoryUsed) : Number.POSITIVE_INFINITY;

  if (isSuspended(settings, nowIso)) {
    return { granted: 0, dailyRemaining, weeklyRemaining, categoryRemaining: categoryCap > 0 ? categoryRemaining : 0, limited: "suspended" };
  }
  if (settings.activities?.[kind] === false) {
    return { granted: 0, dailyRemaining, weeklyRemaining, categoryRemaining: categoryCap > 0 ? categoryRemaining : 0, limited: "inactive" };
  }

  const allowed = Math.min(wanted, dailyRemaining, weeklyRemaining);
  const granted = Math.max(0, Math.min(allowed, categoryRemaining));
  let limited: GrantDecision["limited"] = null;
  if (granted < wanted || wanted === 0) {
    if (wanted === 0) limited = null;
    else if (granted >= dailyRemaining) limited = "daily";
    else if (granted >= weeklyRemaining) limited = "weekly";
    else if (granted >= categoryRemaining) limited = "category";
  }
  return {
    granted,
    dailyRemaining,
    weeklyRemaining,
    categoryRemaining: categoryCap > 0 ? categoryRemaining : 0,
    limited,
  };
}

export function resetsAt(nowIso: string, timeZone: string, weekStartsOn: number) {
  const day = dayBounds(nowIso, timeZone);
  const week = weekBounds(nowIso, timeZone, weekStartsOn);
  return { daily: day.end, weekly: week.end };
}
