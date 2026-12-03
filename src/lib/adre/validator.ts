/**
 * Validação de correções.
 *
 * Um incidente só é marcado como `fixed` quando há evidência:
 * - a mesma fingerprint NÃO voltou a ocorrer depois do início da validação;
 * - nenhum incidente novo relevante surgiu;
 * - pelo menos uma verificação explícita passou;
 * - a janela de observação mínima foi cumprida;
 * - o desempenho não degradou além do limite (quando medido).
 *
 * O desaparecimento momentâneo do erro, sozinho, nunca resolve o incidente.
 */

import type { IncidentMemory } from "./memory";
import type { ValidationCheck, ValidationResult } from "./types";

export type Check = {
  id: string;
  run: () => boolean | Promise<boolean>;
  description?: string;
  /** Verificação padrão do motor; não basta sozinha para concluir uma correção. */
  baseline?: boolean;
};

export type FinishOptions = {
  now?: number;
  minWindowMs?: number;
  checkIds?: string[];
  performance?: { before: number; after: number; threshold?: number };
};

type Baseline = { startedAt: number; count: number; lastSeenAt: number };

const MIN_WINDOW_MS = 5_000;
const DEFAULT_PERF_THRESHOLD = 3;

export class RepairValidator {
  private readonly checks = new Map<string, Check>();
  private readonly baselines = new Map<string, Baseline>();

  constructor(
    private readonly memory: IncidentMemory,
    private readonly now: () => number = () => Date.now(),
  ) {}

  registerCheck(check: Check): void {
    this.checks.set(check.id, check);
  }

  unregisterCheck(id: string): void {
    this.checks.delete(id);
  }

  listChecks(): string[] {
    return [...this.checks.keys()];
  }

  start(incidentId: string): ValidationResult | undefined {
    const incident = this.memory.get(incidentId);
    if (!incident) return undefined;
    const startedAt = this.now();
    const result: ValidationResult = {
      startedAt,
      finishedAt: null,
      checks: [],
      recurring: false,
      newRelevant: 0,
      performanceOk: null,
      verdict: "pending",
      notes: ["Validação iniciada; aguardando janela de observação e verificações explícitas."],
    };
    this.baselines.set(incident.fingerprint, {
      startedAt,
      count: incident.count,
      lastSeenAt: incident.lastSeenAt,
    });
    this.memory.setStatus(incidentId, "validating");
    this.memory.setValidation(incidentId, result);
    return result;
  }

  async finish(incidentId: string, options: FinishOptions = {}): Promise<ValidationResult | undefined> {
    const incident = this.memory.get(incidentId);
    if (!incident) return undefined;
    const finishedAt = options.now ?? this.now();
    const baseline = this.baselines.get(incident.fingerprint) ?? {
      startedAt: incident.createdAt,
      count: incident.count,
      lastSeenAt: incident.lastSeenAt,
    };

    const recurring =
      incident.count > baseline.count ||
      incident.lastSeenAt > Math.max(baseline.startedAt, baseline.lastSeenAt);

    const newRelevant = this.memory
      .all()
      .filter(
        (candidate) =>
          candidate.fingerprint !== incident.fingerprint &&
          candidate.createdAt > baseline.startedAt &&
          (candidate.severity === "critical" || candidate.severity === "high") &&
          candidate.status !== "ignored",
      ).length;

    const selected = options.checkIds
      ? options.checkIds.map((id) => this.checks.get(id)).filter((check): check is Check => Boolean(check))
      : [...this.checks.values()];

    const checks: ValidationCheck[] = [];
    for (const check of selected) {
      try {
        const ok = await check.run();
        checks.push({ id: check.id, ok: Boolean(ok), detail: check.description ?? (ok ? "verificação passou" : "verificação falhou") });
      } catch (error) {
        checks.push({
          id: check.id,
          ok: false,
          detail: `verificação lançou erro: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }

    const windowMs = finishedAt - baseline.startedAt;
    const minWindowMs = options.minWindowMs ?? MIN_WINDOW_MS;
    const performanceOk = options.performance
      ? options.performance.after - options.performance.before <= (options.performance.threshold ?? DEFAULT_PERF_THRESHOLD)
      : null;

    const notes: string[] = [];
    if (recurring) notes.push("A mesma falha voltou a ocorrer depois do início da validação.");
    if (newRelevant > 0) notes.push(`${newRelevant} incidente(s) novo(s) de severidade alta/crítica durante a janela.`);
    if (checks.length === 0) notes.push("Nenhuma verificação explícita foi executada; evidência insuficiente.");
    if (checks.some((check) => !check.ok)) notes.push("Ao menos uma verificação explícita falhou.");
    const customOk = selected.some((check) => check.baseline !== true);
    if (checks.length > 0 && !customOk) {
      notes.push("Somente verificações padrão passaram; registre um teste específico do incidente antes de concluir.");
    }
    if (windowMs < minWindowMs) notes.push(`Janela de observação curta (${windowMs} ms < ${minWindowMs} ms).`);
    if (performanceOk === false) notes.push("Desempenho degradou além do limite configurado.");
    if (performanceOk === null) notes.push("Desempenho não foi medido nesta validação.");

    const passed =
      !recurring &&
      newRelevant === 0 &&
      customOk &&
      checks.every((check) => check.ok) &&
      windowMs >= minWindowMs &&
      performanceOk !== false;

    const result: ValidationResult = {
      startedAt: baseline.startedAt,
      finishedAt,
      checks,
      recurring,
      newRelevant,
      performanceOk,
      verdict: passed ? "passed" : "failed",
      notes,
    };

    this.memory.setValidation(incidentId, result);
    this.memory.setStatus(incidentId, passed ? "fixed" : recurring ? "regressed" : "open");
    this.baselines.delete(incident.fingerprint);
    return result;
  }

  /** Snapshot do contador de violações, usado para medir desempenho antes/depois. */
  performanceSnapshot(): number {
    return this.memory.all().filter((incident) => incident.category === "performance").length;
  }
}
