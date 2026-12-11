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
  opts: { method?: string; body?: unknown; cookie?: string | null; origin?: string } = {},
): Promise<Result> => {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.origin) headers.origin = opts.origin;
  const res = await worker.fetch(
    new Request(`http://127.0.0.1${path}`, {
      method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
    { DB: fakeD1, ASSETS: assets } as any,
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
const upgraded = (sqlite.query("SELECT password_hash h FROM profiles WHERE id = 'legado-1'").get() as any).h;
check("hash argon2 migrado para PBKDF2 no login", upgraded.startsWith("pbkdf2$"), upgraded.slice(0, 20));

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

/* --------------------------------- fim ------------------------------------ */

sqlite.close();
console.log(failures === 0 ? "\nTODOS OS TESTES PASSARAM" : `\n${failures} FALHARAM`);
process.exit(failures === 0 ? 0 : 1);
