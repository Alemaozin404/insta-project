import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";

const TEST_DB = "./data/test-pix.db";
process.env.DB_PATH = TEST_DB;

type DbMod = typeof import("./db");
type CoreMod = typeof import("./core");
type PixMod = typeof import("./pix-flow");
type EventsMod = typeof import("./events");
type SorteMod = typeof import("./sorte");
type RealtimeMod = typeof import("./realtime");

let db: DbMod;
let core: CoreMod;
let pix: PixMod;
let events: EventsMod;
let sorte: SorteMod;
let realtime: RealtimeMod;

const pixDb = {
  async first<T>(sql: string, ...p: unknown[]) { return db.one<T>(sql, ...(p as any[])); },
  async run(sql: string, ...p: unknown[]) { return db.run(sql, ...(p as any[])); },
};

const USER_ID = "t-pix-user";
const ORDER_ID = "t-pix-order";
const ORDER_CODE = "PIXX01";

let mpPayment: any = {
  id: 12345,
  status: "pending",
  transaction_amount: 5.42,
  external_reference: ORDER_ID,
  payment_method_id: "pix",
  date_of_expiration: new Date(Date.now() + 3600_000).toISOString(),
  point_of_interaction: {
    transaction_data: {
      qr_code: "PIX-QR-CODE",
      qr_code_base64: "BASE64DATA",
      ticket_url: "https://mp/ticket",
    },
  },
};

beforeAll(async () => {
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = `${TEST_DB}${suffix}`;
    if (existsSync(p)) rmSync(p);
  }

  db = await import("./db");
  core = await import("./core");
  pix = await import("./pix-flow");
  events = await import("./events");
  sorte = await import("./sorte");
  realtime = await import("./realtime");
  await db.seed();

  // Configura PIX no painel.
  core.saveSettings({
    pix_enabled: "1",
    mercadopago_access_token: "TEST_TOKEN",
    mercadopago_webhook_secret: "",
    platform_name: "postsallay",
  });

  const t = new Date().toISOString();
  db.run(
    `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, created_at, updated_at)
     VALUES (?, ?, ?, 'x', 'pix.user', 'user', 'active', ?, ?)`,
    USER_ID,
    "Usuário PIX",
    "pix@postsallay.test",
    t,
    t,
  );

  db.run(
    `INSERT INTO orders (id, code, user_id, customer_name, customer_email, instagram, subtotal_cents,
      plan_discount_cents, coupon_discount_cents, discount_cents, subscription_discount_percent, plan_id, plan_name,
      coupon_id, coupon_code, total_cents, insurance_cents, status, notes, whatsapp_message, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 542, 0, 0, 0, 0, NULL, NULL, NULL, NULL, 542, 0, 'awaiting', NULL, 'msg', ?, ?)`,
    ORDER_ID,
    ORDER_CODE,
    USER_ID,
    "Usuário PIX",
    "pix@postsallay.test",
    "pix.user",
    t,
    t,
  );

  // Compra Sorte associada ao pedido (para testar créditos).
  db.run(
    `INSERT INTO sorte_credits (id, user_id, order_id, credits, total_cents, paid_at, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?)`,
    "t-pix-sorte",
    USER_ID,
    ORDER_ID,
    3,
    542,
    t,
  );

  // Stub de fetch para o Mercado Pago.
  (globalThis as any).fetch = async (url: string) => {
    const u = String(url);
    if (u.includes("/v1/payments/")) {
      return new Response(JSON.stringify(mpPayment), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (u.includes("/v1/payments")) {
      return new Response(JSON.stringify(mpPayment), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
});

afterAll(() => {
  try {
    (db as any).db?.close?.();
  } catch {}
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = `${TEST_DB}${suffix}`;
    if (existsSync(p)) rmSync(p);
  }
});

function pixHooks() {
  const ensureOrderPaidEffects = async (order: any) => {
    events.grantEventTicketsForOrder({ id: order.id, user_id: order.user_id, total_cents: order.total_cents });
    sorte.grantSorteCreditsForOrder({ id: order.id, user_id: order.user_id });
  };
  return {
    getSettings: async () => core.getSettings(),
    ensureOrderPaidEffects,
    onOrderPaid: async (order: any) => {
      await ensureOrderPaidEffects(order);
      realtime.bumpSiteVersion();
    },
    onOrderRefunded: async (order: any) => {
      events.revokeEventTicketsForOrder(order.id);
      sorte.revokeSorteCreditsForOrder({ id: order.id, user_id: order.user_id });
    },
    onChanged: async () => {
      realtime.bumpSiteVersion();
    },
  };
}

describe("pix-flow", () => {
  test("createPixCharge exige pix_enabled=1", async () => {
    core.saveSettings({ pix_enabled: "0" });
    const user = db.one<any>("SELECT * FROM profiles WHERE id = ?", USER_ID);
    await expect(
      pix.createPixCharge(pixDb as any, pixHooks() as any, user, ORDER_CODE, "https://x/webhook"),
    ).rejects.toThrow(/desativado/i);
    core.saveSettings({ pix_enabled: "1" });
  });

  test("createPixCharge exige token", async () => {
    core.saveSettings({ mercadopago_access_token: "" });
    const user = db.one<any>("SELECT * FROM profiles WHERE id = ?", USER_ID);
    await expect(
      pix.createPixCharge(pixDb as any, pixHooks() as any, user, ORDER_CODE, "https://x/webhook"),
    ).rejects.toThrow(/configurado/i);
    core.saveSettings({ mercadopago_access_token: "TEST_TOKEN" });
  });

  test("createPixCharge gera PIX e persiste", async () => {
    mpPayment = {
      ...mpPayment,
      id: 999,
      status: "pending",
      point_of_interaction: { transaction_data: { qr_code: "QR", qr_code_base64: "B64", ticket_url: "https://t" } },
    };
    const user = db.one<any>("SELECT * FROM profiles WHERE id = ?", USER_ID);
    const res = await pix.createPixCharge(pixDb as any, pixHooks() as any, user, ORDER_CODE, "https://x/webhook");
    expect(res.ok).toBe(true);
    expect((res as any).pix.qrCode).toBe("QR");
    const row = db.one<any>("SELECT payment_id, payment_status, pix_qr_code FROM orders WHERE id = ?", ORDER_ID);
    expect(String(row.payment_id)).toBe("999");
    expect(row.pix_qr_code).toBe("QR");
  });

  test("webhook ignora quando sem token", async () => {
    core.saveSettings({ mercadopago_access_token: "" });
    const res = await pix.processMercadoPagoWebhook(pixDb as any, pixHooks() as any, {
      paymentId: "123",
      signature: null,
      requestId: null,
      origin: "https://x",
    });
    expect(res.ignored).toBe(true);
    core.saveSettings({ mercadopago_access_token: "TEST_TOKEN" });
  });

  test("webhook marca pago quando aprovado", async () => {
    // reseta pedido
    db.run("UPDATE orders SET status = 'awaiting', paid_at = NULL WHERE id = ?", ORDER_ID);
    db.run("UPDATE sorte_credits SET paid_at = NULL WHERE order_id = ?", ORDER_ID);
    db.run("DELETE FROM event_ticket_grants WHERE order_id = ?", ORDER_ID);

    mpPayment = { ...mpPayment, id: 777, status: "approved", transaction_amount: 5.42, external_reference: ORDER_ID };

    const res = await pix.processMercadoPagoWebhook(pixDb as any, pixHooks() as any, {
      paymentId: "777",
      signature: null,
      requestId: null,
      origin: "https://x",
    });
    expect(res.status).toBe("paid");
    const row = db.one<any>("SELECT status, paid_at, payment_status FROM orders WHERE id = ?", ORDER_ID);
    expect(row.status).toBe("paid");
    expect(row.paid_at).not.toBeNull();
    expect(row.payment_status).toBe("approved");

    const grants = db.q<any>("SELECT * FROM event_ticket_grants WHERE order_id = ?", ORDER_ID);
    expect(grants.length).toBeGreaterThanOrEqual(1);
    const sc = db.one<any>("SELECT paid_at FROM sorte_credits WHERE order_id = ?", ORDER_ID);
    expect(sc.paid_at).not.toBeNull();
    const ledger = db.q<any>("SELECT * FROM sorte_credit_ledger WHERE user_id = ? AND reason = 'compra'", USER_ID);
    expect(ledger.length).toBeGreaterThanOrEqual(1);
  });

  test("webhook é idempotente: segunda chamada não duplica créditos", async () => {
    const before = db.q<any>("SELECT * FROM sorte_credit_ledger WHERE user_id = ? AND reason = 'compra'", USER_ID).length;
    const grantsBefore = db.q<any>("SELECT * FROM event_ticket_grants WHERE order_id = ?", ORDER_ID).length;

    mpPayment = { ...mpPayment, id: 777, status: "approved", transaction_amount: 5.42, external_reference: ORDER_ID };
    const res = await pix.processMercadoPagoWebhook(pixDb as any, pixHooks() as any, {
      paymentId: "777",
      signature: null,
      requestId: null,
      origin: "https://x",
    });
    expect(res.status).toBe("paid");

    const after = db.q<any>("SELECT * FROM sorte_credit_ledger WHERE user_id = ? AND reason = 'compra'", USER_ID).length;
    const grantsAfter = db.q<any>("SELECT * FROM event_ticket_grants WHERE order_id = ?", ORDER_ID).length;
    expect(after).toBe(before);
    expect(grantsAfter).toBe(grantsBefore);
  });

  test("webhook não marca pago se valor divergente", async () => {
    db.run("UPDATE orders SET status = 'awaiting', paid_at = NULL WHERE id = ?", ORDER_ID);
    db.run("UPDATE sorte_credits SET paid_at = NULL WHERE order_id = ?", ORDER_ID);

    mpPayment = { ...mpPayment, id: 888, status: "approved", transaction_amount: 9.99, external_reference: ORDER_ID };
    const res = await pix.processMercadoPagoWebhook(pixDb as any, pixHooks() as any, {
      paymentId: "888",
      signature: null,
      requestId: null,
      origin: "https://x",
    });
    expect(res.status).toBe("approved");
    const row = db.one<any>("SELECT status FROM orders WHERE id = ?", ORDER_ID);
    expect(row.status).toBe("awaiting");
  });

  test("webhook estorno revoga tickets e créditos", async () => {
    // deixa pago
    db.run("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?", new Date().toISOString(), ORDER_ID);
    db.run("UPDATE sorte_credits SET paid_at = ? WHERE order_id = ?", new Date().toISOString(), ORDER_ID);
    // garante grant
    events.grantEventTicketsForOrder({ id: ORDER_ID, user_id: USER_ID, total_cents: 542 });

    const beforeLedger = db.q<any>("SELECT * FROM sorte_credit_ledger WHERE user_id = ? AND reason = 'compra'", USER_ID).length;

    mpPayment = { ...mpPayment, id: 777, status: "refunded", transaction_amount: 5.42, external_reference: ORDER_ID };
    const res = await pix.processMercadoPagoWebhook(pixDb as any, pixHooks() as any, {
      paymentId: "777",
      signature: null,
      requestId: null,
      origin: "https://x",
    });
    expect(res.status).toBe("refunded");

    const row = db.one<any>("SELECT status FROM orders WHERE id = ?", ORDER_ID);
    expect(row.status).toBe("refunded");
    const grants = db.q<any>("SELECT * FROM event_ticket_grants WHERE order_id = ?", ORDER_ID);
    expect(grants.length).toBe(0);
    const sc = db.one<any>("SELECT paid_at FROM sorte_credits WHERE order_id = ?", ORDER_ID);
    expect(sc.paid_at).toBeNull();
    const estorno = db.q<any>("SELECT * FROM sorte_credit_ledger WHERE user_id = ? AND reason = 'estorno'", USER_ID);
    expect(estorno.length).toBeGreaterThanOrEqual(1);
  });

  test("webhook reabre pedido encerrado quando pagamento aprovado", async () => {
    db.run("UPDATE orders SET status = 'cancelled', paid_at = NULL WHERE id = ?", ORDER_ID);
    db.run("DELETE FROM event_ticket_grants WHERE order_id = ?", ORDER_ID);

    mpPayment = { ...mpPayment, id: 555, status: "approved", transaction_amount: 5.42, external_reference: ORDER_ID };
    const res = await pix.processMercadoPagoWebhook(pixDb as any, pixHooks() as any, {
      paymentId: "555",
      signature: null,
      requestId: null,
      origin: "https://x",
    });
    expect(res.status).toBe("paid");
    const row = db.one<any>("SELECT status FROM orders WHERE id = ?", ORDER_ID);
    expect(row.status).toBe("paid");
  });
});
