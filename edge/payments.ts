// Pagamento automático PIX via Mercado Pago (D1).
//
// O checkout cria o pedido e a tela do pedido pede a cobrança PIX. O Mercado
// Pago chama o webhook quando o cliente paga; aqui consultamos o pagamento na
// API, conferimos pedido e valor, e marcamos o pedido como pago.
//
// As regras ficam em server/pix-flow.ts; este arquivo liga o D1 e os efeitos
// colaterais da borda (tickets, créditos Sorte, notificação, e-mail).

import type { Db } from "./db";
import { HttpError } from "./auth";
import { getSettingsWithDb, type User } from "./core";
import { createNotificationWithDb } from "./notifications";
import { bumpSiteVersion } from "./realtime";
import { grantEventTicketsForOrderWithDb, revokeEventTicketsForOrderWithDb } from "./events";
import { grantSorteCreditsForOrderWithDb, revokeSorteCreditsForOrderWithDb } from "./sorte";
import { orderStatusEmail, sendEmail, type EmailBindings } from "./email";
import { createPixCharge, PixError, processMercadoPagoWebhook, type PixHooks } from "../server/pix-flow";

function pixHooks(db: Db, env?: EmailBindings): PixHooks {
  const ensureOrderPaidEffects = async (order: any) => {
    await grantEventTicketsForOrderWithDb(db, {
      id: order.id,
      user_id: order.user_id,
      total_cents: order.total_cents,
    });
    await grantSorteCreditsForOrderWithDb(db, { id: order.id, user_id: order.user_id });
  };
  return {
    getSettings: () => getSettingsWithDb(db),
    onChanged: async () => {
      await bumpSiteVersion(db).catch(() => {});
    },
    ensureOrderPaidEffects,
    onOrderPaid: async (order, origin) => {
      await ensureOrderPaidEffects(order);
      await createNotificationWithDb(db, {
        userId: order.user_id,
        type: "order",
        title: `Pedido ${order.code}: Pago`,
        body: "Pagamento PIX confirmado. Seu pedido entrou na fila de entrega.",
        link: `/pedido/${order.code}`,
        channel: order.channel ?? "instagram",
      }).catch(() => {});
      await bumpSiteVersion(db).catch(() => {});
      if (env && order.customer_email) {
        const link = `${origin}/pedido/${order.code}`;
        const mail = orderStatusEmail(order.customer_name, order.code, "Pago", link);
        await sendEmail(env, { to: order.customer_email, ...mail }).catch(() => {});
      }
    },
    onOrderRefunded: async (order) => {
      await revokeEventTicketsForOrderWithDb(db, order.id);
      await revokeSorteCreditsForOrderWithDb(db, { id: order.id, user_id: order.user_id });
      await bumpSiteVersion(db).catch(() => {});
    },
  };
}

function asHttpError(err: unknown): never {
  if (err instanceof PixError) throw new HttpError(err.status, err.message);
  throw err;
}

export async function pixConfiguredWithDb(db: Db): Promise<boolean> {
  const settings = await getSettingsWithDb(db);
  return settings.pix_enabled === "1" && !!String(settings.mercadopago_access_token ?? "").trim();
}

export async function createPixForOrderWithDb(
  db: Db,
  user: User,
  codeRaw: string,
  notificationUrl: string,
): Promise<{ ok: true; alreadyPaid?: boolean; pix?: any }> {
  return createPixCharge(db, pixHooks(db), user, codeRaw, notificationUrl).catch(asHttpError);
}

export async function handleMercadoPagoWebhookWithDb(
  db: Db,
  env: EmailBindings,
  input: {
    paymentId: string;
    signature: string | null;
    requestId: string | null;
    origin: string;
  },
): Promise<{ ok: true; status?: string; ignored?: boolean }> {
  return processMercadoPagoWebhook(db, pixHooks(db, env), input).catch(asHttpError);
}
