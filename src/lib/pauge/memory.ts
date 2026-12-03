/**
 * Memória de assistência.
 *
 * Guarda histórico operacional (o que foi oferecido, aceito, dispensado) e a
 * preferência de desligar ajuda automática. Nunca guarda texto digitado nem
 * dados pessoais. A preferência é persistida; o histórico é em RAM e expira.
 */

import type { PaugeConfig } from "./config";
import type { AssistanceTopic, HistoryEntry, Intervention } from "./types";

type Stored = {
  version: 1;
  disabled: boolean;
  lastOfferedAt: number;
  topics: Record<string, number>;
  sections: Record<string, number>;
  dismissals: number;
};

const MAX_HISTORY = 30;
const HISTORY_TTL_MS = 2 * 60 * 60_000;

export type OfferCheck = { ok: boolean; reason: string };

export class AssistanceMemory {
  private entries: HistoryEntry[] = [];
  private disabled = false;
  private lastOfferedAt = 0;
  private topicLastAt = new Map<string, number>();
  private sectionShown = new Map<string, number>();
  private sessionShown = 0;
  private dismissals = 0;

  constructor(
    private readonly config: PaugeConfig,
    private readonly now: () => number = () => Date.now(),
    private readonly storage: Storage | null = null,
  ) {
    this.load();
  }

  get isDisabled(): boolean {
    return this.disabled;
  }

  get history(): HistoryEntry[] {
    return [...this.entries];
  }

  get shown(): number {
    return this.sessionShown;
  }

  markOffered(intervention: Intervention): void {
    const at = this.now();
    this.lastOfferedAt = at;
    this.topicLastAt.set(intervention.topic, at);
    this.sectionShown.set(intervention.section, (this.sectionShown.get(intervention.section) ?? 0) + 1);
    this.sessionShown += 1;
    this.push({
      at,
      topic: intervention.topic,
      section: intervention.section,
      message: intervention.message,
      outcome: "offered",
    });
    this.save();
  }

  markAccepted(intervention: Intervention, reply?: string): void {
    this.push({
      at: this.now(),
      topic: intervention.topic,
      section: intervention.section,
      message: intervention.message,
      outcome: "accepted",
      reply,
    });
  }

  markDismissed(intervention: Intervention, reply?: string): void {
    this.dismissals += 1;
    this.push({
      at: this.now(),
      topic: intervention.topic,
      section: intervention.section,
      message: intervention.message,
      outcome: "dismissed",
      reply,
    });
    this.save();
  }

  markAsked(topic: AssistanceTopic, section: string): void {
    this.push({
      at: this.now(),
      topic,
      section,
      message: "Ajuda solicitada manualmente",
      outcome: "asked",
    });
  }

  disable(): void {
    this.disabled = true;
    this.save();
  }

  enable(): void {
    this.disabled = false;
    this.lastOfferedAt = 0;
    this.dismissals = 0;
    this.save();
  }

  canOffer(topic: AssistanceTopic, section: string, now = this.now()): OfferCheck {
    if (this.disabled) return { ok: false, reason: "ajuda automática desativada pelo usuário" };
    if (this.lastOfferedAt > 0 && now - this.lastOfferedAt < this.config.cooldownMs) {
      return { ok: false, reason: "intervalo mínimo entre intervenções" };
    }
    const topicAt = this.topicLastAt.get(topic) ?? 0;
    if (topicAt > 0 && now - topicAt < this.config.sameTopicCooldownMs) {
      return { ok: false, reason: "o mesmo tipo de ajuda foi oferecido há pouco" };
    }
    if (this.sessionShown >= this.config.sessionMax) {
      return { ok: false, reason: "limite de intervenções desta sessão" };
    }
    if ((this.sectionShown.get(section) ?? 0) >= this.config.sectionMax) {
      return { ok: false, reason: "limite de intervenções nesta seção" };
    }
    if (this.dismissals >= 2 && topic !== "error") {
      return { ok: false, reason: "o usuário já dispensou ajuda mais de uma vez" };
    }
    return { ok: true, reason: "sem bloqueios" };
  }

  snapshot(): {
    disabled: boolean;
    shown: number;
    dismissals: number;
    history: HistoryEntry[];
  } {
    return { disabled: this.disabled, shown: this.sessionShown, dismissals: this.dismissals, history: this.history };
  }

  private push(entry: HistoryEntry): void {
    this.entries.push(entry);
    this.prune();
  }

  private prune(): void {
    const cutoff = this.now() - HISTORY_TTL_MS;
    this.entries = this.entries.filter((entry) => entry.at >= cutoff).slice(-MAX_HISTORY);
  }

  private load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.config.storageKey);
      if (!raw) return;
      const data = JSON.parse(raw) as Partial<Stored>;
      if (data.version !== 1) return;
      this.disabled = data.disabled === true;
      this.dismissals = Math.max(0, Number(data.dismissals) || 0);
      const now = this.now();
      const last = Number(data.lastOfferedAt) || 0;
      this.lastOfferedAt = now - last < 7 * 86_400_000 ? last : 0;
      for (const [topic, at] of Object.entries(data.topics ?? {})) {
        const stamp = Number(at) || 0;
        if (now - stamp < 7 * 86_400_000) this.topicLastAt.set(topic, stamp);
      }
      for (const [section, count] of Object.entries(data.sections ?? {})) {
        this.sectionShown.set(section, Math.max(0, Math.min(5, Number(count) || 0)));
      }
    } catch {
      /* storage bloqueado ou corrompido: começa sem preferência, sem quebrar o app */
    }
  }

  private save(): void {
    if (!this.storage || !this.config.persist) return;
    try {
      const data: Stored = {
        version: 1,
        disabled: this.disabled,
        lastOfferedAt: this.lastOfferedAt,
        topics: Object.fromEntries(this.topicLastAt),
        sections: Object.fromEntries(this.sectionShown),
        dismissals: this.dismissals,
      };
      this.storage.setItem(this.config.storageKey, JSON.stringify(data));
    } catch {
      /* cota cheia: preferência continua válida apenas nesta sessão */
    }
  }
}

/** Acesso seguro ao localStorage (sem quebrar em navegadores restritos). */
export function safeStorage(): Storage | null {
  try {
    const probe = "__pauge_probe__";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}
