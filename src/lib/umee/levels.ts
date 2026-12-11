/** Cálculo de nível — deve permanecer idêntico ao núcleo do servidor. */

export const XP_STEP = 160;
export const XP_GROWTH = 80;
export const MAX_LEVEL = 100;

export function xpToReach(level: number): number {
  const safe = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  let total = 0;
  for (let i = 1; i < safe; i += 1) total += XP_STEP + (i - 1) * XP_GROWTH;
  return total;
}

export function levelFor(xp: number) {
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
