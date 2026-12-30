// Eventos comemorativos: cada data especial tem um tema próprio.
// O tema ativo é escolhido pela data de São Paulo e aplicado em
// `html[data-festive="..."]`; as cores ficam em src/festive.css.
//
// Para ver um tema sem esperar a data, abra o site com `?festivo=natal`
// (vale natal, ano-novo, carnaval, pascoa, junina, halloween).
// Para desligar a prévia, use `?festivo=off`.

export type FestiveId = "natal" | "ano-novo" | "carnaval" | "pascoa" | "junina" | "halloween";

export type FestiveTheme = {
  id: FestiveId;
  name: string;
  greeting: string;
  emoji: string;
};

export type FestiveEvent = FestiveTheme & {
  /** Primeiro dia do evento (aaaa-mm-dd). */
  start: string;
  /** Último dia do evento (aaaa-mm-dd). */
  end: string;
  /** Período legível, por exemplo "20/12 a 25/12". */
  rangeLabel: string;
  /** Verdadeiro quando o tema foi aberto por `?festivo=`. */
  preview?: boolean;
};

export const FESTIVE_THEMES: Record<FestiveId, FestiveTheme> = {
  natal: { id: "natal", name: "Natal", greeting: "Feliz Natal!", emoji: "🎄" },
  "ano-novo": { id: "ano-novo", name: "Ano Novo", greeting: "Feliz Ano Novo!", emoji: "✨" },
  carnaval: { id: "carnaval", name: "Carnaval", greeting: "Bom Carnaval!", emoji: "🎭" },
  pascoa: { id: "pascoa", name: "Páscoa", greeting: "Feliz Páscoa!", emoji: "🐣" },
  junina: { id: "junina", name: "Festa Junina", greeting: "Viva São João!", emoji: "🌽" },
  halloween: { id: "halloween", name: "Halloween", greeting: "Boo!", emoji: "🎃" },
};

export const FESTIVE_ORDER: FestiveId[] = [
  "carnaval",
  "pascoa",
  "junina",
  "halloween",
  "natal",
  "ano-novo",
];

const PREVIEW_KEY = "postsallay_festive_preview";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDate(date);
}

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function formatDay(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}`;
}

function makeEvent(id: FestiveId, start: string, end: string, preview = false): FestiveEvent {
  return {
    ...FESTIVE_THEMES[id],
    start,
    end,
    rangeLabel: start === end ? formatDay(start) : `${formatDay(start)} a ${formatDay(end)}`,
    preview,
  };
}

/** Todos os eventos comemorativos de um ano, em ordem de prioridade. */
export function festiveEventsFor(year: number): FestiveEvent[] {
  const easter = easterSunday(year);
  return [
    makeEvent("carnaval", addDays(easter, -50), addDays(easter, -47)),
    makeEvent("pascoa", addDays(easter, -2), easter),
    makeEvent("junina", `${year}-06-01`, `${year}-06-30`),
    makeEvent("halloween", `${year}-10-25`, `${year}-10-31`),
    makeEvent("natal", `${year}-12-01`, `${year}-12-25`),
    makeEvent("ano-novo", `${year - 1}-12-26`, `${year}-01-06`),
  ];
}

/** Data de hoje no fuso de São Paulo (aaaa-mm-dd). */
export function saoPauloTodayKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function normalizeId(value: unknown): FestiveId | null {
  return typeof value === "string" && value in FESTIVE_THEMES ? (value as FestiveId) : null;
}

/** Prévia escolhida na URL ou guardada nesta aba do navegador. */
export function readFestivePreview(): FestiveId | "off" | null {
  if (typeof window === "undefined") return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("festivo");
    if (fromUrl !== null) {
      const clean = fromUrl.trim().toLowerCase();
      if (clean === "off" || clean === "0" || clean === "nenhum") {
        sessionStorage.setItem(PREVIEW_KEY, "off");
        return "off";
      }
      const id = normalizeId(clean);
      if (id) {
        sessionStorage.setItem(PREVIEW_KEY, id);
        return id;
      }
    }
    const saved = sessionStorage.getItem(PREVIEW_KEY);
    if (saved === "off") return "off";
    return normalizeId(saved);
  } catch {
    return null;
  }
}

/** Evento comemorativo ativo agora, ou null em dia comum. */
export function activeFestiveEvent(now = new Date()): FestiveEvent | null {
  const today = saoPauloTodayKey(now);
  const year = Number(today.slice(0, 4));
  const candidates = [year - 1, year, year + 1].flatMap((item) => festiveEventsFor(item));
  return candidates.find((event) => today >= event.start && today <= event.end) ?? null;
}

/** Evento ativo, respeitando a prévia de tema escolhida por URL. */
export function resolveFestiveEvent(now = new Date()): FestiveEvent | null {
  const preview = readFestivePreview();
  if (preview === "off") return null;
  if (preview) {
    const today = saoPauloTodayKey(now);
    return makeEvent(preview, today, today, true);
  }
  return activeFestiveEvent(now);
}

/** Liga ou desliga o tema comemorativo no documento. */
export function applyFestiveTheme(event: FestiveEvent | null) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (event) {
    if (root.dataset.festive !== event.id) root.dataset.festive = event.id;
    return;
  }
  if (root.dataset.festive) delete root.dataset.festive;
}

/** Próximo evento que ainda não começou. */
export function nextFestiveEvent(now = new Date()): FestiveEvent | null {
  const today = saoPauloTodayKey(now);
  const year = Number(today.slice(0, 4));
  const upcoming = [year, year + 1]
    .flatMap((item) => festiveEventsFor(item))
    .filter((event) => event.start > today)
    .sort((a, b) => a.start.localeCompare(b.start));
  return upcoming[0] ?? null;
}
