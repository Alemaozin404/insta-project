/** Motor do ADRE: composição de monitor, memória, diagnóstico, prompts e validação. */

import { DEFAULT_ADRE_CONFIG, mergeADREConfig, type ADREConfig } from "./config";
import { IncidentMemory } from "./memory";
import { Monitor } from "./monitor";
import { buildPrompt } from "./prompt";
import type { Incident, IncidentDraft, RepairAttempt, Severity } from "./types";
import { RepairValidator, type Check } from "./validator";

export type Health = {
  score: number;
  level: "healthy" | "degraded" | "at-risk" | "critical";
  label: string;
  counts: Record<Severity, number>;
  open: number;
  total: number;
};

export type ADRESnapshot = {
  started: boolean;
  generatedAt: number;
  health: Health;
  incidents: Incident[];
  checks: string[];
};

const IMPACT: Record<Severity, number> = { critical: 35, high: 15, medium: 6, low: 2, info: 0 };
const ACTIVE = new Set(["open", "regressed", "validating"]);

function computeHealth(incidents: Incident[]): Health {
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  let penalty = 0;
  let active = 0;
  for (const incident of incidents) {
    if (!ACTIVE.has(incident.status)) continue;
    active += 1;
    counts[incident.severity] += 1;
    penalty += IMPACT[incident.severity] * Math.min(incident.count, 3);
  }
  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  const level = score >= 85 ? "healthy" : score >= 65 ? "degraded" : score >= 40 ? "at-risk" : "critical";
  const label =
    level === "healthy"
      ? "Saudável"
      : level === "degraded"
        ? "Atenção"
        : level === "at-risk"
          ? "Degradado"
          : "Crítico";
  return { score, level, label, counts, open: active, total: incidents.length };
}

export class ADREEngine {
  readonly config: ADREConfig;
  readonly memory: IncidentMemory;
  readonly validator: RepairValidator;
  private readonly monitor: Monitor;
  private readonly listeners = new Set<() => void>();
  private readonly perfBaseline = new Map<string, number>();
  private running = false;

  constructor(patch?: Parameters<typeof mergeADREConfig>[1]) {
    this.config = mergeADREConfig(DEFAULT_ADRE_CONFIG, patch);
    this.memory = new IncidentMemory(this.config, { onChange: () => this.notify() });
    this.validator = new RepairValidator(this.memory);
    this.monitor = new Monitor(this.config, (draft) => this.report(draft));
  }

  get started(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running || !this.config.enabled) return;
    this.running = true;
    this.monitor.install();
    this.notify();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.monitor.uninstall();
    this.notify();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* um assinante com defeito não interrompe os demais */
      }
    }
  }

  report(draft: IncidentDraft): Incident {
    const incident = this.memory.record(draft);
    if (incident.status === "ignored") return incident;
    this.notify();
    return incident;
  }

  promptFor(id: string): string | null {
    const incident = this.memory.get(id);
    if (!incident) return null;
    if (incident.prompt) return incident.prompt;
    const prompt = buildPrompt(incident, this.config);
    incident.prompt = prompt;
    return prompt;
  }

  async copyPrompt(id: string): Promise<boolean> {
    const prompt = this.promptFor(id);
    if (!prompt || typeof navigator === "undefined" || !navigator.clipboard) return false;
    try {
      await navigator.clipboard.writeText(prompt);
      return true;
    } catch {
      return false;
    }
  }

  reportComponentError(error: unknown, componentStack?: string): void {
    this.monitor.reportComponentError(error, componentStack);
  }

  registerCheck(check: Check): void {
    this.validator.registerCheck(check);
    this.notify();
  }

  startValidation(id: string) {
    const result = this.validator.start(id);
    if (result) this.perfBaseline.set(id, this.validator.performanceSnapshot());
    return result;
  }

  async finishValidation(id: string) {
    const before = this.perfBaseline.get(id) ?? this.validator.performanceSnapshot();
    const result = await this.validator.finish(id, {
      performance: { before, after: this.validator.performanceSnapshot(), threshold: 4 },
    });
    this.perfBaseline.delete(id);
    this.notify();
    return result;
  }

  recordAttempt(id: string, attempt: Omit<RepairAttempt, "at">): void {
    this.memory.addAttempt(id, { ...attempt, at: Date.now() });
  }

  setStatus(id: string, status: Incident["status"]): void {
    this.memory.setStatus(id, status);
  }

  exportJSON(): string {
    const incidents = this.memory.all().map((incident) => ({
      ...incident,
      prompt: this.promptFor(incident.id) ?? "",
    }));
    return JSON.stringify(
      {
        generator: "ADRE",
        version: 1,
        generatedAt: new Date().toISOString(),
        app: this.config.appName,
        environment: this.config.environment,
        health: computeHealth(incidents),
        checks: this.validator.listChecks(),
        incidents,
      },
      null,
      2,
    );
  }

  snapshot(): ADRESnapshot {
    const incidents = this.memory
      .all()
      .slice()
      .sort((a, b) => {
        const activeA = ACTIVE.has(a.status) ? 1 : 0;
        const activeB = ACTIVE.has(b.status) ? 1 : 0;
        if (activeA !== activeB) return activeB - activeA;
        return b.lastSeenAt - a.lastSeenAt;
      });
    return {
      started: this.running,
      generatedAt: Date.now(),
      health: computeHealth(incidents),
      incidents,
      checks: this.validator.listChecks(),
    };
  }
}

/* ------------------------------ instância única ---------------------------- */

let engine: ADREEngine | null = null;

export function startADRE(patch?: Parameters<typeof mergeADREConfig>[1]): ADREEngine {
  if (!engine) {
    engine = new ADREEngine(patch);
    engine.registerCheck({
      id: "app-root-mounted",
      baseline: true,
      description: "O nó raiz da aplicação continua montado com conteúdo.",
      run: () => {
        if (typeof document === "undefined") return false;
        const root = document.getElementById("root");
        return Boolean(root && root.childElementCount > 0);
      },
    });
    engine.registerCheck({
      id: "no-open-critical",
      baseline: true,
      description: "Nenhum incidente crítico em aberto além do que está sendo validado.",
      run: () =>
        !engine!.memory
          .open()
          .some((incident) => incident.severity === "critical" && incident.status !== "validating"),
    });
    engine.start();
    if (typeof window !== "undefined") {
      window.__ADRE__ = engine;
    }
  }
  return engine;
}

export function stopADRE(): void {
  if (!engine) return;
  engine.stop();
  if (typeof window !== "undefined" && window.__ADRE__ === engine) {
    delete window.__ADRE__;
  }
  engine = null;
}

export function getADRE(): ADREEngine | null {
  return engine;
}

declare global {
  interface Window {
    __ADRE__?: ADREEngine;
  }
}
