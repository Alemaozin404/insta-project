/** Configuração do ADRE. Tudo é opcional via `startADRE({...})`. */

import type { ContextResolvers, Incident } from "./types";

export type ADREConfig = {
  enabled: boolean;
  appName: string;
  environment: string;
  maxIncidents: number;
  retentionMs: number;
  maxEvidence: number;
  dedupeWindowMs: number;
  monitorFetch: boolean;
  captureConsole: boolean;
  capturePerformance: boolean;
  longTaskMs: number;
  slowRequestMs: number;
  responsiveCheck: boolean;
  persist: boolean;
  storageKey: string;
  ignorePatterns: RegExp[];
  resolve: ContextResolvers;
  onIncident?: (incident: Incident) => void;
};

export type ADRECollectible<T> = { [K in keyof T]?: T[K] };

const currentPath = (): string => {
  if (typeof window === "undefined") return "app";
  return window.location?.pathname || "app";
};

export const DEFAULT_ADRE_CONFIG: ADREConfig = {
  enabled: true,
  appName: "Aplicação web",
  environment: typeof import.meta !== "undefined" ? import.meta.env?.MODE ?? "production" : "production",
  maxIncidents: 60,
  retentionMs: 7 * 24 * 60 * 60_000,
  maxEvidence: 20,
  dedupeWindowMs: 5_000,
  monitorFetch: true,
  captureConsole: false,
  capturePerformance: true,
  longTaskMs: 120,
  slowRequestMs: 1_500,
  responsiveCheck: true,
  persist: true,
  storageKey: "postsallay:adre:v1",
  ignorePatterns: [/ResizeObserver loop limit exceeded/i],
  resolve: {},
  onIncident: undefined,
};

type PartialConfig = {
  [K in keyof ADREConfig]?: K extends "resolve"
    ? ContextResolvers
    : K extends "ignorePatterns"
      ? RegExp[]
      : ADREConfig[K];
};

export function mergeADREConfig(base: ADREConfig, patch?: PartialConfig): ADREConfig {
  if (!patch) return { ...base };
  const next: ADREConfig = { ...base };
  for (const key of Object.keys(patch) as (keyof ADREConfig)[]) {
    const value = patch[key];
    if (value !== undefined) {
      (next as Record<string, unknown>)[key] = value;
    }
  }
  return next;
}

export function contextOf(config: ADREConfig): { page: string; section: string; tab: string } {
  const page = config.resolve.page?.() || currentPath();
  const section = config.resolve.section?.() || page;
  const tab = config.resolve.tab?.() || section;
  return { page, section, tab };
}
