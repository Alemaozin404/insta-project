/**
 * Motor UIIE: compõe contexto, memória, sensores e feedback.
 *
 * `startUIE()` é idempotente e reversível: `stopUIE()` remove listeners, o CSS
 * injetado, timers e restaura `history.pushState/replaceState` exatamente como
 * estavam. Nada da aplicação é substituído.
 */

import { DEFAULT_CONFIG, mergeConfig, type DeepPartial, type UIEConfig } from "./config";
import { ContextManager } from "./context";
import { InteractionMemory, type InteractionRecord } from "./memory";
import { SensorManager, type SensorState } from "./sensors";
import { VisualFeedback } from "./feedback";

export type UIESnapshot = SensorState & {
  running: boolean;
  enabled: boolean;
  context: { page: string; section: string; tab: string };
  memory: number;
  sensors: UIEConfig["sensors"];
  feedback: UIEConfig["feedback"];
};

export class UIIEngine {
  readonly config: UIEConfig;
  readonly context: ContextManager;
  readonly memory: InteractionMemory;
  readonly feedback: VisualFeedback;
  private sensors: SensorManager;
  private running = false;

  constructor(config: UIEConfig) {
    this.config = config;
    this.context = new ContextManager(config.resolve);
    this.memory = new InteractionMemory(config.memory);
    this.feedback = new VisualFeedback(config);
    this.sensors = new SensorManager(config, this.context, this.memory, this.feedback);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.sensors.start();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.sensors.stop();
  }

  pause(): void {
    this.config.enabled = false;
  }

  resume(): void {
    this.config.enabled = true;
  }

  configure(partial: DeepPartial<UIEConfig>): void {
    Object.assign(this.config, mergeConfig(this.config, partial));
    this.context.setResolvers(this.config.resolve);
    this.memory.configure(this.config.memory);
    this.feedback.update(this.config);
    this.sensors.updateConfig(this.config);
  }

  /** Fluxo de atividade observada, reutilizado por camadas de assistência. */
  onActivity(listener: (record: InteractionRecord) => void): () => void {
    return this.memory.onAdd(listener);
  }

  /** Resposta explícita de sucesso/erro (não altera o resultado da operação). */
  signal(tone: "success" | "error", element?: Element | null): void {
    this.feedback.flash(tone, element ?? null);
  }

  snapshot(): UIESnapshot {
    return {
      ...this.sensors.snapshot(),
      running: this.running,
      enabled: this.config.enabled,
      context: this.context.current(),
      memory: this.memory.size(),
      sensors: { ...this.config.sensors },
      feedback: { ...this.config.feedback },
    };
  }
}

let active: UIIEngine | null = null;

/** Inicia a camada uma única vez; chamadas repetidas devolvem a instância viva. */
export function startUIE(partial?: DeepPartial<UIEConfig>): UIIEngine | null {
  if (typeof window === "undefined") return null;
  if (active) {
    if (partial) active.configure(partial);
    return active;
  }
  active = new UIIEngine(mergeConfig(DEFAULT_CONFIG, partial));
  active.start();
  (window as unknown as { __UIIE__?: UIIEngine }).__UIIE__ = active;
  return active;
}

/** Remove tudo o que a camada adicionou (inclusive o patch de history). */
export function stopUIE(): void {
  if (!active) return;
  active.stop();
  active = null;
  if (typeof window !== "undefined") {
    delete (window as unknown as { __UIIE__?: UIIEngine }).__UIIE__;
  }
}

export function getUIE(): UIIEngine | null {
  return active;
}

export function configureUIE(partial: DeepPartial<UIEConfig>): void {
  active?.configure(partial);
}
