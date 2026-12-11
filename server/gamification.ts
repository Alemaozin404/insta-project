/**
 * UMEE no servidor.
 *
 * - XP nunca vem do cliente: é somado de eventos verificados e recompensas.
 * - Limite diário e semanal aplicados de forma atômica, em conjunto.
 * - Eventos têm chave única por usuário (idempotência real no banco).
 * - O total já conquistado permanece preservado; só a capacidade renova.
 * - Descoberta de seções é a única contribuição do cliente e tem limite diário.
 */

import { Hono } from "hono";
import { one, q, run, uuid, now, db } from "./db";
import { HttpError, audit, rateLimit, requireAdmin, requireUser, type User } from "./core";
import { grantLevelRewardCoupons } from "./coupons";
import {
  BUILTIN_ACHIEVEMENTS,
  DEFAULT_DAILY_CAP,
  DEFAULT_POINTS,
  achievementUnlocked,
  clampDailyCap,
  levelFor,
  normalizeExplorePath,
  sanitizeAchievements,
  sanitizeChallenge,
  sanitizePoints,
  sanitizePointsDefault,
  type AchievementDef,
  type AchievementStats,
} from "./gamification-core";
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
  type EconomySettings,
  type XpUsage,
  weekBounds,
  weekStartDay,
} from "./xp-economy";

type Bounds = { start: string; end: string };

export const gamification = new Hono();
export const gamificationAdmin = new Hono();

/* -------------------------------- settings -------------------------------- */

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

function loadSettings(): GamificationSettings {
  let row = one<any>("SELECT * FROM gamification_settings WHERE id = 1");
  if (!row) {
    run(
      "INSERT INTO gamification_settings (id, enabled, points_json, daily_cap, achievements_json, updated_at) VALUES (1, 1, ?, ?, '[]', ?)",
      JSON.stringify(DEFAULT_POINTS),
      DEFAULT_DAILY_CAP,
      now(),
    );
    row = one<any>("SELECT * FROM gamification_settings WHERE id = 1");
  }
  return {
    enabled: !!row.enabled,
    points: sanitizePoints(parseJson(row.points_json, DEFAULT_POINTS)),
    dailyCap: clampDailyCap(row.daily_cap),
    weeklyCap: clampWeeklyCap(row.weekly_cap),
    timezone: validTimeZone(row.timezone),
    weekStartsOn: weekStartDay(row.week_starts_on),
    categoryCaps: sanitizeCategoryCaps(parseJson(row.category_caps_json, {})),
    activities: sanitizeActivities(parseJson(row.activities_json, DEFAULT_ECONOMY.activities)),
    suspendedUntil: sanitizeSuspendedUntil(row.suspended_until),
    customAchievements: sanitizeAchievements(parseJson(row.achievements_json, [])),
  };
}

function achievementDefs(settings = loadSettings()): AchievementDef[] {
  return [...BUILTIN_ACHIEVEMENTS, ...settings.customAchievements];
}

function preferences(userId: string) {
  let row = one<any>("SELECT * FROM gamification_preferences WHERE user_id = ?", userId);
  if (!row) {
    run(
      "INSERT INTO gamification_preferences (user_id, enabled, notifications, updated_at) VALUES (?, 1, 1, ?)",
      userId,
      now(),
    );
    row = one<any>("SELECT * FROM gamification_preferences WHERE user_id = ?", userId);
  }
  return { enabled: !!row.enabled, notifications: !!row.notifications };
}

/* ---------------------------------- xp ------------------------------------ */

function totalXp(userId: string): number {
  const events = one<{ total: number }>(
    "SELECT COALESCE(SUM(points), 0) AS total FROM gamification_events WHERE user_id = ?",
    userId,
  );
  const achievements = one<{ total: number }>(
    "SELECT COALESCE(SUM(xp_awarded), 0) AS total FROM gamification_achievements WHERE user_id = ?",
    userId,
  );
  const challenges = one<{ total: number }>(
    "SELECT COALESCE(SUM(xp_awarded), 0) AS total FROM gamification_challenge_completions WHERE user_id = ?",
    userId,
  );
  return Number(events?.total ?? 0) + Number(achievements?.total ?? 0) + Number(challenges?.total ?? 0);
}

function profileComplete(userId: string): boolean {
  const row = one<{ name: string | null; instagram: string | null }>(
    "SELECT name, instagram FROM profiles WHERE id = ?",
    userId,
  );
    return Boolean(row?.name && row.name.trim().length >= 3 && row.instagram && row.instagram.trim().length > 0);
}

function eventSum(userId: string, window: { start: string; end: string }): number {
  return Number(
    one<{ total: number }>(
      "SELECT COALESCE(SUM(points),0) AS total FROM gamification_events WHERE user_id = ? AND created_at >= ? AND created_at < ?",
      userId,
      window.start,
      window.end,
    )?.total ?? 0,
  );
}

function achievementSum(userId: string, window: { start: string; end: string }): number {
  return Number(
    one<{ total: number }>(
      "SELECT COALESCE(SUM(xp_awarded),0) AS total FROM gamification_achievements WHERE user_id = ? AND unlocked_at >= ? AND unlocked_at < ?",
      userId,
      window.start,
      window.end,
    )?.total ?? 0,
  );
}

function challengeSum(userId: string, window: { start: string; end: string }): number {
  return Number(
    one<{ total: number }>(
      "SELECT COALESCE(SUM(xp_awarded),0) AS total FROM gamification_challenge_completions WHERE user_id = ? AND completed_at >= ? AND completed_at < ?",
      userId,
      window.start,
      window.end,
    )?.total ?? 0,
  );
}

function usageFor(userId: string, settings: GamificationSettings, nowIso = now()): XpUsage & { day: { start: string; end: string }; week: { start: string; end: string } } {
  const day = dayBounds(nowIso, settings.timezone);
  const week = weekBounds(nowIso, settings.timezone, settings.weekStartsOn);
  const daily = eventSum(userId, day) + achievementSum(userId, day) + challengeSum(userId, day);
  const weekly = eventSum(userId, week) + achievementSum(userId, week) + challengeSum(userId, week);
  const categories: Record<string, number> = {};
  const rows = q<{ kind: string; total: number }>(
    `SELECT kind, COALESCE(SUM(points),0) AS total FROM gamification_events
      WHERE user_id = ? AND created_at >= ? AND created_at < ? GROUP BY kind`,
    userId,
    day.start,
    day.end,
  );
  for (const row of rows) categories[row.kind] = Number(row.total);
  return { daily, weekly, categories, day, week };
}

type GrantOutcome = {
  awarded: boolean;
  granted: number;
  reason: "ok" | "duplicate" | "daily" | "weekly" | "category" | "suspended" | "inactive";
};

/** Insere um evento de XP aplicando todos os limites no mesmo instante. */
function insertEvent(
  userId: string,
  kind: string,
  eventKey: string,
  points: number,
  sourceId: string | null,
  detail: string,
  settings: GamificationSettings,
): GrantOutcome {
  const duplicate = one<{ id: string }>(
    "SELECT id FROM gamification_events WHERE user_id = ? AND event_key = ?",
    userId,
    eventKey,
  );
  if (duplicate) return { awarded: false, granted: 0, reason: "duplicate" };

  const usage = usageFor(userId, settings);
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
  run(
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
  return {
    awarded: decision.granted > 0,
    granted: decision.granted,
    reason,
  };
}

/** Recompensas verificadas: pedidos confirmados, assinatura ativa e perfil completo. */
function syncVerified(user: User, settings: GamificationSettings): void {
  // Atividades desativadas continuam sendo consumidas com 0 XP. Assim, reativar
  // uma categoria não concede pontos retroativos por eventos antigos.
  const orders = q<{ id: string; code: string }>(
    "SELECT id, code FROM orders WHERE user_id = ? AND status IN ('paid','processing','completed') ORDER BY created_at LIMIT 200",
    user.id,
  );
  for (const order of orders) {
    insertEvent(
      user.id,
      "order",
      `order:${order.id}`,
      settings.points.order,
      order.id,
      `Pedido ${order.code} confirmado`,
      settings,
    );
  }

  const subscription = one<{ id: string; plan_name: string }>(
    `SELECT s.id, p.name AS plan_name FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.user_id = ? AND s.status = 'active' AND (s.current_period_end IS NULL OR s.current_period_end > ?)
      ORDER BY s.created_at DESC LIMIT 1`,
    user.id,
    now(),
  );
  if (subscription) {
    insertEvent(
      user.id,
      "subscription",
      `subscription:${subscription.id}`,
      settings.points.subscription,
      subscription.id,
      `Assinatura ${subscription.plan_name} ativa`,
      settings,
    );
  }

  if (profileComplete(user.id)) {
    insertEvent(
      user.id,
      "profile",
      `profile:${user.id}`,
      settings.points.profile,
      user.id,
      "Perfil completo",
      settings,
    );
  }
}

function statsFor(userId: string, from?: string, to?: string): AchievementStats {
  const range = from ? " AND created_at >= ?" : "";
  const args: any[] = [userId];
  if (from) args.push(from);
  let rangeEnd = "";
  if (to) {
    rangeEnd = " AND created_at < ?";
    args.push(to);
  }
  const counts = q<{ kind: string; count: number }>(
    `SELECT kind, COUNT(*) AS count FROM gamification_events WHERE user_id = ?${range}${rangeEnd} GROUP BY kind`,
    ...args,
  );
  const byKind = new Map(counts.map((row) => [row.kind, Number(row.count)]));
  const explore = one<{ count: number }>(
    `SELECT COUNT(DISTINCT source_id) AS count FROM gamification_events WHERE user_id = ? AND kind = 'explore'${range}${rangeEnd}`,
    ...args,
  );
  const challengeArgs = [userId];
  let challengeSql = "SELECT COUNT(*) AS count FROM gamification_challenge_completions WHERE user_id = ?";
  if (from) {
    challengeSql += " AND completed_at >= ?";
    challengeArgs.push(from);
  }
  if (to) {
    challengeSql += " AND completed_at < ?";
    challengeArgs.push(to);
  }
  const challenges = one<{ count: number }>(challengeSql, ...challengeArgs);
  return {
    events: [...byKind.values()].reduce((sum, value) => sum + value, 0),
    explore: Number(explore?.count ?? 0),
    orders: byKind.get("order") ?? 0,
    subscriptions: byKind.get("subscription") ?? 0,
    challenges: Number(challenges?.count ?? 0),
    profile: profileComplete(userId) ? 1 : 0,
    level: levelFor(totalXp(userId)).level,
  };
}

/* ------------------------------- escrita ---------------------------------- */

function awardAchievements(userId: string, defs: AchievementDef[], settings: GamificationSettings): string[] {
  const awarded: string[] = [];
  for (let pass = 0; pass < 4; pass += 1) {
    const stats = statsFor(userId);
    let inserted = false;
    for (const def of defs) {
      if (!achievementUnlocked(def, stats)) continue;
      if (one("SELECT 1 FROM gamification_achievements WHERE user_id = ? AND achievement_id = ?", userId, def.id)) {
        continue;
      }
      const decision = decideGrant(def.xp, settings, usageFor(userId, settings), "achievement");
      const result = run(
        `INSERT OR IGNORE INTO gamification_achievements (user_id, achievement_id, xp_awarded, unlocked_at)
         VALUES (?, ?, ?, ?)`,
        userId,
        def.id,
        decision.granted,
        now(),
      );
      if (Number(result.changes ?? 0) > 0) {
        awarded.push(def.id);
        inserted = true;
      }
    }
    if (!inserted) break;
  }
  return awarded;
}

function activeChallenges(userId: string) {
  const t = now();
  return q<any>(
    `SELECT * FROM gamification_challenges
      WHERE active = 1 AND starts_at <= ? AND (ends_at IS NULL OR ends_at > ?)
      ORDER BY kind, created_at DESC`,
    t,
    t,
  ).map((challenge) => {
    const completion = one<any>(
      "SELECT completed_at FROM gamification_challenge_completions WHERE user_id = ? AND challenge_id = ?",
      userId,
      challenge.id,
    );
    const windowStats = statsFor(userId, challenge.starts_at, challenge.ends_at ?? undefined);
    const value = windowStats[challenge.metric as keyof AchievementStats] ?? 0;
    return {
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
      completed: Boolean(completion),
      completedAt: completion?.completed_at ?? null,
    };
  });
}

function completeChallenges(userId: string, settings: GamificationSettings): string[] {
  const completed: string[] = [];
  for (const challenge of activeChallenges(userId)) {
    if (challenge.completed || challenge.progress < challenge.target) continue;
    const decision = decideGrant(challenge.xp, settings, usageFor(userId, settings), "challenge");
    const result = run(
      `INSERT OR IGNORE INTO gamification_challenge_completions (user_id, challenge_id, xp_awarded, completed_at)
       VALUES (?, ?, ?, ?)`,
      userId,
      challenge.id,
      decision.granted,
      now(),
    );
    if (Number(result.changes ?? 0) > 0) completed.push(challenge.id);
  }
  return completed;
}

function evaluate(user: User, settings: GamificationSettings): string[] {
  const defs = achievementDefs(settings);
  const unlocked = awardAchievements(user.id, defs, settings);
  completeChallenges(user.id, settings);
  unlocked.push(...awardAchievements(user.id, defs, settings));
  // Cupom de marco de nível: sai aqui, junto da escrita de XP. As leituras de
  // estado também passam por evaluate, o que cobre quem já passou do marco.
  grantLevelRewardCoupons(user.id);
  return [...new Set(unlocked)];
}

/* --------------------------------- estado --------------------------------- */

function historyFor(userId: string, defs: AchievementDef[]) {
  const events = q<any>(
    "SELECT kind, detail, points, created_at FROM gamification_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 30",
    userId,
  ).map((event) => ({
    kind: event.kind,
    title: event.detail ?? event.kind,
    points: Number(event.points),
    at: event.created_at,
  }));

  const achievements = q<any>(
    `SELECT achievement_id, xp_awarded, unlocked_at FROM gamification_achievements
      WHERE user_id = ? ORDER BY unlocked_at DESC LIMIT 20`,
    userId,
  ).map((row) => ({
    kind: "achievement",
    title: defs.find((def) => def.id === row.achievement_id)?.title ?? "Conquista",
    points: Number(row.xp_awarded),
    at: row.unlocked_at,
  }));

  const challenges = q<any>(
    `SELECT c.title, cc.xp_awarded, cc.completed_at FROM gamification_challenge_completions cc
       JOIN gamification_challenges c ON c.id = cc.challenge_id
      WHERE cc.user_id = ? ORDER BY cc.completed_at DESC LIMIT 20`,
    userId,
  ).map((row) => ({
    kind: "challenge",
    title: row.title,
    points: Number(row.xp_awarded),
    at: row.completed_at,
  }));

  return [...events, ...achievements, ...challenges]
    .filter((entry) => entry.at)
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 30);
}

function dailyExplorePoints(userId: string, settings: GamificationSettings): number {
  const day = dayBounds(now(), settings.timezone);
  const row = one<{ total: number }>(
    `SELECT COALESCE(SUM(points), 0) AS total FROM gamification_events
      WHERE user_id = ? AND kind = 'explore' AND created_at >= ? AND created_at < ?`,
    userId,
    day.start,
    day.end,
  );
  return Number(row?.total ?? 0);
}

function calculateState(user: User, settings: GamificationSettings) {
  const prefs = preferences(user.id);
  const defs = achievementDefs(settings);
  const unlockedRows = q<any>(
    "SELECT achievement_id, unlocked_at FROM gamification_achievements WHERE user_id = ?",
    user.id,
  );
  const unlocked = new Map(unlockedRows.map((row) => [row.achievement_id, row.unlocked_at]));
  const xp = totalXp(user.id);
  const level = levelFor(xp);
  const usage = usageFor(user.id, settings);
  const resets = resetsAt(now(), settings.timezone, settings.weekStartsOn);
  const suspension = isSuspended(settings);

  return {
    enabled: settings.enabled && prefs.enabled,
    globallyEnabled: settings.enabled,
    points: settings.points,
    dailyCap: settings.dailyCap,
    weeklyCap: settings.weeklyCap,
    dailyExplorePoints: dailyExplorePoints(user.id, settings),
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
      points: Number(
        one<{ total: number }>(
          "SELECT COALESCE(SUM(points),0) AS total FROM gamification_events WHERE user_id = ? AND kind = ?",
          user.id,
          kind,
        )?.total ?? 0,
      ),
    })),
    achievements: defs.map((def) => ({
      ...def,
      unlocked: unlocked.has(def.id),
      unlockedAt: unlocked.get(def.id) ?? null,
    })),
    challenges: activeChallenges(user.id),
    history: historyFor(user.id, defs),
    preferences: prefs,
    config: { version: 2 },
  };
}

/** Escreve (sync + avaliação) e lê dentro da mesma transação para atomicidade. */
function stateFor(user: User): ReturnType<typeof calculateState> {
  const settings = loadSettings();
  const prefs = preferences(user.id);
  if (settings.enabled && prefs.enabled) {
    const tx = db.transaction(() => {
      syncVerified(user, settings);
      evaluate(user, settings);
    });
    tx();
  }
  return calculateState(user, settings);
}

function readState(user: User) {
  return calculateState(user, loadSettings());
}

/* ------------------------------ rotas do usuário --------------------------- */

gamification.get("/me", async (c) => {
  const user = await requireUser(c);
  return c.json(stateFor(user));
});

gamification.post("/explore", async (c) => {
  const user = await requireUser(c);
  rateLimit(`umee:explore:${user.id}`, 40, 60_000);
  const settings = loadSettings();
  const prefs = preferences(user.id);
  if (!settings.enabled) return c.json({ awarded: false, reason: "disabled", state: readState(user) });
  if (!prefs.enabled) return c.json({ awarded: false, reason: "disabled", state: readState(user) });
  if (isSuspended(settings)) {
    return c.json({ awarded: false, reason: "suspended", state: readState(user) });
  }
  if (!settings.activities.explore) {
    return c.json({ awarded: false, reason: "inactive", state: readState(user) });
  }
  const body = await c.req.json().catch(() => ({}));
  const path = normalizeExplorePath(body.path);
  if (!path) throw new HttpError(400, "Seção inválida para descoberta.");

  const result = db.transaction(() => {
    const outcome = insertEvent(
      user.id,
      "explore",
      `explore:${path}`,
      settings.points.explore,
      path,
      `Descobriu a seção ${path === "/" ? "início" : path.replace("/", "")}`,
      settings,
    );
    const unlocked = outcome.awarded ? evaluate(user, settings) : [];
    return { outcome, unlocked };
  })();

  const state = readState(user);
  const reason =
    result.outcome.reason === "daily"
      ? "daily_cap"
      : result.outcome.reason === "weekly"
        ? "weekly_cap"
        : result.outcome.reason === "category"
          ? "category_cap"
          : result.outcome.reason === "suspended"
            ? "suspended"
            : result.outcome.reason === "inactive"
              ? "inactive"
              : undefined;
  return c.json({
    awarded: result.outcome.awarded,
    duplicate: result.outcome.reason === "duplicate",
    reason,
    unlocked: result.unlocked,
    state,
  });
});

gamification.patch("/preferences", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const current = preferences(user.id);
  const enabled = body.enabled === undefined ? current.enabled : body.enabled !== false;
  const notifications = body.notifications === undefined ? current.notifications : body.notifications !== false;
  run(
    `INSERT INTO gamification_preferences (user_id, enabled, notifications, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, notifications = excluded.notifications, updated_at = excluded.updated_at`,
    user.id,
    enabled ? 1 : 0,
    notifications ? 1 : 0,
    now(),
  );
  return c.json(stateFor(user));
});

/* -------------------------------- admin ---------------------------------- */

gamificationAdmin.use("*", async (c, next) => {
  await requireAdmin(c);
  await next();
});

function totalsBetween(start: string, end: string, userId?: string) {
  const filter = userId ? " AND user_id = ?" : "";
  const args = userId ? [start, end, userId] : [start, end];
  return (
    Number(
      one<{ total: number }>(
        `SELECT COALESCE(SUM(points),0) AS total FROM gamification_events WHERE created_at >= ? AND created_at < ?${filter}`,
        ...args,
      )?.total ?? 0,
    ) +
    Number(
      one<{ total: number }>(
        `SELECT COALESCE(SUM(xp_awarded),0) AS total FROM gamification_achievements WHERE unlocked_at >= ? AND unlocked_at < ?${filter}`,
        ...args,
      )?.total ?? 0,
    ) +
    Number(
      one<{ total: number }>(
        `SELECT COALESCE(SUM(xp_awarded),0) AS total FROM gamification_challenge_completions WHERE completed_at >= ? AND completed_at < ?${filter}`,
        ...args,
      )?.total ?? 0,
    )
  );
}

function usersAtLimit(start: string, end: string, cap: number): number {
  const row = one<{ count: number }>(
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
  const settings = loadSettings();
  const defs = achievementDefs(settings);
  const day = dayBounds(now(), settings.timezone);
  const week = weekBounds(now(), settings.timezone, settings.weekStartsOn);
  const totalUsers =
    one<{ count: number }>("SELECT COUNT(DISTINCT user_id) AS count FROM gamification_events")?.count ?? 0;
  const xpTotal =
    Number(one<{ total: number }>("SELECT COALESCE(SUM(points),0) AS total FROM gamification_events")?.total ?? 0) +
    Number(
      one<{ total: number }>("SELECT COALESCE(SUM(xp_awarded),0) AS total FROM gamification_achievements")?.total ?? 0,
    ) +
    Number(
      one<{ total: number }>(
        "SELECT COALESCE(SUM(xp_awarded),0) AS total FROM gamification_challenge_completions",
      )?.total ?? 0,
    );
  const achievementsUnlocked =
    one<{ count: number }>("SELECT COUNT(*) AS count FROM gamification_achievements")?.count ?? 0;
  const challengesCompleted =
    one<{ count: number }>("SELECT COUNT(*) AS count FROM gamification_challenge_completions")?.count ?? 0;
  const eventsToday =
    one<{ count: number }>(
      "SELECT COUNT(*) AS count FROM gamification_events WHERE created_at >= ? AND created_at < ?",
      day.start,
      day.end,
    )?.count ?? 0;

  const recent = q<any>(
    `SELECT e.kind, e.points, e.detail, e.created_at, p.name, p.email
       FROM gamification_events e JOIN profiles p ON p.id = e.user_id
      ORDER BY e.created_at DESC LIMIT 25`,
  );

  const unlockCounts = new Map(
    q<{ achievement_id: string; count: number }>(
      "SELECT achievement_id, COUNT(*) AS count FROM gamification_achievements GROUP BY achievement_id",
    ).map((row) => [row.achievement_id, Number(row.count)]),
  );

  const adminLogs = q<any>(
    `SELECT actor_email, action, entity, entity_id, details, created_at FROM admin_logs
      WHERE action LIKE 'coupon.%' OR action LIKE 'gamification.%'
      ORDER BY created_at DESC LIMIT 25`,
  );

  return c.json({
    metrics: {
      totalUsers: Number(totalUsers),
      xpTotal,
      achievementsUnlocked: Number(achievementsUnlocked),
      challengesCompleted: Number(challengesCompleted),
      eventsToday: Number(eventsToday),
      activeChallenges: q<any>(
        "SELECT id FROM gamification_challenges WHERE active = 1 AND starts_at <= ? AND (ends_at IS NULL OR ends_at > ?)",
        now(),
        now(),
      ).length,
      xpToday: totalsBetween(day.start, day.end),
      xpWeek: totalsBetween(week.start, week.end),
      usersAtDailyLimit: usersAtLimit(day.start, day.end, settings.dailyCap),
      usersAtWeeklyLimit: usersAtLimit(week.start, week.end, settings.weeklyCap),
      couponsIssued: one<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_grants")?.count ?? 0,
      couponsReleased:
        one<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_grants WHERE status = 'available'")?.count ?? 0,
      couponsRedeemed:
        one<{ count: number }>("SELECT COUNT(*) AS count FROM coupon_grants WHERE status = 'redeemed'")?.count ?? 0,
      couponsExpired:
        one<{ count: number }>(
          "SELECT COUNT(*) AS count FROM coupons WHERE ends_at IS NOT NULL AND ends_at < ?",
          now(),
        )?.count ?? 0,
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
    challenges: q<any>("SELECT * FROM gamification_challenges ORDER BY created_at DESC"),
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
  const admin = (await requireAdmin(c)) as User;
  const body = await c.req.json().catch(() => ({}));
  const current = loadSettings();
  const points = sanitizePoints({ ...current.points, ...(body.points ?? {}) });
  const dailyCap = clampDailyCap(body.dailyCap ?? current.dailyCap);
  const weeklyCap = clampWeeklyCap(body.weeklyCap ?? current.weeklyCap);
  const enabled = body.enabled === undefined ? current.enabled : body.enabled !== false;
  const timezone = body.timezone === undefined ? current.timezone : validTimeZone(body.timezone);
  const weekStartsOn = body.weekStartsOn === undefined ? current.weekStartsOn : Number(body.weekStartsOn);
  const categoryCaps =
    body.categoryCaps === undefined ? current.categoryCaps : sanitizeCategoryCaps(body.categoryCaps);
  const activities = body.activities === undefined ? current.activities : sanitizeActivities(body.activities);
  const suspendedUntil =
    body.suspendedUntil === undefined ? current.suspendedUntil : sanitizeSuspendedUntil(body.suspendedUntil);
  const custom =
    body.achievements === undefined ? current.customAchievements : sanitizeAchievements(body.achievements);
  run(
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
  audit(admin, "gamification.settings", "gamification", "1", {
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
  const admin = (await requireAdmin(c)) as User;
  const body = await c.req.json().catch(() => ({}));
  let challenge;
  try {
    challenge = sanitizeChallenge(body);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Desafio inválido.");
  }
  const id = uuid();
  run(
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
  audit(admin, "gamification.challenge.create", "gamification_challenge", id, challenge);
  return c.json({ ok: true, id }, 201);
});

gamificationAdmin.patch("/challenges/:id", async (c) => {
  const admin = (await requireAdmin(c)) as User;
  const body = await c.req.json().catch(() => ({}));
  const row = one<any>("SELECT id FROM gamification_challenges WHERE id = ?", c.req.param("id"));
  if (!row) throw new HttpError(404, "Desafio não encontrado.");
  if (body.active !== undefined) {
    run("UPDATE gamification_challenges SET active = ? WHERE id = ?", body.active ? 1 : 0, row.id);
  }
  if (typeof body.endsAt === "string" && body.endsAt) {
    const end = new Date(body.endsAt);
    if (!Number.isNaN(end.getTime())) {
      run("UPDATE gamification_challenges SET ends_at = ? WHERE id = ?", end.toISOString(), row.id);
    }
  }
  audit(admin, "gamification.challenge.update", "gamification_challenge", row.id, body);
  return c.json({ ok: true });
});

gamificationAdmin.post("/challenges/:id/renew", async (c) => {
  const admin = (await requireAdmin(c)) as User;
  const body = await c.req.json().catch(() => ({}));
  const row = one<any>("SELECT * FROM gamification_challenges WHERE id = ?", c.req.param("id"));
  if (!row) throw new HttpError(404, "Desafio não encontrado.");
  const days = Math.max(1, Math.min(90, Math.round(Number(body.days) || 7)));
  const base = row.ends_at && new Date(row.ends_at).getTime() > Date.now() ? new Date(row.ends_at) : new Date();
  const endsAt = new Date(base.getTime() + days * 86400_000).toISOString();
  run("UPDATE gamification_challenges SET ends_at = ?, active = 1 WHERE id = ?", endsAt, row.id);
  audit(admin, "gamification.challenge.renew", "gamification_challenge", row.id, { days, endsAt });
  return c.json({ ok: true, endsAt });
});

gamificationAdmin.post("/achievements", async (c) => {
  const admin = (await requireAdmin(c)) as User;
  const body = await c.req.json().catch(() => ({}));
  const [custom] = sanitizeAchievements([body]);
  if (!custom) throw new HttpError(400, "Conquista inválida. Verifique identificador, métrica e meta.");
  const settings = loadSettings();
  if (settings.customAchievements.some((achievement) => achievement.id === custom.id)) {
    throw new HttpError(409, "Já existe uma conquista com este identificador.");
  }
  const next = [...settings.customAchievements, custom];
  run(
    "UPDATE gamification_settings SET achievements_json = ?, updated_at = ? WHERE id = 1",
    JSON.stringify(next),
    now(),
  );
  audit(admin, "gamification.achievement.create", "gamification_achievement", custom.id, custom);
  return c.json({ ok: true, achievement: custom }, 201);
});
