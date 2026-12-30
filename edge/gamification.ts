// Etapa 4: gamificação na borda (XP, níveis, conquistas e desafios).
//
// Porte de `server/gamification.ts` e de `server/gamification-core.ts` para D1.
// As regras são puras e continuam vindo de `server/`; aqui só muda o banco
// (assíncrono) e não há transação. Toda escrita é idempotente por chave única,
// então repetir a chamada não duplica XP.

import { Hono } from "hono";
import { now, uuid, type Db } from "./db";
import {
  HttpError,
  currentUserWithDb,
  rateLimit,
  rateLimitWithDb,
  requireUser,
  requireUserWithDb,
} from "./auth";
import type { User } from "./core";
import { dbInstance } from "./index";

import {
  BUILTIN_ACHIEVEMENTS,
  DEFAULT_POINTS,
  achievementUnlocked,
  clampDailyCap,
  levelFor,
  normalizeExplorePath,
  sanitizeAchievements,
  sanitizePoints,
  type AchievementDef,
  type AchievementStats,
  type GamificationPoints,
} from "../server/gamification-core";
import {
  CATEGORY_IDS,
  DEFAULT_ECONOMY,
  clampWeeklyCap,
  dayBounds,
  decideGrant,
  isSuspended,
  resetsAt,
  sanitizeActivities,
  sanitizeCategoryCaps,
  sanitizeSuspendedUntil,
  validTimeZone,
  weekBounds,
  weekStartDay,
  type EconomySettings,
  type XpUsage,
} from "../server/xp-economy";
import {
  grantLevelRewardCoupons,
  grantLevelRewardCouponsWithDb as grantLevelRewardCouponsWithDbFromCoupons,
} from "./coupons";

let D: Db;
export function setGamificationDb(db: Db) {
  D = db;
}

// Funções WithDb para evitar uso de variável global em concorrência.

export async function stateForWithDb(db: Db, user: User) {
  const settings = await loadSettingsWithDb(db);
  const prefs = await preferencesWithDb(db, user.id);
  if (settings.enabled && prefs.enabled) {
    await syncVerifiedWithDb(db, user, settings);
    await evaluateWithDb(db, user, settings);
  }
  return calculateStateWithDb(db, user, settings);
}

export async function readStateWithDb(db: Db, user: User) {
  return calculateStateWithDb(db, user, await loadSettingsWithDb(db));
}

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

export async function preferencesWithDb(db: Db, userId: string) {
  let row = await db.first<any>("SELECT * FROM gamification_preferences WHERE user_id = ?", userId);
  if (!row) {
    await db.run(
      "INSERT OR IGNORE INTO gamification_preferences (user_id, enabled, notifications, updated_at) VALUES (?, 1, 1, ?)",
      userId,
      now(),
    );
    row = await db.first<any>("SELECT * FROM gamification_preferences WHERE user_id = ?", userId);
  }
  return { enabled: !!row?.enabled, notifications: !!row?.notifications };
}

export async function statsForWithDb(db: Db, userId: string, from?: string, to?: string): Promise<AchievementStats> {
  let range = "";
  const args: any[] = [userId];
  if (from) {
    range += " AND created_at >= ?";
    args.push(from);
  }
  if (to) {
    range += " AND created_at < ?";
    args.push(to);
  }

  let challengeSql = "SELECT COUNT(*) AS count FROM gamification_challenge_completions WHERE user_id = ?";
  const challengeArgs: any[] = [userId];
  if (from) {
    challengeSql += " AND completed_at >= ?";
    challengeArgs.push(from);
  }
  if (to) {
    challengeSql += " AND completed_at < ?";
    challengeArgs.push(to);
  }

  const [counts, explore, challenges, level] = await Promise.all([
    db.all<{ kind: string; count: number }>(
      `SELECT kind, COUNT(*) AS count FROM gamification_events WHERE user_id = ?${range} GROUP BY kind`,
      ...args,
    ),
    db.first<{ count: number }>(
      `SELECT COUNT(DISTINCT source_id) AS count FROM gamification_events WHERE user_id = ? AND kind = 'explore'${range}`,
      ...args,
    ),
    db.first<{ count: number }>(challengeSql, ...challengeArgs),
    levelFor(await totalXpWithDb(db, userId)).level,
  ]);

  const byKind = new Map(counts.map((row) => [row.kind, Number(row.count)]));
  return {
    events: [...byKind.values()].reduce((sum, value) => sum + value, 0),
    explore: Number(explore?.count ?? 0),
    orders: byKind.get("order") ?? 0,
    subscriptions: byKind.get("subscription") ?? 0,
    challenges: Number(challenges?.count ?? 0),
    profile: (await profileCompleteWithDb(db, userId)) ? 1 : 0,
    level,
  };
}

export async function totalXpWithDb(db: Db, userId: string): Promise<number> {
  const row = await db.first<{ total: number }>(
    `SELECT COALESCE(SUM(total),0) AS total FROM (
       SELECT SUM(points) AS total FROM gamification_events WHERE user_id = ?
       UNION ALL SELECT SUM(xp_awarded) AS total FROM gamification_achievements WHERE user_id = ?
       UNION ALL SELECT SUM(xp_awarded) AS total FROM gamification_challenge_completions WHERE user_id = ?
     )`,
    userId,
    userId,
    userId,
  );
  return Number(row?.total ?? 0);
}

export async function profileCompleteWithDb(db: Db, userId: string): Promise<boolean> {
  const row = await db.first<{ name: string | null; instagram: string | null }>(
    "SELECT name, instagram FROM profiles WHERE id = ?",
    userId,
  );
  return Boolean(row?.name && row.name.trim().length >= 3 && row.instagram && row.instagram.trim().length > 0);
}

export async function syncVerifiedWithDb(db: Db, user: User, settings: GamificationSettings): Promise<void> {
  const existing = await eventKeysWithDb(db, user.id);

  const orders = await db.all<{ id: string; code: string }>(
    "SELECT id, code FROM orders WHERE user_id = ? AND status IN ('paid','processing','completed') ORDER BY created_at LIMIT 200",
    user.id,
  );
  for (const order of orders) {
    await insertEventWithDb(db, user.id, "order", `order:${order.id}`, settings.points.order, order.id, `Pedido ${order.code} confirmado`, settings, existing);
  }

  const subscription = await db.first<{ id: string; plan_name: string }>(
    `SELECT s.id, p.name AS plan_name FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.user_id = ? AND s.status = 'active' AND (s.current_period_end IS NULL OR s.current_period_end > ?)
      ORDER BY s.created_at DESC LIMIT 1`,
    user.id,
    now(),
  );
  if (subscription) {
    await insertEventWithDb(db, user.id, "subscription", `subscription:${subscription.id}`, settings.points.subscription, subscription.id, `Assinatura ${subscription.plan_name} ativa`, settings, existing);
  }

  if (await profileCompleteWithDb(db, user.id)) {
    await insertEventWithDb(db, user.id, "profile", `profile:${user.id}`, settings.points.profile, user.id, "Perfil completo", settings, existing);
  }
}

export async function evaluateWithDb(db: Db, user: User, settings: GamificationSettings): Promise<string[]> {
  const defs = achievementDefs(settings);
  const unlocked = await awardAchievementsWithDb(db, user.id, defs, settings);
  await completeChallengesWithDb(db, user.id, settings);
  unlocked.push(...(await awardAchievementsWithDb(db, user.id, defs, settings)));
  await grantLevelRewardCouponsWithDb(db, user.id);
  return [...new Set(unlocked)];
}

export async function eventKeysWithDb(db: Db, userId: string): Promise<Set<string>> {
  const rows = await db.all<{ event_key: string }>(
    "SELECT event_key FROM gamification_events WHERE user_id = ?",
    userId,
  );
  return new Set(rows.map((row) => row.event_key));
}

export async function dailyExplorePointsWithDb(db: Db, userId: string, settings: GamificationSettings): Promise<number> {
  const day = dayBounds(now(), settings.timezone);
  const row = await db.first<{ total: number }>(
    `SELECT COALESCE(SUM(points), 0) AS total FROM gamification_events
      WHERE user_id = ? AND kind = 'explore' AND created_at >= ? AND created_at < ?`,
    userId,
    day.start,
    day.end,
  );
  return Number(row?.total ?? 0);
}

export async function calculateStateWithDb(db: Db, user: User, settings: GamificationSettings) {
  const defs = achievementDefs(settings);
  const [prefs, unlockedRows, xp, usage, categories, exploreToday, challenges, history] = await Promise.all([
    preferencesWithDb(db, user.id),
    db.all<{ achievement_id: string; unlocked_at: string }>(
      "SELECT achievement_id, unlocked_at FROM gamification_achievements WHERE user_id = ?",
      user.id,
    ),
    totalXpWithDb(db, user.id),
    usageForWithDb(db, user.id, settings),
    db.all<{ kind: string; total: number }>(
      "SELECT kind, COALESCE(SUM(points),0) AS total FROM gamification_events WHERE user_id = ? GROUP BY kind",
      user.id,
    ),
    dailyExplorePointsWithDb(db, user.id, settings),
    activeChallengesWithDb(db, user.id),
    historyForWithDb(db, user.id, defs),
  ]);

  const unlocked = new Map(unlockedRows.map((row) => [row.achievement_id, row.unlocked_at]));
  const level = levelFor(xp);
  const resets = resetsAt(now(), settings.timezone, settings.weekStartsOn);
  const suspension = isSuspended(settings);
  const categoryTotals = new Map(categories.map((row) => [row.kind, Number(row.total)]));

  return {
    enabled: settings.enabled && prefs.enabled,
    globallyEnabled: settings.enabled,
    points: settings.points,
    dailyCap: settings.dailyCap,
    weeklyCap: settings.weeklyCap,
    dailyExplorePoints: exploreToday,
    economy: {
      dailyCap: settings.dailyCap,
      weeklyCap: settings.weeklyCap,
      dailyUsed: usage.daily,
      weeklyUsed: usage.weekly,
      dailyRemaining: Math.max(0, settings.dailyCap - usage.daily),
      weeklyRemaining: Math.max(0, settings.weeklyCap - usage.weekly),
      dailyResetsAt: resets.daily,
      weeklyResetsAt: resets.weekly,
      timezone: settings.timezone,
      weekStartsOn: settings.weekStartsOn,
      suspended: suspension,
      suspendedUntil: suspension ? settings.suspendedUntil : null,
      categories: CATEGORY_IDS.map((id) => {
        const cap = settings.categoryCaps[id] ?? 0;
        const used = usage.categories[id] ?? 0;
        return { id, cap, used, remaining: cap > 0 ? Math.max(0, cap - used) : null };
      }),
      activities: settings.activities,
    },
    progress: {
      xp,
      level: level.level,
      levelXp: level.levelXp,
      nextLevelXp: level.nextLevelXp,
      xpIntoTier: level.xpIntoTier,
      xpTier: level.xpTier,
      progressPct: level.progressPct,
    },
    categories: (["explore", "order", "subscription", "profile"] as const).map((kind) => ({
      id: kind,
      points: categoryTotals.get(kind) ?? 0,
    })),
    achievements: defs.map((def) => ({
      ...def,
      unlocked: unlocked.has(def.id),
      unlockedAt: unlocked.get(def.id) ?? null,
    })),
    challenges,
    history,
    preferences: prefs,
    config: { version: 2 },
  };
}

// Funções auxiliares WithDb
export async function usageForWithDb(db: Db, userId: string, settings: GamificationSettings, nowIso = now()): Promise<XpUsage & { day: { start: string; end: string }; week: { start: string; end: string } }> {
  const day = dayBounds(nowIso, settings.timezone);
  const week = weekBounds(nowIso, settings.timezone, settings.weekStartsOn);

  const [events, achievements, challenges, byKind] = await Promise.all([
    db.first<{ daily: number; weekly: number }>(
      `SELECT COALESCE(SUM(CASE WHEN created_at >= ? AND created_at < ? THEN points ELSE 0 END),0) AS daily,
              COALESCE(SUM(CASE WHEN created_at >= ? AND created_at < ? THEN points ELSE 0 END),0) AS weekly
         FROM gamification_events WHERE user_id = ?`,
      day.start,
      day.end,
      week.start,
      week.end,
      userId,
    ),
    db.first<{ daily: number; weekly: number }>(
      `SELECT COALESCE(SUM(CASE WHEN unlocked_at >= ? AND unlocked_at < ? THEN xp_awarded ELSE 0 END),0) AS daily,
              COALESCE(SUM(CASE WHEN unlocked_at >= ? AND unlocked_at < ? THEN xp_awarded ELSE 0 END),0) AS weekly
         FROM gamification_achievements WHERE user_id = ?`,
      day.start,
      day.end,
      week.start,
      week.end,
      userId,
    ),
    db.first<{ daily: number; weekly: number }>(
      `SELECT COALESCE(SUM(CASE WHEN completed_at >= ? AND completed_at < ? THEN xp_awarded ELSE 0 END),0) AS daily,
              COALESCE(SUM(CASE WHEN completed_at >= ? AND completed_at < ? THEN xp_awarded ELSE 0 END),0) AS weekly
         FROM gamification_challenge_completions WHERE user_id = ?`,
      day.start,
      day.end,
      week.start,
      week.end,
      userId,
    ),
    db.all<{ kind: string; total: number }>(
      `SELECT kind, COALESCE(SUM(points),0) AS total FROM gamification_events
        WHERE user_id = ? AND created_at >= ? AND created_at < ? GROUP BY kind`,
      userId,
      day.start,
      day.end,
    ),
  ]);

  const categories: Record<string, number> = {};
  for (const row of byKind) categories[row.kind] = Number(row.total);

  return {
    daily: Number(events?.daily ?? 0) + Number(achievements?.daily ?? 0) + Number(challenges?.daily ?? 0),
    weekly: Number(events?.weekly ?? 0) + Number(achievements?.weekly ?? 0) + Number(challenges?.weekly ?? 0),
    categories,
    day,
    week,
  };
}

export async function insertEventWithDb(db: Db, userId: string, kind: string, eventKey: string, points: number, sourceId: string | null, detail: string, settings: GamificationSettings, existing?: Set<string>): Promise<GrantOutcome> {
  if (existing?.has(eventKey)) return { awarded: false, granted: 0, reason: "duplicate" };

  const usage = await usageForWithDb(db, userId, settings);
  const decision = decideGrant(points, settings, usage, kind);
  const reason: GrantOutcome["reason"] =
    decision.limited === "suspended"
      ? "suspended"
      : decision.limited === "inactive"
        ? "inactive"
        : decision.limited === "daily"
          ? "daily"
          : decision.limited === "weekly"
            ? "weekly"
            : decision.limited === "category"
              ? "category"
              : "ok";

  const suffix =
    decision.limited === "suspended"
      ? " (suspenso)"
      : decision.limited === "daily" || decision.limited === "weekly" || decision.limited === "category"
        ? " (limite aplicado)"
        : decision.limited === "inactive"
          ? " (atividade desativada)"
          : "";

  const inserted = await db.run(
    `INSERT OR IGNORE INTO gamification_events (id, user_id, kind, event_key, points, source_id, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    uuid(),
    userId,
    kind,
    eventKey,
    decision.granted,
    sourceId,
    (detail + suffix).slice(0, 240),
    now(),
  );
  if (inserted.changes === 0) return { awarded: false, granted: 0, reason: "duplicate" };

  return { awarded: decision.granted > 0, granted: decision.granted, reason };
}

export async function awardAchievementsWithDb(db: Db, userId: string, defs: AchievementDef[], settings: GamificationSettings): Promise<string[]> {
  const awarded: string[] = [];
  for (let pass = 0; pass < 4; pass += 1) {
    const stats = await statsForWithDb(db, userId);
    const unlocked = new Set(
      (await db.all<{ achievement_id: string }>(
        "SELECT achievement_id FROM gamification_achievements WHERE user_id = ?",
        userId,
      )).map((row) => row.achievement_id),
    );
    let inserted = false;
    for (const def of defs) {
      if (!achievementUnlocked(def, stats)) continue;
      if (unlocked.has(def.id)) continue;
      const decision = decideGrant(def.xp, settings, await usageForWithDb(db, userId, settings), "achievement");
      const result = await db.run(
        `INSERT OR IGNORE INTO gamification_achievements (user_id, achievement_id, xp_awarded, unlocked_at)
         VALUES (?, ?, ?, ?)`,
        userId,
        def.id,
        decision.granted,
        now(),
      );
      if (result.changes > 0) {
        awarded.push(def.id);
        inserted = true;
        try {
          const { createNotificationWithDb } = await import("./notifications");
          await createNotificationWithDb(db, {
            userId,
            type: "achievement",
            title: "Conquista desbloqueada",
            body: `${def.title} (+${decision.granted} XP)`,
            link: "/gamificacao",
            channel: null,
          });
        } catch {
          /* ignore */
        }
      }
    }
    if (!inserted) break;
  }
  return awarded;
}

export async function activeChallengesWithDb(db: Db, userId: string) {
  const t = now();
  const challenges = await db.all<any>(
    `SELECT * FROM gamification_challenges
      WHERE active = 1 AND starts_at <= ? AND (ends_at IS NULL OR ends_at > ?)
      ORDER BY kind, created_at DESC`,
    t,
    t,
  );
  const completions = await db.all<{ challenge_id: string; completed_at: string }>(
    "SELECT challenge_id, completed_at FROM gamification_challenge_completions WHERE user_id = ?",
    userId,
  );
  const done = new Map(completions.map((row) => [row.challenge_id, row.completed_at]));

  const out = [];
  for (const challenge of challenges) {
    const windowStats = await statsForWithDb(db, userId, challenge.starts_at, challenge.ends_at ?? undefined);
    const value = windowStats[challenge.metric as keyof AchievementStats] ?? 0;
    const completedAt = done.get(challenge.id) ?? null;
    out.push({
      id: challenge.id,
      title: challenge.title,
      description: challenge.description,
      kind: challenge.kind,
      metric: challenge.metric,
      target: Number(challenge.target),
      xp: Number(challenge.xp_reward),
      startsAt: challenge.starts_at,
      endsAt: challenge.ends_at,
      progress: Math.min(Number(challenge.target), Math.max(0, Number(value))),
      completed: completedAt !== null,
      completedAt,
    });
  }
  return out;
}

export async function completeChallengesWithDb(db: Db, userId: string, settings: GamificationSettings): Promise<string[]> {
  const completed: string[] = [];
  for (const challenge of await activeChallengesWithDb(db, userId)) {
    if (challenge.completed || challenge.progress < challenge.target) continue;
    const decision = decideGrant(challenge.xp, settings, await usageForWithDb(db, userId, settings), "challenge");
    const result = await db.run(
      `INSERT OR IGNORE INTO gamification_challenge_completions (user_id, challenge_id, xp_awarded, completed_at)
       VALUES (?, ?, ?, ?)`,
      userId,
      challenge.id,
      decision.granted,
      now(),
    );
    if (result.changes > 0) {
      completed.push(challenge.id);
      try {
        const { createNotificationWithDb } = await import("./notifications");
        await createNotificationWithDb(db, {
          userId,
          type: "challenge",
          title: "Desafio concluído",
          body: `${challenge.title} (+${decision.granted} XP)`,
          link: "/gamificacao",
          channel: null,
        });
      } catch {
        /* ignore */
      }
    }
  }
  return completed;
}

export async function historyForWithDb(db: Db, userId: string, defs: AchievementDef[]) {
  const [events, achievements, challenges] = await Promise.all([
    db.all<any>(
      "SELECT kind, detail, points, created_at FROM gamification_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 30",
      userId,
    ),
    db.all<any>(
      `SELECT achievement_id, xp_awarded, unlocked_at FROM gamification_achievements
        WHERE user_id = ? ORDER BY unlocked_at DESC LIMIT 20`,
      userId,
    ),
    db.all<any>(
      `SELECT c.title, cc.xp_awarded, cc.completed_at FROM gamification_challenge_completions cc
         JOIN gamification_challenges c ON c.id = cc.challenge_id
        WHERE cc.user_id = ? ORDER BY cc.completed_at DESC LIMIT 20`,
      userId,
    ),
  ]);

  return [
    ...events.map((event) => ({
      kind: event.kind,
      title: event.detail ?? event.kind,
      points: Number(event.points),
      at: event.created_at,
    })),
    ...achievements.map((row) => ({
      kind: "achievement",
      title: defs.find((def) => def.id === row.achievement_id)?.title ?? "Conquista",
      points: Number(row.xp_awarded),
      at: row.unlocked_at,
    })),
    ...challenges.map((row) => ({
      kind: "challenge",
      title: row.title,
      points: Number(row.xp_awarded),
      at: row.completed_at,
    })),
  ]
    .filter((entry) => entry.at)
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 30);
}

export async function grantLevelRewardCouponsWithDb(db: Db, userId: string) {
  return grantLevelRewardCouponsWithDbFromCoupons(db, userId);
}


export const gamification = new Hono();


/* -------------------------------- settings -------------------------------- */

type GamificationSettings = EconomySettings & {
  enabled: boolean;
  points: GamificationPoints;
  customAchievements: AchievementDef[];
};

function parseJson<T>(value: unknown, fallback: T): T {
  try {
    return JSON.parse(String(value ?? "")) as T;
  } catch {
    return fallback;
  }
}

function achievementDefs(settings: GamificationSettings): AchievementDef[] {
  return [...BUILTIN_ACHIEVEMENTS, ...settings.customAchievements];
}


/* ------------------------------ rotas do usuário --------------------------- */

gamification.get("/me", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const signal = (c as any).req?.signal;
  let user: User | null;
  try {
    user = await currentUserWithDb(db, c);
  } catch (err) {
    if (signal?.aborted) {
      console.warn("[edge] gamification/me cancelado, ignorando.");
      return;
    }
    throw err;
  }
  if (!user) {
    return c.json({ error: "Faça login para continuar.", details: null }, 401);
  }
  return c.json(await stateForWithDb(db, user));
});

gamification.post("/explore", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  await rateLimitWithDb(db, `umee:explore:${user.id}`, 40, 60_000);
  const settings = await loadSettingsWithDb(db);
  const prefs = await preferencesWithDb(db, user.id);
  if (!settings.enabled || !prefs.enabled) {
    return c.json({ awarded: false, reason: "disabled", state: await readStateWithDb(db, user) });
  }
  if (isSuspended(settings)) {
    return c.json({ awarded: false, reason: "suspended", state: await readStateWithDb(db, user) });
  }
  if (!settings.activities.explore) {
    return c.json({ awarded: false, reason: "inactive", state: await readStateWithDb(db, user) });
  }
  const body = await c.req.json().catch(() => ({}));
  const path = normalizeExplorePath(body.path);
  if (!path) throw new HttpError(400, "Seção inválida para descoberta.");

  const outcome = await insertEventWithDb(db, user.id, "explore", `explore:${path}`, settings.points.explore, path, `Descobriu a seção ${path === "/" ? "início" : path.replace("/", "")}`, settings);
  const unlocked = outcome.awarded ? await evaluateWithDb(db, user, settings) : [];

  const state = await readStateWithDb(db, user);
  const reason =
    outcome.reason === "daily"
      ? "daily_cap"
      : outcome.reason === "weekly"
        ? "weekly_cap"
        : outcome.reason === "category"
          ? "category_cap"
          : outcome.reason === "suspended"
            ? "suspended"
            : outcome.reason === "inactive"
              ? "inactive"
              : undefined;
  return c.json({
    awarded: outcome.awarded,
    duplicate: outcome.reason === "duplicate",
    reason,
    unlocked,
    state,
  });
});

gamification.patch("/preferences", async (c) => {
  const db = (c as any).db as Db;
  if (!db) return c.json({ ok: false, error: "Serviço indisponível." }, 503);
  const user = await requireUserWithDb(db, c);
  const body = await c.req.json().catch(() => ({}));
  const current = await preferencesWithDb(db, user.id);
  const enabled = body.enabled === undefined ? current.enabled : body.enabled !== false;
  const notifications = body.notifications === undefined ? current.notifications : body.notifications !== false;
  await db.run(
    `INSERT INTO gamification_preferences (user_id, enabled, notifications, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, notifications = excluded.notifications, updated_at = excluded.updated_at`,
    user.id,
    enabled ? 1 : 0,
    notifications ? 1 : 0,
    now(),
  );
  return c.json(await stateForWithDb(db, user));
});
