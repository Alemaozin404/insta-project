// Regras do PIX automático (Mercado Pago), compartilhadas pelo worker da borda
// e pelo servidor local. Cada backend injeta o banco e os efeitos colaterais.

import {
  buildPixPayload,
  createPixPayment,
  fetchPayment,
  pixDataFromPayment,
  verifyWebhookSignature,
  type MpPayment,
} from "./mercadopago";

export class PixError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "PixError";
    this.status = status;
  }
}

export type PixDb = {
  first<T = any>(sql: string, ...p: unknown[]): Promise<T | null>;
  run(sql: string, ...p: unknown[]): Promise<unknown>;
};

export type PixSettings = {
  pix_enabled?: string | null;
  mercadopago_access_token?: string | null;
  mercadopago_webhook_secret?: string | null;
  platform_name?: string | null;
};

export type PixHooks = {
  getSettings(): Promise<PixSettings>;
  /** Efeitos de pedido pago (primeira transição): tickets, créditos, notificação, e-mail, versão. */
  onOrderPaid(order: any, origin: string): Promise<void>;
  /** Efeitos idempotentes do pedido pago (tickets, créditos), para repetir em caso de falha. */
  ensureOrderPaidEffects(order: any): Promise<void>;
  /** Revoga tickets e créditos Sorte quando o pagamento é estornado/cancelado. */
  onOrderRefunded(order: any): Promise<void>;
  /** Avisa o site que o pedido mudou (webhook ou nova cobrança). */
  onChanged(): Promise<void>;
};

const PAID_STATUSES = ["paid", "processing", "completed"];
const CLOSED_STATUSES = ["cancelled", "refunded"];
const PENDING_ORDER_STATUSES = ["awaiting", "awaiting_payment", "reviewing"];

export type PixCharge = {
  qrCode: string;
  qrCodeBase64: string;
  ticketUrl: string;
  expiresAt: string | null;
  status: string;
};

export async function createPixCharge(
  db: PixDb,
  hooks: PixHooks,
  user: { id: string; role: string },
  codeRaw: string,
  notificationUrl: string,
): Promise<{ ok: true; alreadyPaid?: boolean; pix?: PixCharge }> {
  const code = String(codeRaw ?? "").toUpperCase().slice(0, 20);
  const order = await db.first("SELECT * FROM orders WHERE code = ?", code);
  if (!order) throw new PixError(404, "Pedido não encontrado.");
  if (order.user_id !== user.id && user.role === "user") throw new PixError(403, "Acesso negado.");
  if (CLOSED_STATUSES.includes(order.status)) {
    throw new PixError(400, "Este pedido está encerrado e não pode ser pago.");
  }
  if (PAID_STATUSES.includes(order.status)) {
    return { ok: true, alreadyPaid: true };
  }
  if (Number(order.total_cents) <= 0) throw new PixError(400, "Este pedido não tem valor a pagar.");

  const settings = await hooks.getSettings();
  if (settings.pix_enabled !== "1") throw new PixError(400, "O pagamento PIX está desativado no painel.");
  const token = String(settings.mercadopago_access_token ?? "").trim();
  if (!token) throw new PixError(400, "O pagamento PIX ainda não está configurado no painel.");

  // Reaproveita o PIX pendente enquanto estiver válido.
  if (order.payment_id && order.payment_status === "pending" && order.pix_qr_code) {
    const expMs = order.pix_expires_at
      ? Date.parse(order.pix_expires_at)
      : Date.parse(order.updated_at) + 24 * 3_600_000;
    if (!Number.isFinite(expMs) || expMs > Date.now()) {
      return {
        ok: true,
        pix: {
          qrCode: String(order.pix_qr_code ?? ""),
          qrCodeBase64: String(order.pix_qr_code_base64 ?? ""),
          ticketUrl: String(order.pix_ticket_url ?? ""),
          expiresAt: order.pix_expires_at ?? null,
          status: "pending",
        },
      };
    }
  }

  let payment: MpPayment;
  try {
    payment = await createPixPayment({
      token,
      idempotencyKey: order.payment_id ? `pix-${order.id}-${Date.now()}` : `pix-${order.id}`,
      payload: buildPixPayload({
        amountCents: Number(order.total_cents),
        orderId: order.id,
        orderCode: order.code,
        platformName: settings.platform_name ?? "postsallay",
        payerEmail: order.customer_email,
        payerName: order.customer_name,
        notificationUrl,
      }),
    });
  } catch (err: any) {
    console.error("[payments] falha ao criar PIX", err?.message ?? err, err?.detail ?? "");
    throw new PixError(502, "Não foi possível gerar o PIX agora. Tente novamente em instantes.");
  }

  const pix = pixDataFromPayment(payment);
  if (!pix.qrCode && !pix.qrCodeBase64) {
    console.error("[payments] Mercado Pago sem QR Code na resposta", payment?.id);
    throw new PixError(502, "O Mercado Pago não devolveu o QR Code PIX. Tente novamente.");
  }

  const t = new Date().toISOString();
  const moveToAwaiting = PENDING_ORDER_STATUSES.includes(order.status) && order.status !== "awaiting_payment";
  await db.run(
    `UPDATE orders
        SET payment_provider = 'mercadopago', payment_id = ?, payment_method = 'pix', payment_status = ?,
            pix_qr_code = ?, pix_qr_code_base64 = ?, pix_ticket_url = ?, pix_expires_at = ?,
            status = ?, updated_at = ?
      WHERE id = ?`,
    String(payment.id),
    pix.status || "pending",
    pix.qrCode,
    pix.qrCodeBase64,
    pix.ticketUrl,
    pix.expiresAt,
    moveToAwaiting ? "awaiting_payment" : order.status,
    t,
    order.id,
  );
  await hooks.onChanged();

  return {
    ok: true,
    pix: {
      qrCode: pix.qrCode,
      qrCodeBase64: pix.qrCodeBase64,
      ticketUrl: pix.ticketUrl,
      expiresAt: pix.expiresAt,
      status: pix.status || "pending",
    },
  };
}

export async function processMercadoPagoWebhook(
  db: PixDb,
  hooks: PixHooks,
  input: {
    paymentId: string;
    signature: string | null;
    requestId: string | null;
    origin: string;
  },
): Promise<{ ok: true; status?: string; ignored?: boolean }> {
  const paymentId = String(input.paymentId ?? "").trim().slice(0, 120);
  if (!paymentId) return { ok: true, ignored: true };

  const settings = await hooks.getSettings();
  const token = String(settings.mercadopago_access_token ?? "").trim();
  if (!token) return { ok: true, ignored: true };

  const secret = String(settings.mercadopago_webhook_secret ?? "").trim();
  if (secret) {
    const valid = await verifyWebhookSignature(
      secret,
      { signature: input.signature, requestId: input.requestId },
      paymentId,
    );
    if (!valid) throw new PixError(401, "Assinatura do webhook inválida.");
  }

  let payment: MpPayment;
  try {
    payment = await fetchPayment(token, paymentId);
  } catch (err: any) {
    console.error("[payments] falha ao consultar pagamento", paymentId, err?.message ?? err);
    throw new PixError(502, "Não foi possível consultar o pagamento.");
  }

  const orderId = String(payment.external_reference ?? "").trim();
  if (!orderId) return { ok: true, ignored: true };
  const order = await db.first("SELECT * FROM orders WHERE id = ?", orderId);
  if (!order) return { ok: true, ignored: true };

  const t = new Date().toISOString();
  const mpStatus = String(payment.status ?? "").toLowerCase() || "pending";
  const expectedCents = Number(order.total_cents);
  const paidCents = Math.round(Number(payment.transaction_amount ?? 0) * 100);

  await db.run(
    `UPDATE orders
        SET payment_provider = 'mercadopago', payment_id = ?, payment_method = ?, payment_status = ?, updated_at = ?
      WHERE id = ?`,
    String(payment.id ?? paymentId),
    String(payment.payment_method_id ?? order.payment_method ?? "pix"),
    mpStatus,
    t,
    order.id,
  );

  if (mpStatus === "approved") {
    if (paidCents !== expectedCents || expectedCents <= 0) {
      console.warn("[payments] valor divergente no pedido", order.code, "esperado", expectedCents, "pago", paidCents);
      return { ok: true, status: mpStatus };
    }
    const wasPaid = PAID_STATUSES.includes(order.status);
    const wasClosed = CLOSED_STATUSES.includes(order.status);
    if (wasPaid) {
      // Já pago: garante que os efeitos (tickets/créditos) foram aplicados,
      // permitindo repetir após uma falha anterior.
      await db.run("UPDATE orders SET paid_at = COALESCE(paid_at, ?) WHERE id = ?", t, order.id);
      await hooks.ensureOrderPaidEffects(order);
      await hooks.onChanged().catch(() => {});
    } else {
      if (wasClosed) {
        console.warn("[payments] pagamento aprovado reabre pedido encerrado", order.code, order.status);
      }
      await db.run("UPDATE orders SET status = 'paid', paid_at = COALESCE(paid_at, ?), updated_at = ? WHERE id = ?", t, t, order.id);
      await hooks.onOrderPaid(order, input.origin);
    }
    return { ok: true, status: "paid" };
  }

  if (["refunded", "charged_back"].includes(mpStatus) && PAID_STATUSES.includes(order.status)) {
    // Revoga efeitos antes de marcar como estornado, para permitir repetição em caso de falha.
    await hooks.onOrderRefunded(order);
    await db.run("UPDATE orders SET status = 'refunded', updated_at = ? WHERE id = ?", t, order.id);
    await hooks.onChanged();
  }

  return { ok: true, status: mpStatus };
}
