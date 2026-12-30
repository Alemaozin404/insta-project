/**
 * Motor UMEE no cliente.
 *
 * O cliente nunca calcula pontos: apenas lê o estado calculado pelo servidor,
 * envia descobertas de seção (idempotentes e limitadas) e reconcilia o que mudou
 * para exibir reconhecimento discreto. Nenhum listener novo de navegação: usa o
 * fluxo do UIIE.
 */

import { ApiError } from "@/lib/api";
import { getUIE } from "@/lib/uie";
import { umeeApi } from "./api";
import type { Recognition, UmeeState } from "./types";

const EXPLORABLE = /^\/(catalogo|planos|conta|termos|privacidade|regras|progresso)?\/?$/;
const BLOCKED = /^\/(admin|checkout|entrar|criar-conta|recuperar-senha|redefinir-senha)/;

export function explorablePath(path: string): string | null {
  if (!path || path.length > 80 || path.includes("?") || path.includes("#") || path.includes("..")) return null;
  const clean = path.replace(/\/+$/, "") || "/";
  if (BLOCKED.test(clean) || !EXPLORABLE.test(clean)) return null;
  return clean;
}

export type UmeeSnapshot = {
  started: boolean;
  available: boolean;
  state: UmeeState | null;
  queue: Recognition[];
  error: string | null;
};

export class UmeeEngine {
  private state: UmeeState | null = null;
  private queue: Recognition[] = [];
  private listeners = new Set<() => void>();
  private seenAchievements = new Set<string>();
  private seenChallenges = new Set<string>();
  private seenLevel = 0;
  private baselineDone = false;
  private claimed = new Set<string>();
  private unsubUIE: (() => void) | null = null;
  private started = false;
  private available = false;
  private loading = false;
  private retryAt = 0;
  private lastRefreshAt = 0;
  private error: string | null = null;

  start(): void {
    if (this.started) return;
    this.started = true;
    this.unsubUIE = getUIE()?.onActivity(() => this.onActivity()) ?? null;
    void this.bootstrap();
  }

  stop(): void {
    this.started = false;
    this.unsubUIE?.();
    this.unsubUIE = null;
    this.listeners.clear();
    this.queue = [];
    this.available = false;
    this.state = null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  snapshot(): UmeeSnapshot {
    return { started: this.started, available: this.available, state: this.state, queue: [...this.queue], error: this.error };
  }

  private async bootstrap(): Promise<void> {
    await this.refresh(true);
    if (this.available) this.claimCurrent();
  }

  private onActivity(): void {
    if (!this.started || typeof window === "undefined") return;
    const now = Date.now();
    if (now < this.retryAt) return;
    if (!this.available) {
      void this.refresh();
      return;
    }
    this.claimCurrent();
    if (now - this.lastRefreshAt > 25_000) void this.refresh();
  }

  async refresh(force = false): Promise<void> {
    if (!this.started || this.loading) return;
    if (!force && Date.now() - this.lastRefreshAt < 1_500) return;
    this.loading = true;
    try {
      const next = await umeeApi.state();
      this.available = true;
      this.error = null;
      this.retryAt = 0;
      this.lastRefreshAt = Date.now();
      this.apply(next, true);
    } catch (error) {
      this.lastRefreshAt = Date.now();
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        this.available = false;
        this.state = null;
        this.retryAt = Date.now() + 30_000;
      } else {
        this.error = error instanceof ApiError ? error.message : "Não foi possível carregar seu progresso.";
      }
      this.notify();
    } finally {
      this.loading = false;
    }
  }

  private claimCurrent(): void {
    if (typeof window === "undefined") return;
    if (!this.available || !this.state?.globallyEnabled || !this.state?.preferences.enabled) return;
    const path = explorablePath(window.location.pathname);
    if (!path || this.claimed.has(path) || this.claimed.size > 40) return;
    this.claimed.add(path);
    void umeeApi
      .explore(path)
      .then((response) => {
        if (response.state) this.apply(response.state, true);
      })
      .catch((error) => {
        if (error instanceof ApiError && error.status === 401) {
          this.available = false;
          this.state = null;
          this.retryAt = Date.now() + 30_000;
          this.notify();
        }
      });
  }

  async setPreferences(patch: { enabled?: boolean; notifications?: boolean }): Promise<void> {
    if (!this.available) return;
    try {
      const next = await umeeApi.preferences(patch);
      this.apply(next, false);
      if (patch.enabled === false) this.queue = [];
      this.notify();
    } catch (error) {
      this.error = error instanceof ApiError ? error.message : "Não foi possível salvar a preferência.";
      this.notify();
    }
  }

  dismiss(id: string): void {
    this.queue = this.queue.filter((item) => item.id !== id);
    this.notify();
  }

  dismissAll(): void {
    this.queue = [];
    this.notify();
  }

  private apply(next: UmeeState, celebrate: boolean): void {
    const previous = this.state;
    this.state = next;

    const unlocked = new Set(next.achievements.filter((achievement) => achievement.unlocked).map((achievement) => achievement.id));
    const completed = new Set(next.challenges.filter((challenge) => challenge.completed).map((challenge) => challenge.id));
    const canCelebrate = celebrate && this.baselineDone && next.enabled && next.preferences.notifications;

    if (canCelebrate) {
      const fresh: Recognition[] = [];
      for (const achievement of next.achievements) {
        if (achievement.unlocked && !this.seenAchievements.has(achievement.id)) {
          fresh.push({
            id: `achievement:${achievement.id}`,
            kind: "achievement",
            title: achievement.title,
            description: achievement.hidden ? "Conquista secreta desbloqueada." : achievement.description,
            xp: achievement.xp,
            at: Date.now(),
          });
        }
      }
      if (previous && next.progress.level > previous.progress.level) {
        fresh.push({
          id: `level:${next.progress.level}`,
          kind: "level",
          title: `Nível ${next.progress.level}`,
          description: "Seu progresso subiu de nível.",
          xp: 0,
          at: Date.now(),
        });
      }
      for (const challenge of next.challenges) {
        if (challenge.completed && !this.seenChallenges.has(challenge.id)) {
          fresh.push({
            id: `challenge:${challenge.id}`,
            kind: "challenge",
            title: challenge.title,
            description: "Desafio concluído.",
            xp: challenge.xp,
            at: Date.now(),
          });
        }
      }
      for (const item of fresh) {
        if (!this.queue.some((existing) => existing.id === item.id)) this.queue.push(item);
      }
      this.queue = this.queue.slice(0, 3);
    }

    this.seenAchievements = unlocked;
    this.seenChallenges = completed;
    this.seenLevel = next.progress.level;
    this.baselineDone = true;
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* um assinante com defeito não interrompe os demais */
      }
    }
  }
}

let active: UmeeEngine | null = null;

export function startUMEE(): UmeeEngine | null {
  if (typeof window === "undefined") return null;
  if (active) return active;
  active = new UmeeEngine();
  active.start();
  (window as unknown as { __UMEE__?: UmeeEngine }).__UMEE__ = active;
  return active;
}

export function stopUMEE(): void {
  if (!active) return;
  active.stop();
  active = null;
  if (typeof window !== "undefined") {
    delete (window as unknown as { __UMEE__?: UmeeEngine }).__UMEE__;
  }
}

export function getUMEE(): UmeeEngine | null {
  return active;
}
