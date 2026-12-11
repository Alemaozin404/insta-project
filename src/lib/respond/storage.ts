/**
 * Persistência do histórico do motor de respostas.
 *
 * Estrutura: seção → aba → ação → { stats: combinação → {freq, última}, recent }.
 * Fica no localStorage quando existe; sem ele (SSR/testes) tudo funciona em
 * memória. O tamanho é limitado para não crescer indefinidamente, e as gravações
 * são agrupadas (debounce) para não escrever a cada resposta.
 */

export type ComboStat = { freq: number; last: number };
export type ActionHistory = { stats: Record<string, ComboStat>; recent: string[] };
export type HistoryState = {
  v: 1;
  sections: Record<string, Record<string, Record<string, ActionHistory>>>;
};

const KEY = "postsallay:respond:v1";
const MAX_COMBOS = 300;
const MAX_RECENT = 24;
const MAX_SECTIONS = 32;
const SAVE_DELAY = 300;

let state: HistoryState | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function empty(): HistoryState {
  return { v: 1, sections: {} };
}

function store(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function load(): HistoryState {
  if (state) return state;
  state = empty();
  const storage = store();
  if (!storage) return state;
  try {
    const raw = storage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as HistoryState) : null;
    if (parsed?.v === 1 && parsed.sections && typeof parsed.sections === "object") {
      state = parsed;
    }
  } catch {
    state = empty();
  }
  return state;
}

export function historyFor(section: string, tab: string, action: string): ActionHistory {
  const root = load();
  const byTab = (root.sections[section] ??= {});
  const byAction = (byTab[tab] ??= {});
  const history = (byAction[action] ??= { stats: {}, recent: [] });
  if (!Array.isArray(history.recent)) history.recent = [];
  if (!history.stats || typeof history.stats !== "object") history.stats = {};
  return history;
}

export function prune(history: ActionHistory): void {
  if (history.recent.length > MAX_RECENT) {
    history.recent.splice(0, history.recent.length - MAX_RECENT);
  }

  const ids = Object.keys(history.stats);
  if (ids.length > MAX_COMBOS) {
    ids.sort((a, b) => history.stats[a].last - history.stats[b].last);
    for (const id of ids.slice(0, ids.length - MAX_COMBOS)) delete history.stats[id];
  }

  const sections = Object.keys(load().sections);
  if (sections.length > MAX_SECTIONS) {
    for (const section of sections.slice(0, sections.length - MAX_SECTIONS)) {
      delete load().sections[section];
    }
  }
}

export function scheduleSave(): void {
  if (saveTimer !== null) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const storage = store();
    if (!storage || !state) return;
    try {
      storage.setItem(KEY, JSON.stringify(state));
    } catch {
      // armazenamento cheio/indisponível: a sessão continua em memória
    }
  }, SAVE_DELAY);
}

/** Limpa o histórico (uma seção específica ou tudo) — útil em testes/suporte. */
export function resetHistory(section?: string): void {
  if (section) delete load().sections[section];
  else state = empty();
}
