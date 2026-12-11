import { Database } from "bun:sqlite";
const db = new Database("./data/app.db", { readonly: true });
const rows = db.query("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name").all() as any[];
for (const r of rows) console.log(r.sql.trim() + ";");
