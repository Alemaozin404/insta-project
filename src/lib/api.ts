import { copy } from "./copy";
import { currentChannel } from "./channel";

/** Base URL of the separately hosted API (empty in dev, where Vite proxies /api). */
export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) || "";

export class ApiError extends Error {
  status: number;
  details: any;
  constructor(message: string, status: number, details?: any) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

type Options = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
};

export async function api<T = any>(path: string, options: Options = {}): Promise<T> {
  const { method = "GET", body, signal } = options;
  const apiBase = API_BASE;
  let res: Response;
  try {
    const headers: Record<string, string> = { "x-channel": currentChannel() };
    if (body !== undefined) headers["content-type"] = "application/json";
    res = await fetch(`${apiBase}/api${path}`, {
      method,
      credentials: "include",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    // Falha de rede: mensagem em português com o detalhe real do navegador.
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    const detail: { detail: string } | undefined =
      err instanceof Error && err.message ? { detail: err.message } : undefined;
    throw new ApiError(copy("network.error", detail), 0);
  }

  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    // Resposta não-JSON: acontece quando o host estático devolve o index.html
    // no lugar da API. Nunca tratar isso como dados válidos — a tela precisa
    // cair no estado de erro em vez de quebrar em cima de um objeto vazio.
    throw new ApiError(
      res.ok ? "Resposta inválida do servidor (a API não está conectada)." : `Não foi possível concluir a operação (HTTP ${res.status}).`,
      res.status,
      { detail: text.slice(0, 300) },
    );
  }

  if (!res.ok) {
    throw new ApiError(data?.error ?? "Não foi possível concluir a operação.", res.status, data?.details);
  }
  return data as T;
}

/** Formats an amount in cents as BRL (5424 -> R$ 54,24). Custos fracionários (ex.: 0,2 centavo) ganham 3 casas decimais. */
export const money = (cents: number | string | null | undefined) => {
  const val = Number(cents ?? 0) / 100;
  const decimals = val !== 0 && cents !== null && cents !== undefined && Number(cents) !== Math.trunc(Number(cents)) ? 3 : 2;
  return val.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: decimals, maximumFractionDigits: decimals });
};

/** Parte do preço que é imposto já incluído no valor. Ex.: 1000 a 6% -> 57. */
export const includedTax = (cents: number | null | undefined, percent: number) => {
  const value = Number(cents ?? 0);
  const p = Number(percent ?? 0);
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(p) || p <= 0) return 0;
  return Math.round((value * p) / (100 + p));
};

export function dateBR(iso: string | null | undefined) {
  if (!iso) return "—";
  // Date-only values (YYYY-MM-DD) must not be shifted by the local timezone.
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function dateTimeBR(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function numberBR(value: number | string | null | undefined) {
  return Number(value ?? 0).toLocaleString("pt-BR");
}

export const STATUS_LABELS: Record<string, string> = {
  awaiting: "Aguardando atendimento",
  reviewing: "Em análise",
  awaiting_payment: "Aguardando pagamento",
  paid: "Pago",
  processing: "Em processamento",
  completed: "Concluído",
  cancelled: "Cancelado",
  refunded: "Reembolsado",
  active: "Ativa",
  pending_payment: "Aguardando pagamento",
  expired: "Vencida",
  inactive: "Inativa",
  pending: "Pendente",
  confirmed: "Confirmado",
  failed: "Falhou",
};

export const STATUS_TONE: Record<string, string> = {
  awaiting: "chip-flame",
  reviewing: "chip-violet",
  awaiting_payment: "chip-flame",
  paid: "chip-green",
  processing: "chip-violet",
  completed: "chip-green",
  cancelled: "chip-muted",
  refunded: "chip-pink",
  active: "chip-green",
  pending_payment: "chip-flame",
  expired: "chip-pink",
  inactive: "chip-muted",
  pending: "chip-flame",
  confirmed: "chip-green",
  failed: "chip-pink",
};
