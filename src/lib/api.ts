import { copy } from "./copy";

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
    res = await fetch(`${apiBase}/api${path}`, {
      method,
      credentials: "include",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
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
    data = { error: text.slice(0, 300) };
  }

  if (!res.ok) {
    throw new ApiError(data?.error ?? "Não foi possível concluir a operação.", res.status, data?.details);
  }
  return data as T;
}

/** Formats an integer amount in cents as BRL (5424 -> R$ 54,24). */
export const money = (cents: number | string | null | undefined) =>
  (Number(cents ?? 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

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
