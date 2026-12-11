// Gera `edge/production-data.ts` com os dados pessoais do banco atual.
//
// Uso: bun edge/scripts/gen-data.ts
//
// Só dados que não estão no seed de catálogo: contas, pedidos, cupons,
// gamificação, colaboradores e auditoria. O arquivo é temporário: existe só
// para a importação da etapa 6 e não deve ser versionado.

import { Database } from "bun:sqlite";
import { writeFileSync } from "node:fs";

const DB_FILE = process.env.DB_SOURCE ?? "./data/app.db";
const db = new Database(DB_FILE, { readonly: true });

// Ordem que respeita as chaves estrangeiras.
const TABLES = [
  "profiles",
  "user_totp",
  "subscriptions",
  "subscription_payments",
  "orders",
  "order_items",
  "coupons",
  "coupon_grants",
  "coupon_redemptions",
  "cart_activity",
  "gamification_settings",
  "gamification_events",
  "gamification_achievements",
  "gamification_challenges",
  "gamification_challenge_completions",
  "gamification_preferences",
  "collaborators",
  "collaborator_commissions",
  "collaborator_messages",
  "collaborator_month_awards",
  "admin_logs",
];

function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (value instanceof Uint8Array) return `X'${Buffer.from(value).toString("hex")}'`;
  return `'${String(value).replace(/'/g, "''")}'`;
}

const out: string[] = [];
let total = 0;

for (const table of TABLES) {
  const columns = (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  const rows = db.query(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];

  for (const row of rows) {
    // Itens de pedido órfãos quebrariam a chave estrangeira na D1.
    if (table === "order_items" && !db.query("SELECT 1 FROM orders WHERE id = ?").get(row.order_id as string)) {
      console.log(`[dados] pulando order_item sem pedido: ${row.id}`);
      continue;
    }
    const values = columns.map((c) => literal(row[c])).join(", ");
    const sql = `INSERT OR IGNORE INTO ${table} (${columns.join(", ")}) VALUES (${values})`;
    if (sql.length > 80_000) throw new Error(`Linha grande demais em ${table}`);
    out.push(sql);
    total += 1;
  }
  console.log(`[dados] ${table}: ${rows.length}`);
}

const file = `// GERADO por edge/scripts/gen-data.ts — importação única da etapa 6.
export const PRODUCTION_DATA: string[] = ${JSON.stringify(out, null, 0)};
`;
writeFileSync("edge/production-data.ts", file);
console.log(`[dados] ${total} comandos, ${Math.round(file.length / 1024)} KB`);
