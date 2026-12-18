// Etapa 5: administração da gamificação na borda.
//
// Porte de `server/gamification.ts` (rotas `/api/admin/gamification/*`) para D1.
// As leituras de estado do usuário ficam em `edge/gamification.ts`; aqui só a
// visão da administração: métricas, limites, configurações, desafios,
// conquistas e auditoria.

import { Hono } from "hono";
import { now, uuid, type Db } from "./db";
import { HttpError, audit, auditWithDb, requireAdmin, str } from "./auth";
import type { User } from "./core";
import {
  BUILTIN_ACHIEVEMENTS,
  DEFAULT_POINTS,
  clampDailyCap,
  sanitizeAchievements,
  sanitizeChallenge,
  sanitizePoints,
  type AchievementDef,
} from "../server/gamification-core";
import {
  DEFAULT_ECONOMY,
  clampWeeklyCap,
  dayBounds,
  isSuspended,
  sanitizeActivities,
  sanitizeCategoryCaps,
  sanitizeSuspendedUntil,
  validTimeZone,
  weekBounds,
  weekStartDay,
  type EconomySettings,
} from "../server/xp-economy";

let D: Db;
export function setGamificationAdminDb(db: Db) {
  D = db;
}

// Funções WithDb para evitar uso de variável global em concorrência.

export async function loadSettingsWithDb(db: Db): Promise<GamificationSettings> {
  let row = await db.first<any>("SELECT * FROM gamification_settings WHERE id = 1");
  if (!row) {
    await db.run(
      "INSERT OR IGNORE INTO gamification_settings (id, enabled, points_json, daily_cap, achievements_json, updated_at) VALUES (1, 1, ?, ?, '[]', ?)",
      JSON.stringify(DEFAULT_POINTS),
      DEFAULT_ECONOMY.dailyCap,
      now(),
    );
    row = await db.first<any>("SELECT * FROM gamification_settings WHERE id = 1");
  }
  const safe = row ?? {};
  return {
    enabled: !!safe.enabled,
    points: sanitizePoints(parseJson(safe.points_json, DEFAULT_POINTS)),
    dailyCap: clampDailyCap(safe.daily_cap),
    weeklyCap: clampWeeklyCap(safe.weekly_cap),
    timezone: validTimeZone(safe.timezone),
    weekStartsOn: weekStartDay(safe.week_starts_on),
    categoryCaps: sanitizeCategoryCaps(parseJson(safe.category_caps_json, {})),
    activities: sanitizeActivities(parseJson(safe.activities_json, DEFAULT_ECONOMY.activities)),
    suspendedUntil: sanitizeSuspendedUntil(safe.suspended_until),
    customAchievements: sanitizeAchievements(parseJson(safe.achievements_json, [])),
  };
}


export const gamificationAdmin = new Hono<{ Variables: { adminUser: User } }>();

gamificationAdmin.use("*", async (c, next) => {
  await requireAdmin(c);
  await next();
});

const bodyOf = async (c: any) => (await c.req.json().catch(() => ({}))) as any;
const actor = (c: any) => c.get("adminUser") as User;

type GamificationSettings = EconomySettings & {
  enabled: boolean;
  points: ReturnType<typeof sanitizePoints>;
  customAchievements: AchievementDef[];
};

function parseJson<T>(value: unknown, fallback: T): T {
  try {
    return JSON.parse(String(value ?? "")) as T;
  } catch {
    return fallback;
  }
}

async function loadSettings(db: Db = D): Promise<GamificationSettings> {
  let row = await db.first<any>("SELECT * FROM gamification_settings WHERE id = 1");
  if (!row) {
    await db.run(
      "INSERT OR IGNORE INTO gamification_settings (id, enabled, points_json, daily_cap, achievements_json, updated_at) VALUES (1, 1, ?, ?, '[]', ?)",
      JSON.stringify(DEFAULT_POINTS),
      DEFAULT_ECONOMY.dailyCap,
      now(),
    );
    row = await db.first<any>("SELECT * FROM gamification_settings WHERE id = 1");
  }
  const safe = row ?? {};
  return {
    enabled: !!safe.enabled,
    points: sanitizePoints(parseJson(safe.points_json, DEFAULT_POINTS)),
    dailyCap: clampDailyCap(safe.daily_cap),
    weeklyCap: clampWeeklyCap(safe.weekly_cap),
    timezone: validTimeZone(safe.timezone),
    weekStartsOn: weekStartDay(safe.week_starts_on),
    categoryCaps: sanitizeCategoryCaps(parseJson(safe.category_caps_json, {})),
    activities: sanitizeActivities(parseJson(safe.activities_json, DEFAULT_ECONOMY.activities)),
    suspendedUntil: sanitizeSuspendedUntil(safe.suspended_until),
    customAchievements: sanitizeAchievements(parseJson(safe.achievements_json, [])),
  };
}

async function totalsBetween(start: string, end: string, userId?: string): Promise<number> {
  const filter = userId ? " AND user_id = ?" : "";
  const args = userId ? [start, end, userId] : [start, end];
  const [events, achievements, challenges] = await Promise.all([
    D.first<{ total: number }>(
      `SELECT COALESCE(SUM(points),0) AS total FROM gamification_events WHERE created_at >= ? AND created_at < ?${filter}`,
      ...args,
    ),
    D.first<{ total: number }>(
      `SELECT COALESCE(SUM(xp_awarded),0) AS total FROM gamification_achievements WHERE unlocked_at >= ? AND unlocked_at < ?${filter}`,
      ...args,
    ),
    D.first<{ total: number }>(
      `SELECT COALESCE(SUM(xp_awarded),0) AS total FROM gamification_challenge_completions WHERE completed_at >= ? AND completed_at < ?${filter}`,
      ...args,
    ),
  ]);
  return Number(events?.total ?? 0) + Number(achievements?.total ?? 0) + Number(challenges?.total ?? 0);
}

async function usersAtLimit(start: string, end: string, cap: number): Promise<number> {
  const row = await D.first<{ count: number }>(
    `WITH xp AS (
       SELECT user_id, SUM(points) AS total FROM gamification_events
        WHERE created_at >= ? AND created_at < ? GROUP BY user_id
       UNION ALL
       SELECT user_id, SUM(xp_awarded) AS total FROM gamification_achievements
        WHERE unlocked_at >= ? AND unlocked_at < ? GROUP BY user_id
       UNION ALL
       SELECT user_id, SUM(xp_awarded) AS total FROM gamification_challenge_completions
        WHERE completed_at >= ? AND completed_at < ? GROUP BY user_id
     )
     SELECT COUNT(*) AS count FROM (
       SELECT user_id, SUM(total) AS total FROM xp GROUP BY user_id HAVING total >= ?
     )`,
    start,
    end,
    start,
    end,
    start,
    end,
    cap,
  );
  return Number(row?.count ?? 0);
}

gamificationAdmin.get("/", async (c) => {
  const settings = await loadSettings();
  const defs = [...BUILTIN_ACHIEVEMENTS, ...settings.customAchievements];
  const day = dayBounds(now(), settings.timezone);
  const week = weekBounds(now(), settings.timezone, settings.weekStartsOn);

  const [totalUsers, xpEvents, xpAchievements, xpChallenges, achievementsUnlocked, challengesCompleted, eventsToday, recent, unlockRows, adminLogs, activeChallenges] =
    await Promise.all([
      D.first<{ count: number }>("SELECT COUNT(DISTINCT user_id) AS count FROM gamification_events"),
      D.first<{ total: number }>("SELECT COALESCE(SUM(points),0) AS total FROM gamification_events"),
      D.first<{ total: number }>("SELECT COALESCE(SUM(xp_awarded),0) AS total FROM gamification_achievements"),
      D.first<{ total: number }>("SELECT COALESCE(SUM(xp_awarded),0) AS total FROM gamification_challenge_completions"),
      D.first<{ count: number }>("SELECT COUNT(*) AS count FROM gamification_achievements"),
      D.first<{ count: number }>("SELECT COUNT(*) AS count FROM gamification_challenge_completions"),
      D.first<{ count: number }>(
        "SELECT COUNT(*) AS count FROM gamification_events WHERE created_at >= ? AND created_at < ?",
        day.start,
        day.end,
      ),
      D.all<any>(
        `SELECT e.kind, e.points, e.detail, e.created_at, p.name, p.email
           FROM gamification_events e JOIN profiles p ON p.id = e.user_id
          ORDER BY e.created_at DESC LIMIT 25`,
      ),
      D.all<{ achievement_id: string; count: number }>(
        "SELECT achievement_id, COUNT(*) AS count FROM gamification_achievements GROUP BY achievement_id",
      ),
      D.all<any>(
        `SELECT actor_email, action, entity, entity_id, details, created_at FROM admin_logs
          WHERE action LIKE 'coupon.%' OR action LIKE 'gamification.%'
          ORDER BY created_at DESC LIMIT 25`,
      ),
      D.all<{ id: string }>(
        "SELECT id FROM gamification_challenges WHERE active = 1 AND starts_at <= ? AND (ends_at IS NULL OR ends_at > ?)",
        now(),
        now(),
      ),
    ]);

  const xpTotal =
    Number(xpEvents?.total ?? 0) + Number(xpAchievements?.total ?? 0) + Number(xpChallenges?.total ?? 0);
  const unlockCounts = new Map(unlockRows.map((row) => [row.achievement_id, Number(row.count)]));

  const [xpToday, xpWeek, usersAtDailyLimit, usersAtWeeklyLimit, couponsIssued, couponsReleased, couponsRedeemed, couponsExpired, challenges] =
    await Promise.all([
      totalsBetween(day.start, day.end),
      totalsBetween(week.start, week.end),
      usersAtLimit(day.start, day.end, settings.dailyCap),
      usersAtLimit(week.start, week.end, settings.weeklyCap),
      D.first<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_grants"),
      D.first<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_grants WHERE status = 'available'"),
      D.first<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_grants WHERE status = 'redeemed'"),
      D.first<{ count: number }>("SELECT COUNT(*) AS count FROM coupons WHERE ends_at IS NOT NULL AND ends_at < ?", now()),
      D.all<any>("SELECT * FROM gamification_challenges ORDER BY created_at DESC"),
    ]);

  return c.json({
    metrics: {
      totalUsers: Number(totalUsers?.count ?? 0),
      xpTotal,
      achievementsUnlocked: Number(achievementsUnlocked?.count ?? 0),
      challengesCompleted: Number(challengesCompleted?.count ?? 0),
      eventsToday: Number(eventsToday?.count ?? 0),
      activeChallenges: activeChallenges.length,
      xpToday,
      xpWeek,
      usersAtDailyLimit,
      usersAtWeeklyLimit,
      couponsIssued: Number(couponsIssued?.count ?? 0),
      couponsReleased: Number(couponsReleased?.count ?? 0),
      couponsRedeemed: Number(couponsRedeemed?.count ?? 0),
      couponsExpired: Number(couponsExpired?.count ?? 0),
    },
    limits: {
      dailyCap: settings.dailyCap,
      weeklyCap: settings.weeklyCap,
      timezone: settings.timezone,
      weekStartsOn: settings.weekStartsOn,
      dailyResetsAt: day.end,
      weeklyResetsAt: week.end,
      suspended: isSuspended(settings),
      suspendedUntil: settings.suspendedUntil,
    },
    settings: {
      enabled: settings.enabled,
      points: settings.points,
      dailyCap: settings.dailyCap,
      weeklyCap: settings.weeklyCap,
      timezone: settings.timezone,
      weekStartsOn: settings.weekStartsOn,
      categoryCaps: settings.categoryCaps,
      activities: settings.activities,
      suspendedUntil: settings.suspendedUntil,
      customAchievements: settings.customAchievements,
    },
    challenges,
    achievements: defs.map((def) => ({ ...def, unlockedBy: unlockCounts.get(def.id) ?? 0 })),
    recent: recent.map((row) => ({
      kind: row.kind,
      points: Number(row.points),
      detail: row.detail,
      createdAt: row.created_at,
      user: row.name,
      email: row.email,
    })),
    audit: adminLogs.map((row) => ({
      actor: row.actor_email,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      details: row.details,
      createdAt: row.created_at,
    })),
  });
});

gamificationAdmin.put("/settings", async (c) => {
  const admin = actor(c);
  const b = await bodyOf(c);
  const current = await loadSettings();
  const points = sanitizePoints({ ...current.points, ...(b.points ?? {}) });
  const dailyCap = clampDailyCap(b.dailyCap ?? current.dailyCap);
  const weeklyCap = clampWeeklyCap(b.weeklyCap ?? current.weeklyCap);
  const enabled = b.enabled === undefined ? current.enabled : b.enabled !== false;
  const timezone = b.timezone === undefined ? current.timezone : validTimeZone(b.timezone);
  const weekStartsOn = b.weekStartsOn === undefined ? current.weekStartsOn : Number(b.weekStartsOn);
  const categoryCaps =
    b.categoryCaps === undefined ? current.categoryCaps : sanitizeCategoryCaps(b.categoryCaps);
  const activities = b.activities === undefined ? current.activities : sanitizeActivities(b.activities);
  const suspendedUntil =
    b.suspendedUntil === undefined ? current.suspendedUntil : sanitizeSuspendedUntil(b.suspendedUntil);
  const custom =
    b.achievements === undefined ? current.customAchievements : sanitizeAchievements(b.achievements);
  await D.run(
    `UPDATE gamification_settings SET enabled = ?, points_json = ?, daily_cap = ?, weekly_cap = ?, timezone = ?,
      week_starts_on = ?, category_caps_json = ?, activities_json = ?, suspended_until = ?, achievements_json = ?, updated_at = ?
     WHERE id = 1`,
    enabled ? 1 : 0,
    JSON.stringify(points),
    dailyCap,
    weeklyCap,
    timezone,
    weekStartsOn,
    JSON.stringify(categoryCaps),
    JSON.stringify(activities),
    suspendedUntil,
    JSON.stringify(custom),
    now(),
  );
  await auditWithDb(D, admin, "gamification.settings", "gamification", "1", {
    enabled,
    points,
    dailyCap,
    weeklyCap,
    timezone,
    weekStartsOn,
    categoryCaps,
    activities,
    suspendedUntil,
  });
  return c.json({ ok: true });
});

gamificationAdmin.post("/challenges", async (c) => {
  const admin = actor(c);
  const b = await bodyOf(c);
  let challenge;
  try {
    challenge = sanitizeChallenge(b);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Desafio inválido.");
  }
  const id = uuid();
  await D.run(
    `INSERT INTO gamification_challenges (id, title, description, kind, metric, target, xp_reward, starts_at, ends_at, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    id,
    challenge.title,
    challenge.description,
    challenge.kind,
    challenge.metric,
    challenge.target,
    challenge.xp,
    challenge.startsAt,
    challenge.endsAt,
    now(),
  );
  await auditWithDb(D, admin, "gamification.challenge.create", "gamification_challenge", id, challenge);
  return c.json({ ok: true, id }, 201);
});

gamificationAdmin.patch("/challenges/:id", async (c) => {
  const admin = actor(c);
  const b = await bodyOf(c);
  const row = await D.first<{ id: string }>(
    "SELECT id FROM gamification_challenges WHERE id = ?",
    c.req.param("id"),
  );
  if (!row) throw new HttpError(404, "Desafio não encontrado.");
  if (b.active !== undefined) {
    await D.run("UPDATE gamification_challenges SET active = ? WHERE id = ?", b.active ? 1 : 0, row.id);
  }
  if (typeof b.endsAt === "string" && b.endsAt) {
    const end = new Date(b.endsAt);
    if (!Number.isNaN(end.getTime())) {
      await D.run("UPDATE gamification_challenges SET ends_at = ? WHERE id = ?", end.toISOString(), row.id);
    }
  }
  await auditWithDb(D, admin, "gamification.challenge.update", "gamification_challenge", row.id, b);
  return c.json({ ok: true });
});

gamificationAdmin.post("/challenges/:id/renew", async (c) => {
  const admin = actor(c);
  const b = await bodyOf(c);
  const row = await D.first<any>("SELECT * FROM gamification_challenges WHERE id = ?", c.req.param("id"));
  if (!row) throw new HttpError(404, "Desafio não encontrado.");
  const days = Math.max(1, Math.min(90, Math.round(Number(b.days) || 7)));
  const base = row.ends_at && new Date(row.ends_at).getTime() > Date.now() ? new Date(row.ends_at) : new Date();
  const endsAt = new Date(base.getTime() + days * 86400_000).toISOString();
  await D.run("UPDATE gamification_challenges SET ends_at = ?, active = 1 WHERE id = ?", endsAt, row.id);
  await auditWithDb(D, admin, "gamification.challenge.renew", "gamification_challenge", row.id, { days, endsAt });
  return c.json({ ok: true, endsAt });
});

gamificationAdmin.post("/achievements", async (c) => {
  const admin = actor(c);
  const b = await bodyOf(c);
  const [custom] = sanitizeAchievements([b]);
  if (!custom) throw new HttpError(400, "Conquista inválida. Verifique identificador, métrica e meta.");
  const settings = await loadSettings();
  if (settings.customAchievements.some((achievement) => achievement.id === custom.id)) {
    throw new HttpError(409, "Já existe uma conquista com este identificador.");
  }
  const next = [...settings.customAchievements, custom];
  await D.run(
    "UPDATE gamification_settings SET achievements_json = ?, updated_at = ? WHERE id = 1",
    JSON.stringify(next),
    now(),
  );
  await auditWithDb(D, admin, "gamification.achievement.create", "gamification_achievement", custom.id, custom);
  return c.json({ ok: true, achievement: custom }, 201);
});

export { str };
