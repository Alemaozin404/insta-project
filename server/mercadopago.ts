// Integração PIX do Mercado Pago (Checkout Transparente).
//
// Usado pelo worker da borda e pelo servidor local. Só faz chamadas HTTP e
// cálculos puros: o banco fica com cada backend.

export const MP_API = "https://api.mercadopago.com";

export type MpPayment = {
  id: number | string;
  status?: string;
  status_detail?: string;
  transaction_amount?: number;
  external_reference?: string | null;
  payment_method_id?: string;
  date_of_expiration?: string | null;
  point_of_interaction?: {
    transaction_data?: {
      qr_code?: string;
      qr_code_base64?: string;
      ticket_url?: string;
    };
  };
};

export class MercadoPagoError extends Error {
  status: number;
  detail: string;
  constructor(message: string, status = 0, detail = "") {
    super(message);
    this.name = "MercadoPagoError";
    this.status = status;
    this.detail = detail;
  }
}

export function splitPayerName(fullName: string): { first_name: string; last_name: string } {
  const parts = String(fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first_name: "Cliente", last_name: "Site" };
  if (parts.length === 1) return { first_name: parts[0], last_name: "Cliente" };
  return { first_name: parts[0], last_name: parts.slice(1).join(" ") };
}

export type PixPayloadInput = {
  amountCents: number;
  orderId: string;
  orderCode: string;
  platformName: string;
  payerEmail: string;
  payerName: string;
  notificationUrl: string;
};

export function buildPixPayload(input: PixPayloadInput) {
  const name = splitPayerName(input.payerName);
  const description = `Pedido #${input.orderCode} - ${input.platformName}`.slice(0, 250);
  return {
    transaction_amount: Math.round(Number(input.amountCents)) / 100,
    description,
    payment_method_id: "pix",
    external_reference: input.orderId,
    notification_url: input.notificationUrl,
    payer: {
      email: input.payerEmail,
      first_name: name.first_name.slice(0, 60),
      last_name: name.last_name.slice(0, 60),
    },
  };
}

async function mpRequest<T>(url: string, init: RequestInit, context: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err: any) {
    throw new MercadoPagoError(`${context}: falha de rede`, 0, String(err?.message ?? err));
  }
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text.slice(0, 500) };
  }
  if (!res.ok) {
    const detail = [data?.message, data?.error, data?.status].filter(Boolean).join(" | ") || text.slice(0, 300);
    throw new MercadoPagoError(`${context}: HTTP ${res.status} ${detail}`, res.status, detail);
  }
  return data as T;
}

export async function createPixPayment(input: {
  token: string;
  idempotencyKey: string;
  payload: ReturnType<typeof buildPixPayload>;
}): Promise<MpPayment> {
  return mpRequest<MpPayment>(
    `${MP_API}/v1/payments`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.token}`,
        "Content-Type": "application/json",
        "X-Idempotency-Key": input.idempotencyKey,
      },
      body: JSON.stringify(input.payload),
    },
    "criar PIX",
  );
}

export async function fetchPayment(token: string, paymentId: string): Promise<MpPayment> {
  return mpRequest<MpPayment>(
    `${MP_API}/v1/payments/${encodeURIComponent(paymentId)}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    },
    "consultar pagamento",
  );
}

export function pixDataFromPayment(payment: MpPayment) {
  const tx = payment?.point_of_interaction?.transaction_data ?? {};
  return {
    qrCode: String(tx.qr_code ?? ""),
    qrCodeBase64: String(tx.qr_code_base64 ?? ""),
    ticketUrl: String(tx.ticket_url ?? ""),
    expiresAt: payment?.date_of_expiration ?? null,
    status: String(payment?.status ?? "").toLowerCase(),
  };
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Valida a assinatura `x-signature` do webhook do Mercado Pago.
 * Manifest: `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` com HMAC-SHA256.
 * Sem segredo configurado, a validação é ignorada (o pagamento ainda é
 * consultado direto na API do Mercado Pago com o access token).
 */
export async function verifyWebhookSignature(
  secret: string,
  headers: { signature?: string | null; requestId?: string | null },
  dataId: string,
): Promise<boolean> {
  if (!secret) return true;
  const raw = String(headers.signature ?? "");
  if (!raw) return false;
  const parts: Record<string, string> = {};
  for (const chunk of raw.split(",")) {
    const i = chunk.indexOf("=");
    if (i > 0) parts[chunk.slice(0, i).trim()] = chunk.slice(i + 1).trim();
  }
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1) return false;
  const manifest = `id:${String(dataId).toLowerCase()};request-id:${String(headers.requestId ?? "")};ts:${ts};`;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = hex(await crypto.subtle.sign("HMAC", key, encoder.encode(manifest)));
  const expected = v1.toLowerCase();
  if (digest.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < digest.length; i += 1) diff |= digest.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
