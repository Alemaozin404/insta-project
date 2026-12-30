// Teste local da API de borda: roda o worker contra um D1 falso em SQLite.
//
// Uso: bun edge/scripts/local-test.ts

import { Database } from "bun:sqlite";
import { rmSync } from "node:fs";

const FILE = "./tmp/edge/local-test.db";
for (const suffix of ["", "-wal", "-shm"]) rmSync(`${FILE}${suffix}`, { force: true });

const sqlite = new Database(FILE, { create: true });
sqlite.exec("PRAGMA journal_mode = WAL;");
sqlite.exec("PRAGMA foreign_keys = ON;");

// D1 falso: mesma superfície usada por edge/db.ts.
const fakeD1 = {
  prepare(sql: string) {
    return {
      async run() {
        const info = sqlite.query(sql).run();
        return { meta: { changes: info.changes } };
      },
      bind(...params: unknown[]) {
        return {
          async all() {
            return { results: sqlite.query(sql).all(...(params as any[])) };
          },
          async first() {
            return sqlite.query(sql).get(...(params as any[])) ?? null;
          },
          async run() {
            const info = sqlite.query(sql).run(...(params as any[]));
            return { meta: { changes: info.changes } };
          },
        };
      },
    };
  },
  async exec(sql: string) {
    sqlite.exec(sql);
    return { count: 1 };
  },
};

const assets = {
  async fetch(request: Request) {
    return new Response(`asset:${new URL(request.url).pathname}`, { status: 200 });
  },
};

const { default: worker } = await import("../index.ts");

type Result = { status: number; body: any; cookie: string | null; text: string };

const call = async (
  path: string,
  opts: { method?: string; body?: unknown; cookie?: string | null; origin?: string; env?: Record<string, unknown>; headers?: Record<string, string> } = {},
): Promise<Result> => {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.origin) headers.origin = opts.origin;
  Object.assign(headers, opts.headers ?? {});
  const res = await worker.fetch(
    new Request(`http://127.0.0.1${path}`, {
      method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
    { DB: fakeD1, ASSETS: assets, ...(opts.env ?? {}) } as any,
  );
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const setCookie = res.headers.get("set-cookie");
  const cookie = setCookie ? setCookie.split(";")[0] : null;
  return { status: res.status, body, cookie, text };
};

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures++;
};

/* ------------------------------- etapa 1 ---------------------------------- */

const health = await call("/api/health");
check("health 200 JSON", health.status === 200 && health.body.ok === true, health.text);

const boot0 = await call("/api/bootstrap");
check("bootstrap 200", boot0.status === 200, boot0.text.slice(0, 200));
check("catálogo tem pacotes", boot0.body?.catalog?.[0]?.products?.[0]?.packages?.length > 0);
check("bootstrap sem login tem user nulo", boot0.body?.user === null, String(boot0.body?.user));
check(
  "bootstrap expõe o imposto incluído nos preços",
  boot0.body?.pricing?.taxesPercent === 6,
  String(boot0.body?.pricing?.taxesPercent),
);
check(
  "bootstrap expõe o prazo de entrega por plano",
  boot0.body?.pricing?.deliveryHours?.withoutPlan === 24 &&
    boot0.body?.pricing?.deliveryHours?.byPlanSlug?.premium === 6 &&
    boot0.body?.pricing?.deliveryHours?.byPlanSlug?.essencial === 12,
  JSON.stringify(boot0.body?.pricing?.deliveryHours),
);

const missing = await call("/api/nao-existe");
check("rota desconhecida devolve JSON 404", missing.status === 404 && !!missing.body?.error, missing.text);

const page = await call("/catalogo");
check("spa cai nos assets", page.status === 200 && page.text === "asset:/catalogo", page.text);

/* ------------------------------- etapa 2 ---------------------------------- */

const EMAIL = "teste.edge@postsallay.test";
const PASSWORD = "SenhaForte2026";

const registered = await call("/api/auth/register", {
  body: { name: "Cliente Teste", email: EMAIL, password: PASSWORD, confirmPassword: PASSWORD, instagram: "@cliente.teste" },
});
check("cadastro 201", registered.status === 201, registered.text.slice(0, 200));
check("cadastro devolve usuário", registered.body?.user?.email === EMAIL, registered.text.slice(0, 200));
check("cadastro grava cookie de sessão", !!registered.cookie, String(registered.cookie));
check(
  "senha nova é PBKDF2",
  (sqlite.query("SELECT password_hash h FROM profiles WHERE email = ?").get(EMAIL) as any).h.startsWith("pbkdf2$"),
);

let session = registered.cookie;

const me = await call("/api/auth/me", { cookie: session });
check("/auth/me com sessão", me.status === 200 && me.body?.user?.email === EMAIL, me.text.slice(0, 200));
check("/auth/me traz bloco de assinatura", !!me.body?.subscription, me.text.slice(0, 200));

const meAnon = await call("/api/auth/me");
check("/auth/me sem sessão é nulo", meAnon.status === 200 && meAnon.body?.user === null);

const dup = await call("/api/auth/register", {
  body: { name: "Outro", email: EMAIL, password: PASSWORD, instagram: "@outro" },
});
check("e-mail repetido 409", dup.status === 409, dup.text);

const weak = await call("/api/auth/register", {
  body: { name: "Fraco", email: "fraco@postsallay.test", password: "12345678", instagram: "@fraco" },
});
check("senha sem letras 400", weak.status === 400, weak.text);

const badInstagram = await call("/api/auth/register", {
  body: { name: "Sem Arroba", email: "sem.arroba@postsallay.test", password: PASSWORD, instagram: "!!" },
});
check("instagram inválido 400", badInstagram.status === 400, badInstagram.text);

const wrongLogin = await call("/api/auth/login", { body: { email: EMAIL, password: "SenhaErrada2026" } });
check("login com senha errada 401", wrongLogin.status === 401, wrongLogin.text);

const login = await call("/api/auth/login", { body: { email: EMAIL, password: PASSWORD } });
check("login correto 200", login.status === 200 && login.body?.user?.email === EMAIL, login.text.slice(0, 200));
check("login devolve cookie", !!login.cookie);
session = login.cookie;

const renamed = await call("/api/auth/profile", { method: "PATCH", body: { name: "Cliente Renomeado" }, cookie: session });
check("perfil atualiza nome", renamed.status === 200 && renamed.body?.user?.name === "Cliente Renomeado", renamed.text);

const igChange = await call("/api/auth/instagram", { method: "PATCH", body: { instagram: "@novo.handle" }, cookie: session });
check("perfil atualiza @", igChange.status === 200 && igChange.body?.user?.instagram === "novo.handle", igChange.text);

let igLimited = 0;
for (const handle of ["@a.um", "@a.dois", "@a.tres"]) {
  const res = await call("/api/auth/instagram", { method: "PATCH", body: { instagram: handle }, cookie: session });
  if (res.status === 429) igLimited = res.status;
}
check("limite de 3 trocas de @", igLimited === 429, String(igLimited));

const wrongPasswordChange = await call("/api/auth/password", {
  body: { currentPassword: "OutraSenha2026", newPassword: "NovaSenha2026" },
  cookie: session,
});
check("troca de senha exige a atual", wrongPasswordChange.status === 400, wrongPasswordChange.text);

const passwordChange = await call("/api/auth/password", {
  body: { currentPassword: PASSWORD, newPassword: "NovaSenha2026" },
  cookie: session,
});
check("troca de senha 200", passwordChange.status === 200, passwordChange.text);

const oldSession = await call("/api/auth/me", { cookie: session });
check("troca de senha derruba a sessão antiga", oldSession.body?.user === null, oldSession.text.slice(0, 120));
session = passwordChange.cookie;

const newLogin = await call("/api/auth/login", { body: { email: EMAIL, password: "NovaSenha2026" } });
check("login com a senha nova", newLogin.status === 200, newLogin.text.slice(0, 160));

const logout = await call("/api/auth/logout", { method: "POST", cookie: newLogin.cookie });
check("logout 200", logout.status === 200, logout.text);

const afterLogout = await call("/api/auth/me", { cookie: newLogin.cookie });
check("sessão morre no logout", afterLogout.body?.user === null, afterLogout.text.slice(0, 120));

/* ------------------- contas antigas com argon2id do Bun -------------------- */

const ARGON_EMAIL = "legado@postsallay.test";
const ARGON_PASSWORD = "SenhaDeTeste2026";
const ARGON_HASH =
  "$argon2id$v=19$m=65536,t=2,p=1$PlwJFYQXW9yi99glw34L5PXxPuYvGVOo9il7rnf46LA$ytadTvtzzpb1apguolfCxBp3ZjhjlH/0yHdt28ho6x0";
const t = new Date().toISOString();
sqlite
  .query(
    `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, created_at, updated_at)
     VALUES ('legado-1', 'Conta Antiga', ?, ?, 'legado', 'user', 'active', ?, ?)`,
  )
  .run(ARGON_EMAIL, ARGON_HASH, t, t);

const argonLogin = await call("/api/auth/login", { body: { email: ARGON_EMAIL, password: ARGON_PASSWORD } });
check("login argon2 (conta antiga) 200", argonLogin.status === 200, argonLogin.text.slice(0, 200));
check("cookie emitido para conta antiga", !!argonLogin.cookie);
const kept = (sqlite.query("SELECT password_hash h FROM profiles WHERE id = 'legado-1'").get() as any).h;
check(
  "hash argon2 é preservado no login (sem rehash pesado)",
  kept.startsWith("$argon2id$"),
  kept.slice(0, 20),
);

const argonAgain = await call("/api/auth/login", { body: { email: ARGON_EMAIL, password: ARGON_PASSWORD } });
check("login repetido após migração", argonAgain.status === 200, argonAgain.text.slice(0, 160));

/* ------------------------------ 2FA e abuso ------------------------------- */

sqlite
  .query(
    `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, created_at, updated_at)
     VALUES ('tfa-1', 'Conta 2FA', 'tfa@postsallay.test', ?, 'tfa', 'user', 'active', ?, ?)`,
  )
  .run((sqlite.query("SELECT password_hash h FROM profiles WHERE id = 'legado-1'").get() as any).h, t, t);
sqlite
  .query("INSERT INTO user_totp (user_id, secret, enabled, backup_codes, created_at) VALUES ('tfa-1', 'SEGREDO', 1, '[]', ?)")
  .run(t);

const tfaLogin = await call("/api/auth/login", { body: { email: "tfa@postsallay.test", password: ARGON_PASSWORD } });
check("conta 2FA não ganha sessão sem o código", tfaLogin.status === 409 && !tfaLogin.cookie, tfaLogin.text.slice(0, 200));

const csrf = await call("/api/auth/login", {
  body: { email: EMAIL, password: "NovaSenha2026" },
  origin: "https://site-falso.example",
});
check("origem estranha 403", csrf.status === 403, csrf.text);

let limited = 0;
for (let i = 0; i < 9; i++) {
  const res = await call("/api/auth/login", { body: { email: "limite@postsallay.test", password: "Errada2026" } });
  if (res.status === 429) limited = res.status;
}
check("limite de tentativas de login", limited === 429, String(limited));

/* ------------------------------- etapa 3 ---------------------------------- */

const buyer = await call("/api/auth/login", { body: { email: EMAIL, password: "NovaSenha2026" } });
check("login para checkout", buyer.status === 200 && !!buyer.cookie, buyer.text.slice(0, 160));
const ses = buyer.cookie;

const pkg = sqlite
  .query(
    `SELECT pkg.id, pkg.promo_price_cents, pkg.original_price_cents
       FROM catalog_packages pkg JOIN catalog_products pr ON pr.id = pkg.product_id
       JOIN catalog_categories cat ON cat.id = pr.category_id
      WHERE pkg.active = 1 AND cat.channel = 'instagram' ORDER BY pkg.original_price_cents LIMIT 1`,
  )
  .get() as any;
check("pacote do catálogo disponível", !!pkg);
const unit =
  pkg.promo_price_cents && pkg.promo_price_cents > 0 && pkg.promo_price_cents < pkg.original_price_cents
    ? pkg.promo_price_cents
    : pkg.original_price_cents;

const preview = await call("/api/orders/preview", {
  body: { items: [{ packageId: pkg.id, quantity: 2 }] },
  cookie: ses,
});
check(
  "preview calcula o total",
  preview.status === 200 && preview.body?.ok === true && preview.body?.totalCents === unit * 2,
  preview.text.slice(0, 300),
);

const previewBad = await call("/api/orders/preview", {
  body: { items: [{ packageId: "nao-existe", quantity: 1 }] },
  cookie: ses,
});
check("preview recusa pacote inválido", previewBad.body?.ok === false && !!previewBad.body?.error, previewBad.text);

const anonOrder = await call("/api/orders", { body: { items: [{ packageId: pkg.id, quantity: 1 }] } });
check("pedido sem sessão 401", anonOrder.status === 401, anonOrder.text);

const IDEM = "teste-idem-123456";
const created = await call("/api/orders", {
  body: { items: [{ packageId: pkg.id, quantity: 2 }], insurance: true, idempotencyKey: IDEM },
  cookie: ses,
});
check(
  "pedido com seguro 201",
  created.status === 201 &&
    !!created.body?.order?.code &&
    created.body?.order?.totalCents === unit * 2 + Math.round((unit * 2 * 15) / 100),
  created.text.slice(0, 300),
);
check("pedido devolve link do WhatsApp", !!created.body?.whatsappUrl, created.text.slice(0, 200));
check(
  "sem plano o prazo de entrega é 24 horas",
  created.body?.order?.deliveryHours === 24 &&
    typeof created.body?.order?.deliveryDeadline === "string" &&
    Date.parse(created.body.order.deliveryDeadline) - Date.parse(created.body.order.createdAt) === 24 * 3_600_000,
  JSON.stringify({ hours: created.body?.order?.deliveryHours, deadline: created.body?.order?.deliveryDeadline }),
);
const orderCode = created.body?.order?.code;

const dupOrder = await call("/api/orders", {
  body: { items: [{ packageId: pkg.id, quantity: 2 }], insurance: true, idempotencyKey: IDEM },
  cookie: ses,
});
check(
  "chave de idempotência devolve o mesmo pedido",
  dupOrder.status === 200 && dupOrder.body?.duplicate === true && dupOrder.body?.order?.code === orderCode,
  dupOrder.text.slice(0, 200),
);

const list = await call("/api/orders", { cookie: ses });
check("lista de pedidos traz o pedido", list.status === 200 && list.body?.orders?.[0]?.code === orderCode, list.text.slice(0, 200));

const one = await call(`/api/orders/${orderCode}`, { cookie: ses });
check("pedido por código", one.status === 200 && one.body?.order?.items?.length === 1, one.text.slice(0, 200));

const otherUser = await call(`/api/orders/${orderCode}`, { cookie: argonAgain.cookie });
check("pedido de outro usuário 403", otherUser.status === 403, otherUser.text);

const wa = await call(`/api/orders/${orderCode}/whatsapp`, { method: "POST", cookie: ses });
check("link do WhatsApp do pedido", wa.status === 200 && !!wa.body?.whatsappUrl, wa.text.slice(0, 200));

sqlite
  .query(
    `INSERT INTO coupons (id, code, type, value, max_uses, max_uses_per_user, min_purchase_cents, eligible,
       requires_approval, first_purchase_only, status, created_at)
     VALUES ('cupom-10','TESTE10','percent',10,NULL,1,0,'all',0,0,'active',?)`,
  )
  .run(t);

const couponPreview = await call("/api/orders/preview", {
  body: { items: [{ packageId: pkg.id, quantity: 2 }], couponCode: "teste10" },
  cookie: ses,
});
check(
  "cupom aparece no preview",
  couponPreview.body?.ok === true &&
    couponPreview.body?.couponCode === "TESTE10" &&
    couponPreview.body?.totalCents < couponPreview.body?.subtotalCents,
  couponPreview.text.slice(0, 300),
);

const couponOrder = await call("/api/orders", {
  body: { items: [{ packageId: pkg.id, quantity: 1 }], couponCode: "TESTE10" },
  cookie: ses,
});
check("pedido com cupom 201", couponOrder.status === 201, couponOrder.text.slice(0, 250));
const redemptions = sqlite.query("SELECT COUNT(*) c FROM coupon_redemptions WHERE coupon_id = 'cupom-10'").get() as any;
check("cupom registra o resgate", redemptions.c === 1, String(redemptions.c));

const reuseCoupon = await call("/api/orders/preview", {
  body: { items: [{ packageId: pkg.id, quantity: 1 }], couponCode: "TESTE10" },
  cookie: ses,
});
check("cupom de uso único é recusado depois", reuseCoupon.body?.ok === false, reuseCoupon.text.slice(0, 200));

const plan = sqlite
  .query("SELECT id, price_cents FROM subscription_plans WHERE active = 1 AND archived = 0 ORDER BY price_cents LIMIT 1")
  .get() as any;
check("plano disponível", !!plan);

const requested = await call("/api/subscriptions", { body: { planId: plan.id }, cookie: ses });
check(
  "assinatura registrada como pendente",
  requested.status === 201 && requested.body?.subscription?.pending?.planId === plan.id,
  requested.text.slice(0, 250),
);
check(
  "assinatura pendente gera pagamento",
  requested.body?.subscription?.pending?.payments?.[0]?.amountCents === plan.price_cents,
  requested.text.slice(0, 250),
);

const requestedAgain = await call("/api/subscriptions", { body: { planId: plan.id }, cookie: ses });
check("assinatura duplicada 409", requestedAgain.status === 409, requestedAgain.text);

const subs = await call("/api/subscriptions", { cookie: ses });
check("assinatura aparece na consulta", subs.status === 200 && subs.body?.pending?.planId === plan.id, subs.text.slice(0, 250));

const quote = await call("/api/subscriptions/quote", { body: { planId: plan.id }, cookie: ses });
check("quote exige plano ativo", quote.status === 400, quote.text);

const cancel = await call("/api/subscriptions/cancel", { method: "POST", cookie: ses });
check("cancelar sem plano ativo 400", cancel.status === 400, cancel.text);

sqlite
  .query(
    `INSERT INTO coupons (id, code, type, value, max_uses, max_uses_per_user, min_purchase_cents, eligible,
       requires_approval, first_purchase_only, status, distribution, eligibility_json, created_at, released_at)
     VALUES ('cupom-geral','GERAL5','percent',5,NULL,1,0,'all',0,0,'released','general','{"minLevel":1}',?,?)`,
  )
  .run(t, t);

const mine = await call("/api/coupons/mine", { cookie: ses });
check(
  "cupons/mine libera cupom geral",
  mine.status === 200 && mine.body?.coupons?.some((c: any) => c.code === "GERAL5"),
  mine.text.slice(0, 300),
);

const touch = await call("/api/cart/touch", { body: { active: true }, cookie: ses });
check("cart/touch registra o carrinho", touch.status === 200 && touch.body?.ok === true, touch.text.slice(0, 200));

sqlite
  .query("UPDATE cart_activity SET started_at = ? WHERE user_id = (SELECT id FROM profiles WHERE email = ?)")
  .run(new Date(Date.now() - 49 * 3_600_000).toISOString(), EMAIL);
const touch2 = await call("/api/cart/touch", { body: { active: true }, cookie: ses });
check(
  "carrinho parado libera o cupom de 2%",
  touch2.body?.unlocked === true && touch2.body?.coupon?.code === "CARRINHO2",
  touch2.text.slice(0, 200),
);

const mine2 = await call("/api/coupons/mine", { cookie: ses });
check(
  "cupom do carrinho aparece em cupons/mine",
  mine2.body?.coupons?.some((c: any) => c.code === "CARRINHO2"),
  mine2.text.slice(0, 300),
);

const cartPreview = await call("/api/orders/preview", {
  body: { items: [{ packageId: pkg.id, quantity: 1 }], couponCode: "CARRINHO2" },
  cookie: ses,
});
check(
  "cupom do carrinho aplica no checkout",
  cartPreview.body?.ok === true && cartPreview.body?.couponCode === "CARRINHO2",
  cartPreview.text.slice(0, 250),
);

/* ------------------------------- etapa 4 ---------------------------------- */

const anonGami = await call("/api/gamification/me");
check("gamificação exige sessão", anonGami.status === 401, anonGami.text);

const gami = await call("/api/gamification/me", { cookie: ses });
check("gamificação/me 200", gami.status === 200, gami.text.slice(0, 200));
check(
  "nível e progresso no estado",
  typeof gami.body?.progress?.level === "number" && gami.body.progress.level >= 1,
  gami.text.slice(0, 200),
);
check("perfil completo rende XP", gami.body?.progress?.xp >= 20, String(gami.body?.progress?.xp));
check(
  "conquista de perfil desbloqueada",
  gami.body?.achievements?.some((a: any) => a.id === "profile-complete" && a.unlocked === true),
  gami.text.slice(0, 300),
);
const xpBefore = gami.body?.progress?.xp ?? 0;

const explore = await call("/api/gamification/explore", { body: { path: "/catalogo" }, cookie: ses });
check(
  "descoberta de seção rende XP",
  explore.status === 200 && explore.body?.awarded === true && explore.body?.state?.progress?.xp > xpBefore,
  explore.text.slice(0, 250),
);
const exploreAgain = await call("/api/gamification/explore", { body: { path: "/catalogo" }, cookie: ses });
check(
  "descoberta repetida não rende XP",
  exploreAgain.body?.duplicate === true && exploreAgain.body?.awarded === false,
  exploreAgain.text.slice(0, 200),
);
const exploreBad = await call("/api/gamification/explore", { body: { path: "/admin/painel" }, cookie: ses });
check("seção proibida é recusada", exploreBad.status === 400, exploreBad.text);

await call("/api/gamification/explore", { body: { path: "/planos" }, cookie: ses });
const explore3 = await call("/api/gamification/explore", { body: { path: "/conta" }, cookie: ses });
const unlockedIds = (explore3.body?.state?.achievements ?? [])
  .filter((a: any) => a.unlocked)
  .map((a: any) => a.id);
check("conquistas de exploração", unlockedIds.includes("first-step") && unlockedIds.includes("explorer-3"), unlockedIds.join(","));
check(
  "histórico registra as descobertas",
  (explore3.body?.state?.history ?? []).some((h: any) => h.kind === "explore"),
  explore3.text.slice(0, 300),
);

const off = await call("/api/gamification/preferences", { method: "PATCH", body: { enabled: false }, cookie: ses });
check("preferência desliga a gamificação", off.status === 200 && off.body?.enabled === false, off.text.slice(0, 200));
const on = await call("/api/gamification/preferences", { method: "PATCH", body: { enabled: true }, cookie: ses });
check("preferência religa a gamificação", on.status === 200 && on.body?.enabled === true, on.text.slice(0, 200));

// Nível 10 = 4.320 XP: o marco libera o cupom sorteado (uma vez só).
const buyerId = (sqlite.query("SELECT id FROM profiles WHERE email = ?").get(EMAIL) as any).id;
sqlite
  .query(
    `INSERT INTO gamification_events (id, user_id, kind, event_key, points, source_id, detail, created_at)
     VALUES ('xpnivel', ?, 'custom', 'teste-nivel-10', 4400, NULL, 'XP de teste', ?)`,
  )
  .run(buyerId, new Date().toISOString());

const levelTen = await call("/api/gamification/me", { cookie: ses });
check("chega ao nível 10", levelTen.body?.progress?.level === 10, String(levelTen.body?.progress?.level));
const milestone = (n: number) =>
  sqlite
    .query(
      `SELECT g.milestone_level, c.code, c.value, c.rarity, c.ends_at, c.distribution
         FROM coupon_grants g JOIN coupons c ON c.id = g.coupon_id
        WHERE g.user_id = ? AND g.milestone_level = ?`,
    )
    .all(buyerId, n) as any[];
const firstMilestone = milestone(10);
check("nível 10 libera um cupom de marco", firstMilestone.length === 1, JSON.stringify(firstMilestone));
check(
  "cupom de nível tem raridade, validade e código NV10",
  !!firstMilestone[0] &&
    ["comum", "raro", "epico"].includes(firstMilestone[0].rarity) &&
    [5, 10, 15].includes(firstMilestone[0].value) &&
    !!firstMilestone[0].ends_at &&
    firstMilestone[0].code.startsWith("NV10-"),
  JSON.stringify(firstMilestone),
);

await call("/api/gamification/me", { cookie: ses });
check("marco de nível não é concedido duas vezes", milestone(10).length === 1, String(milestone(10).length));

const mine3 = await call("/api/coupons/mine", { cookie: ses });
check(
  "cupom de nível aparece em cupons/mine",
  mine3.body?.coupons?.some((c: any) => String(c.code).startsWith("NV10-")),
  mine3.text.slice(0, 300),
);

/* --------------------------- colaborador e prêmio -------------------------- */

const noCollab = await call("/api/collaborator/me", { cookie: ses });
check("sem vínculo devolve colaborador nulo", noCollab.status === 200 && noCollab.body?.collaborator === null, noCollab.text);
const anonCollab = await call("/api/collaborator/me");
check("colaborador exige sessão", anonCollab.status === 401, anonCollab.text);

sqlite
  .query(
    `INSERT INTO coupons (id, code, type, value, max_uses, max_uses_per_user, min_purchase_cents, eligible,
       requires_approval, first_purchase_only, status, created_at)
     VALUES ('cupom-col','COL10','percent',10,1,1,0,'all',0,0,'active',?)`,
  )
  .run(t);
sqlite
  .query(
    `INSERT INTO collaborators (id, name, coupon_id, commission_percent, status, created_at, updated_at, user_id)
     VALUES ('col-1','Colaborador Teste','cupom-col',5,'active',?,?,?)`,
  )
  .run(t, t, buyerId);
sqlite
  .query(
    `INSERT INTO collaborator_messages (id, collaborator_id, title, body, created_at)
     VALUES ('msg-1','col-1','Bem-vindo','Primeira mensagem',?)`,
  )
  .run(t);

const paidOrderId = (sqlite.query("SELECT id FROM orders WHERE code = ?").get(orderCode) as any).id;
sqlite
  .query(
    `INSERT INTO collaborator_commissions (id, collaborator_id, order_id, user_id, order_total_cents,
       commission_cents, percent, created_at)
     VALUES ('cc-1','col-1',?,?,10000,500,5,?)`,
  )
  .run(paidOrderId, buyerId, t);
sqlite
  .query("UPDATE orders SET status = 'paid', created_at = ? WHERE id = ?")
  .run("2026-01-15T12:00:00.000Z", paidOrderId);

const collab = await call("/api/collaborator/me", { cookie: ses });
check("colaborador/me 200", collab.status === 200 && !!collab.body?.collaborator, collab.text.slice(0, 300));
check(
  "faturamento confirmado do colaborador",
  collab.body?.collaborator?.faturamentoCents === 500 && collab.body?.collaborator?.faturamentoOrders === 1,
  collab.text.slice(0, 300),
);
check(
  "prêmio do mês fechado é gerado",
  collab.body?.collaborator?.award?.month === "2026-01" &&
    String(collab.body?.collaborator?.award?.couponCode).startsWith("TOP25202601") &&
    collab.body?.collaborator?.award?.discountLabel === "25%",
  collab.text.slice(0, 400),
);
check("mensagem não lida contada", collab.body?.collaborator?.unreadMessages === 1, collab.text.slice(0, 200));

const read = await call("/api/collaborator/messages/msg-1/read", { body: {}, cookie: ses });
check("mensagem marcada como lida", read.status === 200 && read.body?.ok === true, read.text);
const collab2 = await call("/api/collaborator/me", { cookie: ses });
check("sem mensagem não lida", collab2.body?.collaborator?.unreadMessages === 0, collab2.text.slice(0, 200));

const awardRow = (sqlite.query("SELECT coupon_id, collected_at FROM collaborator_month_awards WHERE month = '2026-01'").get() as any);
check("prêmio do mês no banco", !!awardRow, String(awardRow));
check("prêmio ainda não coletado", awardRow && awardRow.collected_at === null, String(awardRow?.collected_at));
const awardGrant = sqlite
  .query("SELECT c.code, c.value, g.status FROM coupon_grants g JOIN coupons c ON c.id = g.coupon_id WHERE g.coupon_id = ?")
  .get(awardRow.coupon_id) as any;
check(
  "cupom do prêmio liberado para o vencedor",
  awardGrant?.value === 25 && awardGrant?.status === "available",
  String(awardGrant),
);

const collect = await call("/api/collaborator/award/collect", { body: {}, cookie: ses });
check("coleta do prêmio", collect.status === 200 && !!collect.body?.couponCode, collect.text);
const collab3 = await call("/api/collaborator/me", { cookie: ses });
check(
  "prêmio marcado como coletado",
  !!collab3.body?.collaborator?.award?.collectedAt,
  collab3.text.slice(0, 300),
);

/* ------------------------------- etapa 5 ---------------------------------- */

const forbidden = await call("/api/admin/stats", { cookie: argonAgain.cookie });
check("admin exige permissão", forbidden.status === 403, forbidden.text.slice(0, 120));
const anonAdmin = await call("/api/admin/stats");
check("admin exige sessão", anonAdmin.status === 401, anonAdmin.text.slice(0, 120));

sqlite.query("UPDATE profiles SET role = 'admin' WHERE id = ?").run(buyerId);

const stats = await call("/api/admin/stats", { cookie: ses });
check(
  "admin/stats 200",
  stats.status === 200 && typeof stats.body?.cards?.totalUsers === "number" && Array.isArray(stats.body?.monthly),
  stats.text.slice(0, 250),
);

const profit = await call("/api/admin/profit", { cookie: ses });
check(
  "admin/profit 200",
  profit.status === 200 && !!profit.body?.month && typeof profit.body?.profitCents === "number",
  profit.text.slice(0, 250),
);
// Assinatura confirmada em janeiro: entra nas vendas, mas fica fora do imposto.
const janPlan = sqlite.query("SELECT id, price_cents, discount_percent FROM subscription_plans WHERE slug = 'premium'").get() as any;
sqlite
  .query(
    `INSERT INTO subscriptions (id, user_id, plan_id, status, change_type, price_cents, discount_percent, created_at)
     VALUES ('sub-lucro', ?, ?, 'active', 'new', ?, ?, ?)`,
  )
  .run(buyerId, janPlan.id, janPlan.price_cents, janPlan.discount_percent, "2026-01-10T12:00:00.000Z");
sqlite
  .query(
    `INSERT INTO subscription_payments (id, subscription_id, user_id, amount_cents, kind, status, paid_at, created_at)
     VALUES ('pay-lucro', 'sub-lucro', ?, ?, 'subscription', 'confirmed', ?, ?)`,
  )
  .run(buyerId, janPlan.price_cents, "2026-01-10T12:00:00.000Z", "2026-01-10T12:00:00.000Z");

// O imposto incluído nos pedidos pagos não sai do lucro: ele já está no valor pago.
const profitJan = await call("/api/admin/profit?month=2026-01", { cookie: ses });
const profitDeductions = profitJan.body?.deductions ?? {};
const expectedTaxes = Math.round(((profitJan.body?.sales?.ordersCents ?? 0) * 6) / 106);
check(
  "lucro mostra os impostos dos pedidos pagos",
  profitJan.status === 200 &&
    profitDeductions.taxesPercent === 6 &&
    profitDeductions.taxesCents === expectedTaxes &&
    expectedTaxes > 0,
  JSON.stringify({ taxes: profitDeductions.taxesCents, expectedTaxes, percent: profitDeductions.taxesPercent }),
);
check(
  "assinatura fica fora do imposto",
  (profitJan.body?.sales?.subscriptionsCents ?? 0) > 0 &&
    profitDeductions.taxesCents === Math.round(((profitJan.body?.sales?.ordersCents ?? 0) * 6) / 106) &&
    profitDeductions.taxesCents !== Math.round(((profitJan.body?.sales?.totalCents ?? 0) * 6) / 106),
  JSON.stringify({ orders: profitJan.body?.sales?.ordersCents, subs: profitJan.body?.sales?.subscriptionsCents }),
);
check(
  "lucro final fecha sem descontar o imposto",
  profitJan.body?.profitCents ===
    (profitJan.body?.sales?.totalCents ?? 0) -
      (profitDeductions.collaboratorsCents + profitDeductions.distributorCents + profitDeductions.reserveCents),
  JSON.stringify({ profit: profitJan.body?.profitCents, costs: profitJan.body?.costsCents }),
);
// O lucro fica o valor do imposto acima do que seria se ele fosse descontado.
const profitWithoutTax = (profitJan.body?.sales?.totalCents ?? 0) - (profitJan.body?.costsCents ?? 0) - profitDeductions.taxesCents;
check(
  "imposto entra no lucro, não no custo",
  profitDeductions.taxesCents > 0 && profitJan.body?.profitCents === profitWithoutTax + profitDeductions.taxesCents,
  JSON.stringify({ profit: profitJan.body?.profitCents, profitWithoutTax, taxes: profitDeductions.taxesCents }),
);
const premiumOrder = await call("/api/orders", {
  body: { items: [{ packageId: pkg.id, quantity: 1 }] },
  cookie: ses,
});
check(
  "Premium entrega em 6 horas",
  premiumOrder.status === 201 && premiumOrder.body?.order?.deliveryHours === 6,
  JSON.stringify({ status: premiumOrder.status, hours: premiumOrder.body?.order?.deliveryHours }),
);

// Plano arquivado sai da lista, mas o prazo continua no bootstrap para quem
// já assina: o checkout não pode cair nas 24 horas.
sqlite.query("UPDATE subscription_plans SET archived = 1 WHERE slug = 'premium'").run();
const bootArchived = await call("/api/bootstrap");
check(
  "bootstrap traz o prazo de plano arquivado",
  bootArchived.body?.pricing?.deliveryHours?.byPlanSlug?.premium === 6 &&
    !bootArchived.body?.plans?.some((p: any) => p.slug === "premium"),
  JSON.stringify({
    hours: bootArchived.body?.pricing?.deliveryHours,
    plans: bootArchived.body?.plans?.map((p: any) => p.slug),
  }),
);
sqlite.query("UPDATE subscription_plans SET archived = 0 WHERE slug = 'premium'").run();

// O prazo de quem não tem plano também vem do painel.
const noPlanPut = await call("/api/admin/plans/delivery-without-plan", {
  method: "PUT",
  body: { hours: 30 },
  cookie: ses,
});
const bootNoPlan = await call("/api/bootstrap");
check(
  "painel muda o prazo sem plano",
  noPlanPut.status === 200 &&
    bootNoPlan.body?.pricing?.deliveryHours?.withoutPlan === 30 &&
    bootNoPlan.body?.pricing?.deliveryHours?.byPlanSlug?.premium === 6,
  JSON.stringify({ status: noPlanPut.status, hours: bootNoPlan.body?.pricing?.deliveryHours }),
);
const noPlanUser = await call("/api/auth/register", {
  body: {
    name: "Cliente Sem Plano",
    email: "sem.plano@postsallay.test",
    password: PASSWORD,
    confirmPassword: PASSWORD,
    instagram: "@sem.plano",
  },
});
const noPlanOrder = await call("/api/orders", {
  body: { items: [{ packageId: pkg.id, quantity: 1 }] },
  cookie: noPlanUser.cookie,
});
check(
  "pedido sem plano usa o prazo do painel",
  noPlanOrder.status === 201 && noPlanOrder.body?.order?.deliveryHours === 30,
  JSON.stringify({ status: noPlanOrder.status, hours: noPlanOrder.body?.order?.deliveryHours }),
);
const noPlanBad = await call("/api/admin/plans/delivery-without-plan", {
  method: "PUT",
  body: { hours: 0 },
  cookie: ses,
});
check("prazo sem plano fora da faixa é recusado", noPlanBad.status === 400, noPlanBad.text.slice(0, 140));
await call("/api/admin/plans/delivery-without-plan", { method: "PUT", body: { hours: 24 }, cookie: ses });

// O prazo agora vive na tabela de planos: o painel manda, sem mexer no código.
const premiumPlanRow = sqlite
  .query("SELECT id, delivery_hours FROM subscription_plans WHERE slug = 'premium'")
  .get() as any;
check(
  "prazo do plano é gravado no banco",
  premiumPlanRow?.delivery_hours === 6,
  JSON.stringify(premiumPlanRow),
);
const planPatch = await call(`/api/admin/plans/${premiumPlanRow?.id}`, {
  method: "PATCH",
  body: { deliveryHours: 9 },
  cookie: ses,
});
const bootAfterPlan = await call("/api/bootstrap");
check(
  "painel muda o prazo do plano",
  planPatch.status === 200 &&
    bootAfterPlan.body?.pricing?.deliveryHours?.byPlanSlug?.premium === 9 &&
    bootAfterPlan.body?.plans?.find((p: any) => p.slug === "premium")?.deliveryHours === 9,
  JSON.stringify({ patch: planPatch.status, hours: bootAfterPlan.body?.pricing?.deliveryHours }),
);
const planOrder = await call("/api/orders", {
  body: { items: [{ packageId: pkg.id, quantity: 1 }] },
  cookie: ses,
});
check(
  "pedido usa o prazo novo do plano",
  planOrder.status === 201 && planOrder.body?.order?.deliveryHours === 9,
  JSON.stringify({ status: planOrder.status, hours: planOrder.body?.order?.deliveryHours }),
);
const planBad = await call(`/api/admin/plans/${premiumPlanRow?.id}`, {
  method: "PATCH",
  body: { deliveryHours: 0 },
  cookie: ses,
});
check("prazo fora da faixa é recusado", planBad.status === 400, planBad.text.slice(0, 140));
await call(`/api/admin/plans/${premiumPlanRow?.id}`, {
  method: "PATCH",
  body: { deliveryHours: 6 },
  cookie: ses,
});

check(
  "total de custos não inclui o imposto",
  profitJan.body?.costsCents ===
    profitDeductions.collaboratorsCents + profitDeductions.distributorCents + profitDeductions.reserveCents,
  JSON.stringify(profitJan.body?.costsCents),
);

const reserve = await call("/api/admin/profit/reserve", { method: "PUT", body: { percent: 12 }, cookie: ses });
check("admin reserva de lucro", reserve.status === 200 && reserve.body?.reservePercent === 12, reserve.text);

for (const [name, path] of [
  ["catalog", "/api/admin/catalog"],
  ["pricing", "/api/admin/pricing"],
  ["plans", "/api/admin/plans"],
  ["settings", "/api/admin/settings"],
  ["logs", "/api/admin/logs"],
  ["users", "/api/admin/users"],
  ["orders", "/api/admin/orders"],
  ["subscriptions", "/api/admin/subscriptions"],
  ["collaborators", "/api/admin/collaborators"],
  ["collaborator-messages", "/api/admin/collaborator-messages"],
  ["promotions", "/api/admin/promotions"],
  ["popups", "/api/admin/popups"],
  ["coupons/center", "/api/admin/coupons/center"],
  ["gamification", "/api/admin/gamification"],
  ["catalog-preview", "/api/admin/catalog-preview"],
] as const) {
  const res = await call(path, { cookie: ses });
  check(`admin ${name} 200`, res.status === 200, res.text.slice(0, 160));
}

const adminCoupon = await call("/api/admin/coupons", {
  body: { code: "ADMIN5", type: "percent", value: 5, status: "active" },
  cookie: ses,
});
check("admin cria cupom", adminCoupon.status === 201 && !!adminCoupon.body?.id, adminCoupon.text.slice(0, 200));
const couponAdminId = adminCoupon.body?.id;
const couponPatch = await call(`/api/admin/coupons/${couponAdminId}`, {
  method: "PATCH",
  body: { value: 7 },
  cookie: ses,
});
check("admin edita cupom", couponPatch.status === 200, couponPatch.text.slice(0, 200));
const couponRelease = await call(`/api/admin/coupons/${couponAdminId}/release`, {
  body: { mode: "general", minLevel: 1 },
  cookie: ses,
});
check("admin libera cupom geral", couponRelease.status === 200 && couponRelease.body?.mode === "general", couponRelease.text.slice(0, 200));
const center = await call("/api/admin/coupons/center", { cookie: ses });
check(
  "cupom liberado aparece na central",
  center.body?.coupons?.some((c: any) => c.code === "ADMIN5" && c.state === "released" && c.value === 7),
  center.text.slice(0, 300),
);

const promo = await call("/api/admin/promotions", { body: { name: "Oferta Teste", discountPercent: 5 }, cookie: ses });
check("admin cria oferta", promo.status === 201 && !!promo.body?.id, promo.text.slice(0, 200));
const promoPatch = await call(`/api/admin/promotions/${promo.body?.id}`, {
  method: "PATCH",
  body: { bannerText: "Banner teste" },
  cookie: ses,
});
check("admin edita oferta", promoPatch.status === 200, promoPatch.text.slice(0, 160));
const promoDelete = await call(`/api/admin/promotions/${promo.body?.id}`, { method: "DELETE", cookie: ses });
check("admin apaga oferta", promoDelete.status === 200, promoDelete.text.slice(0, 160));

const popup = await call("/api/admin/popups", { body: { title: "Pop-up Teste" }, cookie: ses });
check("admin cria pop-up", popup.status === 201 && !!popup.body?.id, popup.text.slice(0, 200));
const popupDelete = await call(`/api/admin/popups/${popup.body?.id}`, { method: "DELETE", cookie: ses });
check("admin apaga pop-up", popupDelete.status === 200, popupDelete.text.slice(0, 160));

const collabCreate = await call("/api/admin/collaborators", {
  body: { name: "Colaborador Dois", code: "COLDOIS", email: "legado@postsallay.test", commissionPercent: 7, discountPercent: 6 },
  cookie: ses,
});
check("admin cria colaborador", collabCreate.status === 201 && !!collabCreate.body?.id, collabCreate.text.slice(0, 250));
const collabDetail = await call(`/api/admin/collaborators/${collabCreate.body?.id}`, { cookie: ses });
check(
  "admin vê o colaborador",
  collabDetail.status === 200 && collabDetail.body?.collaborator?.commissionPercent === 7,
  collabDetail.text.slice(0, 250),
);
// Link de indicação: /c/COLDOIS ativa o cupom do colaborador.
const refLink = await call("/api/ref/COLDOIS");
check(
  "link do colaborador reconhece o cupom",
  refLink.status === 200 &&
    refLink.body?.ok === true &&
    refLink.body?.code === "COLDOIS" &&
    refLink.body?.collaboratorName === "Colaborador Dois" &&
    refLink.body?.discountLabel === "6%",
  refLink.text.slice(0, 250),
);
const refMissing = await call("/api/ref/NAOEXISTE");
check("link com cupom inexistente devolve 404", refMissing.status === 404 && refMissing.body?.ok === false, refMissing.text.slice(0, 160));
sqlite.query("UPDATE collaborators SET status = 'inactive' WHERE name = 'Colaborador Dois'").run();
const refInactive = await call("/api/ref/COLDOIS");
check(
  "link de colaborador inativo avisa que o cupom parou",
  refInactive.status === 200 && refInactive.body?.ok === false && !!refInactive.body?.error,
  refInactive.text.slice(0, 160),
);
sqlite.query("UPDATE collaborators SET status = 'active' WHERE name = 'Colaborador Dois'").run();

/* ------------------------------- afiliados -------------------------------- */

const affReg = await call("/api/auth/register", {
  body: {
    name: "Afiliado Teste",
    email: "afiliado@postsallay.test",
    password: PASSWORD,
    confirmPassword: PASSWORD,
    instagram: "@afiliado.teste",
  },
});
check("cadastro do afiliado", affReg.status === 201 && !!affReg.cookie, affReg.text.slice(0, 200));
const affSes = affReg.cookie;
const affBefore = await call("/api/affiliate/me", { cookie: affSes });
check(
  "conta sem vínculo não é afiliada",
  affBefore.status === 200 && affBefore.body?.affiliate === null,
  affBefore.text.slice(0, 200),
);
const notCollabAff = await call("/api/collaborator/affiliates", { cookie: affSes });
check("afiliado não vê a lista do colaborador", notCollabAff.status === 404, notCollabAff.text.slice(0, 160));

const affAdd = await call("/api/collaborator/affiliates", {
  body: { email: "afiliado@postsallay.test" },
  cookie: ses,
});
check(
  "colaborador afilia uma conta",
  affAdd.status === 201 && !!affAdd.body?.affiliate?.code && affAdd.body?.affiliate?.commissionPercent === 5,
  affAdd.text.slice(0, 250),
);
const affCode = affAdd.body?.affiliate?.code;
const affAddAgain = await call("/api/collaborator/affiliates", {
  body: { email: "afiliado@postsallay.test" },
  cookie: ses,
});
check("afiliado repetido é recusado", affAddAgain.status === 409, affAddAgain.text.slice(0, 160));

const affList = await call("/api/collaborator/affiliates", { cookie: ses });
check(
  "colaborador vê os afiliados",
  affList.status === 200 &&
    affList.body?.affiliates?.length === 1 &&
    affList.body?.affiliates?.[0]?.email === "afiliado@postsallay.test",
  affList.text.slice(0, 300),
);
const affMe = await call("/api/affiliate/me", { cookie: affSes });
check(
  "afiliado vê o vínculo",
  affMe.status === 200 &&
    affMe.body?.affiliate?.collaboratorName === "Colaborador Teste" &&
    affMe.body?.affiliate?.collaboratorCouponCode === "COL10" &&
    affMe.body?.affiliate?.commissionPercent === 5,
  affMe.text.slice(0, 300),
);

const affRef = await call(`/api/ref/${affCode}`);
check(
  "link do afiliado aplica o cupom do colaborador",
  affRef.status === 200 &&
    affRef.body?.ok === true &&
    affRef.body?.kind === "affiliate" &&
    affRef.body?.couponCode === "COL10" &&
    affRef.body?.affiliateName === "Afiliado Teste" &&
    affRef.body?.discountLabel === "10%",
  affRef.text.slice(0, 300),
);

const affOrder = await call("/api/orders", {
  body: { items: [{ packageId: pkg.id, quantity: 1 }], couponCode: "COL10", affiliateCode: affCode },
  cookie: noPlanUser.cookie,
});
check("pedido pelo link do afiliado", affOrder.status === 201, affOrder.text.slice(0, 300));
const affOrderTotal = affOrder.body?.order?.totalCents ?? 0;
const collabCommission = Math.round((affOrderTotal * 5) / 100);
const affOrderRow = sqlite
  .query("SELECT id, affiliate_id FROM orders WHERE code = ?")
  .get(affOrder.body?.order?.code) as any;
check("pedido guarda o afiliado", !!affOrderRow?.affiliate_id, JSON.stringify(affOrderRow));
const affId = affOrderRow.affiliate_id as string;

// Pedidos pagos extras para testar as metas de venda.
function seedAffiliateSales(from: number, to: number) {
  const t = new Date().toISOString();
  for (let i = from; i <= to; i += 1) {
    sqlite
      .query(
        `INSERT INTO orders (id, code, user_id, customer_name, customer_email, instagram,
          subtotal_cents, total_cents, status, affiliate_id, whatsapp_message, created_at, updated_at)
         VALUES (?, ?, ?, 'Cliente', 'cliente@teste.com', 'cliente', ?, ?, 'paid', ?, '', ?, ?)`,
      )
      .run(`aff-order-${i}`, `AFF${i}`, buyerId, affOrderTotal, affOrderTotal, affId, t, t);
  }
}

sqlite.query("UPDATE orders SET status = 'paid' WHERE id = ?").run(affOrderRow.id);
const affMePaid = await call("/api/affiliate/me", { cookie: affSes });
check(
  "afiliado vê vendas e o próximo cupom",
  affMePaid.status === 200 &&
    affMePaid.body?.affiliate?.confirmed?.salesCount === 1 &&
    affMePaid.body?.affiliate?.rewards?.salesCount === 1 &&
    affMePaid.body?.affiliate?.rewards?.milestones?.length === 0 &&
    affMePaid.body?.affiliate?.rewards?.nextMilestone?.milestone === 5,
  affMePaid.text.slice(0, 400),
);
const affListPaid = await call("/api/collaborator/affiliates", { cookie: ses });
const affItem = affListPaid.body?.affiliates?.[0];
check(
  "colaborador vê vendas e lucro do afiliado",
  affListPaid.status === 200 &&
    affItem?.confirmed?.salesCount === 1 &&
    affItem?.confirmed?.generatedProfitCents === collabCommission &&
    affItem?.couponsGranted === 0,
  affListPaid.text.slice(0, 400),
);

// 5 vendas: primeiro cupom de 5%.
seedAffiliateSales(2, 5);
const affFive = await call("/api/affiliate/me", { cookie: affSes });
const affFirstMilestone = affFive.body?.affiliate?.rewards?.milestones?.[0];
check(
  "a cada 5 vendas o afiliado ganha cupom de 5%",
  affFive.status === 200 &&
    affFive.body?.affiliate?.rewards?.milestones?.length === 1 &&
    affFirstMilestone?.milestone === 5 &&
    affFirstMilestone?.percent === 5 &&
    !!affFirstMilestone?.couponCode,
  affFive.text.slice(0, 400),
);
const milestoneCoupon = affFirstMilestone
  ? (sqlite.query("SELECT * FROM coupons WHERE code = ?").get(affFirstMilestone.couponCode) as any)
  : null;
const milestoneGrant = milestoneCoupon
  ? (sqlite.query("SELECT * FROM coupon_grants WHERE coupon_id = ?").get(milestoneCoupon.id) as any)
  : null;
check(
  "cupom do afiliado é de uso único e fica liberado na conta",
  milestoneCoupon?.value === 5 && milestoneCoupon?.max_uses === 1 && milestoneGrant?.status === "available",
  JSON.stringify({ coupon: milestoneCoupon, grant: milestoneGrant }),
);

// 15 vendas: libera e resgata o prêmio da primeira meta.
seedAffiliateSales(6, 15);
const releasePrize = await call(`/api/collaborator/affiliates/${affId}/prizes`, {
  body: { goal: 15, type: "followers", quantity: 500 },
  cookie: ses,
});
check("colaborador libera prêmio na meta", releasePrize.status === 200, releasePrize.text.slice(0, 300));
const affPrize = await call("/api/affiliate/me", { cookie: affSes });
const goal15 = affPrize.body?.affiliate?.rewards?.goals?.find((g: any) => g.goal === 15);
check(
  "afiliado vê o prêmio liberado",
  affPrize.status === 200 &&
    goal15?.reached === true &&
    goal15?.prize?.type === "followers" &&
    goal15?.prize?.quantity === 500 &&
    goal15?.prize?.status === "released",
  affPrize.text.slice(0, 500),
);
const claimPrize = await call("/api/affiliate/prizes/15/claim", { method: "POST", cookie: affSes });
check("afiliado resgata o prêmio", claimPrize.status === 200, claimPrize.text.slice(0, 200));
const releaseAgain = await call(`/api/collaborator/affiliates/${affId}/prizes`, {
  body: { goal: 15, type: "likes", quantity: 10 },
  cookie: ses,
});
check("prêmio já resgatado não muda", releaseAgain.status === 409, releaseAgain.text.slice(0, 200));
const releaseLocked = await call(`/api/collaborator/affiliates/${affId}/prizes`, {
  body: { goal: 50, type: "views", quantity: 100 },
  cookie: ses,
});
check("prêmio de meta não atingida é recusado", releaseLocked.status === 400, releaseLocked.text.slice(0, 200));

// 50 vendas: cupom de 25% na meta grande.
seedAffiliateSales(16, 50);
const affFifty = await call("/api/affiliate/me", { cookie: affSes });
const milestones = affFifty.body?.affiliate?.rewards?.milestones ?? [];
const bigMilestone = milestones.find((m: any) => m.milestone === 50);
check(
  "a cada 50 vendas o afiliado ganha cupom de 25%",
  affFifty.status === 200 &&
    milestones.length === 10 &&
    bigMilestone?.percent === 25 &&
    affFifty.body?.affiliate?.confirmed?.salesCount === 50,
  affFifty.text.slice(0, 500),
);

const adminAff = await call("/api/admin/collaborators", { cookie: ses });
check(
  "admin vê cupons e prêmios dos afiliados",
  adminAff.status === 200 &&
    adminAff.body?.affiliates?.some(
      (a: any) => a.code === affCode && a.couponsGranted === 10 && a.prizes?.length === 1,
    ) &&
    adminAff.body?.affiliateSummary?.couponsGranted >= 10 &&
    adminAff.body?.affiliateSummary?.prizesClaimed >= 1,
  adminAff.text.slice(0, 500),
);

const joinSelf = await call("/api/affiliate/join", { body: { code: "COL10" }, cookie: ses });
check("colaborador não vira afiliado de si mesmo", joinSelf.status === 400, joinSelf.text.slice(0, 160));
const joinOther = await call("/api/affiliate/join", { body: { code: "COL10" }, cookie: noPlanUser.cookie });
check(
  "conta entra como afiliada pelo link único",
  joinOther.status === 201 && !!joinOther.body?.affiliate?.code,
  joinOther.text.slice(0, 200),
);
const joinOtherAgain = await call("/api/affiliate/join", { body: { code: "COL10" }, cookie: noPlanUser.cookie });
check(
  "entrada repetida devolve o mesmo afiliado",
  joinOtherAgain.status === 200 &&
    joinOtherAgain.body?.existing === true &&
    joinOtherAgain.body?.affiliate?.code === joinOther.body?.affiliate?.code,
  joinOtherAgain.text.slice(0, 200),
);

const collabDelete = await call(`/api/admin/collaborators/${collabCreate.body?.id}`, { method: "DELETE", cookie: ses });
check("admin apaga colaborador sem comissão", collabDelete.status === 200 && collabDelete.body?.archived === false, collabDelete.text.slice(0, 160));

const message = await call("/api/admin/collaborator-messages", {
  body: { title: "Aviso", body: "Mensagem de teste" },
  cookie: ses,
});
check("admin envia mensagem", message.status === 201 && message.body?.sent >= 1, message.text.slice(0, 200));

const orderPatch = await call(`/api/admin/orders/${orderCode}`, {
  method: "PATCH",
  body: { notes: "Nota interna" },
  cookie: ses,
});
check("admin edita pedido", orderPatch.status === 200, orderPatch.text.slice(0, 160));
const orderDetail = await call(`/api/admin/orders/${orderCode}`, { cookie: ses });
check("admin vê o pedido", orderDetail.status === 200 && orderDetail.body?.order?.notes === "Nota interna", orderDetail.text.slice(0, 200));

const otherId = (sqlite.query("SELECT id FROM profiles WHERE id = 'legado-1'").get() as any).id;
const reset = await call(`/api/admin/users/${otherId}/password-reset`, { body: {}, cookie: ses });
check("admin gera link de senha", reset.status === 200 && String(reset.body?.resetUrl).includes("token="), reset.text.slice(0, 250));
const block = await call(`/api/admin/users/${otherId}`, { method: "PATCH", body: { status: "blocked" }, cookie: ses });
check("admin bloqueia conta", block.status === 200, block.text.slice(0, 160));
const unblock = await call(`/api/admin/users/${otherId}`, { method: "PATCH", body: { status: "active" }, cookie: ses });
check("admin desbloqueia conta", unblock.status === 200, unblock.text.slice(0, 160));

const security = await call("/api/admin/security", { cookie: ses });
check("admin/security 200", security.status === 200 && security.body?.enabled === false, security.text.slice(0, 200));
const securitySetup = await call("/api/admin/security/setup", { body: {}, cookie: ses });
check("2FA responde 501 com aviso", securitySetup.status === 501 && !!securitySetup.body?.error, securitySetup.text.slice(0, 200));

const gamiSettings = await call("/api/admin/gamification/settings", {
  method: "PUT",
  body: { dailyCap: 130, points: { explore: 9 } },
  cookie: ses,
});
check("admin salva gamificação", gamiSettings.status === 200, gamiSettings.text.slice(0, 200));
const gamiAfter = await call("/api/admin/gamification", { cookie: ses });
check(
  "configuração aplicada",
  gamiAfter.body?.settings?.dailyCap === 130 && gamiAfter.body?.settings?.points?.explore === 9,
  gamiAfter.text.slice(0, 250),
);
const challenge = await call("/api/admin/gamification/challenges", {
  body: { title: "Desafio Teste", metric: "explore", target: 2, xp: 15 },
  cookie: ses,
});
check("admin cria desafio", challenge.status === 201 && !!challenge.body?.id, challenge.text.slice(0, 200));
const challengePatch = await call(`/api/admin/gamification/challenges/${challenge.body?.id}`, {
  method: "PATCH",
  body: { active: false },
  cookie: ses,
});
check("admin pausa desafio", challengePatch.status === 200, challengePatch.text.slice(0, 160));
const achievement = await call("/api/admin/gamification/achievements", {
  body: { id: "teste-custom", title: "Conquista Teste", metric: "orders", target: 1, xp: 5 },
  cookie: ses,
});
check("admin cria conquista", achievement.status === 201, achievement.text.slice(0, 200));

/* ------------------- ofertas automáticas, pedido e acompanhamento ------------------- */

const bootTt = await call("/api/bootstrap", { headers: { "x-channel": "tiktok" } });
check(
  "bootstrap TikTok expõe a oferta automática",
  bootTt.status === 200 && bootTt.body?.offer?.percent === 15 && Array.isArray(bootTt.body?.offer?.weekdays),
  JSON.stringify(bootTt.body?.offer),
);

// Liga a oferta do fim de semana agora (todos os dias, 10%) para testar o desconto.
const offerOn = await call("/api/admin/offers/offer-tt-weekend", {
  method: "PATCH",
  body: { weekdays: [], active: true, percent: 10 },
  cookie: ses,
});
check("admin edita oferta automática", offerOn.status === 200 && offerOn.body?.offer?.active === true, offerOn.text.slice(0, 200));
const bootTtOn = await call("/api/bootstrap", { headers: { "x-channel": "tiktok" } });
const ttPkg = bootTtOn.body?.catalog?.[0]?.products?.[0]?.packages?.[0];
check(
  "catálogo TikTok aplica o percentual da oferta",
  bootTtOn.body?.offer?.active === true &&
    bootTtOn.body?.offer?.percent === 10 &&
    !!ttPkg &&
    ttPkg.isOffer === true &&
    ttPkg.priceCents === Math.round((ttPkg.originalPriceCents * 90) / 100),
  JSON.stringify({ offer: bootTtOn.body?.offer, pkg: ttPkg }),
);
const ttOrder = await call("/api/orders", {
  body: { items: [{ packageId: "tt-pkg-tiktok-seguidores-100", quantity: 1 }] },
  cookie: ses,
});
check(
  "pedido TikTok grava o desconto da oferta",
  ttOrder.status === 201 &&
    ttOrder.body?.order?.offerPercent === 10 &&
    ttOrder.body?.order?.offerDiscountCents === 705 - Math.round((705 * 90) / 100) &&
    ttOrder.body?.order?.subtotalCents === Math.round((705 * 90) / 100) &&
    ttOrder.body?.order?.totalCents ===
      Math.round((705 * 90) / 100) - ttOrder.body?.order?.planDiscountCents - ttOrder.body?.order?.couponDiscountCents,
  ttOrder.text.slice(0, 400),
);
check(
  "mensagem do WhatsApp cita a oferta automática",
  String(ttOrder.body?.order?.whatsappMessage).includes("OFERTA AUTOM\u00c1TICA"),
  String(ttOrder.body?.order?.whatsappMessage).slice(0, 300),
);
// Restaura a oferta original: sábado e domingo, 15%.
const offerRestore = await call("/api/admin/offers/offer-tt-weekend", {
  method: "PATCH",
  body: { weekdays: [0, 6], active: true, percent: 15 },
  cookie: ses,
});
check(
  "admin restaura a oferta de fim de semana",
  offerRestore.status === 200 && offerRestore.body?.offer?.percent === 15 && offerRestore.body?.offer?.weekdays?.length === 2,
  offerRestore.text.slice(0, 200),
);
const offerBad = await call("/api/admin/offers", { body: { name: "X", percent: 500 }, cookie: ses });
check("percentual fora da faixa é recusado", offerBad.status === 400, offerBad.text.slice(0, 140));

// Link público do pedido: sem login, sem dados pessoais nem mensagem do WhatsApp.
const publicOrder = await call(`/api/orders/public/${ttOrder.body?.order?.code}`);
check(
  "acompanhamento público do pedido",
  publicOrder.status === 200 &&
    publicOrder.body?.order?.code === ttOrder.body?.order?.code &&
    publicOrder.body?.order?.offerDiscountCents > 0 &&
    publicOrder.body?.order?.customerEmail === undefined &&
    publicOrder.body?.order?.whatsappMessage === undefined,
  publicOrder.text.slice(0, 300),
);

// Mudança de status envia e-mail com o link público.
const statusMails: any[] = [];
const realFetchStatus = globalThis.fetch;
globalThis.fetch = (async (input: any, init: any) => {
  statusMails.push({ url: String(input), body: JSON.parse(init?.body ?? "{}") });
  return new Response(JSON.stringify({ messageId: "status-teste" }), {
    status: 201,
    headers: { "content-type": "application/json" },
  });
}) as any;
const statusPatch = await call(`/api/admin/orders/${ttOrder.body?.order?.code}`, {
  method: "PATCH",
  body: { status: "processing" },
  cookie: ses,
  env: { BREVO_API_KEY: "xkeysib-teste", EMAIL_FROM: "no-reply@postsallay.test", APP_ORIGIN: "https://site.teste" },
});
globalThis.fetch = realFetchStatus;
const statusMail = statusMails.find((m) => m.url.includes("api.brevo.com/v3/smtp/email"));
check(
  "mudança de status envia e-mail ao cliente",
  statusPatch.status === 200 &&
    !!statusMail &&
    statusMail.body?.to?.[0]?.email === EMAIL &&
    String(statusMail.body?.htmlContent).includes(`/pedido/${ttOrder.body?.order?.code}`),
  statusPatch.text.slice(0, 200),
);

/* ------------------- notificações in-app ------------------- */

const notifAnon = await call("/api/notifications");
check("notificações exigem login", notifAnon.status === 401, notifAnon.text.slice(0, 120));

const notifList = await call("/api/notifications", { cookie: ses });
check(
  "mudança de status gera notificação de pedido",
  notifList.status === 200 &&
    Array.isArray(notifList.body?.notifications) &&
    notifList.body.notifications.some((n: any) => n.type === "order" && String(n.title).includes(ttOrder.body?.order?.code)),
  notifList.text.slice(0, 300),
);
const unreadBefore = Number(notifList.body?.unread ?? 0);
const firstNotifId = notifList.body?.notifications?.[0]?.id;
if (firstNotifId) {
  const readOne = await call(`/api/notifications/${firstNotifId}/read`, { method: "POST", cookie: ses });
  check("marcar notificação como lida", readOne.status === 200, readOne.text.slice(0, 120));
}
const notifAfterRead = await call("/api/notifications", { cookie: ses });
check(
  "contagem de não lidas diminui após marcar lida",
  Number(notifAfterRead.body?.unread ?? 0) <= unreadBefore,
  String(notifAfterRead.body?.unread),
);
const readAll = await call("/api/notifications/read-all", { method: "POST", cookie: ses });
check("marcar todas como lidas", readAll.status === 200, readAll.text.slice(0, 120));
const notifAllRead = await call("/api/notifications", { cookie: ses });
check("todas as notificações ficam lidas", Number(notifAllRead.body?.unread ?? 0) === 0, String(notifAllRead.body?.unread));

// Oferta: notificação só em ativação significativa (inativa -> ativa).
const offerOff = await call("/api/admin/offers/offer-tt-weekend", {
  method: "PATCH",
  body: { active: false },
  cookie: ses,
});
check("admin desativa oferta", offerOff.status === 200 && offerOff.body?.offer?.active === false, offerOff.text.slice(0, 120));
const notifBeforeActivation = await call("/api/notifications", { cookie: ses });
const unreadBeforeActivation = Number(notifBeforeActivation.body?.unread ?? 0);
const offerActivate = await call("/api/admin/offers/offer-tt-weekend", {
  method: "PATCH",
  body: { active: true },
  cookie: ses,
});
check("admin reativa oferta", offerActivate.status === 200 && offerActivate.body?.offer?.active === true, offerActivate.text.slice(0, 120));
const notifAfterActivation = await call("/api/notifications", { cookie: ses });
check(
  "reativação da oferta gera notificação",
  Number(notifAfterActivation.body?.unread ?? 0) > unreadBeforeActivation,
  `${notifAfterActivation.body?.unread} > ${unreadBeforeActivation}`,
);
// Edição sem mudança de ativação não gera nova notificação.
const unreadBeforeEdit = Number((await call("/api/notifications", { cookie: ses })).body?.unread ?? 0);
const offerEdit = await call("/api/admin/offers/offer-tt-weekend", {
  method: "PATCH",
  body: { percent: 12 },
  cookie: ses,
});
check("admin edita percentual da oferta", offerEdit.status === 200, offerEdit.text.slice(0, 120));
const unreadAfterEdit = Number((await call("/api/notifications", { cookie: ses })).body?.unread ?? 0);
check(
  "edição sem ativação não gera notificação",
  unreadAfterEdit === unreadBeforeEdit,
  `${unreadAfterEdit} === ${unreadBeforeEdit}`,
);

// Broadcast admin.
const broadcast = await call("/api/admin/notifications/broadcast", {
  method: "POST",
  body: { title: "Novidade de teste", body: "Mensagem de teste", type: "news" },
  cookie: ses,
});
check("admin envia broadcast de notificação", broadcast.status === 200 && broadcast.body?.count >= 1, broadcast.text.slice(0, 200));
const notifBroadcast = await call("/api/notifications", { cookie: ses });
check(
  "broadcast aparece nas notificações do usuário",
  notifBroadcast.body?.notifications?.some((n: any) => n.title === "Novidade de teste"),
  notifBroadcast.text.slice(0, 200),
);

// Restaura oferta original.
await call("/api/admin/offers/offer-tt-weekend", {
  method: "PATCH",
  body: { weekdays: [0, 6], active: true, percent: 15 },
  cookie: ses,
});

/* ------------------- */

// Checkout parado: registra a chegada, lista no admin, envia lembrete e dispensa.
const checkoutTouch = await call("/api/checkout/touch", {
  body: { items: [{ packageId: pkg.id, quantity: 1 }], channel: "instagram" },
  cookie: ses,
});
check("checkout/touch registra a chegada", checkoutTouch.status === 200 && checkoutTouch.body?.ok === true, checkoutTouch.text.slice(0, 200));
sqlite.query("UPDATE checkout_touches SET updated_at = ? WHERE user_id = ?").run(new Date(Date.now() - 20 * 60_000).toISOString(), buyerId);
const abandonList = await call("/api/admin/checkout-abandonments", { cookie: ses });
check(
  "admin lista o checkout parado",
  abandonList.status === 200 && abandonList.body?.items?.some((i: any) => i.userId === buyerId && i.items?.length === 1),
  abandonList.text.slice(0, 300),
);
const remindMails: any[] = [];
const realFetchRemind = globalThis.fetch;
globalThis.fetch = (async (input: any, init: any) => {
  remindMails.push({ url: String(input), body: JSON.parse(init?.body ?? "{}") });
  return new Response(JSON.stringify({ messageId: "remind-teste" }), {
    status: 201,
    headers: { "content-type": "application/json" },
  });
}) as any;
const remind = await call(`/api/admin/checkout-abandonments/${buyerId}/remind`, {
  method: "POST",
  cookie: ses,
  env: { BREVO_API_KEY: "xkeysib-teste", EMAIL_FROM: "no-reply@postsallay.test", APP_ORIGIN: "https://site.teste" },
});
globalThis.fetch = realFetchRemind;
const remindMail = remindMails.find((m) => m.url.includes("api.brevo.com/v3/smtp/email"));
check(
  "lembrete de checkout parado envia e-mail",
  remind.status === 200 && remind.body?.ok === true && !!remindMail && String(remindMail.body?.htmlContent).includes("/checkout"),
  remind.text.slice(0, 200),
);
const dismiss = await call(`/api/admin/checkout-abandonments/${buyerId}/dismiss`, { method: "POST", cookie: ses });
const abandonAfter = await call("/api/admin/checkout-abandonments", { cookie: ses });
check(
  "checkout dispensado sai da lista",
  dismiss.status === 200 && !abandonAfter.body?.items?.some((i: any) => i.userId === buyerId),
  abandonAfter.text.slice(0, 200),
);

// Medição própria: evento público entra no resumo do admin.
const ev1 = await call("/api/events", { body: { name: "page_view", channel: "tiktok", path: "/tiktok" } });
const ev2 = await call("/api/events", { body: { name: "channel_click", channel: "instagram", path: "/tiktok" } });
const evBad = await call("/api/events", { body: { name: "script", channel: "tiktok" } });
const analytics = await call("/api/admin/analytics?days=7", { cookie: ses });
check(
  "eventos alimentam as métricas do admin",
  ev1.status === 200 && ev1.body?.ok === true && ev2.body?.ok === true && evBad.body?.ignored === true,
  `${ev1.text} ${ev2.text} ${evBad.text}`,
);
check(
  "admin/analytics traz visitas, cliques e pacotes",
  analytics.status === 200 &&
    analytics.body?.cards?.visits >= 1 &&
    analytics.body?.cards?.tiktokClicks >= 1 &&
    Array.isArray(analytics.body?.dailyViews) &&
    Array.isArray(analytics.body?.topProducts),
  analytics.text.slice(0, 300),
);

// Backup automático e manual.
const backupOverview = await call("/api/admin/backup", { cookie: ses });
check(
  "backup automático roda e aparece no admin",
  backupOverview.status === 200 &&
    backupOverview.body?.backups?.some((b: any) => b.status === "ok") &&
    typeof backupOverview.body?.healthy === "boolean",
  backupOverview.text.slice(0, 300),
);
const backupNow = await call("/api/admin/backup", { method: "POST", cookie: ses });
check(
  "admin cria backup manual",
  backupNow.status === 201 && backupNow.body?.ok === true && backupNow.body?.rowCount > 0,
  backupNow.text.slice(0, 200),
);
const backupDownload = await call(`/api/admin/backup/${backupNow.body?.id}/download`, { cookie: ses });
check(
  "backup pode ser baixado em JSON",
  backupDownload.status === 200 && backupDownload.text.includes('"profiles"') && backupDownload.text.includes('"orders"'),
  backupDownload.text.slice(0, 120),
);

// Lucro individual: visão por canal, com preço, custo, margem e lucro por unidade.
const unitProfit = await call("/api/admin/unit-profit", { cookie: ses });
const ttCats = unitProfit.body?.channels?.tiktok ?? [];
const ttUnit =
  ttCats?.[0]?.products?.[0]?.packages?.find((p: any) => p.id === "tt-pkg-tiktok-seguidores-100") ??
  ttCats?.[0]?.products?.[0]?.packages?.[0];
check(
  "admin/unit-profit traz TikTok e Instagram",
  unitProfit.status === 200 &&
    Array.isArray(unitProfit.body?.channels?.tiktok) &&
    unitProfit.body?.channels?.tiktok?.length > 0 &&
    unitProfit.body?.channels?.instagram?.length > 0,
  unitProfit.text.slice(0, 300),
);
check(
  "lucro individual calcula preço, custo, margem e lucro líquido",
  !!ttUnit &&
    ttUnit.quantity === 100 &&
    ttUnit.salePriceCents === 705 &&
    ttUnit.distributorCostCents !== null &&
    ttUnit.netProfitCents === ttUnit.salePriceCents - ttUnit.distributorCostCents - ttUnit.extraFeeCents &&
    ttUnit.marginPercent === Math.round((ttUnit.netProfitCents / ttUnit.salePriceCents) * 1000) / 10,
  JSON.stringify(ttUnit),
);

// Página /tiktok com título, descrição e Open Graph próprios.
const tiktokHtml = await call("/tiktok", {
  env: {
    ASSETS: {
      async fetch() {
        return new Response(
          '<!doctype html><html><head><title>Antigo</title><meta name="description" content="antigo" /></head><body>ok</body></html>',
          { status: 200, headers: { "content-type": "text/html" } },
        );
      },
    },
  },
});
check(
  "/tiktok tem título, descrição e canonical próprios",
  tiktokHtml.status === 200 &&
    tiktokHtml.text.includes("Serviços para TikTok") &&
    tiktokHtml.text.includes('rel="canonical"') &&
    tiktokHtml.text.includes("/tiktok") &&
    tiktokHtml.text.includes("og:title"),
  tiktokHtml.text.slice(0, 300),
);

/* --------------------- preferência de rede do assinante -------------------- */

const prefReg = await call("/api/auth/register", {
  body: {
    name: "Assinante Rede",
    email: "rede@postsallay.test",
    password: PASSWORD,
    confirmPassword: PASSWORD,
    instagram: "@rede.teste",
  },
});
const prefSes = prefReg.cookie;
check("cadastro do assinante de teste", prefReg.status === 201 && !!prefSes, prefReg.text.slice(0, 200));
const prefReq = await call("/api/subscriptions", { body: { planId: plan.id }, cookie: prefSes });
const firstPendingId = prefReq.body?.subscription?.pending?.id;
check("assinatura nova aguarda ativação", prefReq.status === 201 && !!firstPendingId, prefReq.text.slice(0, 200));
const prefConfirm = await call(`/api/admin/subscriptions/${firstPendingId}/confirm`, { method: "POST", cookie: ses });
const prefBoot1 = await call("/api/bootstrap", { cookie: prefSes });
check(
  "assinatura ativada pede a escolha da rede no pop-up",
  prefConfirm.status === 200 &&
    prefBoot1.body?.subscription?.preferencePrompt === "initial" &&
    prefBoot1.body?.subscription?.channelPreference === null,
  JSON.stringify(prefBoot1.body?.subscription),
);
const prefChoose = await call("/api/subscriptions/preference", {
  method: "POST",
  body: { mode: "choose", channel: "tiktok" },
  cookie: prefSes,
});
const prefBoot2 = await call("/api/bootstrap", { cookie: prefSes });
check(
  "escolha inicial fica salva e fecha o pop-up",
  prefChoose.status === 200 &&
    String(prefChoose.body?.message).includes("TikTok") &&
    prefBoot2.body?.subscription?.preferencePrompt === null &&
    prefBoot2.body?.subscription?.channelPreference === "tiktok" &&
    prefBoot2.body?.subscription?.channelPreferenceStatus === "chosen",
  prefChoose.text.slice(0, 200),
);
const prefAdmin1 = await call("/api/admin/subscriptions", { cookie: ses });
const prefRow1 = prefAdmin1.body?.subscriptions?.find((s: any) => s.id === firstPendingId);
check(
  "admin mostra a rede escolhida na assinatura",
  prefRow1?.channelPreference === "tiktok" && prefRow1?.channelPreferenceStatus === "chosen",
  JSON.stringify(prefRow1),
);

const renew1 = await call("/api/subscriptions/renew", { body: {}, cookie: prefSes });
const renew1Id = renew1.body?.subscription?.pending?.id;
check(
  "assinatura ativa pode pedir renovação",
  renew1.status === 201 && renew1.body?.subscription?.pending?.changeType === "renewal" && !!renew1Id,
  renew1.text.slice(0, 250),
);
const renew1Confirm = await call(`/api/admin/subscriptions/${renew1Id}/confirm`, { method: "POST", cookie: ses });
const prefBoot3 = await call("/api/bootstrap", { cookie: prefSes });
check(
  "renovação pergunta se mantém ou troca a opção",
  renew1Confirm.status === 200 &&
    prefBoot3.body?.subscription?.preferencePrompt === "renewal" &&
    prefBoot3.body?.subscription?.channelPreference === "tiktok",
  JSON.stringify(prefBoot3.body?.subscription),
);
const prefKeep = await call("/api/subscriptions/preference", {
  method: "POST",
  body: { mode: "keep" },
  cookie: prefSes,
});
const prefAdmin2 = await call("/api/admin/subscriptions", { cookie: ses });
const prefRow2 = prefAdmin2.body?.subscriptions?.find((s: any) => s.id === renew1Id);
check(
  "manter na renovação grava como mantido no admin",
  prefKeep.status === 200 &&
    String(prefKeep.body?.message).includes("mantida") &&
    prefRow2?.channelPreference === "tiktok" &&
    prefRow2?.channelPreferenceStatus === "kept" &&
    prefRow2?.preferencePrompt === null,
  JSON.stringify(prefRow2),
);

const renew2 = await call("/api/subscriptions/renew", { body: {}, cookie: prefSes });
const renew2Id = renew2.body?.subscription?.pending?.id;
await call(`/api/admin/subscriptions/${renew2Id}/confirm`, { method: "POST", cookie: ses });
const prefBoot4 = await call("/api/bootstrap", { cookie: prefSes });
const prefChange = await call("/api/subscriptions/preference", {
  method: "POST",
  body: { mode: "choose", channel: "instagram" },
  cookie: prefSes,
});
const prefAdmin3 = await call("/api/admin/subscriptions", { cookie: ses });
const prefRow3 = prefAdmin3.body?.subscriptions?.find((s: any) => s.id === renew2Id);
check(
  "trocar na renovação atualiza a descrição no admin",
  renew2.status === 201 &&
    prefBoot4.body?.subscription?.preferencePrompt === "renewal" &&
    prefChange.status === 200 &&
    prefRow3?.channelPreference === "instagram" &&
    prefRow3?.channelPreferenceStatus === "changed" &&
    prefRow3?.channelPreferencePrev === "tiktok" &&
    prefRow3?.preferencePrompt === null,
  JSON.stringify(prefRow3),
);
const prefInvalid = await call("/api/subscriptions/preference", {
  method: "POST",
  body: { mode: "keep" },
  cookie: prefSes,
});
check("manter sem renovação pendente é recusado", prefInvalid.status === 400, prefInvalid.text.slice(0, 160));

/* ------------------------------ plano pessoal ----------------------------- */

await call(`/api/admin/subscriptions/${renew2Id}/cancel`, { method: "POST", cookie: ses });
const persOpts = await call("/api/subscriptions/personal/options?network=tiktok");
check(
  "plano pessoal expõe 3 pacotes, 3 opções e taxa de 10% no personalizado",
  persOpts.status === 200 &&
    persOpts.body?.packages?.length === 3 &&
    persOpts.body?.packages?.[0]?.items?.map((i: any) => i.quantity).join(",") === "250,750,7000" &&
    persOpts.body?.addons?.length === 3 &&
    persOpts.body?.custom?.feePercent === 10,
  persOpts.text.slice(0, 300),
);
const pkg1 = persOpts.body?.packages?.[0];
const quotePkg = await call("/api/subscriptions/personal/quote", {
  method: "POST",
  body: { network: "tiktok", mode: "packages", packageId: "pacote-1", addons: [] },
});
check(
  "pacote 1 do plano pessoal calcula o valor base",
  quotePkg.status === 200 &&
    quotePkg.body?.quote?.baseCents > 0 &&
    quotePkg.body?.quote?.baseCents === pkg1?.baseCents &&
    quotePkg.body?.quote?.totalCents === pkg1?.baseCents,
  quotePkg.text.slice(0, 200),
);
const basePkg = Number(pkg1?.baseCents ?? 0);
const addonEach = Math.round((basePkg * 10) / 100);
const quoteAddons = await call("/api/subscriptions/personal/quote", {
  method: "POST",
  body: { network: "tiktok", mode: "packages", packageId: "pacote-1", addons: ["renewal", "discounts", "group"] },
});
check(
  "cada opção adicional soma 10% ao valor final",
  quoteAddons.status === 200 &&
    quoteAddons.body?.quote?.addons?.length === 3 &&
    quoteAddons.body?.quote?.totalPercent === 30 &&
    quoteAddons.body?.quote?.totalCents === basePkg + addonEach * 3,
  quoteAddons.text.slice(0, 250),
);
const quoteCustom = await call("/api/subscriptions/personal/quote", {
  method: "POST",
  body: { network: "instagram", mode: "custom", services: { followers: 200, likes: 500, views: 3000 }, addons: [] },
});
const customBase = Number(quoteCustom.body?.quote?.baseCents ?? 0);
check(
  "personalizado calcula os serviços e adiciona 10% no valor final",
  quoteCustom.status === 200 &&
    quoteCustom.body?.quote?.items?.length === 3 &&
    customBase > 0 &&
    quoteCustom.body?.quote?.feePercent === 10 &&
    quoteCustom.body?.quote?.feeCents === Math.round((customBase * 10) / 100) &&
    quoteCustom.body?.quote?.totalCents === customBase + Math.round((customBase * 10) / 100),
  quoteCustom.text.slice(0, 250),
);
const quoteCustomEmpty = await call("/api/subscriptions/personal/quote", {
  method: "POST",
  body: { network: "instagram", mode: "custom", services: {}, addons: [] },
});
check("personalizado sem serviços é recusado", quoteCustomEmpty.status === 400, quoteCustomEmpty.text.slice(0, 160));
const quoteBadQty = await call("/api/subscriptions/personal/quote", {
  method: "POST",
  body: { network: "instagram", mode: "custom", services: { followers: 50 }, addons: [] },
});
check("personalizado fora dos passos é recusado", quoteBadQty.status === 400, quoteBadQty.text.slice(0, 160));

const persCreate = await call("/api/subscriptions/personal", {
  method: "POST",
  body: { network: "tiktok", mode: "packages", packageId: "pacote-1", addons: ["renewal"] },
  cookie: prefSes,
});
const persPending = persCreate.body?.subscription?.pending;
const persPrice = basePkg + addonEach;
check(
  "assinatura do plano pessoal é criada aguardando pagamento",
  persCreate.status === 201 &&
    persPending?.planName === "Plano Pessoal" &&
    persPending?.priceCents === persPrice &&
    persPending?.personalNetwork === "tiktok" &&
    persPending?.personalMode === "packages" &&
    persPending?.payments?.[0]?.amountCents === persPrice &&
    String(persPending?.personalDescription).includes("TikTok") &&
    String(persPending?.personalDescription).includes("Pacote 1") &&
    String(persPending?.personalDescription).includes("Renovação inclusa"),
  persCreate.text.slice(0, 400),
);
const persId = persPending?.id;
await call(`/api/admin/subscriptions/${persId}/confirm`, { method: "POST", cookie: ses });
const persAdmin = await call("/api/admin/subscriptions", { cookie: ses });
const persRow = persAdmin.body?.subscriptions?.find((s: any) => s.id === persId);
const persBoot = await call("/api/bootstrap", { cookie: prefSes });
check(
  "admin mostra a descrição do plano pessoal e a rede escolhida",
  persRow?.personal?.mode === "packages" &&
    persRow?.personal?.addons?.includes("renewal") &&
    String(persRow?.personal?.description).includes("Renovação inclusa") &&
    persRow?.channelPreference === "tiktok" &&
    persRow?.channelPreferenceStatus === "chosen" &&
    persRow?.preferencePrompt === null,
  JSON.stringify(persRow),
);
check(
  "plano pessoal ativo não reabre o pop-up de rede",
  persBoot.body?.subscription?.planName === "Plano Pessoal" &&
    persBoot.body?.subscription?.isPersonal === true &&
    persBoot.body?.subscription?.preferencePrompt === null &&
    persBoot.body?.subscription?.channelPreference === "tiktok" &&
    String(persBoot.body?.subscription?.personalDescription).includes("Total:"),
  JSON.stringify(persBoot.body?.subscription),
);
const persRenew = await call("/api/subscriptions/renew", { body: {}, cookie: prefSes });
const persRenewPending = persRenew.body?.subscription?.pending;
check(
  "renovação do plano pessoal mantém o valor e a descrição",
  persRenew.status === 201 &&
    persRenewPending?.changeType === "renewal" &&
    persRenewPending?.priceCents === persPrice &&
    String(persRenewPending?.personalDescription).includes("Renovação inclusa"),
  persRenew.text.slice(0, 300),
);
await call(`/api/admin/subscriptions/${persRenewPending?.id}/confirm`, { method: "POST", cookie: ses });
const persAdmin2 = await call("/api/admin/subscriptions", { cookie: ses });
const persRow2 = persAdmin2.body?.subscriptions?.find((s: any) => s.id === persRenewPending?.id);
check(
  "renovação do plano pessoal fica como mantida no admin",
  persRow2?.channelPreference === "tiktok" &&
    persRow2?.channelPreferenceStatus === "kept" &&
    persRow2?.preferencePrompt === null,
  JSON.stringify(persRow2),
);
const persOptionsBad = await call("/api/subscriptions/personal/options?network=facebook");
check("rede inválida no plano pessoal é recusada", persOptionsBad.status === 400, persOptionsBad.text.slice(0, 160));

/* --------------- renovação mantém o preço contratado por canal --------------- */

// A renovação usa o preço gravado na assinatura ativa, não o preço do canal
// em que o cliente está no momento da renovação.
const essencialId = (sqlite.query("SELECT id FROM subscription_plans WHERE slug = 'essencial'").get() as any)?.id;
check("plano essencial disponível", !!essencialId, String(essencialId));

const ttReg = await call("/api/auth/register", {
  body: {
    name: "Assinante TikTok",
    email: "renova.tiktok@postsallay.test",
    password: PASSWORD,
    confirmPassword: PASSWORD,
    instagram: "@renova.tiktok",
  },
});
check("cadastro do assinante TikTok", ttReg.status === 201 && !!ttReg.cookie, ttReg.text.slice(0, 200));
const ttSub = await call("/api/subscriptions", {
  body: { planId: essencialId },
  cookie: ttReg.cookie,
  headers: { "x-channel": "tiktok" },
});
const ttSubId = ttSub.body?.subscription?.pending?.id;
check(
  "assinatura TikTok grava o preço do canal (4499)",
  ttSub.status === 201 && ttSub.body?.subscription?.pending?.priceCents === 4499,
  ttSub.text.slice(0, 250),
);
await call(`/api/admin/subscriptions/${ttSubId}/confirm`, { method: "POST", cookie: ses });
const ttRenew = await call("/api/subscriptions/renew", {
  body: {},
  cookie: ttReg.cookie,
  headers: { "x-channel": "instagram" },
});
const ttRenewId = ttRenew.body?.subscription?.pending?.id;
const ttRenewRow = ttRenewId
  ? (sqlite.query("SELECT price_cents FROM subscriptions WHERE id = ?").get(ttRenewId) as any)
  : null;
check(
  "renovação no TikTok mantém 4499 mesmo com o canal Instagram",
  ttRenew.status === 201 &&
    ttRenew.body?.subscription?.pending?.changeType === "renewal" &&
    ttRenew.body?.subscription?.pending?.priceCents === 4499 &&
    ttRenew.body?.subscription?.pending?.payments?.[0]?.amountCents === 4499 &&
    ttRenewRow?.price_cents === 4499,
  JSON.stringify({ text: ttRenew.text.slice(0, 250), row: ttRenewRow }),
);

// Conta criada direto no banco para não disputar o limite de cadastros.
const igNow = new Date().toISOString();
const igHash = (sqlite.query("SELECT password_hash h FROM profiles WHERE id = 'legado-1'").get() as any).h;
sqlite
  .query(
    `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, created_at, updated_at)
     VALUES ('renova-ig', 'Assinante Instagram', 'renova.instagram@postsallay.test', ?, 'renova.instagram', 'user', 'active', ?, ?)`,
  )
  .run(igHash, igNow, igNow);
sqlite
  .query("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES ('token-renova-ig', 'renova-ig', ?, ?)")
  .run(igNow, new Date(Date.now() + 86400_000).toISOString());
const igCookie = "postsallay_session=token-renova-ig";
const igSub = await call("/api/subscriptions", {
  body: { planId: essencialId },
  cookie: igCookie,
  headers: { "x-channel": "instagram" },
});
const igSubId = igSub.body?.subscription?.pending?.id;
check(
  "assinatura Instagram grava o preço do banco (2490)",
  igSub.status === 201 && igSub.body?.subscription?.pending?.priceCents === 2490,
  igSub.text.slice(0, 250),
);
await call(`/api/admin/subscriptions/${igSubId}/confirm`, { method: "POST", cookie: ses });
const igRenew = await call("/api/subscriptions/renew", {
  body: {},
  cookie: igCookie,
  headers: { "x-channel": "tiktok" },
});
const igRenewId = igRenew.body?.subscription?.pending?.id;
const igRenewRow = igRenewId
  ? (sqlite.query("SELECT price_cents FROM subscriptions WHERE id = ?").get(igRenewId) as any)
  : null;
check(
  "renovação no Instagram mantém 2490 mesmo com o canal TikTok",
  igRenew.status === 201 &&
    igRenew.body?.subscription?.pending?.changeType === "renewal" &&
    igRenew.body?.subscription?.pending?.priceCents === 2490 &&
    igRenew.body?.subscription?.pending?.payments?.[0]?.amountCents === 2490 &&
    igRenewRow?.price_cents === 2490,
  JSON.stringify({ text: igRenew.text.slice(0, 250), row: igRenewRow }),
);

/* --------------------------- troca e reset de senha ------------------------ */

const forgotUnknown = await call("/api/auth/forgot", { body: { email: "ninguem@postsallay.test" } });
check(
  "recuperação não revela se a conta existe",
  forgotUnknown.status === 200 && forgotUnknown.body?.resetUrl === null,
  forgotUnknown.text.slice(0, 200),
);
const forgot = await call("/api/auth/forgot", { body: { email: EMAIL } });
check("recuperação 200", forgot.status === 200 && forgot.body?.ok === true, forgot.text.slice(0, 200));

const resetToken = (sqlite.query("SELECT token FROM password_resets WHERE user_id = ? ORDER BY created_at DESC").get(buyerId) as any)?.token;
check("recuperação grava o token", !!resetToken, String(resetToken));

const doReset = await call("/api/auth/reset", { body: { token: resetToken, password: "ResetadaForte2026" } });
check("reset 200", doReset.status === 200, doReset.text.slice(0, 200));
const resetAgain = await call("/api/auth/reset", { body: { token: resetToken, password: "OutraForte2026" } });
check("link de reset só funciona uma vez", resetAgain.status === 400, resetAgain.text.slice(0, 160));

const loginReset = await call("/api/auth/login", { body: { email: EMAIL, password: "ResetadaForte2026" } });
check("login com a senha nova", loginReset.status === 200 && !!loginReset.cookie, loginReset.text.slice(0, 160));
const hashAfterReset = (sqlite.query("SELECT password_hash h FROM profiles WHERE id = ?").get(buyerId) as any).h;
check("senha nova é PBKDF2", hashAfterReset.startsWith("pbkdf2$"), hashAfterReset.slice(0, 12));

const oldLogin = await call("/api/auth/login", { body: { email: EMAIL, password: "NovaSenha2026" } });
check("senha antiga não entra mais", oldLogin.status === 401, oldLogin.text.slice(0, 120));

/* ------------------------------ e-mail de reset ---------------------------- */

const mailCalls: { url: string; init: any }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init: any) => {
  mailCalls.push({ url: String(input), init });
  return new Response(JSON.stringify({ id: "mail-teste" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}) as any;

const forgotEmail = await call("/api/auth/forgot", {
  body: { email: EMAIL },
  env: {
    BREVO_API_KEY: "xkeysib-teste",
    EMAIL_FROM: "no-reply@postsallay.test",
    EMAIL_FROM_NAME: "postsallay",
    APP_ORIGIN: "https://site.teste",
  },
});
globalThis.fetch = realFetch;

const mail = mailCalls.find((m) => m.url.includes("api.brevo.com/v3/smtp/email"));
check("recuperação envia e-mail pela Brevo", forgotEmail.status === 200 && !!mail, forgotEmail.text.slice(0, 200));
const payload = mail ? JSON.parse(mail.init.body) : null;
check("e-mail vai para o dono da conta", payload?.to?.[0]?.email === EMAIL, JSON.stringify(payload?.to));
check("remetente sai da configuração", payload?.sender?.email === "no-reply@postsallay.test", JSON.stringify(payload?.sender));
check("chave vai no cabeçalho api-key", mail?.init?.headers?.["api-key"] === "xkeysib-teste", JSON.stringify(mail?.init?.headers));
check(
  "e-mail tem o link no APP_ORIGIN",
  String(payload?.htmlContent).includes("https://site.teste/redefinir-senha?token=") &&
    String(payload?.textContent).includes("https://site.teste/redefinir-senha?token="),
  String(payload?.htmlContent).slice(0, 160),
);
const mailToken = /token=([a-f0-9]+)/.exec(String(payload?.htmlContent))?.[1];
check("token do e-mail existe no banco", !!mailToken && !!sqlite.query("SELECT token FROM password_resets WHERE token = ?").get(mailToken), String(mailToken));
check("resposta nunca traz o token", !forgotEmail.text.includes(String(mailToken)), forgotEmail.text.slice(0, 160));
check("resposta avisa que o envio está configurado", forgotEmail.body?.emailDeliveryConfigured === true, forgotEmail.text.slice(0, 160));

// Sem APP_ORIGIN o link usa a origem fixa, nunca o Host da requisição.
mailCalls.length = 0;
globalThis.fetch = (async (input: any, init: any) => {
  mailCalls.push({ url: String(input), init });
  return new Response(JSON.stringify({ messageId: "mail-teste" }), {
    status: 201,
    headers: { "content-type": "application/json" },
  });
}) as any;
const forgotFixed = await call("/api/auth/forgot", {
  body: { email: EMAIL },
  env: { BREVO_API_KEY: "xkeysib-teste", EMAIL_FROM: "no-reply@postsallay.test" },
});
globalThis.fetch = realFetch;
const fixedPayload = mailCalls[0] ? JSON.parse(mailCalls[0].init.body) : null;
check("origem fixa no link sem APP_ORIGIN", forgotFixed.status === 200 && !!fixedPayload, forgotFixed.text.slice(0, 160));
check(
  "link não depende do Host da requisição",
  String(fixedPayload?.htmlContent).includes("https://cineflux-7wtm2u.freebuff.site/redefinir-senha?token=") &&
    !String(fixedPayload?.htmlContent).includes("127.0.0.1"),
  String(fixedPayload?.htmlContent).slice(0, 160),
);

// Provedor fora do ar: a rota responde igual, sem token, e registra a falha.
sqlite.query("DELETE FROM rate_limits").run();
globalThis.fetch = (async () =>
  new Response(JSON.stringify({ code: "unauthorized", message: "Key not found" }), {
    status: 401,
    headers: { "content-type": "application/json" },
  })) as any;
const forgotFail = await call("/api/auth/forgot", {
  body: { email: EMAIL },
  env: { BREVO_API_KEY: "xkeysib-errada", EMAIL_FROM: "no-reply@postsallay.test" },
});
globalThis.fetch = realFetch;
check("falha do provedor mantém 200", forgotFail.status === 200 && forgotFail.body?.ok === true, forgotFail.text.slice(0, 200));
check(
  "falha do provedor não vaza token",
  !forgotFail.text.includes("redefinir-senha") && !/\btoken\b/i.test(forgotFail.text) && forgotFail.body?.resetUrl === null,
  forgotFail.text.slice(0, 200),
);
const failureLog = sqlite
  .query("SELECT details FROM admin_logs WHERE action = 'auth.forgot' ORDER BY created_at DESC, rowid DESC LIMIT 1")
  .get() as any;
check(
  "falha do provedor grava canal email-failed",
  !!failureLog && JSON.parse(failureLog.details ?? "{}").channel === "email-failed",
  String(failureLog?.details),
);
check(
  "token é gravado mesmo com falha no envio",
  !!(sqlite
    .query("SELECT token FROM password_resets WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
    .get(buyerId) as any),
);

/* --------------------------------- fim ------------------------------------ */

sqlite.close();
console.log(failures === 0 ? "\nTODOS OS TESTES PASSARAM" : `\n${failures} FALHARAM`);
process.exit(failures === 0 ? 0 : 1);
