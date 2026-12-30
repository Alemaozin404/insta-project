// Regras e datas do sistema de eventos (tickets por compra confirmada).
// As datas usam o fuso de São Paulo: o evento do dia 1 e o do último dia do
// mês encerram às 23:59 do próprio dia e são sorteados na primeira leitura
// depois disso.

export const EVENT_CONFIRMED_STATUSES = ["paid", "processing", "completed"] as const;

export type EventChannel = "instagram" | "tiktok";

export function isEventConfirmedStatus(status: unknown): boolean {
  return (EVENT_CONFIRMED_STATUSES as readonly string[]).includes(String(status ?? ""));
}

/** 1 ticket por compra + 1 a cada R$ 5,00 (mínimo de 1 por compra). */
export function ticketsForOrder(totalCents: number): number {
  const cents = Math.max(0, Math.floor(Number(totalCents) || 0));
  return Math.max(1, Math.floor(cents / 500));
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function dateKey(year: number, month: number, day: number) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Data corrente no fuso de São Paulo. */
export function saoPauloDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value ?? "1970");
  const month = Number(parts.find((p) => p.type === "month")?.value ?? "1");
  const day = Number(parts.find((p) => p.type === "day")?.value ?? "1");
  return { year, month, day, dateKey: dateKey(year, month, day) };
}

export type EventPrize = {
  label: string;
  options: Array<"curtidas" | "visualizacoes" | "seguidores">;
};

export type EventInfo = {
  key: string;
  date: string;
  label: string;
  kind: "first" | "last";
  endsAt: string;
  prize: EventPrize;
};

/** Quantidades possíveis do prêmio. */
export const EVENT_PRIZE_AMOUNTS = [10, 25, 50] as const;

/**
 * Escolhe 10, 25 ou 50 para o evento. A escolha é aleatória, mas fixa para a
 * data do evento: o valor não muda a cada leitura.
 */
export function eventPrizeAmount(key: string): number {
  const seed = String(key || "evento");
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return EVENT_PRIZE_AMOUNTS[hash % EVENT_PRIZE_AMOUNTS.length];
}

/** Prêmio pequeno por tipo de evento, com quantidade aleatória de 10, 25 ou 50. */
export function eventPrize(kind: "first" | "last", key = ""): EventPrize {
  const amount = eventPrizeAmount(key || kind);
  if (kind === "last") {
    return { label: `${amount} seguidores`, options: ["seguidores"] };
  }
  return { label: `${amount} curtidas ou ${amount} visualizações`, options: ["curtidas", "visualizacoes"] };
}

export function eventInfo(key: string): EventInfo {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? ""));
  const year = match ? Number(match[1]) : 1970;
  const month = match ? Number(match[2]) : 1;
  const day = match ? Number(match[3]) : 1;
  const cleanKey = dateKey(year, month, day);
  const kind: "first" | "last" = day === 1 && daysInMonth(year, month) !== 1 ? "first" : "last";
  return {
    key: cleanKey,
    date: cleanKey,
    label: kind === "first" ? "Evento do dia 1" : "Evento do último dia",
    kind,
    endsAt: new Date(`${cleanKey}T23:59:59.999-03:00`).toISOString(),
    prize: eventPrize(kind, cleanKey),
  };
}

/** Próximo evento que ainda aceita tickets (o de hoje conta até o fim do dia). */
export function nextEventKey(now = new Date()): string {
  const sp = saoPauloDate(now);
  const last = daysInMonth(sp.year, sp.month);
  if (sp.day === 1 || sp.day === last) return dateKey(sp.year, sp.month, sp.day);
  return dateKey(sp.year, sp.month, last);
}

/** Lista os próximos eventos em ordem cronológica (dia 1 e último dia do mês). */
export function upcomingEventKeys(now = new Date(), count = 2): string[] {
  const sp = saoPauloDate(now);
  const keys: string[] = [];
  for (let offset = 0; offset < 6 && keys.length < count; offset += 1) {
    const cursor = new Date(Date.UTC(sp.year, sp.month - 1 + offset, 1));
    const year = cursor.getUTCFullYear();
    const month = cursor.getUTCMonth() + 1;
    const last = daysInMonth(year, month);
    for (const key of [dateKey(year, month, 1), dateKey(year, month, last)]) {
      if (key >= sp.dateKey && !keys.includes(key)) keys.push(key);
    }
  }
  return keys.slice(0, count);
}
