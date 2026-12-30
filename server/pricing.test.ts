import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { Hono } from "hono";

/**
 * Regression tests for money handling: everything is integer cents and totals are
 * recomputed on the server. These guard the "R$ 5.424,00" class of bug (cents
 * rendered as reais, rounding drift, coupon stacking, upgrade splits).
 *
 * Also guards the password reset policy: a public host never receives the token,
 * and an admin-generated link can only be redeemed once.
 */

const TEST_DB = "./data/test-pricing.db";
process.env.DB_PATH = TEST_DB;

type Core = typeof import("./core");
type Db = typeof import("./db");

let core: Core;
let db: Db;

let user: any;
let essentialSub: any;
let premiumSub: any;

const ID = {
  cat: "t-cat",
  catOther: "t-cat-other",
  prod: "t-prod",
  a: "t-pkg-a",
  b: "t-pkg-b",
  c: "t-pkg-c",
  d: "t-pkg-d",
  m: "t-pkg-m",
};

const HOUR = 60 * 60_000;

function insertPackage(row: {
  id: string;
  quantity: number;
  original: number;
  promo?: number | null;
  cost?: number | null;
  extra?: number;
  essential?: number | null;
  premium?: number | null;
}) {
  const t = new Date().toISOString();
  db.run(
    `INSERT INTO catalog_packages (id, product_id, quantity, original_price_cents, promo_price_cents, cost_cents,
      extra_fee_cents, essential_discount, premium_discount, active, popularity, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?)`,
    row.id,
    ID.prod,
    row.quantity,
    row.original,
    row.promo ?? null,
    row.cost ?? null,
    row.extra ?? 0,
    row.essential ?? null,
    row.premium ?? null,
    t,
    t,
  );
}

function insertCoupon(row: {
  code: string;
  type?: "percent" | "fixed";
  value: number;
  minPurchase?: number;
  categoryId?: string | null;
  maxUsesPerUser?: number;
  startsAt?: string | null;
  endsAt?: string | null;
  status?: string;
  firstPurchaseOnly?: number;
}) {
  db.run(
    `INSERT INTO coupons (id, code, type, value, starts_at, ends_at, max_uses, max_uses_per_user,
      min_purchase_cents, category_id, eligible, first_purchase_only, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'all', ?, ?, ?)`,
    `coupon-${row.code}`,
    row.code,
    row.type ?? "percent",
    row.value,
    row.startsAt ?? null,
    row.endsAt ?? null,
    row.maxUsesPerUser ?? 1,
    row.minPurchase ?? 0,
    row.categoryId ?? null,
    row.firstPurchaseOnly ?? 0,
    row.status ?? "active",
    new Date().toISOString(),
  );
}

const order = (items: { packageId: string; quantity: number }[], coupon?: string, userRow = user, sub = null as any) =>
  core.computeOrder(userRow, sub, items, coupon);

beforeAll(async () => {
  for (const suffix of ["", "-wal", "-shm"]) {
    const path = `${TEST_DB}${suffix}`;
    if (existsSync(path)) rmSync(path);
  }

  db = await import("./db");
  core = await import("./core");
  await db.seed();

  const t = new Date().toISOString();
  db.run(
    "INSERT INTO catalog_categories (id, slug, name, icon, active, sort_order, created_at) VALUES (?, ?, ?, 'users', 1, 0, ?)",
    ID.cat,
    "teste",
    "Teste",
    t,
  );
  db.run(
    "INSERT INTO catalog_categories (id, slug, name, icon, active, sort_order, created_at) VALUES (?, ?, ?, 'heart', 1, 1, ?)",
    ID.catOther,
    "teste-outro",
    "Outro",
    t,
  );
  db.run(
    "INSERT INTO catalog_products (id, category_id, name, slug, active, featured, sort_order, created_at) VALUES (?, ?, ?, ?, 1, 0, 0, ?)",
    ID.prod,
    ID.cat,
    "Serviço de teste",
    "servico-teste",
    t,
  );

  insertPackage({ id: ID.a, quantity: 100, original: 542 }); // R$ 5,42
  insertPackage({ id: ID.b, quantity: 200, original: 1000, promo: 800 }); // promo R$ 8,00
  insertPackage({ id: ID.c, quantity: 300, original: 1000, essential: 10 });
  insertPackage({ id: ID.d, quantity: 400, original: 500, promo: 600 }); // promo inválida
  insertPackage({ id: ID.m, quantity: 500, original: 542, cost: 300, extra: 10 });

  const planRows = db.q<any>("SELECT * FROM subscription_plans");
  const essential = planRows.find((p) => p.slug === "essencial")!;
  const premium = planRows.find((p) => p.slug === "premium")!;

  const makeUser = (id: string, email: string) => {
    db.run(
      `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, created_at, updated_at)
       VALUES (?, ?, ?, 'x', 'teste.user', 'user', 'active', ?, ?)`,
      id,
      `Usuário ${id}`,
      email,
      t,
      t,
    );
    return db.one<any>("SELECT * FROM profiles WHERE id = ?", id);
  };

  const addSub = (id: string, userId: string, plan: any) => {
    const end = new Date(Date.now() + 20 * 86400_000).toISOString();
    db.run(
      `INSERT INTO subscriptions (id, user_id, plan_id, status, change_type, price_cents, discount_percent,
        current_period_start, current_period_end, next_renewal_at, created_at)
       VALUES (?, ?, ?, 'active', 'new', ?, ?, ?, ?, ?, ?)`,
      id,
      userId,
      plan.id,
      plan.price_cents,
      plan.discount_percent,
      t,
      end,
      end,
      t,
    );
  };

  user = makeUser("t-user-1", "teste1@postsallay.test");
  const user2 = makeUser("t-user-2", "teste2@postsallay.test");
  makeUser("t-user-3", "teste3@postsallay.test");

  // one active subscription per user (partial unique index)
  addSub("t-sub-2", user2.id, essential);
  addSub("t-sub-3", "t-user-3", premium);
  essentialSub = core.activeSubscription(user2.id);
  premiumSub = core.activeSubscription("t-user-3");
});

afterAll(() => {
  try {
    db.db.close();
  } catch {}
  for (const suffix of ["", "-wal", "-shm"]) {
    const path = `${TEST_DB}${suffix}`;
    if (existsSync(path)) rmSync(path);
  }
});

/* -------------------------------------------------------------------------- */

describe("preço do pacote em centavos", () => {
  test("usa o preço normal quando não há promoção", () => {
    const pkg = core.catalogItem(ID.a)!;
    expect(core.pricePackage(pkg, null)).toEqual({
      base: 542,
      discountPercent: 0,
      discountCents: 0,
      final: 542,
    });
  });

  test("usa o preço promocional quando é menor que o normal", () => {
    const pkg = core.catalogItem(ID.b)!;
    expect(core.pricePackage(pkg, null).base).toBe(800);
  });

  test("ignora promoção maior que o preço normal", () => {
    const pkg = core.catalogItem(ID.d)!;
    expect(core.pricePackage(pkg, null).base).toBe(500);
  });

  test("aplica 5% do Essencial sobre o preço base", () => {
    const pkg = core.catalogItem(ID.a)!;
    expect(core.pricePackage(pkg, essentialSub)).toEqual({
      base: 542,
      discountPercent: 5,
      discountCents: 27,
      final: 515,
    });
  });

  test("aplica 10% do Premium", () => {
    const pkg = core.catalogItem(ID.a)!;
    const priced = core.pricePackage(pkg, premiumSub);
    expect(priced.discountPercent).toBe(10);
    expect(priced.discountCents).toBe(54);
    expect(priced.final).toBe(488);
  });

  test("desconto específico do pacote vence o percentual do plano", () => {
    const pkg = core.catalogItem(ID.c)!;
    expect(core.pricePackage(pkg, essentialSub)).toEqual({
      base: 1000,
      discountPercent: 10,
      discountCents: 100,
      final: 900,
    });
  });

  test("nunca produz valor negativo", () => {
    const pkg = core.catalogItem(ID.a)!;
    const priced = core.pricePackage({ ...pkg, essential_discount: 90 }, essentialSub);
    expect(priced.final).toBe(54);
    expect(priced.final).toBeGreaterThanOrEqual(0);
  });
});

describe("cupons", () => {
  test("percentual de 15% arredonda em centavos", () => {
    insertCoupon({ code: "P15", value: 15 });
    const result = order([{ packageId: ID.a, quantity: 1 }], "P15");
    expect(result.subtotal).toBe(542);
    expect(result.couponDiscountCents).toBe(81); // 81,3 -> 81
    expect(result.total).toBe(461);
  });

  test("valor fixo é aplicado e limitado ao subtotal", () => {
    insertCoupon({ code: "F100", type: "fixed", value: 100 });
    expect(order([{ packageId: ID.a, quantity: 1 }], "F100").total).toBe(442);

    insertCoupon({ code: "F999", type: "fixed", value: 99_900 });
    const capped = order([{ packageId: ID.a, quantity: 1 }], "F999");
    expect(capped.couponDiscountCents).toBe(542);
    expect(capped.total).toBe(0);
  });

  test("respeita o valor mínimo de compra", () => {
    insertCoupon({ code: "MIN", value: 10, minPurchase: 1000 });
    expect(() => order([{ packageId: ID.a, quantity: 1 }], "MIN")).toThrow(/a partir de/i);
  });

  test("bloqueia reutilização pelo mesmo usuário", () => {
    insertCoupon({ code: "ONCE", value: 10, maxUsesPerUser: 1 });
    db.run(
      "INSERT INTO coupon_redemptions (id, coupon_id, user_id, discount_cents, created_at) VALUES (?, ?, ?, ?, ?)",
      "red-1",
      "coupon-ONCE",
      user.id,
      54,
      new Date().toISOString(),
    );
    expect(() => order([{ packageId: ID.a, quantity: 1 }], "ONCE")).toThrow(/já utilizou/i);
  });

  test("recusa cupom expirado ou inativo", () => {
    insertCoupon({ code: "OLD", value: 10, endsAt: new Date(Date.now() - HOUR).toISOString() });
    expect(() => order([{ packageId: ID.a, quantity: 1 }], "OLD")).toThrow(/expirou/i);

    insertCoupon({ code: "OFF", value: 10, status: "inactive" });
    expect(() => order([{ packageId: ID.a, quantity: 1 }], "OFF")).toThrow(/inválido ou inativo/i);
  });

  test("recusa cupom de categoria diferente", () => {
    insertCoupon({ code: "CAT", value: 10, categoryId: ID.catOther });
    expect(() => order([{ packageId: ID.a, quantity: 1 }], "CAT")).toThrow(/não se aplica/i);
  });

  test("cupom de 100% zera o total", () => {
    insertCoupon({ code: "TUDO", value: 100 });
    const result = order([{ packageId: ID.a, quantity: 1 }], "TUDO");
    expect(result.total).toBe(0);
    expect(result.couponDiscountCents).toBe(542);
  });

  test("cupom de primeira compra só vale antes do primeiro pedido", () => {
    const t = new Date().toISOString();
    db.run(
      `INSERT INTO profiles (id, name, email, password_hash, role, status, created_at, updated_at)
       VALUES (?, ?, ?, 'x', 'user', 'active', ?, ?)`,
      "user-first",
      "Primeira Compra",
      "first@postsallay.app",
      t,
      t,
    );
    insertCoupon({ code: "FIRST", value: 10, firstPurchaseOnly: 1 });
    const items = [{ packageId: ID.a, quantity: 1 }];
    const fresh = { ...user, id: "user-first" };

    expect(order(items, "FIRST", fresh).coupon?.code).toBe("FIRST");

    db.run(
      `INSERT INTO orders (id, code, user_id, customer_name, customer_email, instagram, subtotal_cents, total_cents,
        whatsapp_message, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 542, 542, 'x', ?, ?)`,
      "order-first",
      "FLXF1",
      "user-first",
      "Primeira Compra",
      "first@postsallay.app",
      "@first",
      t,
      t,
    );

    expect(() => order(items, "FIRST", fresh)).toThrow(/primeira compra/i);
  });
});

describe("acúmulo de desconto plano + cupom", () => {
  const setStacking = (value: number) =>
    db.run("UPDATE pricing_rules SET allow_stacking = ? WHERE id = 'default'", value);

  test("sem acúmulo, aplica o desconto mais vantajoso (cupom)", () => {
    setStacking(0);
    insertCoupon({ code: "ST15", value: 15 });
    const result = order([{ packageId: ID.a, quantity: 1 }], "ST15", user, essentialSub);
    expect(result.coupon?.code).toBe("ST15");
    expect(result.planDiscountCents).toBe(0);
    expect(result.couponDiscountCents).toBe(81);
    expect(result.total).toBe(461);
  });

  test("sem acúmulo, ignora o cupom quando o plano é melhor", () => {
    setStacking(0);
    insertCoupon({ code: "ST5", value: 5 });
    const result = order([{ packageId: ID.a, quantity: 1 }], "ST5", user, essentialSub);
    expect(result.coupon).toBeNull();
    expect(result.rejectedCoupon?.code).toBe("ST5");
    expect(result.planDiscountCents).toBe(27);
    expect(result.couponDiscountCents).toBe(0);
    expect(result.total).toBe(515);
  });

  test("com acúmulo permitido, aplica plano e cupom sobre o valor com desconto", () => {
    setStacking(1);
    insertCoupon({ code: "ST20", value: 15 });
    const result = order([{ packageId: ID.a, quantity: 1 }], "ST20", user, essentialSub);
    expect(result.planDiscountCents).toBe(27);
    expect(result.couponDiscountCents).toBe(77); // 15% de 515
    expect(result.total).toBe(438);
    expect(result.planDiscountCents + result.couponDiscountCents + result.total).toBe(542);
    setStacking(0);
  });
});

describe("total do pedido e rateio por linha", () => {
  test("soma das linhas é igual ao total e nada fica negativo", () => {
    insertCoupon({ code: "R10", value: 10 });
    const result = order(
      [
        { packageId: ID.a, quantity: 2 },
        { packageId: ID.b, quantity: 1 },
      ],
      "R10",
    );

    expect(result.subtotal).toBe(1084 + 800);
    expect(result.discountCents).toBe(188); // 10% de 1884
    expect(result.total).toBe(1696);

    const lineSum = result.lines.reduce((acc, line) => acc + line.lineFinal, 0);
    expect(lineSum).toBe(result.total);
    for (const line of result.lines) {
      expect(line.lineFinal).toBeGreaterThanOrEqual(0);
      expect(line.lineFinal).toBeLessThanOrEqual(line.lineBase);
    }
  });

  test("quantidade multiplica o preço unitário em centavos", () => {
    const result = order([{ packageId: ID.a, quantity: 3 }]);
    expect(result.subtotal).toBe(1626);
    expect(result.total).toBe(1626);
    expect(result.lines[0].lineFinal).toBe(1626);
  });

  test("pedido vazio ou pacote inexistente é recusado", () => {
    expect(() => order([])).toThrow(/ao menos um pacote/i);
    expect(() => order([{ packageId: "nao-existe", quantity: 1 }])).toThrow(/não está disponível/i);
  });
});

describe("upgrade e downgrade", () => {
  test("Essencial -> Premium: 25% de desconto, metade na entrada e o resto depois", () => {
    const terms = core.computeUpgrade(2490, 4990, { upgrade_discount: 25, upgrade_upfront_split: 50 });
    expect(terms).toEqual({
      direction: "upgrade",
      diff: 2500,
      discountPercent: 25,
      upgradePrice: 1875,
      upfront: 938,
      balance: 937,
      payable: 1875,
    });
    expect(terms.upfront + terms.balance).toBe(terms.upgradePrice);
  });

  test("entrada com percentual quebrado não perde centavo", () => {
    const terms = core.computeUpgrade(1000, 2000, { upgrade_discount: 25, upgrade_upfront_split: 33 });
    expect(terms.upgradePrice).toBe(750);
    expect(terms.upfront).toBe(248); // 247,5 -> 248
    expect(terms.balance).toBe(502);
    expect(terms.upfront + terms.balance).toBe(750);
  });

  test("downgrade não cobra nada na hora", () => {
    const terms = core.computeUpgrade(4990, 2490, { upgrade_discount: 25, upgrade_upfront_split: 50 });
    expect(terms.direction).toBe("downgrade");
    expect(terms.diff).toBe(0);
    expect(terms.upgradePrice).toBe(0);
    expect(terms.payable).toBe(0);
  });

  test("mesmo plano não gera cobrança", () => {
    const terms = core.computeUpgrade(2490, 2490, { upgrade_discount: 25, upgrade_upfront_split: 50 });
    expect(terms.direction).toBe("downgrade");
    expect(terms.payable).toBe(0);
  });
});

describe("conversão e margem", () => {
  test("converte texto em centavos sem perder precisão", () => {
    expect(core.parseMoneyToCents("54,21")).toBe(5421);
    expect(core.parseMoneyToCents("1.234,56")).toBe(123456);
    expect(core.parseMoneyToCents("5.42")).toBe(542);
    expect(core.parseMoneyToCents("R$ 27,12")).toBe(2712);
    expect(core.parseMoneyToCents("")).toBeNull();
    expect(core.parseMoneyToCents(542)).toBe(542);
  });

  test("formata centavos como reais (5424 -> R$ 54,24)", () => {
    const formatted = core.toBRL(5424).replace(/\u00a0/g, " ");
    expect(formatted).toBe("R$ 54,24");
  });

  test("calcula margem com custo, taxas e despesas", () => {
    const pkg = core.catalogItem(ID.m)!;
    const margin = core.marginPercent(pkg, 542, 0)!;
    expect(margin).toBeCloseTo(42.8, 1); // (542 - 310) / 542
  });

  test("margem fica negativa quando o preço não cobre o custo", () => {
    const pkg = core.catalogItem(ID.m)!;
    expect(core.marginPercent(pkg, 200, 0)!).toBeLessThan(0);
  });

  test("sem custo informado a margem não é calculada", () => {
    const pkg = core.catalogItem(ID.a)!;
    expect(core.marginPercent(pkg, 542, 0)).toBeNull();
  });
});

describe("política do link de redefinição", () => {
  const ADMIN_SESSION = "test-reset-admin-session";
  const ADMIN = "t-admin";
  const RESET_USER = "t-reset-user";
  const EMAIL = "reset.user@postsallay.test";

  let app: Hono;

  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  const enableLocalLink = () =>
    db.run("UPDATE platform_settings SET value = '1' WHERE key = 'show_reset_link'");

  beforeAll(async () => {
    const { api } = await import("./routes-public");
    const { admin } = await import("./routes-admin");
    app = new Hono();
    app.onError((err, c) => {
      if (err instanceof core.HttpError) return c.json({ error: err.message }, err.status as any);
      throw err;
    });
    app.route("/api/admin", admin);
    app.route("/api", api);

    const t = new Date().toISOString();
    const expires = new Date(Date.now() + 86_400_000).toISOString();
    const addProfile = (id: string, email: string, role: string, instagram: string) =>
      db.run(
        `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, created_at, updated_at)
         VALUES (?, ?, ?, 'x', ?, ?, 'active', ?, ?)`,
        id,
        `Usuário ${id}`,
        email,
        instagram,
        role,
        t,
        t,
      );
    addProfile(RESET_USER, EMAIL, "user", "reset.user");
    addProfile(ADMIN, "reset.admin@postsallay.test", "superadmin", "reset.admin");
    addProfile("t-collab-user", "parceiro@postsallay.test", "user", "parceiro");
    db.run(
      "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
      ADMIN_SESSION,
      ADMIN,
      t,
      expires,
    );
  });

  test("host público não recebe token nem com o recurso local ligado", async () => {
    enableLocalLink();

    const res = await post("https://painel.postsallay.app/api/auth/forgot", { email: EMAIL });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.resetUrl).toBeNull();
    expect(body.localLinkEnabled).toBe(false);
    expect(JSON.stringify(body)).not.toContain("redefinir-senha");
  });

  test("a mesma requisição em loopback recebe o link (controle)", async () => {
    enableLocalLink();

    const res = await post("http://127.0.0.1/api/auth/forgot", { email: EMAIL });
    const body = await res.json();

    expect(body.localLinkEnabled).toBe(true);
    expect(body.resetUrl).toMatch(/^\/redefinir-senha\?token=[0-9a-f]{48}$/);
  });

  test("gerar link pela administração exige sessão de admin", async () => {
    const res = await app.request(`http://127.0.0.1/api/admin/users/${RESET_USER}/password-reset`, {
      method: "POST",
    });
    expect(res.status).toBe(401);
  });

  test("o link gerado pelo admin só pode ser usado uma vez", async () => {
    const res = await app.request(`http://127.0.0.1/api/admin/users/${RESET_USER}/password-reset`, {
      method: "POST",
      headers: { cookie: `postsallay_session=${ADMIN_SESSION}` },
    });
    expect(res.status).toBe(200);

    const { resetUrl, expiresAt } = await res.json();
    const token = new URL(resetUrl, "http://127.0.0.1").searchParams.get("token")!;
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    const lifetime = new Date(expiresAt).getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(58 * 60_000);
    expect(lifetime).toBeLessThanOrEqual(60 * 60_000);

    const first = await post("http://127.0.0.1/api/auth/reset", {
      token,
      password: "NovaSenha2026",
    });
    expect(first.status).toBe(200);

    const second = await post("http://127.0.0.1/api/auth/reset", {
      token,
      password: "OutraSenha2026",
    });
    expect(second.status).toBe(400);
    expect((await second.json()).error).toMatch(/inválido ou expirado/i);

    const login = await post("http://127.0.0.1/api/auth/login", {
      email: EMAIL,
      password: "NovaSenha2026",
    });
    expect(login.status).toBe(200);
  });

  test("excluir pedido exige admin e remove pedido e itens", async () => {
    const t = new Date().toISOString();
    db.run(
      `INSERT INTO orders (id, code, user_id, customer_name, customer_email, instagram, subtotal_cents, total_cents,
        status, whatsapp_message, created_at, updated_at)
       VALUES ('t-order-del', 'DEL001', ?, 'Usuário Teste', ?, 'reset.user', 1000, 1000, 'awaiting', 'msg', ?, ?)`,
      RESET_USER,
      EMAIL,
      t,
      t,
    );
    db.run(
      `INSERT INTO order_items (id, order_id, category_name, product_name, quantity,
        unit_original_cents, unit_final_cents, line_total_cents)
       VALUES ('t-item-del', 't-order-del', 'Cat', 'Prod', 1, 1000, 1000, 1000)`,
    );

    const anonymous = await app.request("http://127.0.0.1/api/admin/orders/DEL001", { method: "DELETE" });
    expect(anonymous.status).toBe(401);
    expect(db.one("SELECT id FROM orders WHERE code = 'DEL001'")).not.toBeNull();

    const res = await app.request("http://127.0.0.1/api/admin/orders/DEL001", {
      method: "DELETE",
      headers: { cookie: `postsallay_session=${ADMIN_SESSION}` },
    });
    expect(res.status).toBe(200);
    expect(db.one("SELECT id FROM orders WHERE code = 'DEL001'")).toBeNull();
    expect(db.one("SELECT id FROM order_items WHERE order_id = 't-order-del'")).toBeNull();

    const missing = await app.request("http://127.0.0.1/api/admin/orders/DEL001", {
      method: "DELETE",
      headers: { cookie: `postsallay_session=${ADMIN_SESSION}` },
    });
    expect(missing.status).toBe(404);
  });

  test("colaborador cria cupom compartilhado e comissão entra no total confirmado", async () => {
    const created = await post(
      "http://127.0.0.1/api/admin/collaborators",
      { name: "Parceiro Teste", code: "PARCEIRO5", discountPercent: 5, commissionPercent: 5, email: "parceiro@postsallay.test" },
      { cookie: `postsallay_session=${ADMIN_SESSION}` },
    );
    expect(created.status).toBe(201);
    const { id, couponId } = await created.json();

    const coupon = db.one<any>("SELECT * FROM coupons WHERE id = ?", couponId);
    expect(coupon.code).toBe("PARCEIRO5");
    expect(coupon.value).toBe(5);
    expect(coupon.distribution).toBeNull();
    expect(coupon.first_purchase_only).toBe(0);
    expect(coupon.max_uses).toBeNull();
    expect(coupon.max_uses_per_user).toBeGreaterThan(1);

    const duplicate = await post(
      "http://127.0.0.1/api/admin/collaborators",
      { name: "Outro", code: "PARCEIRO5", discountPercent: 5, commissionPercent: 5, email: "parceiro@postsallay.test" },
      { cookie: `postsallay_session=${ADMIN_SESSION}` },
    );
    expect(duplicate.status).toBe(409);

    const t = new Date().toISOString();
    db.run(
      `INSERT INTO orders (id, code, user_id, customer_name, customer_email, instagram, subtotal_cents, total_cents,
        status, whatsapp_message, created_at, updated_at)
       VALUES ('t-order-col', 'COL001', ?, 'Usuário Teste', ?, 'reset.user', 1000, 1000, 'paid', 'msg', ?, ?)`,
      RESET_USER,
      EMAIL,
      t,
      t,
    );
    db.run(
      `INSERT INTO collaborator_commissions (id, collaborator_id, order_id, user_id, order_total_cents,
        commission_cents, percent, created_at)
       VALUES ('t-comm-1', ?, 't-order-col', ?, 1000, 50, 5, ?)`,
      id,
      RESET_USER,
      t,
    );

    const list = await app.request("http://127.0.0.1/api/admin/collaborators", {
      headers: { cookie: `postsallay_session=${ADMIN_SESSION}` },
    });
    expect(list.status).toBe(200);
    const body = await list.json();
    const row = body.collaborators.find((item: any) => item.id === id);
    expect(row.couponCode).toBe("PARCEIRO5");
    expect(row.confirmedCents).toBe(50);
    expect(row.confirmedOrders).toBe(1);
    expect(row.pendingCents).toBe(0);
    expect(body.summary.confirmedCents).toBe(50);

    const anonymous = await app.request("http://127.0.0.1/api/admin/collaborators");
    expect(anonymous.status).toBe(401);

    // Excluir o cupom na aba Cupons não pode apagar o colaborador nem a comissão.
    const removed = await app.request(`http://127.0.0.1/api/admin/coupons/${couponId}`, {
      method: "DELETE",
      headers: { cookie: `postsallay_session=${ADMIN_SESSION}` },
    });
    expect(removed.status).toBe(200);
    expect((await removed.json()).archived).toBe(true);
    expect(db.one("SELECT id FROM collaborators WHERE id = ?", id)).not.toBeNull();
    expect(db.one<any>("SELECT status FROM collaborators WHERE id = ?", id).status).toBe("inactive");
    expect(db.one<any>("SELECT status FROM coupons WHERE id = ?", couponId).status).toBe("inactive");
    expect(db.one("SELECT id FROM collaborator_commissions WHERE collaborator_id = ?", id)).not.toBeNull();

    const afterDelete = await app.request("http://127.0.0.1/api/admin/collaborators", {
      headers: { cookie: `postsallay_session=${ADMIN_SESSION}` },
    });
    const afterBody = await afterDelete.json();
    expect(afterBody.collaborators.find((item: any) => item.id === id)).toBeTruthy();
    expect(afterBody.summary.confirmedCents).toBe(50);
  });
});

/* -------------------------------------------------------------------------- */
/* 2FA + Instagram regressions                                                */
/* -------------------------------------------------------------------------- */

import { base32Decode, base32Encode, generateBackupCode, generateTotpSecret, hashBackupCode, normalizeBackupCode, totpNow, verifyTotp } from "./totp";
import { cachedInstagram, formatFollowers } from "./instagram";

describe("TOTP helpers", () => {
  test("verifyTotp aceita o código atual e rejeita códigos errados", () => {
    const secret = generateTotpSecret();
    const code = totpNow(secret);
    expect(verifyTotp(secret, code)).toBe(true);
    expect(verifyTotp(secret, "000000")).toBe(false);
    expect(verifyTotp(secret, "")).toBe(false);
  });

  test("base32 roundtrip preserva os bytes", () => {
    const secret = generateTotpSecret();
    const decoded = base32Decode(secret);
    expect(base32Encode(decoded)).toBe(secret);
  });

  test("código de recuperação é normalizado e hasheado de forma estável", () => {
    const code = generateBackupCode();
    const hash = hashBackupCode(code);
    expect(hashBackupCode(code)).toBe(hash);
    expect(hashBackupCode(code.replace("-", ""))).toBe(hash);
    expect(hashBackupCode(normalizeBackupCode(code))).toBe(hash);
    expect(hash).toHaveLength(64);
  });
});

describe("Instagram helpers", () => {
  test("formatFollowers formata em pt-BR e trata nulos", () => {
    expect(formatFollowers(1234)).toBe("1.234");
    expect(formatFollowers(0)).toBe("0");
    expect(formatFollowers(null)).toBe("—");
    expect(formatFollowers(undefined)).toBe("—");
  });

  test("cache retorna null para handle não consultado", () => {
    expect(cachedInstagram("handle-inexistente-teste")).toBeNull();
  });
});

describe("fluxo de login com 2FA", () => {
  const TWOFA_USER = "t-2fa-user";
  const TWOFA_EMAIL = "2fa.user@postsallay.test";
  const TWOFA_PASSWORD = "Senha2FA2026";

  let app: any;
  let secret: string;
  let ticket: string;

  beforeAll(async () => {
    const { api } = await import("./routes-public");
    const { Hono } = await import("hono");
    app = new Hono();
    const coreMod = await import("./core");
    app.onError((err: any, c: any) => {
      if (err instanceof coreMod.HttpError) return c.json({ error: err.message }, err.status as any);
      throw err;
    });
    app.route("/api", api);

    const t = new Date().toISOString();
    db.run(
      `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 't2fa', 'user', 'active', ?, ?)`,
      TWOFA_USER,
      "Usuário 2FA",
      TWOFA_EMAIL,
      await Bun.password.hash(TWOFA_PASSWORD, { algorithm: "argon2id" }),
      t,
      t,
    );

    secret = generateTotpSecret();
    db.run(
      "INSERT INTO user_totp (user_id, secret, enabled, backup_codes, created_at) VALUES (?, ?, 1, '[]', ?)",
      TWOFA_USER,
      secret,
      t,
    );
  });

  test("login com senha retorna ticket quando 2FA está ativo", async () => {
    const res = await app.request("http://127.0.0.1/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: TWOFA_EMAIL, password: TWOFA_PASSWORD }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.twoFactorRequired).toBe(true);
    expect(typeof body.ticket).toBe("string");
    ticket = body.ticket;
  });

  test("segundo fator com código TOTP válido cria a sessão", async () => {
    const code = totpNow(secret);
    const res = await app.request("http://127.0.0.1/api/auth/login/2fa", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket, code }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user.id).toBe(TWOFA_USER);
    expect(body.usedBackupCode).toBe(false);
  });

  test("código TOTP inválido é rejeitado", async () => {
    // new ticket
    const login = await app.request("http://127.0.0.1/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: TWOFA_EMAIL, password: TWOFA_PASSWORD }),
    });
    const { ticket: t2 } = await login.json();
    const res = await app.request("http://127.0.0.1/api/auth/login/2fa", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: t2, code: "000000" }),
    });
    expect(res.status).toBe(401);
  });

  test("código de recuperação funciona uma única vez", async () => {
    // insert a backup code
    const raw = generateBackupCode();
    const hashed = hashBackupCode(raw);
    const t = new Date().toISOString();
    // create user for backup test
    db.run(
      `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 't2fab', 'user', 'active', ?, ?)`,
      "t-2fa-backup",
      "Backup User",
      "backup2fa@postsallay.test",
      await Bun.password.hash(TWOFA_PASSWORD, { algorithm: "argon2id" }),
      t,
      t,
    );
    db.run(
      "INSERT INTO user_totp (user_id, secret, enabled, backup_codes, created_at) VALUES (?, ?, 1, ?, ?)",
      "t-2fa-backup",
      secret,
      JSON.stringify([hashed]),
      t,
    );
    const login = await app.request("http://127.0.0.1/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "backup2fa@postsallay.test", password: TWOFA_PASSWORD }),
    });
    const { ticket: t3 } = await login.json();
    const first = await app.request("http://127.0.0.1/api/auth/login/2fa", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: t3, code: raw }),
    });
    expect(first.status).toBe(200);
    const fb = await first.json();
    expect(fb.usedBackupCode).toBe(true);
  });
});
