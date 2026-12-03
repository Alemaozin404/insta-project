/**
 * Analisador comportamental simples e determinístico.
 *
 * Só considera intenção quando há evidência (clique, permanência, sequência).
 * Movimento isolado nunca vira confirmação — o sensor de ponteiro só atualiza
 * estado; a intenção de hover exige permanência (`hoverIntent`).
 */

import type { EventKind, InteractionMemory } from "./memory";

/** Clique repetido no mesmo alvo dentro da janela. */
export function isRepeat(
  memory: InteractionMemory,
  section: string,
  target: string,
  windowMs: number,
  now = Date.now(),
): boolean {
  return memory.recent(section, "click", windowMs, now).some((event) => event.target === target);
}

/** Reconhece a sequência exata mais recente de tipos de evento. */
export function hasSequence(
  memory: InteractionMemory,
  section: string,
  kinds: readonly EventKind[],
  windowMs: number,
  now = Date.now(),
): boolean {
  if (kinds.length === 0) return false;
  const events = memory.recent(section, undefined, windowMs, now);
  if (events.length < kinds.length) return false;
  const tail = events.slice(-kinds.length).map((event) => event.kind);
  return tail.every((kind, index) => kind === kinds[index]);
}

/** Hover só é intenção depois de permanecer no alvo por `dwellMs`. */
export function hoverIntent(enteredAt: number, dwellMs: number, now = Date.now()): boolean {
  return enteredAt > 0 && now - enteredAt >= dwellMs;
}

/** Sinaliza uso excessivo de uma mesma interação (evita efeitos repetidos). */
export function isSaturated(
  memory: InteractionMemory,
  section: string,
  kind: EventKind,
  windowMs: number,
  limit: number,
  now = Date.now(),
): boolean {
  return memory.count(section, kind, windowMs, now) >= limit;
}
