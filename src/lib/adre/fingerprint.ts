/** Normalização e fingerprint de incidentes (agrupa repetições do mesmo defeito). */

import { redact } from "./sanitize";
import type { IncidentCategory } from "./types";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const HEX = /\b0x[0-9a-f]+\b/gi;
const NUMBERS = /(?<![\w.#])\d{2,}(?![\w#])/g;
const ABSOLUTE_URL = /https?:\/\/[^\s)"']+/g;
const SPACES = /\s+/g;

/** Mensagem normalizada: ids, números e URLs variáveis viram marcadores. */
export function normalizeMessage(message: string): string {
  return redact(message)
    .replace(ABSOLUTE_URL, (url) => {
      try {
        const parsed = new URL(url);
        return `${parsed.origin}${parsed.pathname}`;
      } catch {
        return url;
      }
    })
    .replace(UUID, "#")
    .replace(HEX, "0x#")
    .replace(NUMBERS, "#")
    .replace(SPACES, " ")
    .trim()
    .slice(0, 300);
}

export type Frame = {
  raw: string;
  component: string | null;
  file: string | null;
  line: number | null;
};

/** Extrai o primeiro frame com arquivo/linha de um stack trace. */
export function firstFrame(stack: string | null | undefined): Frame | null {
  if (!stack) return null;
  for (const line of stack.split("\n").slice(0, 14)) {
    const match = /(?:\bat\s+(?:async\s+)?([^\s(]+)\s+)?\(?([^()\s]+):(\d+):(\d+)\)?/.exec(line);
    if (!match) continue;
    const rawFile = match[2];
    let file = rawFile;
    try {
      if (/^https?:\/\//.test(rawFile)) {
        const parsed = new URL(rawFile);
        file = parsed.pathname;
      }
    } catch {
      /* mantém o texto original */
    }
    return {
      raw: line.trim(),
      component: match[1] ?? null,
      file: file.split("?")[0],
      line: Number(match[3]),
    };
  }
  return null;
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function fingerprintOf(input: {
  category: IncidentCategory;
  message: string;
  stack?: string | null;
  page?: string;
  status?: number;
}): string {
  const frame = firstFrame(input.stack ?? null);
  const base = [
    input.category,
    normalizeMessage(input.message),
    input.status ? String(input.status) : "",
    frame?.file ?? "",
    frame?.component ?? "",
    input.page ?? "",
  ].join("|");
  return fnv1a(base);
}

/** Título curto e legível para listas e relatórios. */
export function titleFor(category: IncidentCategory, message: string): string {
  const clean = redact(message).replace(/\s+/g, " ").trim();
  const labels: Record<IncidentCategory, string> = {
    javascript: "Erro de JavaScript",
    promise: "Promise rejeitada sem tratamento",
    resource: "Falha de carregamento de recurso",
    component: "Exceção de componente",
    http: "Falha de requisição HTTP",
    "api-shape": "Resposta de API inesperada",
    navigation: "Problema de navegação",
    interaction: "Falha de interação",
    performance: "Anomalia de desempenho",
    responsive: "Problema de responsividade",
    state: "Estado inconsistente",
    render: "Problema de renderização",
  };
  const label = labels[category];
  if (!clean) return label;
  return `${label}: ${clean.length > 90 ? `${clean.slice(0, 87)}…` : clean}`;
}
