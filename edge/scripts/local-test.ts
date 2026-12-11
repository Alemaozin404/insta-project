// Teste local da API de borda: roda o worker contra um D1 falso em SQLite.
//
// Uso: bun edge/scripts/local-test.ts

import { Database } from "bun:sqlite";
import { rmSync } from "node:fs";

const FILE = "./tmp/edge/local-test.db";
rmSync(FILE, { force: true });
rmSync(`${FILE}-wal`, { force: true });
rmSync(`${FILE}-shm`, { force: true });

const sqlite = new Database(FILE, { create: true });
sqlite.exec("PRAGMA journal_mode = WAL;");

// D1 falso: mesma superfície usada por edge/db.ts.
const fakeD1 = {
  prepare(sql: string) {
    return {
      async run() {
        const stmt = sqlite.query(sql);
        const info = stmt.run();
        return { meta: { changes: info.changes } };
      },
      bind(...params: unknown[]) {
        return {
          async all() {
            const stmt = sqlite.query(sql);
            const results = stmt.all(...(params as any[]));
            return { results };
          },
          async first() {
            const stmt = sqlite.query(sql);
            return stmt.get(...(params as any[])) ?? null;
          },
          async run() {
            const stmt = sqlite.query(sql);
            const info = stmt.run(...(params as any[]));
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

const call = async (path: string) => {
  const res = await worker.fetch(new Request(`http://127.0.0.1${path}`), { DB: fakeD1, ASSETS: assets } as any);
  const text = await res.text();
  return { status: res.status, text };
};

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures++;
};

const health = await call("/api/health");
check("health 200 JSON", health.status === 200 && JSON.parse(health.text).ok === true, health.text);

const boot = await call("/api/bootstrap");
const body = JSON.parse(boot.text);
check("bootstrap 200", boot.status === 200, boot.text.slice(0, 200));
check("settings vem do D1", typeof body.settings?.platformName === "string" && body.settings.platformName.length > 0, JSON.stringify(body.settings)?.slice(0, 120));
check("catálogo tem categorias", Array.isArray(body.catalog) && body.catalog.length > 0, String(body.catalog?.length));
check(
  "catálogo tem pacotes com preço em centavos",
  body.catalog?.[0]?.products?.[0]?.packages?.[0]?.priceCents > 0,
  JSON.stringify(body.catalog?.[0]?.products?.[0]?.packages?.[0]),
);
check("planos ativos", Array.isArray(body.plans) && body.plans.length > 0, String(body.plans?.length));
check("faq é lista", Array.isArray(body.faq), typeof body.faq);
check("regras de preço", body.pricing?.essentialDiscount === 5 || typeof body.pricing?.essentialDiscount === "number", JSON.stringify(body.pricing));
check("user nulo nesta etapa", body.user === null, String(body.user));

const counts = {
  categorias: (sqlite.query("SELECT COUNT(*) c FROM catalog_categories").get() as any).c,
  produtos: (sqlite.query("SELECT COUNT(*) c FROM catalog_products").get() as any).c,
  pacotes: (sqlite.query("SELECT COUNT(*) c FROM catalog_packages").get() as any).c,
};
console.log("linhas no D1 de teste:", counts);
check("seed gravou categorias", counts.categorias > 0, JSON.stringify(counts));
check("seed gravou pacotes", counts.pacotes > 0, JSON.stringify(counts));

const again = await call("/api/bootstrap");
check("seed é idempotente", again.status === 200 && JSON.parse(again.text).catalog.length === body.catalog.length, again.text.slice(0, 120));

const marker = sqlite.query("SELECT COUNT(*) c FROM schema_migrations WHERE name = 'edge_d1_schema_v1'").get() as any;
check("marcador de schema único", marker.c === 1, String(marker.c));

const missing = await call("/api/nao-existe");
check("rota desconhecida devolve JSON 404", missing.status === 404 && JSON.parse(missing.text).error, missing.text);

const page = await call("/catalogo");
check("spa cai nos assets", page.status === 200 && page.text === "asset:/catalogo", page.text);

sqlite.close();
console.log(failures === 0 ? "\nTODOS OS TESTES PASSARAM" : `\n${failures} FALHARAM`);
process.exit(failures === 0 ? 0 : 1);
