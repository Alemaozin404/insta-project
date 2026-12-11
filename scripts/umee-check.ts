/**
 * Verificação de integração do UMEE.
 *
 * Roda contra um banco SQLite temporário (nunca ./data/app.db) e exercita:
 * registro, pedido confirmado, XP no servidor, idempotência, limite de seções,
 * preferências, administração, conquistas e desafios.
 *
 * Uso: bun scripts/umee-check.ts
 */

import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";

const dbPath = join(tmpdir(), `umee-check-${Date.now()}.db`);
process.env.DB_PATH = dbPath;
process.env.ADMIN_EMAIL = "umee-admin@test.local";
process.env.ADMIN_PASSWORD = "Admin@Teste123";
process.env.NODE_ENV = "test";

const { default: server } = await import("../server/index");
// Conexão própria ao MESMO arquivo temporário: não depende do cache de módulos.
const sqlite = new Database(dbPath);
// A verificação original cobre progressão; os limites têm verificação dedicada.
sqlite
  .query(
    "UPDATE gamification_settings SET daily_cap = 5000, weekly_cap = 20000, category_caps_json = '{}', activities_json = ?",
  )
  .run('{"explore":true,"order":true,"subscription":true,"profile":true}');

let cookie = "";
let adminCookie = "";
let checks = 0;

function ok(condition: unknown, label: string): void {
  checks += 1;
  if (!condition) throw new Error(`FALHOU: ${label}`);
  console.log(`  ok  ${label}`);
}

async function call(
  path: string,
  options: { method?: string; body?: unknown; auth?: "user" | "admin" | "none" } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const auth = options.auth ?? "user";
  const session = auth === "admin" ? adminCookie : auth === "user" ? cookie : "";
  if (session) headers.cookie = session;
  const res = await server.fetch(
    new Request(`http://localhost${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
  );
  const data: any = await res.json().catch(() => null);
  const rawCookie = res.headers.get("set-cookie") ?? "";
  const sessionCookie = rawCookie.match(/postsallay_session=[^;]+/)?.[0] ?? "";
  return { status: res.status, data, sessionCookie };
}

try {
  console.log("UMEE — verificação de integração\n");

  const anon = await call("/api/gamification/me", { auth: "none" });
  ok(anon.status === 401, "progresso exige autenticação");

  const register = await call("/api/auth/register", {
    method: "POST",
    auth: "none",
    body: {
      name: "Usuária UMEE",
      email: `umee-${Date.now()}@test.local`,
      password: "Senha@Teste123",
      instagram: "@umee.teste",
    },
  });
  ok(register.status === 201, "registro cria conta e sessão");
  cookie = register.sessionCookie;
  ok(!!cookie, "cookie de sessão recebido");

  const pkg = sqlite.query<{ id: string }, []>("SELECT id FROM catalog_packages WHERE active = 1 ORDER BY sort_order LIMIT 1").get();
  ok(!!pkg, "catálogo possui pacote ativo");
  if (!pkg) throw new Error("Sem pacote ativo para o teste.");

  const order = await call("/api/orders", {
    method: "POST",
    body: { items: [{ packageId: pkg!.id, quantity: 1 }] },
  });
  ok(order.status === 201 || order.status === 200, "pedido criado");
  const code = order.data?.order?.code;
  ok(!!code, "pedido retorna código");
  sqlite.query("UPDATE orders SET status = 'completed', updated_at = datetime('now') WHERE code = ?").run(code);

  const first = await call("/api/gamification/me");
  ok(first.status === 200, "estado do progresso carrega");
  const profileAchievement = first.data.achievements.find((a: any) => a.id === "profile-complete");
  const orderAchievement = first.data.achievements.find((a: any) => a.id === "first-order");
  ok(profileAchievement?.unlocked === true, "perfil completo desbloqueia conquista");
  ok(orderAchievement?.unlocked === true, "pedido confirmado desbloqueia conquista");
  ok(first.data.progress.xp >= 100, "XP vem de eventos e conquistas do servidor");
  const xpAfterOrder = first.data.progress.xp;

  const fake = await call("/api/gamification/explore", {
    method: "POST",
    body: { path: "/catalogo", points: 99999, xp: 99999 },
  });
  ok(fake.status === 200 && fake.data.awarded === true, "primeira descoberta pontua");
  ok(fake.data.state.progress.xp === xpAfterOrder + 8, "pontos enviados pelo cliente são ignorados");
  const xpAfterExplore = fake.data.state.progress.xp;

  const duplicate = await call("/api/gamification/explore", { method: "POST", body: { path: "/catalogo" } });
  ok(duplicate.status === 200 && duplicate.data.duplicate === true, "mesma seção não pontua duas vezes");
  ok(duplicate.data.state.progress.xp === xpAfterExplore, "XP não duplica");

  const blocked = await call("/api/gamification/explore", { method: "POST", body: { path: "/checkout" } });
  ok(blocked.status === 400, "rota privada é recusada");

  const pref = await call("/api/gamification/preferences", { method: "PATCH", body: { enabled: false } });
  ok(pref.status === 200 && pref.data.enabled === false, "usuária pode desativar a gamificação");
  const disabled = await call("/api/gamification/explore", { method: "POST", body: { path: "/planos" } });
  ok(disabled.data.awarded === false && disabled.data.reason === "disabled", "desativada, não concede XP");
  await call("/api/gamification/preferences", { method: "PATCH", body: { enabled: true, notifications: true } });

  const adminLogin = await call("/api/auth/login", {
    method: "POST",
    auth: "none",
    body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  });
  ok(adminLogin.status === 200, "login administrativo");
  adminCookie = adminLogin.sessionCookie;

  const overview = await call("/api/admin/gamification", { auth: "admin" });
  ok(overview.status === 200 && overview.data.metrics.totalUsers >= 1, "painel administrativo carrega métricas");
  const adminAsUser = await call("/api/gamification/me", { auth: "admin" });
  ok(adminAsUser.status === 200, "rota de usuário e admin não colidem");

  const settings = await call("/api/admin/gamification/settings", {
    method: "PUT",
    auth: "admin",
    body: { points: { explore: 12 }, dailyCap: 2000, weeklyCap: 20000 },
  });
  ok(settings.status === 200, "admin altera pontuação");
  const settingsOverview = await call("/api/admin/gamification", { auth: "admin" });
  ok(settingsOverview.data.settings.points.explore === 12, "pontuação salva no servidor");
  const afterSettings = await call("/api/gamification/me");
  ok(afterSettings.data.points.explore === 12 && afterSettings.data.dailyCap === 2000 && afterSettings.data.weeklyCap === 20000, "configuração chega ao usuário");

  const challenge = await call("/api/admin/gamification/challenges", {
    method: "POST",
    auth: "admin",
    body: {
      title: "Desafio de verificação",
      description: "Descubra uma nova seção",
      kind: "custom",
      metric: "explore",
      target: 1,
      xp: 20,
      days: 2,
    },
  });
  ok(challenge.status === 201, "admin cria desafio");
  const challengeId = challenge.data.id;

  const achievement = await call("/api/admin/gamification/achievements", {
    method: "POST",
    auth: "admin",
    body: { id: "teste-umee", title: "Conquista de teste", description: "Criada no teste", metric: "events", target: 1, xp: 5 },
  });
  ok(achievement.status === 201, "admin cria conquista personalizada");

  const custom = await call("/api/gamification/me");
  const customUnlocked = custom.data.achievements.find((a: any) => a.id === "teste-umee");
  ok(customUnlocked?.unlocked === true, "conquista personalizada desbloqueia no servidor");

  const xpBeforeChallenge = custom.data.progress.xp;
  const exploreForChallenge = await call("/api/gamification/explore", { method: "POST", body: { path: "/termos" } });
  ok(
    exploreForChallenge.data.state.progress.xp === xpBeforeChallenge + 12 + 20,
    "desafio concluído concede XP uma única vez",
  );
  ok(
    exploreForChallenge.data.state.challenges.some((item: any) => item.id === challengeId && item.completed),
    "desafio aparece concluído no estado",
  );

  const deactivate = await call(`/api/admin/gamification/challenges/${challengeId}`, {
    method: "PATCH",
    auth: "admin",
    body: { active: false },
  });
  ok(deactivate.status === 200, "admin desativa campanha");
  const afterDeactivate = await call("/api/admin/gamification", { auth: "admin" });
  ok(
    afterDeactivate.data.challenges.find((item: any) => item.id === challengeId)?.active === 0,
    "desafio desativado deixa de aparecer como ativo",
  );

  const overviewFinal = await call("/api/admin/gamification", { auth: "admin" });
  ok(overviewFinal.data.recent.some((event: any) => event.kind === "explore"), "histórico auditável registra eventos");
  ok(
    overviewFinal.data.achievements.some((item: any) => item.id === "teste-umee"),
    "conquista aparece no painel",
  );

  console.log(`\n${checks} verificações passaram.`);
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  sqlite.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      rmSync(dbPath + suffix, { force: true });
    } catch {
      /* arquivo temporário pode não existir */
    }
  }
}
