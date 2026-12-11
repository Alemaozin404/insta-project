// Etapa 4: gamificação na borda (XP, níveis, conquistas e desafios).
//
// Porte de `server/gamification.ts` e de `server/gamification-core.ts` para D1.
// As regras são puras e continuam vindo de `server/`; aqui só muda o banco
// (assíncrono) e não há transação. Toda escrita é idempotente por chave única,
// então repetir a chamada não duplica XP.

import { Hono } from "hono";
import { now, uuid, type Db } from "./db";
import { HttpError, rateLimit, requireUser } from "./auth";
import type { User } from "./core";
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
import { grantLevelRewardCoupons } from "./coupons";

let D: Db;
export function setGamificationDb(db: Db) {
  D = db;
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

async function loadSettings(): Promise<GamificationSettings> {
  let row = await D.first<any>("SELECT * FROM gamification_settings WHERE id = 1");
  if (!row) {
    await D.run(
      "INSERT OR IGNORE INTO gamification_settings (id, enabled, points_json, daily_cap, achievements_json, updated_at) VALUES (1, 1, ?, ?, '[]', ?)",
      JSON.stringify(DEFAULT_POINTS),
      DEFAULT_ECONOMY.dailyCap,
      now(),
    );
    row = await D.first<any>("SELECT * FROM gamification_settings WHERE id = 1");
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

function achievementDefs(settings: GamificationSettings): AchievementDef[] {
  return [...BUILTIN_ACHIEVEMENTS, ...settings.customAchievements];
}

async function preferences(userId: string) {
  let row = await D.first<any>("SELECT * FROM gamification_preferences WHERE user_id = ?", userId);
  if (!row) {
    await D.run(
      "INSERT OR IGNORE INTO gamification_preferences (user_id, enabled, notifications, updated_at) VALUES (?, 1, 1, ?)",
      userId,
      now(),
    );
    row = await D.first<any>("SELECT * FROM gamification_preferences WHERE user_id = ?", userId);
  }
  return { enabled: !!row?.enabled, notifications: !!row?.notifications };
}

/* ---------------------------------- xp ------------------------------------ */

async function totalXp(userId: string): Promise<number> {
  const row = await D.first<{ total: number }>(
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

async function profileComplete(userId: string): Promise<boolean> {
  const row = await D.first<{ name: string | null; instagram: string | null }>(
    "SELECT name, instagram FROM profiles WHERE id = ?",
    userId,
  );
  return Boolean(row?.name && row.name.trim().length >= 3 && row.instagram && row.instagram.trim().length > 0);
}

/** Soma do XP concedido no dia e na semana (eventos, conquistas e desafios). */
async function usageFor(
  userId: string,
  settings: GamificationSettings,
  nowIso = now(),
): Promise<XpUsage & { day: { start: string; end: string }; week: { start: string; end: string } }> {
  const day = dayBounds(nowIso, settings.timezone);
  const week = weekBounds(nowIso, settings.timezone, settings.weekStartsOn);

  const [events, achievements, challenges, byKind] = await Promise.all([
    D.first<{ daily: number; weekly: number }>(
      `SELECT COALESCE(SUM(CASE WHEN created_at >= ? AND created_at < ? THEN points ELSE 0 END),0) AS daily,
              COALESCE(SUM(CASE WHEN created_at >= ? AND created_at < ? THEN points ELSE 0 END),0) AS weekly
         FROM gamification_events WHERE user_id = ?`,
      day.start,
      day.end,
      week.start,
      week.end,
      userId,
    ),
    D.first<{ daily: number; weekly: number }>(
      `SELECT COALESCE(SUM(CASE WHEN unlocked_at >= ? AND unlocked_at < ? THEN xp_awarded ELSE 0 END),0) AS daily,
              COALESCE(SUM(CASE WHEN unlocked_at >= ? AND unlocked_at < ? THEN xp_awarded ELSE 0 END),0) AS weekly
         FROM gamification_achievements WHERE user_id = ?`,
      day.start,
      day.end,
      week.start,
      week.end,
      userId,
    ),
    D.first<{ daily: number; weekly: number }>(
      `SELECT COALESCE(SUM(CASE WHEN completed_at >= ? AND completed_at < ? THEN xp_awarded ELSE 0 END),0) AS daily,
              COALESCE(SUM(CASE WHEN completed_at >= ? AND completed_at < ? THEN xp_awarded ELSE 0 END),0) AS weekly
         FROM gamification_challenge_completions WHERE user_id = ?`,
      day.start,
      day.end,
      week.start,
      week.end,
      userId,
    ),
    D.all<{ kind: string; total: number }>(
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

type GrantOutcome = {
  awarded: boolean;
  granted: number;
  reason: "ok" | "duplicate" | "daily" | "weekly" | "category" | "suspended" | "inactive";
};

/** Grava um evento de XP aplicando todos os limites. A chave única evita repetir. */
async function insertEvent(
  userId: string,
  kind: string,
  eventKey: string,
  points: number,
  sourceId: string | null,
  detail: string,
  settings: GamificationSettings,
  existing?: Set<string>,
): Promise<GrantOutcome> {
  if (existing?.has(eventKey)) return { awarded: false, granted: 0, reason: "duplicate" };

  const usage = await usageFor(userId, settings);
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

  const inserted = await D.run(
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

async function eventKeys(userId: string): Promise<Set<string>> {
  const rows = await D.all<{ event_key: string }>(
    "SELECT event_key FROM gamification_events WHERE user_id = ?",
    userId,
  );
  return new Set(rows.map((row) => row.event_key));
}

/** Recompensas verificadas: pedidos confirmados, assinatura ativa e perfil completo. */
async function syncVerified(user: User, settings: GamificationSettings): Promise<void> {
  const existing = await eventKeys(user.id);

  // Atividades desativadas continuam sendo consumidas com 0 XP. Assim, reativar
  // uma categoria não concede pontos retroativos por eventos antigos.
  const orders = await D.all<{ id: string; code: string }>(
    "SELECT id, code FROM orders WHERE user_id = ? AND status IN ('paid','processing','completed') ORDER BY created_at LIMIT 200",
    user.id,
  );
  for (const order of orders) {
    await insertEvent(
      user.id,
      "order",
      `order:${order.id}`,
      settings.points.order,
      order.id,
      `Pedido ${order.code} confirmado`,
      settings,
      existing,
    );
  }

  const subscription = await D.first<{ id: string; plan_name: string }>(
    `SELECT s.id, p.name AS plan_name FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.user_id = ? AND s.status = 'active' AND (s.current_period_end IS NULL OR s.current_period_end > ?)
      ORDER BY s.created_at DESC LIMIT 1`,
    user.id,
    now(),
  );
  if (subscription) {
    await insertEvent(
      user.id,
      "subscription",
      `subscription:${subscription.id}`,
      settings.points.subscription,
      subscription.id,
      `Assinatura ${subscription.plan_name} ativa`,
      settings,
      existing,
    );
  }

  if (await profileComplete(user.id)) {
    await insertEvent(
      user.id,
      "profile",
      `profile:${user.id}`,
      settings.points.profile,
      user.id,
      "Perfil completo",
      settings,
      existing,
    );
  }
}

async function statsFor(userId: string, from?: string, to?: string): Promise<AchievementStats> {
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
    D.all<{ kind: string; count: number }>(
      `SELECT kind, COUNT(*) AS count FROM gamification_events WHERE user_id = ?${range} GROUP BY kind`,
      ...args,
    ),
    D.first<{ count: number }>(
      `SELECT COUNT(DISTINCT source_id) AS count FROM gamification_events WHERE user_id = ? AND kind = 'explore'${range}`,
      ...args,
    ),
    D.first<{ count: number }>(challengeSql, ...challengeArgs),
    totalXp(userId).then((xp) => levelFor(xp).level),
  ]);

  const byKind = new Map(counts.map((row) => [row.kind, Number(row.count)]));
  return {
    events: [...byKind.values()].reduce((sum, value) => sum + value, 0),
    explore: Number(explore?.count ?? 0),
    orders: byKind.get("order") ?? 0,
    subscriptions: byKind.get("subscription") ?? 0,
    challenges: Number(challenges?.count ?? 0),
    profile: (await profileComplete(userId)) ? 1 : 0,
    level,
  };
}

/* ------------------------------- escrita ---------------------------------- */

async function awardAchievements(
  userId: string,
  defs: AchievementDef[],
  settings: GamificationSettings,
): Promise<string[]> {
  const awarded: string[] = [];
  for (let pass = 0; pass < 4; pass += 1) {
    const stats = await statsFor(userId);
    const unlocked = new Set(
      (await D.all<{ achievement_id: string }>(
        "SELECT achievement_id FROM gamification_achievements WHERE user_id = ?",
        userId,
      )).map((row) => row.achievement_id),
    );
    let inserted = false;
    for (const def of defs) {
      if (!achievementUnlocked(def, stats)) continue;
      if (unlocked.has(def.id)) continue;
      const decision = decideGrant(def.xp, settings, await usageFor(userId, settings), "achievement");
      const result = await D.run(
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
      }
    }
    if (!inserted) break;
  }
  return awarded;
}

async function activeChallenges(userId: string) {
  const t = now();
  const challenges = await D.all<any>(
    `SELECT * FROM gamification_challenges
      WHERE active = 1 AND starts_at <= ? AND (ends_at IS NULL OR ends_at > ?)
      ORDER BY kind, created_at DESC`,
    t,
    t,
  );
  const completions = await D.all<{ challenge_id: string; completed_at: string }>(
    "SELECT challenge_id, completed_at FROM gamification_challenge_completions WHERE user_id = ?",
    userId,
  );
  const done = new Map(completions.map((row) => [row.challenge_id, row.completed_at]));

  const out = [];
  for (const challenge of challenges) {
    const windowStats = await statsFor(userId, challenge.starts_at, challenge.ends_at ?? undefined);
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

async function completeChallenges(userId: string, settings: GamificationSettings): Promise<string[]> {
  const completed: string[] = [];
  for (const challenge of await activeChallenges(userId)) {
    if (challenge.completed || challenge.progress < challenge.target) continue;
    const decision = decideGrant(challenge.xp, settings, await usageFor(userId, settings), "challenge");
    const result = await D.run(
      `INSERT OR IGNORE INTO gamification_challenge_completions (user_id, challenge_id, xp_awarded, completed_at)
       VALUES (?, ?, ?, ?)`,
      userId,
      challenge.id,
      decision.granted,
      now(),
    );
    if (result.changes > 0) completed.push(challenge.id);
  }
  return completed;
}

async function evaluate(user: User, settings: GamificationSettings): Promise<string[]> {
  const defs = achievementDefs(settings);
  const unlocked = await awardAchievements(user.id, defs, settings);
  await completeChallenges(user.id, settings);
  unlocked.push(...(await awardAchievements(user.id, defs, settings)));
  // Cupom de marco de nível: sai aqui, junto da escrita de XP. As leituras de
  // estado também passam por evaluate, o que cobre quem já passou do marco.
  await grantLevelRewardCoupons(user.id);
  return [...new Set(unlocked)];
}

/* --------------------------------- estado --------------------------------- */

async function historyFor(userId: string, defs: AchievementDef[]) {
  const [events, achievements, challenges] = await Promise.all([
    D.all<any>(
      "SELECT kind, detail, points, created_at FROM gamification_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 30",
      userId,
    ),
    D.all<any>(
      `SELECT achievement_id, xp_awarded, unlocked_at FROM gamification_achievements
        WHERE user_id = ? ORDER BY unlocked_at DESC LIMIT 20`,
      userId,
    ),
    D.all<any>(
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

async function dailyExplorePoints(userId: string, settings: GamificationSettings): Promise<number> {
  const day = dayBounds(now(), settings.timezone);
  const row = await D.first<{ total: number }>(
    `SELECT COALESCE(SUM(points), 0) AS total FROM gamification_events
      WHERE user_id = ? AND kind = 'explore' AND created_at >= ? AND created_at < ?`,
    userId,
    day.start,
    day.end,
  );
  return Number(row?.total ?? 0);
}

async function calculateState(user: User, settings: GamificationSettings) {
  const defs = achievementDefs(settings);
  const [prefs, unlockedRows, xp, usage, categories, exploreToday, challenges, history] = await Promise.all([
    preferences(user.id),
    D.all<{ achievement_id: string; unlocked_at: string }>(
      "SELECT achievement_id, unlocked_at FROM gamification_achievements WHERE user_id = ?",
      user.id,
    ),
    totalXp(user.id),
    usageFor(user.id, settings),
    D.all<{ kind: string; total: number }>(
      "SELECT kind, COALESCE(SUM(points),0) AS total FROM gamification_events WHERE user_id = ? GROUP BY kind",
      user.id,
    ),
    dailyExplorePoints(user.id, settings),
    activeChallenges(user.id),
    historyFor(user.id, defs),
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

/** Escreve (sync + avaliação) e lê em seguida. */
async function stateFor(user: User) {
  const settings = await loadSettings();
  const prefs = await preferences(user.id);
  if (settings.enabled && prefs.enabled) {
    await syncVerified(user, settings);
    await evaluate(user, settings);
  }
  return calculateState(user, settings);
}

async function readState(user: User) {
  return calculateState(user, await loadSettings());
}

/* ------------------------------ rotas do usuário --------------------------- */

gamification.get("/me", async (c) => {
  const user = await requireUser(c);
  return c.json(await stateFor(user));
});

gamification.post("/explore", async (c) => {
  const user = await requireUser(c);
  await rateLimit(`umee:explore:${user.id}`, 40, 60_000);
  const settings = await loadSettings();
  const prefs = await preferences(user.id);
  if (!settings.enabled || !prefs.enabled) {
    return c.json({ awarded: false, reason: "disabled", state: await readState(user) });
  }
  if (isSuspended(settings)) {
    return c.json({ awarded: false, reason: "suspended", state: await readState(user) });
  }
  if (!settings.activities.explore) {
    return c.json({ awarded: false, reason: "inactive", state: await readState(user) });
  }
  const body = await c.req.json().catch(() => ({}));
  const path = normalizeExplorePath(body.path);
  if (!path) throw new HttpError(400, "Seção inválida para descoberta.");

  const outcome = await insertEvent(
    user.id,
    "explore",
    `explore:${path}`,
    settings.points.explore,
    path,
    `Descobriu a seção ${path === "/" ? "início" : path.replace("/", "")}`,
    settings,
  );
  const unlocked = outcome.awarded ? await evaluate(user, settings) : [];

  const state = await readState(user);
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
  const user = await requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const current = await preferences(user.id);
  const enabled = body.enabled === undefined ? current.enabled : body.enabled !== false;
  const notifications = body.notifications === undefined ? current.notifications : body.notifications !== false;
  await D.run(
    `INSERT INTO gamification_preferences (user_id, enabled, notifications, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, notifications = excluded.notifications, updated_at = excluded.updated_at`,
    user.id,
    enabled ? 1 : 0,
    notifications ? 1 : 0,
    now(),
  );
  return c.json(await stateFor(user));
});
