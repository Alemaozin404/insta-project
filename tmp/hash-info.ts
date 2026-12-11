import { Database } from "bun:sqlite";
const db = new Database("./data/app.db", { readonly: true });
const rows = db.query("SELECT email, substr(password_hash, 1, 60) h, length(password_hash) n FROM profiles LIMIT 5").all() as any[];
for (const r of rows) console.log(r.email, "|", r.h, "| len", r.n);
