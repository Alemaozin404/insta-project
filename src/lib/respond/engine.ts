/**
 * Motor de seleção do universo de respostas.
 *
 * Cada chamada escolhe uma combinação núcleo × abertura × fecho para a
 * seção/aba/ação, priorizando combinações ainda não usadas e evitando as
 * respostas recentes daquele espaço. A escolha nunca altera o significado: os
 * núcleos vêm do resultado (sucesso, aviso, erro) e variáveis factuais são
 * mantidas; em erro, o detalhe real é sempre incluído.
 */

import { ACTIONS, CLOSERS, OPENERS } from "./grammar";
import { historyFor, prune, scheduleSave } from "./storage";
import type { ActionSpec, RespondOptions, RespondRequest, Vars } from "./types";

type Candidate = { id: string; text: string; freq: number; last: number };

const FALLBACK: ActionSpec = {
  outcome: "info",
  cores: ["Operação concluída."],
  openers: [""],
  closers: [""],
};

const registry: Record<string, ActionSpec> = { ...ACTIONS };

let random: () => number = Math.random;

/** Injeta aleatoriedade (testes) e evita duplicidades em pré-visualizações. */
export function configure(options: RespondOptions): void {
  if (options.random) random = options.random;
}

/** Adiciona novas ações em runtime — expansão sem editar a gramática. */
export function registerActions(actions: Record<string, ActionSpec>): void {
  for (const [action, spec] of Object.entries(actions)) registry[action] = spec;
}

/** Estende uma ação existente (mais núcleos, aberturas ou fechos). */
export function extendAction(action: string, patch: Partial<ActionSpec>): void {
  const current = registry[action] ?? FALLBACK;
  registry[action] = {
    outcome: patch.outcome ?? current.outcome,
    cores: patch.cores ?? current.cores,
    openers: patch.openers ?? current.openers,
    closers: patch.closers ?? current.closers,
  };
}

function fill(template: string, vars: Vars): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = vars[key];
    return value === undefined ? whole : String(value);
  });
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(random() * items.length) % items.length];
}

export function respond(request: RespondRequest, options: RespondOptions = {}): string {
  try {
    const section = request.section || "global";
    const tab = request.tab || section;
    const spec = registry[request.action] ?? FALLBACK;
    const outcome = spec.outcome;
    const openers = spec.openers ?? OPENERS[outcome];
    const closers = spec.closers ?? CLOSERS[outcome];

    const vars: Vars = { ...(request.vars ?? {}) };
    if (request.detail) vars.detail = request.detail;
    if (vars.detail === undefined) vars.detail = "erro sem detalhe informado";

    const cores = spec.cores.length > 0 ? spec.cores : FALLBACK.cores;
    const total = cores.length * openers.length * closers.length;
    if (total <= 0) return fill(cores[0], vars);

    const history = historyFor(section, tab, request.action);
    const recent = new Set(history.recent);
    const unseen: Candidate[] = [];
    let lru: Candidate | null = null;

    // espaços pequenos são varridos inteiros; grandes são amostrados para não
    // construir milhões de candidatos em memória
    const attempts = total <= 512 ? total : 96;
    for (let i = 0; i < attempts; i++) {
      const index = total <= 512 ? i : Math.floor(random() * total) % total;
      const closerIndex = index % closers.length;
      const rest = Math.floor(index / closers.length);
      const openerIndex = rest % openers.length;
      const coreIndex = Math.floor(rest / openers.length);
      if (coreIndex >= cores.length) continue;

      const id = `${coreIndex}.${openerIndex}.${closerIndex}`;
      const text = `${openers[openerIndex]}${fill(cores[coreIndex], vars)}${closers[closerIndex]}`.trim();
      if (recent.has(text)) continue;

      const stat = history.stats[id];
      const candidate: Candidate = { id, text, freq: stat?.freq ?? 0, last: stat?.last ?? 0 };
      if (!stat) unseen.push(candidate);
      if (!lru || candidate.freq < lru.freq || (candidate.freq === lru.freq && candidate.last < lru.last)) {
        lru = candidate;
      }
    }

    const chosen = unseen.length > 0 ? pick(unseen) : lru;

    if (!chosen) {
      // todas as combinações estão no histórico recente: mantém o facto base
      return fill(cores[Math.floor(random() * cores.length) % cores.length], vars);
    }

    if (!options.ephemeral) {
      const stat = history.stats[chosen.id];
      history.stats[chosen.id] = { freq: (stat?.freq ?? 0) + 1, last: Date.now() };
      history.recent.push(chosen.text);
      prune(history);
      scheduleSave();
    }

    return chosen.text;
  } catch {
    // a camada nunca pode derrubar a interface
    return request.detail ? `Não foi possível concluir: ${request.detail}.` : "Não foi possível concluir a operação.";
  }
}
