/**
 * Memória de interação: limitada, com expiração e por seção.
 *
 * Guarda apenas dados operacionais (tipo de evento, instante, seção/aba,
 * descritor do alvo — tag/role/atributo — e a resposta aplicada). Nunca
 * registra texto digitado, conteúdo de campos ou identificação de usuário.
 */

export type EventKind =
  | "click"
  | "tap"
  | "hover"
  | "scroll"
  | "key"
  | "focus"
  | "blur"
  | "navigation"
  | "tab"
  | "visibility";

export type InteractionRecord = {
  kind: EventKind;
  at: number;
  section: string;
  tab: string;
  target: string;
  response: string;
};

export type MemoryLimits = { maxEvents: number; maxPerSection: number; ttlMs: number };

export class InteractionMemory {
  private events: InteractionRecord[] = [];
  private limits: MemoryLimits;
  private listeners = new Set<(record: InteractionRecord) => void>();

  constructor(limits: MemoryLimits) {
    this.limits = { ...limits };
  }

  configure(limits: Partial<MemoryLimits>): void {
    this.limits = { ...this.limits, ...limits };
    this.prune(Date.now());
  }

  add(record: InteractionRecord): void {
    this.events.push(record);
    this.prune(record.at);
    for (const listener of this.listeners) {
      try {
        listener(record);
      } catch {
        /* um assinante com defeito não interrompe a interação */
      }
    }
  }

  /** Assinatura de atividade para camadas que reutilizam estes eventos. */
  onAdd(listener: (record: InteractionRecord) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  recent(section: string, kind?: EventKind, windowMs = 60_000, now = Date.now()): InteractionRecord[] {
    const cutoff = now - windowMs;
    return this.events.filter(
      (event) => event.section === section && event.at >= cutoff && (!kind || event.kind === kind),
    );
  }

  count(section: string, kind: EventKind, windowMs = 60_000, now = Date.now()): number {
    return this.recent(section, kind, windowMs, now).length;
  }

  lastResponse(section: string): string {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const event = this.events[i];
      if (event.section === section && event.response) return event.response;
    }
    return "";
  }

  lastAt(section: string): number {
    for (let i = this.events.length - 1; i >= 0; i--) {
      if (this.events[i].section === section) return this.events[i].at;
    }
    return 0;
  }

  size(): number {
    return this.events.length;
  }

  snapshot(): InteractionRecord[] {
    return [...this.events];
  }

  reset(): void {
    this.events = [];
  }

  /**
   * Mantém só o que está dentro do TTL, respeitando teto global e por seção.
   * A poda é por recência real (timestamp), não por ordem de chegada: um evento
   * atrasado/fora de ordem nunca expulsa um evento mais novo.
   */
  private prune(now: number): void {
    const latest = this.events.reduce((max, event) => (event.at > max ? event.at : max), now);
    const cutoff = latest - this.limits.ttlMs;
    const kept: InteractionRecord[] = [];
    const perSection = new Map<string, number>();

    const byRecency = this.events
      .map((event, index) => ({ event, index }))
      .sort((a, b) => b.event.at - a.event.at || b.index - a.index);

    for (const { event } of byRecency) {
      if (event.at < cutoff) continue;
      const count = perSection.get(event.section) ?? 0;
      if (count >= this.limits.maxPerSection) continue;
      perSection.set(event.section, count + 1);
      kept.push(event);
      if (kept.length >= this.limits.maxEvents) break;
    }

    kept.reverse();
    this.events = kept;
  }
}
