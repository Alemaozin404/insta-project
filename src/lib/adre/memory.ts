/**
 * Memória de engenharia: incidentes, diagnósticos, tentativas e validações.
 *
 * - Agrupa o mesmo defeito por fingerprint (contador + última ocorrência).
 * - Retenção por tempo e teto total; nunca cresce sem limite.
 * - Persistência opcional em localStorage, sempre higienizada.
 */

import { analyzeIncident } from "./analyzer";
import { contextOf, type ADREConfig } from "./config";
import { fingerprintOf, firstFrame, titleFor } from "./fingerprint";
import { redact, safeUrl } from "./sanitize";
import type {
  Evidence,
  Incident,
  IncidentDraft,
  IncidentStatus,
  RepairAttempt,
  ValidationResult,
} from "./types";

type Deps = {
  now?: () => number;
  storage?: Storage | null;
  onChange?: () => void;
};

const SEVERITY_WEIGHT = { critical: 5, high: 4, medium: 3, low: 2, info: 1 } as const;

function safeStorage(): Storage | null {
  try {
    const probe = "__adre_probe__";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

export class IncidentMemory {
  private incidents: Incident[] = [];
  private readonly now: () => number;
  private readonly storage: Storage | null;
  private readonly onChange?: () => void;
  readonly config: ADREConfig;

  constructor(config: ADREConfig, deps: Deps = {}) {
    this.config = config;
    this.now = deps.now ?? (() => Date.now());
    this.storage = deps.storage === undefined ? safeStorage() : deps.storage;
    this.onChange = deps.onChange;
    this.load();
  }

  /* --------------------------------- leitura -------------------------------- */

  all(): Incident[] {
    return this.incidents.slice();
  }

  open(): Incident[] {
    return this.incidents.filter((incident) => incident.status !== "ignored" && incident.status !== "fixed");
  }

  get(id: string): Incident | undefined {
    return this.incidents.find((incident) => incident.id === id);
  }

  findByFingerprint(fingerprint: string): Incident | undefined {
    return this.incidents.find((incident) => incident.fingerprint === fingerprint);
  }

  since(timestamp: number): Incident[] {
    return this.incidents.filter((incident) => incident.lastSeenAt >= timestamp);
  }

  /* -------------------------------- registro -------------------------------- */

  record(draft: IncidentDraft): Incident {
    const now = draft.at ?? this.now();
    const message = redact(draft.message || "Erro sem mensagem").slice(0, 900);
    const stack = draft.stack ? redact(draft.stack).slice(0, 4_000) : null;
    const frame = firstFrame(stack);
    const context = contextOf(this.config);
    const fingerprint = fingerprintOf({
      category: draft.category,
      message,
      stack,
      page: context.page,
      status: draft.status,
    });

    if (this.config.ignorePatterns.some((pattern) => pattern.test(message))) {
      const ignored: Incident = this.buildIgnored(draft, message, stack, fingerprint, context, now);
      return ignored;
    }

    const existing = this.findByFingerprint(fingerprint);
    if (existing && now - existing.lastSeenAt <= this.config.retentionMs) {
      existing.count += 1;
      existing.lastSeenAt = now;
      existing.updatedAt = now;
      if (existing.status === "fixed") existing.status = "regressed";
      if (existing.status === "ignored") existing.status = "ignored";
      existing.message = message;
      if (stack && !existing.stack) existing.stack = stack;
      existing.prompt = "";
      this.appendEvidence(existing, this.evidenceOf(draft, message, stack, now), now);
      this.trim();
      this.save();
      this.onChange?.();
      return existing;
    }

    const analysis = analyzeIncident({
      category: draft.category,
      message,
      stack,
      status: draft.status,
      url: draft.url,
      method: draft.method,
      component: draft.component ?? frame?.component ?? null,
      page: context.page,
    });

    const incident: Incident = {
      id: `inc-${now.toString(36)}-${fingerprint.slice(0, 4)}`,
      fingerprint,
      category: draft.category,
      severity: draft.severity ?? analysis.severity,
      title: titleFor(draft.category, message),
      message,
      stack,
      file: frame?.file ?? null,
      line: frame?.line ?? null,
      component: draft.component ?? frame?.component ?? null,
      page: context.page,
      section: context.section,
      tab: context.tab,
      createdAt: now,
      updatedAt: now,
      lastSeenAt: now,
      count: 1,
      status: "open",
      evidence: this.evidenceOf(draft, message, stack, now),
      expected: draft.expected ?? analysis.expected,
      observed: draft.observed ?? analysis.observed,
      dependencies: analysis.dependencies,
      rootCause: analysis.rootCause,
      impact: analysis.impact,
      attempts: [],
      validations: [],
      prompt: "",
    };

    this.incidents.unshift(incident);
    this.trim();
    this.save();
    this.onChange?.();
    this.config.onIncident?.(incident);
    return incident;
  }

  /** Incidente que casa com `ignorePatterns`: contabilizado, nunca tratado como falha. */
  private buildIgnored(
    draft: IncidentDraft,
    message: string,
    stack: string | null,
    fingerprint: string,
    context: { page: string; section: string; tab: string },
    now: number,
  ): Incident {
    const existing = this.findByFingerprint(fingerprint);
    if (existing) {
      existing.count += 1;
      existing.lastSeenAt = now;
      existing.status = "ignored";
      return existing;
    }
    const incident: Incident = {
      id: `inc-${now.toString(36)}-${fingerprint.slice(0, 4)}`,
      fingerprint,
      category: draft.category,
      severity: "info",
      title: titleFor(draft.category, message),
      message,
      stack,
      file: null,
      line: null,
      component: draft.component ?? null,
      page: context.page,
      section: context.section,
      tab: context.tab,
      createdAt: now,
      updatedAt: now,
      lastSeenAt: now,
      count: 1,
      status: "ignored",
      evidence: [],
      expected: "Evento esperado e ignorado pela configuração.",
      observed: message,
      dependencies: [],
      rootCause: {
        statement: "Padrão conhecido e ignorado por configuração (ruído do navegador).",
        confidence: "confirmed",
        alternatives: [],
        unknowns: [],
      },
      impact: "Nenhum impacto funcional esperado.",
      attempts: [],
      validations: [],
      prompt: "",
    };
    this.incidents.unshift(incident);
    return incident;
  }

  private evidenceOf(draft: IncidentDraft, message: string, stack: string | null, now: number): Evidence[] {
    const evidence: Evidence[] = [{ kind: "message", detail: message, at: now }];
    if (stack) evidence.push({ kind: "stack", detail: stack.split("\n").slice(0, 20).join("\n"), at: now });
    if (draft.status) {
      evidence.push({
        kind: "http",
        detail: `${draft.method ?? "GET"} ${safeUrl(draft.url)} → ${draft.status}`,
        at: now,
      });
    }
    for (const item of draft.evidence ?? []) evidence.push({ ...item, detail: redact(item.detail) });
    return evidence;
  }

  private appendEvidence(incident: Incident, incoming: Evidence[], now: number): void {
    for (const item of incoming) {
      if (incident.evidence.some((existing) => existing.kind === item.kind && existing.detail === item.detail)) continue;
      incident.evidence.push(item);
    }
    incident.evidence = incident.evidence
      .sort((a, b) => a.at - b.at)
      .slice(-this.config.maxEvidence);
    incident.updatedAt = now;
  }

  /* -------------------------------- mutações -------------------------------- */

  update(id: string, patch: Partial<Incident>): Incident | undefined {
    const incident = this.get(id);
    if (!incident) return undefined;
    Object.assign(incident, patch, { updatedAt: this.now() });
    this.save();
    this.onChange?.();
    return incident;
  }

  setStatus(id: string, status: IncidentStatus): Incident | undefined {
    return this.update(id, { status });
  }

  addAttempt(id: string, attempt: RepairAttempt): Incident | undefined {
    const incident = this.get(id);
    if (!incident) return undefined;
    incident.attempts.push({ ...attempt, diagnosis: redact(attempt.diagnosis), action: redact(attempt.action) });
    incident.attempts = incident.attempts.slice(-6);
    incident.updatedAt = this.now();
    this.save();
    this.onChange?.();
    return incident;
  }

  setValidation(id: string, validation: ValidationResult): Incident | undefined {
    const incident = this.get(id);
    if (!incident) return undefined;
    incident.validations.push(validation);
    incident.validations = incident.validations.slice(-5);
    incident.updatedAt = this.now();
    this.save();
    this.onChange?.();
    return incident;
  }

  clear(): void {
    this.incidents = [];
    this.save();
    this.onChange?.();
  }

  /* ------------------------------ retenção/estado ---------------------------- */

  trim(): void {
    const cutoff = this.now() - this.config.retentionMs;
    this.incidents = this.incidents.filter((incident) => incident.lastSeenAt >= cutoff);
    if (this.incidents.length <= this.config.maxIncidents) return;
    const ranked = this.incidents.slice().sort((a, b) => {
      const activeA = a.status === "open" || a.status === "regressed" || a.status === "validating" ? 1 : 0;
      const activeB = b.status === "open" || b.status === "regressed" || b.status === "validating" ? 1 : 0;
      if (activeA !== activeB) return activeB - activeA;
      const weight = SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity];
      if (weight !== 0) return weight;
      return b.lastSeenAt - a.lastSeenAt;
    });
    this.incidents = ranked.slice(0, this.config.maxIncidents);
  }

  /* ------------------------------ persistência ------------------------------ */

  private load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.config.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { version?: number; incidents?: Incident[] };
      if (parsed.version !== 1 || !Array.isArray(parsed.incidents)) return;
      const now = this.now();
      this.incidents = parsed.incidents
        .filter((incident) => incident && typeof incident.id === "string" && typeof incident.fingerprint === "string")
        .filter((incident) => now - (incident.lastSeenAt ?? 0) <= this.config.retentionMs)
        .slice(0, this.config.maxIncidents);
    } catch {
      /* storage corrompido ou bloqueado: começa vazio, sem quebrar a aplicação */
    }
  }

  private save(): void {
    if (!this.storage || !this.config.persist) return;
    try {
      this.storage.setItem(
        this.config.storageKey,
        JSON.stringify({ version: 1, savedAt: this.now(), incidents: this.incidents }),
      );
    } catch {
      /* cota cheia: memória em RAM continua funcionando */
    }
  }
}
