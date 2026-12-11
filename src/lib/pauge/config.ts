/** Configuração do PAUGE. Toda a personalização do app é injetada aqui. */

import type { Guide } from "./types";

export type PaugeConfig = {
  enabled: boolean;
  autoAssist: boolean;
  minConfidence: number;
  cooldownMs: number;
  sameTopicCooldownMs: number;
  sessionMax: number;
  sectionMax: number;
  dwellMs: number;
  idleMs: number;
  rapidClickCount: number;
  rapidClickWindowMs: number;
  oscillationCount: number;
  oscillationWindowMs: number;
  abandonDelayMs: number;
  focusLoopCount: number;
  focusLoopWindowMs: number;
  quietRoutes: RegExp[];
  criticalRoutes: RegExp[];
  quietSelector: string;
  interactiveSelector: string;
  pollMs: number;
  persist: boolean;
  storageKey: string;
  guides: Record<string, Guide>;
  resolve: { page?: () => string; section?: () => string };
  onIntervene?: (intervention: import("./types").Intervention) => void;
};

export type PaugeOverrides = {
  [K in keyof PaugeConfig]?: PaugeConfig[K];
};

export const DEFAULT_PAUGE_CONFIG: PaugeConfig = {
  enabled: true,
  autoAssist: true,
  minConfidence: 0.62,
  cooldownMs: 90_000,
  sameTopicCooldownMs: 5 * 60_000,
  sessionMax: 4,
  sectionMax: 2,
  dwellMs: 45_000,
  idleMs: 30_000,
  rapidClickCount: 4,
  rapidClickWindowMs: 6_000,
  oscillationCount: 5,
  oscillationWindowMs: 45_000,
  abandonDelayMs: 12_000,
  focusLoopCount: 3,
  focusLoopWindowMs: 10_000,
  quietRoutes: [
    /^\/(entrar|login|checkout|criar-conta|recuperar-senha|redefinir-senha)(\/|$)/i,
    /^\/admin(\/|$)/i,
  ],
  criticalRoutes: [/^\/(entrar|checkout|criar-conta|recuperar-senha|redefinir-senha|admin)(\/|$)/i],
  quietSelector: "[data-pauge-quiet]",
  interactiveSelector:
    'a,button,[role="button"],input,select,textarea,summary,[tabindex]:not([tabindex="-1"])',
  pollMs: 1_500,
  persist: true,
  storageKey: "postsallay:pauge:v1",
  guides: {},
  resolve: {},
};

export function mergePaugeConfig(base: PaugeConfig, patch?: PaugeOverrides): PaugeConfig {
  if (!patch) return { ...base };
  const next: PaugeConfig = { ...base };
  for (const key of Object.keys(patch) as (keyof PaugeConfig)[]) {
    const value = patch[key];
    if (value !== undefined) {
      (next as Record<string, unknown>)[key] = value;
    }
  }
  return next;
}
