// Gera `edge/generated.ts` a partir do banco SQLite atual:
// - SCHEMA_SQL: DDL de tabelas e índices.
// - SEED_SQL: INSERTs com os dados de catálogo/configuração (sem dados pessoais).
//
// Uso: bun edge/scripts/gen.ts

import { Database } from "bun:sqlite";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const DB_FILE = process.env.DB_SOURCE ?? "./data/app.db";
if (!existsSync(DB_FILE)) {
  console.error(`Banco não encontrado: ${DB_FILE}`);
  process.exit(1);
}

const db = new Database(DB_FILE, { readonly: true });

const schemaRows = db
  .query(
    "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND type IN ('table', 'index')",
  )
  .all() as { sql: string }[];

// Somente dados de catálogo/configuração: nada de usuários, pedidos ou segredos.
const TABLES = [
  "platform_settings",
  "pricing_rules",
  "subscription_plans",
  "catalog_categories",
  "catalog_products",
  "catalog_packages",
  "promotions",
  "popups",
];

function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (value instanceof Uint8Array) return `X'${Buffer.from(value).toString("hex")}'`;
  return `'${String(value).replace(/'/g, "''")}'`;
}

const MAX_STATEMENT_BYTES = 60_000;
const seed: string[] = [];

for (const table of TABLES) {
  const columns = (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  const rows = db.query(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];

  let batch: string[] = [];
  const flush = () => {
    if (!batch.length) return;
    seed.push(`INSERT OR REPLACE INTO ${table} (${columns.join(", ")}) VALUES ${batch.join(", ")};`);
    batch = [];
  };

  for (const row of rows) {
    const values = `(${columns.map((c) => literal(row[c])).join(", ")})`;
    if (values.length > MAX_STATEMENT_BYTES) {
      throw new Error(`Linha grande demais em ${table}`);
    }
    if ([...batch, values].join(", ").length > MAX_STATEMENT_BYTES) flush();
    batch.push(values);
  }
  flush();
}

const schema = schemaRows.map((r) => r.sql);
const out = `// GERADO por edge/scripts/gen.ts — não edite à mão.
export const SCHEMA_SQL: string[] = ${JSON.stringify(schema)};
export const SEED_SQL: string[] = ${JSON.stringify(seed)};
`;

writeFileSync("edge/generated.ts", out);
const bytes = readFileSync("edge/generated.ts").length;
console.log(`[edge] schema: ${schema.length} comandos, seed: ${seed.length} comandos, ${bytes} bytes`);
