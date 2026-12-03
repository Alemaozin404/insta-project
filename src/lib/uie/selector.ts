/**
 * Seletor de respostas visuais.
 *
 * Recebe as respostas possíveis para o contexto e devolve uma delas, evitando
 * repetir a última usada na mesma seção. Não inventa respostas: se a lista vier
 * vazia, devolve "none" e nada é aplicado.
 */

import type { InteractionMemory } from "./memory";

export type ResponseId = "press" | "tap" | "hover" | "focus" | "success" | "error" | "none";

export function selectResponse(
  memory: InteractionMemory,
  section: string,
  candidates: readonly ResponseId[],
  rng: () => number = Math.random,
): ResponseId {
  if (candidates.length === 0) return "none";
  const last = memory.lastResponse(section);
  const withoutLast = candidates.length > 1 ? candidates.filter((id) => id !== last) : candidates;
  const pool = withoutLast.length > 0 ? withoutLast : candidates;
  const index = Math.floor(rng() * pool.length) % pool.length;
  return pool[index];
}
