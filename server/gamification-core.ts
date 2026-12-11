/**
 * Núcleo puro do UMEE no servidor.
 *
 * Nada aqui confia no cliente: pontos vêm da configuração, conquistas são
 * derivadas de estatísticas do banco e níveis são calculados a partir do XP real.
 */

export type GamificationPoints = {
  explore: number;
  order: number;
  subscription: number;
  profile: number;
};

export function sanitizePointsDefault(points: Record<string, number>) {
  return {
    explore: typeof points.explore === "number" ? points.explore : 0,
    order: typeof points.order === "number" ? points.order : 0,
    subscription: typeof points.subscription === "number" ? points.subscription : 0,
    profile: typeof points.profile === "number" ? points.profile : 0,
  };
}

export const DEFAULT_POINTS: GamificationPoints = {
  explore: 8,
  order: 40,
  subscription: 60,
  profile: 20,
};

export const DEFAULT_DAILY_CAP = 120;

export type AchievementMetric =
  | "events"
  | "explore"
  | "orders"
  | "subscriptions"
  | "challenges"
  | "profile"
  | "level";

export type AchievementDef = {
  id: string;
  title: string;
  description: string;
  metric: AchievementMetric;
  target: number;
  hidden: boolean;
  xp: number;
};

export type AchievementStats = {
  events: number;
  explore: number;
  orders: number;
  subscriptions: number;
  challenges: number;
  profile: number;
  level: number;
};

export const METRICS: AchievementMetric[] = [
  "events",
  "explore",
  "orders",
  "subscriptions",
  "challenges",
  "profile",
  "level",
];

export const BUILTIN_ACHIEVEMENTS: AchievementDef[] = [
  {
    id: "first-step",
    title: "Primeiro passo",
    description: "Você começou a explorar a plataforma.",
    metric: "events",
    target: 1,
    hidden: false,
    xp: 10,
  },
  {
    id: "explorer-3",
    title: "Explorador",
    description: "Conheceu três seções diferentes da plataforma.",
    metric: "explore",
    target: 3,
    hidden: false,
    xp: 20,
  },
  {
    id: "explorer-6",
    title: "Mapa completo",
    description: "Conheceu seis seções diferentes.",
    metric: "explore",
    target: 6,
    hidden: true,
    xp: 30,
  },
  {
    id: "first-order",
    title: "Primeiro pedido",
    description: "Seu primeiro pedido foi confirmado pela equipe.",
    metric: "orders",
    target: 1,
    hidden: false,
    xp: 30,
  },
  {
    id: "regular-3",
    title: "Cliente recorrente",
    description: "Três pedidos confirmados.",
    metric: "orders",
    target: 3,
    hidden: false,
    xp: 50,
  },
  {
    id: "subscriber",
    title: "Assinante",
    description: "Sua assinatura está ativa.",
    metric: "subscriptions",
    target: 1,
    hidden: false,
    xp: 40,
  },
  {
    id: "profile-complete",
    title: "Perfil completo",
    description: "Nome e Instagram preenchidos na conta.",
    metric: "profile",
    target: 1,
    hidden: false,
    xp: 20,
  },
  {
    id: "challenger",
    title: "Desafio aceito",
    description: "Você concluiu um desafio.",
    metric: "challenges",
    target: 1,
    hidden: false,
    xp: 25,
  },
  {
    id: "level-3",
    title: "Nível 3",
    description: "Alcançou o nível 3 de progresso.",
    metric: "level",
    target: 3,
    hidden: false,
    xp: 0,
  },
  {
    id: "level-5",
    title: "Nível 5",
    description: "Alcançou o nível 5 de progresso.",
    metric: "level",
    target: 5,
    hidden: true,
    xp: 0,
  },
];

/** Faixas de nível: 160 XP para o nível 2, +80 a cada nível seguinte. */
export const XP_STEP = 160;
export const XP_GROWTH = 80;
export const MAX_LEVEL = 100;

export function xpToReach(level: number): number {
  const safe = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  let total = 0;
  for (let i = 1; i < safe; i += 1) total += XP_STEP + (i - 1) * XP_GROWTH;
  return total;
}

export type LevelInfo = {
  level: number;
  levelXp: number;
  nextLevelXp: number;
  xpIntoTier: number;
  xpTier: number;
  progressPct: number;
};

export function levelFor(xp: number): LevelInfo {
  const total = Math.max(0, Math.floor(Number(xp) || 0));
  let level = 1;
  while (level < MAX_LEVEL && total >= xpToReach(level + 1)) level += 1;
  const levelXp = xpToReach(level);
  const nextLevelXp = level >= MAX_LEVEL ? levelXp : xpToReach(level + 1);
  const xpTier = Math.max(1, nextLevelXp - levelXp);
  const xpIntoTier = Math.max(0, total - levelXp);
  return {
    level,
    levelXp,
    nextLevelXp,
    xpIntoTier,
    xpTier,
    progressPct: level >= MAX_LEVEL ? 100 : Math.min(100, Math.round((xpIntoTier / xpTier) * 100)),
  };
}

export function sanitizePoints(input: unknown): GamificationPoints {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const clamp = (value: unknown, fallback: number) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(300, Math.round(n)));
  };
  return {
    explore: clamp(raw.explore, DEFAULT_POINTS.explore),
    order: clamp(raw.order, DEFAULT_POINTS.order),
    subscription: clamp(raw.subscription, DEFAULT_POINTS.subscription),
    profile: clamp(raw.profile, DEFAULT_POINTS.profile),
  };
}

export function sanitizeAchievements(input: unknown): AchievementDef[] {
  if (!Array.isArray(input)) return [];
  const out: AchievementDef[] = [];
  for (const item of input.slice(0, 40)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const id = String(raw.id ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40);
    if (!id || BUILTIN_ACHIEVEMENTS.some((achievement) => achievement.id === id) || out.some((achievement) => achievement.id === id)) {
      continue;
    }
    const metric = String(raw.metric ?? "") as AchievementMetric;
    if (!METRICS.includes(metric)) continue;
    const title = String(raw.title ?? "").trim().slice(0, 60);
    const description = String(raw.description ?? "").trim().slice(0, 160);
    if (title.length < 3) continue;
    const target = Math.max(1, Math.min(1000, Math.round(Number(raw.target) || 1)));
    const xp = Math.max(0, Math.min(200, Math.round(Number(raw.xp) || 0)));
    out.push({ id, title, description, metric, target, hidden: raw.hidden === true, xp });
  }
  return out;
}

export function achievementUnlocked(def: AchievementDef, stats: AchievementStats): boolean {
  const value = stats[def.metric] ?? 0;
  return value >= def.target;
}

/** Caminhos aceitos para descoberta; nada de query, hash ou rotas privadas. */
const ALLOWED_EXPLORE = /^\/(catalogo|planos|conta|termos|privacidade|progresso)?\/?$/;
const BLOCKED_EXPLORE = /^\/(admin|checkout|entrar|criar-conta|recuperar-senha|redefinir-senha)/;

export function normalizeExplorePath(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw || raw.length > 80 || raw.includes("?") || raw.includes("#") || raw.includes("..")) return null;
  if (!raw.startsWith("/")) return null;
  const path = raw.replace(/\/+$/, "") || "/";
  if (BLOCKED_EXPLORE.test(path)) return null;
  if (!ALLOWED_EXPLORE.test(path)) return null;
  return path;
}

export function clampDailyCap(input: unknown): number {
  const n = Math.round(Number(input));
  if (!Number.isFinite(n)) return DEFAULT_DAILY_CAP;
  return Math.max(0, Math.min(2000, n));
}

export type ChallengeKind = "daily" | "weekly" | "custom" | "thematic" | "progressive" | "special";
export const CHALLENGE_KINDS: ChallengeKind[] = [
  "daily",
  "weekly",
  "custom",
  "thematic",
  "progressive",
  "special",
];

export function sanitizeChallenge(input: Record<string, unknown>): {
  title: string;
  description: string;
  kind: ChallengeKind;
  metric: AchievementMetric;
  target: number;
  xp: number;
  startsAt: string;
  endsAt: string | null;
} {
  const title = String(input.title ?? "").trim().slice(0, 80);
  if (title.length < 3) throw new Error("Informe um título para o desafio.");
  const description = String(input.description ?? "").trim().slice(0, 240);
  const kind = (CHALLENGE_KINDS.includes(input.kind as ChallengeKind) ? input.kind : "custom") as ChallengeKind;
  const metric = (METRICS.includes(input.metric as AchievementMetric) ? input.metric : "explore") as AchievementMetric;
  const target = Math.max(1, Math.min(1000, Math.round(Number(input.target) || 1)));
  const xp = Math.max(0, Math.min(500, Math.round(Number(input.xp) || 0)));
  const startRaw = typeof input.startsAt === "string" ? new Date(input.startsAt) : new Date();
  const startsAt = Number.isNaN(startRaw.getTime()) ? new Date().toISOString() : startRaw.toISOString();
  let endsAt: string | null = null;
  if (typeof input.endsAt === "string" && input.endsAt) {
    const end = new Date(input.endsAt);
    if (!Number.isNaN(end.getTime())) endsAt = end.toISOString();
  }
  return { title, description, kind, metric, target, xp, startsAt, endsAt };
}
