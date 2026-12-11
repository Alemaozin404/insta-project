import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { Hono } from "hono";
import { DEFAULT_POINTS, xpToReach } from "./gamification-core";
import { LEVEL_REWARD_VALID_DAYS } from "./coupon-core";

/**
 * Cupom de recompensa por nível: deve ser emitido no momento em que o XP é
 * concedido (sem abrir a lista de cupons) e nunca duplicar o mesmo marco.
 */

const TEST_DB = "./data/test-level-reward.db";
process.env.DB_PATH = TEST_DB;

const USER = "u-level-reward";
const SESSION = "session-level-reward";
const MILESTONE = 10;
const MILESTONE_XP = xpToReach(MILESTONE);

let db: typeof import("./db");
let app: Hono;
let validateCoupon: typeof import("./core").validateCoupon;

const cookie = () => ({ cookie: `postsallay_session=${SESSION}` });

const levelCoupons = () =>
  db.q<{ code: string; value: number; rarity: string | null; ends_at: string | null }>(
    "SELECT code, value, rarity, ends_at FROM coupons WHERE distribution = 'level'",
  );

const milestoneGrants = () =>
  db.q<{ milestone_level: number; status: string }>(
    "SELECT milestone_level, status FROM coupon_grants WHERE user_id = ? AND milestone_level IS NOT NULL",
    USER,
  );

const explore = () =>
  app.request("http://127.0.0.1/api/gamification/explore", {
    method: "POST",
    headers: { ...cookie(), "content-type": "application/json" },
    body: JSON.stringify({ path: "/catalogo" }),
  });

const myCoupons = () => app.request("http://127.0.0.1/api/coupons/mine", { headers: cookie() });

function removeDb() {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(`${TEST_DB}${suffix}`, { force: true });
}

beforeAll(async () => {
  removeDb();
  db = await import("./db");
  await db.seed();
  const { gamification } = await import("./gamification");
  const { couponUser } = await import("./coupons");
  ({ validateCoupon } = await import("./core"));

  app = new Hono();
  app.route("/api/gamification", gamification);
  app.route("/api", couponUser);

  const t = new Date().toISOString();
  db.run(
    `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, created_at, updated_at)
     VALUES (?, 'Nivel', 'nivel@postsallay.test', 'x', 'nivel.teste', 'user', 'active', ?, ?)`,
    USER,
    t,
    t,
  );
  db.run(
    "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    SESSION,
    USER,
    t,
    new Date(Date.now() + 86_400_000).toISOString(),
  );
  // Histórico antigo (fora das janelas diária/semanal) a uma descoberta do marco.
  const past = new Date(Date.now() - 8 * 86_400_000).toISOString();
  db.run(
    "INSERT INTO gamification_events (id, user_id, kind, event_key, points, detail, created_at) VALUES ('seed-xp', ?, 'custom', 'test:seed', ?, 'XP inicial', ?)",
    USER,
    MILESTONE_XP - DEFAULT_POINTS.explore,
    past,
  );
});

afterAll(() => {
  // No Windows o arquivo só pode ser removido com a conexão fechada.
  try {
    db.db.close();
    removeDb();
  } catch {}
});

describe("cupom de recompensa por nível", () => {
  test("emite o cupom ao cruzar o marco, sem abrir a lista de cupons", async () => {
    expect(levelCoupons()).toHaveLength(0);

    const res = await explore();
    expect(res.status).toBe(200);
    expect((await res.json()).awarded).toBe(true);

    const [coupon] = levelCoupons();
    expect(coupon.code.startsWith(`NV${MILESTONE}-`)).toBe(true);
    expect([5, 10, 15]).toContain(coupon.value);
    expect(["comum", "raro", "epico"]).toContain(coupon.rarity as string);
    expect(milestoneGrants()).toEqual([{ milestone_level: MILESTONE, status: "available" }]);

    // E já aparece na lista do usuário, com a raridade sorteada.
    const listed = (await (await myCoupons()).json()).coupons.find(
      (item: any) => item.code === coupon.code,
    );
    expect(listed?.rarity).toBe(coupon.rarity);
    expect(listed?.status).toBe("available");
  });

  test("não duplica o cupom em nova concessão, nova consulta ou ao abrir a lista", async () => {
    await explore(); // mesmo caminho: duplicado, não concede XP
    await app.request("http://127.0.0.1/api/gamification/me", { headers: cookie() });
    await myCoupons();

    expect(levelCoupons()).toHaveLength(1);
    expect(milestoneGrants()).toHaveLength(1);
  });

  test("expira depois da validade e deixa de ser aceito", async () => {
    const [coupon] = levelCoupons();
    expect(coupon.ends_at).toBeTruthy();
    const daysLeft = (Date.parse(coupon.ends_at as string) - Date.now()) / 86_400_000;
    expect(daysLeft).toBeGreaterThan(LEVEL_REWARD_VALID_DAYS - 1);
    expect(daysLeft).toBeLessThanOrEqual(LEVEL_REWARD_VALID_DAYS);

    const listed = (await (await myCoupons()).json()).coupons[0];
    expect(listed.status).toBe("available");

    // Vence: a lista mostra `expired` e o checkout recusa o código.
    db.run(
      "UPDATE coupons SET ends_at = ? WHERE distribution = 'level'",
      new Date(Date.now() - 1000).toISOString(),
    );
    const expired = (await (await myCoupons()).json()).coupons[0];
    expect(expired.status).toBe("expired");
    expect(() =>
      validateCoupon(coupon.code, { id: USER } as any, null, []),
    ).toThrow("Este cupom expirou.");
  });
});
