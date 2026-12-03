/**
 * Motor do PAUGE.
 *
 * Composição: atividade (eventos do UIIE + formulário), detecção, memória,
 * controle de interrupção, biblioteca de respostas e orientação contextual.
 *
 * Não cria listeners duplicados: cliques, foco e navegação vêm do UIIE; erros vêm
 * do ADRE. A única observação própria é a de formulário (passiva, sem valores).
 * `stopPAUGE()` remove tudo e restaura o estado anterior.
 */

import { getADRE, redact } from "@/lib/adre";
import { getUIE, type InteractionRecord } from "@/lib/uie";
import { ActivityMonitor, type ActivityConfig } from "./activity";
import { DEFAULT_PAUGE_CONFIG, mergePaugeConfig, type PaugeConfig, type PaugeOverrides } from "./config";
import { canOffer, criticalZone, type Decision, type PageContext } from "./controller";
import { assess } from "./detector";
import { discoverActions, guidanceFor } from "./guidance";
import { AssistanceMemory, safeStorage } from "./memory";
import { pickMessage, quickRepliesFor } from "./responses";
import type {
  Assessment,
  AssistanceTopic,
  Guidance,
  HistoryEntry,
  Intervention,
  QuickReply,
  Signals,
} from "./types";

export type PaugeSnapshot = {
  started: boolean;
  enabled: boolean;
  autoAssist: boolean;
  disabled: boolean;
  current: Intervention | null;
  guidance: Guidance | null;
  assessment: Assessment | null;
  decision: Decision | null;
  signals: Signals | null;
  history: HistoryEntry[];
  shown: number;
};

type Reply = { intervention: Intervention; guidance: Guidance | null };

export class PaugeEngine {
  config: PaugeConfig;
  private activity: ActivityMonitor;
  private memory: AssistanceMemory;
  private subscribers = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private evaluateTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubUIE: (() => void) | null = null;
  private unsubADRE: (() => void) | null = null;
  private current: Intervention | null = null;
  private replyState: Reply | null = null;
  private lastAssessment: Assessment | null = null;
  private lastDecision: Decision | null = null;
  private lastSignals: Signals | null = null;
  private lastPath = "";
  private started = false;

  constructor(patch?: PaugeOverrides) {
    this.config = mergePaugeConfig(DEFAULT_PAUGE_CONFIG, patch);
    this.activity = new ActivityMonitor(this.activityConfig());
    this.memory = new AssistanceMemory(this.config, () => Date.now(), this.config.persist ? safeStorage() : null);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.activity.start();

    const uie = getUIE();
    if (uie) this.unsubUIE = uie.onActivity((record) => this.onActivity(record));

    const adre = getADRE();
    if (adre) this.unsubADRE = adre.subscribe(() => this.scheduleEvaluate());

    this.lastPath = this.path();
    this.activity.setSection(this.section());
    this.timer = setInterval(() => this.tick(), this.config.pollMs);
    this.tick();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    if (this.timer) clearInterval(this.timer);
    if (this.evaluateTimer) clearTimeout(this.evaluateTimer);
    this.timer = null;
    this.evaluateTimer = null;
    this.unsubUIE?.();
    this.unsubADRE?.();
    this.unsubUIE = null;
    this.unsubADRE = null;
    this.activity.stop();
    this.current = null;
    this.replyState = null;
    this.subscribers.clear();
  }

  subscribe(listener: () => void): () => void {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  }

  /* ---------------------------------- fluxo --------------------------------- */

  private onActivity(record: InteractionRecord): void {
    this.activity.ingest(record);
    this.scheduleEvaluate();
  }

  private scheduleEvaluate(): void {
    if (!this.started || this.current) return;
    if (this.evaluateTimer) return;
    this.evaluateTimer = setTimeout(() => {
      this.evaluateTimer = null;
      this.evaluate();
    }, 250);
  }

  private tick(): void {
    const path = this.path();
    if (path && path !== this.lastPath) {
      this.lastPath = path;
      this.activity.setSection(path);
    }
    this.evaluate();
    this.notify();
  }

  private evaluate(): void {
    if (!this.started || !this.config.enabled || this.current) return;
    const signals = this.activity.signals(this.errors());
    this.lastSignals = signals;
    const assessment = assess(signals, this.config);
    this.lastAssessment = assessment;

    if (!assessment.topic) {
      this.lastDecision = { allow: false, reason: "sem sinal suficiente" };
      return;
    }

    const visible = typeof document === "undefined" || document.visibilityState === "visible";
    const context: PageContext = {
      route: signals.page,
      visible,
      formActive: signals.form.active,
      formDirty: signals.form.dirty,
      criticalZone: criticalZone(),
    };
    const decision = canOffer(assessment, context, this.config, this.memory);
    this.lastDecision = decision;
    if (!decision.allow) return;

    const topic = assessment.topic;
    const message = pickMessage(
      topic,
      `${signals.section}|${assessment.reasons.map((reason) => reason.id).join(",")}|${this.memory.shown}|${signals.repeatedClicks.count}|${Math.round(signals.dwellMs / 10_000)}`,
    );
    const intervention: Intervention = {
      id: `pauge-${Date.now().toString(36)}`,
      topic,
      section: signals.section,
      message,
      quickReplies: this.quickReplies(topic),
      createdAt: Date.now(),
    };

    this.current = intervention;
    this.replyState = null;
    this.memory.markOffered(intervention);
    this.config.onIntervene?.(intervention);
    this.notify();
  }

  private errors(): Signals["errors"] {
    const adre = getADRE();
    if (!adre) return null;
    const recentCutoff = Date.now() - 2 * 60_000;
    const open = adre.memory
      .open()
      .filter(
        (incident) =>
          incident.category !== "interaction" &&
          incident.status !== "ignored" &&
          incident.lastSeenAt >= recentCutoff,
      );
    if (!open.length) return null;
    const weight = { critical: 4, high: 3, medium: 2, low: 1, info: 0 } as const;
    const ranked = open.slice().sort((a, b) => weight[b.severity] - weight[a.severity] || b.lastSeenAt - a.lastSeenAt);
    const top = ranked[0];
    return {
      count: open.length,
      severity: top.severity === "info" ? "info" : top.severity,
      message: redact(top.message).slice(0, 300),
      confidence: top.rootCause.confidence,
    };
  }

  /* --------------------------------- conversa ------------------------------- */

  private quickReplies(topic: AssistanceTopic): QuickReply[] {
    const replies = quickRepliesFor(topic);
    return this.memory.isDisabled ? replies.filter((reply) => reply.intent !== "disable") : replies;
  }

  /** Clique em resposta rápida. Aceitar não executa nenhuma operação no app. */
  choose(intent: QuickReply["intent"]): Guidance | null {
    const intervention = this.current;
    if (!intervention) return null;
    if (intent === "dismiss") {
      this.dismiss();
      return null;
    }
    if (intent === "disable") {
      this.memory.disable();
      this.memory.markDismissed(intervention, "Ajuda automática desativada");
      this.current = null;
      this.replyState = null;
      this.notify();
      return null;
    }

    const guide = this.buildGuidance(intervention.topic);
    this.replyState = { intervention, guidance: guide };
    this.memory.markAccepted(intervention, intent === "next" ? "Mostrar próximo passo" : "Explicar esta seção");
    this.notify();
    return guide;
  }

  dismiss(): void {
    if (!this.current) {
      this.replyState = null;
      this.notify();
      return;
    }
    this.memory.markDismissed(this.current);
    this.current = null;
    this.replyState = null;
    this.notify();
  }

  /** Ajuda manual (botão flutuante) para a seção atual, mesmo com automática desligada. */
  askForHelp(topic?: AssistanceTopic): Guidance | null {
    const chosen: AssistanceTopic = topic ?? this.replyState?.intervention.topic ?? this.lastAssessment?.topic ?? "dwell";
    const guide = this.buildGuidance(chosen);
    this.memory.markAsked(chosen, this.section());
    this.replyState = this.current && this.current.topic === chosen ? { intervention: this.current, guidance: guide } : null;
    this.notify();
    return guide;
  }

  /** Pergunta curta do usuário, respondida apenas com conteúdo real cadastrado. */
  ask(text: string): Guidance | null {
    if (!text || text.length > 200) return null;
    const lower = text.toLowerCase();
    let topic: AssistanceTopic = "dwell";
    if (/erro|falha|n[aã]o (funciona|abriu|carregou)|mensagem/.test(lower)) topic = "error";
    else if (/pr[oó]ximo|passo|continuar|retomar/.test(lower)) topic = "process";
    else if (/onde|achar|encontrar|procur/.test(lower)) topic = "oscillation";
    else if (/explic|como funciona|ajuda|se[cç][aã]o/.test(lower)) topic = this.lastAssessment?.topic ?? "dwell";
    return this.askForHelp(topic);
  }

  private buildGuidance(topic: AssistanceTopic): Guidance | null {
    const signals = this.activity.signals(this.errors());
    return guidanceFor(topic, {
      guides: this.config.guides,
      signals,
      actions: discoverActions(3),
    });
  }

  /* --------------------------------- controle ------------------------------- */

  disable(): void {
    this.memory.disable();
    this.current = null;
    this.replyState = null;
    this.notify();
  }

  enable(): void {
    this.memory.enable();
    this.notify();
  }

  get disabled(): boolean {
    return this.memory.isDisabled;
  }

  snapshot(): PaugeSnapshot {
    return {
      started: this.started,
      enabled: this.config.enabled,
      autoAssist: this.config.autoAssist,
      disabled: this.memory.isDisabled,
      current: this.current,
      guidance: this.replyState?.guidance ?? null,
      assessment: this.lastAssessment,
      decision: this.lastDecision,
      signals: this.lastSignals,
      history: this.memory.history,
      shown: this.memory.shown,
    };
  }

  /* --------------------------------- internos ------------------------------- */

  private path(): string {
    return this.config.resolve.page?.() ?? (typeof window === "undefined" ? "" : window.location.pathname);
  }

  private section(): string {
    return this.config.resolve.section?.() ?? this.path();
  }

  private activityConfig(): ActivityConfig {
    return {
      rapidClickWindowMs: this.config.rapidClickWindowMs,
      oscillationWindowMs: this.config.oscillationWindowMs,
      focusLoopWindowMs: this.config.focusLoopWindowMs,
      abandonDelayMs: this.config.abandonDelayMs,
    };
  }

  private notify(): void {
    for (const listener of this.subscribers) {
      try {
        listener();
      } catch {
        /* um assinante com defeito não derruba os demais */
      }
    }
  }
}

let active: PaugeEngine | null = null;

export function startPAUGE(patch?: PaugeOverrides): PaugeEngine | null {
  if (typeof window === "undefined") return null;
  if (active) {
    if (patch) configurePAUGE(patch);
    return active;
  }
  active = new PaugeEngine(patch);
  active.start();
  (window as unknown as { __PAUGE__?: PaugeEngine }).__PAUGE__ = active;
  return active;
}

export function stopPAUGE(): void {
  if (!active) return;
  active.stop();
  active = null;
  if (typeof window !== "undefined") {
    delete (window as unknown as { __PAUGE__?: PaugeEngine }).__PAUGE__;
  }
}

export function getPAUGE(): PaugeEngine | null {
  return active;
}

export function configurePAUGE(patch: PaugeOverrides): void {
  if (!active) return;
  active.config = mergePaugeConfig(active.config, patch);
}
