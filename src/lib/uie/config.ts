/** Configuração do motor universal de interatividade (UIIE). */

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends (...args: never[]) => unknown
    ? T[K]
    : T[K] extends readonly unknown[]
      ? T[K]
      : T[K] extends object
        ? DeepPartial<T[K]>
        : T[K];
};

/** Resolvedores de contexto injetáveis (sem assumir rotas ou nomes). */
export type Resolvers = {
  section?: () => string;
  tab?: () => string;
  page?: () => string;
};

export type UIEConfig = {
  enabled: boolean;
  sensors: {
    mouse: boolean;
    touch: boolean;
    scroll: boolean;
    click: boolean;
    hover: boolean;
    keyboard: boolean;
    focus: boolean;
    visibility: boolean;
    navigation: boolean;
  };
  intensity: number;
  hoverDwellMs: number;
  pressMs: number;
  tapMs: number;
  repeatWindowMs: number;
  memory: { maxEvents: number; maxPerSection: number; ttlMs: number };
  feedback: { press: boolean; tap: boolean; hover: boolean; focus: boolean; flash: boolean };
  performance: { moveIntervalMs: number; scrollIntervalMs: number };
  interactiveSelector: string;
  ignoreSelector: string;
  resolve: Resolvers;
};

/** Elementos que recebem interação são descobertos por semântica, não por nome. */
export const INTERACTIVE_SELECTOR =
  'a,button,[role="button"],input,select,textarea,summary,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';

/** Elementos que nunca recebem feedback (desligados ou marcados para ignorar). */
export const IGNORE_SELECTOR = '[data-uie-ignore],[aria-disabled="true"],[disabled]';

export const DEFAULT_CONFIG: UIEConfig = {
  enabled: true,
  sensors: {
    mouse: true,
    touch: true,
    scroll: true,
    click: true,
    hover: true,
    keyboard: true,
    focus: true,
    visibility: true,
    navigation: true,
  },
  intensity: 0.7,
  hoverDwellMs: 140,
  pressMs: 140,
  tapMs: 160,
  repeatWindowMs: 700,
  memory: { maxEvents: 160, maxPerSection: 48, ttlMs: 5 * 60_000 },
  feedback: { press: true, tap: true, hover: false, focus: true, flash: true },
  performance: { moveIntervalMs: 80, scrollIntervalMs: 120 },
  interactiveSelector: INTERACTIVE_SELECTOR,
  ignoreSelector: IGNORE_SELECTOR,
  resolve: {},
};

const isPlain = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Mescla profunda sem alterar o objeto recebido; funções são mantidas. */
export function mergeConfig(base: UIEConfig, patch?: DeepPartial<UIEConfig>): UIEConfig {
  if (!patch) return { ...base };
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const current = out[key];
    out[key] = isPlain(value) && isPlain(current)
      ? mergeConfig(current as unknown as UIEConfig, value as DeepPartial<UIEConfig>)
      : value;
  }
  return out as unknown as UIEConfig;
}
