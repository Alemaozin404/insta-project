import { Database } from "bun:sqlite";
import { DEFAULT_DAILY_CAP, DEFAULT_POINTS } from "./gamification-core";
import { DEFAULT_SORTE_SLICES, SORTE_SETTING_CREDIT_CENTS, SORTE_VIEWS_BOOST, parseSorteCreditCents } from "./sorte-core";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const DB_PATH = process.env.DB_PATH ?? "./data/app.db";
mkdirSync(path.dirname(path.resolve(DB_PATH)), { recursive: true });

export const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

const GAMIFICATION_EVENTS_COLUMNS_SQL = `  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  event_key TEXT NOT NULL,
  points INTEGER NOT NULL,
  source_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, event_key),
  CHECK (kind IN ('explore', 'order', 'subscription', 'profile', 'achievement', 'challenge', 'custom'))`;

const GAMIFICATION_EVENTS_SQL = `
CREATE TABLE IF NOT EXISTS gamification_events (
${GAMIFICATION_EVENTS_COLUMNS_SQL}
);
CREATE INDEX IF NOT EXISTS idx_gamification_events_user ON gamification_events(user_id, created_at);
`;

const GAMIFICATION_EVENTS_KINDS = ["explore", "order", "subscription", "profile", "achievement", "challenge", "custom"];
const GAMIFICATION_EVENTS_REPAIR_MARKER = "migration_gamification_events_kind_v1";

console.log('[db] DB_PATH', DB_PATH);
console.log('[db] CREATE TABLE IF NOT EXISTS gamification_events SQL');
console.log(GAMIFICATION_EVENTS_SQL);

function gamificationEventsRepairMarked(): boolean {
  try {
    const row = db.query("SELECT value FROM platform_settings WHERE key = ?").get(GAMIFICATION_EVENTS_REPAIR_MARKER);
    return !!row;
  } catch {
    // platform_settings ainda não existe (banco novo): sem marca, nada reparado ainda.
    return false;
  }
}

function markGamificationEventsRepair() {
  try {
    db.query(
      "INSERT INTO platform_settings (key, value, updated_at) VALUES (?, '1', ?) ON CONFLICT(key) DO NOTHING",
    ).run(GAMIFICATION_EVENTS_REPAIR_MARKER, new Date().toISOString());
  } catch (e: any) {
    console.log('[db] nao foi possivel gravar a marca do reparo:', e?.message ?? e);
  }
}

/* Reparo do schema antigo de gamification_events, preservando o histórico de XP:
   copia as linhas existentes para a tabela nova em vez de recriá-la vazia. Marca o reparo
   em platform_settings para não rodar de novo. */
export function repairGamificationEventsPreservingRows(): boolean {
  const info = db.query("PRAGMA table_info(gamification_events)").all() as { name: string }[];
  const existing = new Set(info.map((c) => c.name));
  if (existing.size === 0) return false;
  const target = ["id", "user_id", "kind", "event_key", "points", "source_id", "detail", "created_at"];
  const createdAt = new Date().toISOString();
  const kindList = GAMIFICATION_EVENTS_KINDS.map((k) => `'${k}'`).join(", ");
  const source = (col: string) => {
    if (col === "kind") {
      return existing.has("kind")
        ? `CASE WHEN "kind" IN (${kindList}) THEN "kind" ELSE 'custom' END`
        : `'custom'`;
    }
    if (existing.has(col)) return `"${col}"`;
    if (col === "points") return "0";
    if (col === "created_at") return `'${createdAt}'`;
    if (col === "id") return "lower(hex(randomblob(16)))";
    return "NULL";
  };
  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    db.transaction(() => {
      db.exec("DROP TABLE IF EXISTS gamification_events_rebuild");
      db.exec(`CREATE TABLE gamification_events_rebuild (\n${GAMIFICATION_EVENTS_COLUMNS_SQL}\n);`);
      db.exec(
        `INSERT OR IGNORE INTO gamification_events_rebuild (${target.join(", ")})
         SELECT ${target.map((c) => source(c)).join(", ")} FROM gamification_events`,
      );
      db.exec("DROP TABLE gamification_events");
      db.exec("ALTER TABLE gamification_events_rebuild RENAME TO gamification_events");
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_gamification_events_user ON gamification_events(user_id, created_at)",
      );
    })();
    markGamificationEventsRepair();
    return true;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}

if (!gamificationEventsRepairMarked()) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      db.exec(GAMIFICATION_EVENTS_SQL);
      console.log('[db] gamification_events created/verified in attempt', attempt);
      break;
    } catch (e: any) {
      const msg = (e as any)?.message ?? String(e);
      console.log('[db] attempt', attempt, 'error', msg);
      if (!msg.includes('no such column: kind')) throw e;
      const preserved = repairGamificationEventsPreservingRows();
      console.log(
        '[db] gamification_events reparada',
        preserved ? 'preservando as linhas existentes' : 'sem tabela para reparar',
      );
      try {
        const _x = db.query(`PRAGMA table_info(gamification_events)`).all() as { name: string }[];
        db.exec(`SELECT kind FROM gamification_events LIMIT 0`);
        console.log('[db] gamification_events columns after repair:', _x.map((r) => r.name).join(','));
      } catch (e: any) {
        console.log('[db] repair verify failed', e?.message ?? e);
      }
      break;
    }
  }
}

export const q = <T = any>(sql: string, ...p: any[]): T[] => db.query(sql).all(...p) as T[];
export const one = <T = any>(sql: string, ...p: any[]): T | null => (db.query(sql).get(...p) as T) ?? null;
export const run = (sql: string, ...p: any[]) => db.query(sql).run(...p);
export const uuid = () => randomUUID();
export const now = () => new Date().toISOString();

db.exec(`
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  instagram TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  status TEXT NOT NULL DEFAULT 'active',
  instagram_changes INTEGER NOT NULL DEFAULT 0,
  instagram_changed_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_resets (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS user_totp (
  user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  backup_codes TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  confirmed_at TEXT
);

CREATE TABLE IF NOT EXISTS login_tickets (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS catalog_categories (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  icon TEXT NOT NULL DEFAULT 'spark',
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_products (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES catalog_categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  featured INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_products_category ON catalog_products(category_id);

CREATE TABLE IF NOT EXISTS catalog_packages (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES catalog_products(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL,
  original_price_cents INTEGER NOT NULL,
  promo_price_cents INTEGER,
  cost_cents INTEGER,
  extra_fee_cents INTEGER NOT NULL DEFAULT 0,
  essential_discount INTEGER,
  premium_discount INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  is_new INTEGER NOT NULL DEFAULT 0,
  is_offer INTEGER NOT NULL DEFAULT 0,
  offer_ends_at TEXT,
  popularity INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_packages_product ON catalog_packages(product_id);

CREATE TABLE IF NOT EXISTS pricing_rules (
  id TEXT PRIMARY KEY,
  min_margin INTEGER NOT NULL DEFAULT 20,
  target_margin INTEGER NOT NULL DEFAULT 35,
  essential_discount INTEGER NOT NULL DEFAULT 5,
  premium_discount INTEGER NOT NULL DEFAULT 10,
  max_discount INTEGER NOT NULL DEFAULT 25,
  upgrade_discount INTEGER NOT NULL DEFAULT 25,
  upgrade_upfront_split INTEGER NOT NULL DEFAULT 50,
  allow_stacking INTEGER NOT NULL DEFAULT 0,
  allow_below_margin INTEGER NOT NULL DEFAULT 0,
  taxes_percent INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  tagline TEXT,
  price_cents INTEGER NOT NULL,
  period TEXT NOT NULL DEFAULT 'monthly',
  discount_percent INTEGER NOT NULL DEFAULT 0,
  insurance_percent INTEGER NOT NULL DEFAULT 15,
  benefits TEXT NOT NULL DEFAULT '[]',
  badge TEXT,
  highlight INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
  status TEXT NOT NULL DEFAULT 'pending_payment',
  change_type TEXT NOT NULL DEFAULT 'new',
  previous_subscription_id TEXT,
  price_cents INTEGER NOT NULL,
  discount_percent INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  current_period_start TEXT,
  current_period_end TEXT,
  next_renewal_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subs_user ON subscriptions(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_subs_one_active ON subscriptions(user_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS idx_subs_one_pending ON subscriptions(user_id) WHERE status = 'pending_payment';

CREATE TABLE IF NOT EXISTS subscription_payments (
  id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'subscription',
  status TEXT NOT NULL DEFAULT 'pending',
  due_at TEXT,
  paid_at TEXT,
  reference TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_sub ON subscription_payments(subscription_id);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  instagram TEXT NOT NULL,
  subtotal_cents INTEGER NOT NULL,
  plan_discount_cents INTEGER NOT NULL DEFAULT 0,
  coupon_discount_cents INTEGER NOT NULL DEFAULT 0,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  subscription_discount_percent INTEGER NOT NULL DEFAULT 0,
  plan_id TEXT,
  plan_name TEXT,
  coupon_id TEXT,
  coupon_code TEXT,
  total_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'awaiting',
  notes TEXT,
  whatsapp_message TEXT NOT NULL,
  whatsapp_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  package_id TEXT,
  category_name TEXT NOT NULL,
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_original_cents INTEGER NOT NULL,
  unit_final_cents INTEGER NOT NULL,
  line_total_cents INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'percent',
  value INTEGER NOT NULL,
  starts_at TEXT,
  ends_at TEXT,
  max_uses INTEGER,
  max_uses_per_user INTEGER NOT NULL DEFAULT 1,
  min_purchase_cents INTEGER NOT NULL DEFAULT 0,
  category_id TEXT,
  channel TEXT NOT NULL DEFAULT 'instagram',
  required_plan_id TEXT,
  eligible TEXT NOT NULL DEFAULT 'all',
  requires_approval INTEGER NOT NULL DEFAULT 0,
  first_purchase_only INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  description TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  order_id TEXT,
  discount_cents INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coupon_use ON coupon_redemptions(coupon_id, user_id);

CREATE TABLE IF NOT EXISTS coupon_grants (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'available',
  issued_at TEXT NOT NULL,
  redeemed_at TEXT,
  revoked_at TEXT,
  UNIQUE (coupon_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_coupon_grants_user ON coupon_grants(user_id, status);

CREATE TABLE IF NOT EXISTS collaborators (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  coupon_id TEXT NOT NULL UNIQUE REFERENCES coupons(id) ON DELETE CASCADE,
  commission_percent INTEGER NOT NULL DEFAULT 5,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_collaborators_status ON collaborators(status);

CREATE TABLE IF NOT EXISTS collaborator_commissions (
  id TEXT PRIMARY KEY,
  collaborator_id TEXT NOT NULL REFERENCES collaborators(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  order_total_cents INTEGER NOT NULL,
  commission_cents INTEGER NOT NULL,
  percent INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (collaborator_id, order_id)
);
CREATE INDEX IF NOT EXISTS idx_collaborator_commissions_collaborator ON collaborator_commissions(collaborator_id, created_at);
CREATE INDEX IF NOT EXISTS idx_collaborator_commissions_order ON collaborator_commissions(order_id);

CREATE TABLE IF NOT EXISTS collaborator_messages (
  id TEXT PRIMARY KEY,
  collaborator_id TEXT NOT NULL REFERENCES collaborators(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_collaborator_messages_collaborator ON collaborator_messages(collaborator_id, created_at);

/* Prêmio mensal: um único vencedor por mês, com cupom exclusivo de uso único. */
CREATE TABLE IF NOT EXISTS collaborator_month_awards (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL UNIQUE,
  collaborator_id TEXT NOT NULL REFERENCES collaborators(id) ON DELETE CASCADE,
  coupon_id TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  sales_cents INTEGER NOT NULL DEFAULT 0,
  orders INTEGER NOT NULL DEFAULT 0,
  granted_at TEXT NOT NULL,
  collected_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_collaborator_month_awards_collaborator ON collaborator_month_awards(collaborator_id, month);

CREATE TABLE IF NOT EXISTS promotions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  banner_text TEXT,
  category_id TEXT,
  discount_percent INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  max_uses INTEGER,
  uses INTEGER NOT NULL DEFAULT 0,
  audience TEXT NOT NULL DEFAULT 'all',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS popups (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL DEFAULT 'modal',
  title TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  cta_label TEXT,
  cta_url TEXT,
  audience TEXT NOT NULL DEFAULT 'all',
  category_id TEXT,
  priority INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  frequency TEXT NOT NULL DEFAULT 'once_per_day',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  actor_email TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  details TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_logs_created ON admin_logs(created_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gamification_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  points_json TEXT NOT NULL DEFAULT '{}',
  daily_cap INTEGER NOT NULL DEFAULT 120,
  achievements_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gamification_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  event_key TEXT NOT NULL,
  points INTEGER NOT NULL,
  source_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, event_key),
  CHECK (kind IN ('explore', 'order', 'subscription', 'profile', 'achievement', 'challenge', 'custom'))
);
CREATE INDEX IF NOT EXISTS idx_gamification_events_user ON gamification_events(user_id, created_at);

CREATE TABLE IF NOT EXISTS gamification_achievements (
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL,
  xp_awarded INTEGER NOT NULL DEFAULT 0,
  unlocked_at TEXT NOT NULL,
  PRIMARY KEY (user_id, achievement_id)
);

CREATE TABLE IF NOT EXISTS gamification_challenges (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  kind TEXT NOT NULL DEFAULT 'custom',
  metric TEXT NOT NULL DEFAULT 'explore',
  target INTEGER NOT NULL DEFAULT 1,
  xp_reward INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gamification_challenge_completions (
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  challenge_id TEXT NOT NULL REFERENCES gamification_challenges(id) ON DELETE CASCADE,
  xp_awarded INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, challenge_id)
);

CREATE TABLE IF NOT EXISTS gamification_preferences (
  user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  notifications INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cart_activity (
  user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS event_ticket_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  tickets INTEGER NOT NULL,
  total_cents INTEGER NOT NULL DEFAULT 0,
  channel TEXT,
  event_key TEXT,
  created_at TEXT NOT NULL,
  chosen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_event_ticket_grants_user ON event_ticket_grants(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_event_ticket_grants_event ON event_ticket_grants(event_key, channel);

CREATE TABLE IF NOT EXISTS sorte_credits (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL UNIQUE,
  credits INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  paid_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sorte_credits_user ON sorte_credits(user_id, created_at);

CREATE TABLE IF NOT EXISTS sorte_credit_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  ref TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sorte_credit_ledger_user ON sorte_credit_ledger(user_id, created_at);

CREATE TABLE IF NOT EXISTS sorte_spins (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  prize_key TEXT NOT NULL,
  prize_kind TEXT NOT NULL,
  prize_label TEXT NOT NULL,
  sector INTEGER NOT NULL,
  credits_spent INTEGER NOT NULL DEFAULT 1,
  fulfillment_status TEXT NOT NULL DEFAULT 'pending',
  fulfilled_at TEXT,
  admin_note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sorte_spins_user ON sorte_spins(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sorte_spins_prize ON sorte_spins(prize_kind, created_at);

CREATE TABLE IF NOT EXISTS sorte_secret_prizes (
  slot INTEGER PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sorte_goal_rewards (
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  spins_goal INTEGER NOT NULL,
  spin_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, spins_goal)
);
`);

// Lightweight migrations for columns added after the first release.
const profileColumns = db.query("PRAGMA table_info(profiles)").all() as { name: string }[];
const hasColumn = (name: string) => profileColumns.some((c) => c.name === name);
if (!hasColumn("instagram_followers")) {
  db.exec("ALTER TABLE profiles ADD COLUMN instagram_followers INTEGER");
}
if (!hasColumn("instagram_checked_at")) {
  db.exec("ALTER TABLE profiles ADD COLUMN instagram_checked_at TEXT");
}
if (!hasColumn("nickname")) {
  db.exec("ALTER TABLE profiles ADD COLUMN nickname TEXT");
}
if (!hasColumn("bio")) {
  db.exec("ALTER TABLE profiles ADD COLUMN bio TEXT");
}
if (!hasColumn("avatar")) {
  db.exec("ALTER TABLE profiles ADD COLUMN avatar TEXT");
}
if (!hasColumn("appearance")) {
  db.exec("ALTER TABLE profiles ADD COLUMN appearance TEXT");
}
if (!hasColumn("referred_by")) {
  db.exec("ALTER TABLE profiles ADD COLUMN referred_by TEXT");
}

/* Migrações compatíveis da economia de XP e da central de cupons. */
const ALLOWED_TABLES = new Set([
  "gamification_settings",
  "coupons",
  "coupon_grants",
  "orders",
  "order_items",
  "profiles",
  "subscription_plans",
  "collaborators",
]);
function addColumn(table: string, column: string, definition: string) {
  if (!ALLOWED_TABLES.has(table)) throw new Error(`addColumn: table not allowed (${table})`);
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(column)) throw new Error(`addColumn: invalid column name (${column})`);
  const columns = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

addColumn("gamification_settings", "weekly_cap", "INTEGER NOT NULL DEFAULT 500");
addColumn("gamification_settings", "timezone", "TEXT NOT NULL DEFAULT 'America/Sao_Paulo'");
addColumn("gamification_settings", "week_starts_on", "INTEGER NOT NULL DEFAULT 1");
addColumn("gamification_settings", "category_caps_json", "TEXT NOT NULL DEFAULT '{}'");
addColumn(
  "gamification_settings",
  "activities_json",
  `TEXT NOT NULL DEFAULT '{"explore":true,"order":true,"subscription":true,"profile":true}'`,
);
addColumn("gamification_settings", "suspended_until", "TEXT");

addColumn("coupons", "campaign_name", "TEXT");
addColumn("coupons", "channel", "TEXT NOT NULL DEFAULT 'instagram'");
addColumn("coupons", "benefit_type", "TEXT");
addColumn("coupons", "special_benefit", "TEXT");
addColumn("orders", "insurance_cents", "INTEGER NOT NULL DEFAULT 0");
addColumn("orders", "payment_provider", "TEXT");
addColumn("orders", "payment_id", "TEXT");
addColumn("orders", "payment_method", "TEXT");
addColumn("orders", "payment_status", "TEXT");
addColumn("orders", "pix_qr_code", "TEXT");
addColumn("orders", "pix_qr_code_base64", "TEXT");
addColumn("orders", "pix_ticket_url", "TEXT");
addColumn("orders", "pix_expires_at", "TEXT");
addColumn("orders", "paid_at", "TEXT");
db.exec("CREATE INDEX IF NOT EXISTS idx_orders_payment ON orders(payment_id)");
addColumn("subscription_plans", "insurance_percent", "INTEGER NOT NULL DEFAULT 15");
addColumn("subscription_plans", "sorte_credits_month", "INTEGER NOT NULL DEFAULT 0");
/* Migração única: percentual do seguro de reposição (Premium 50%, Essencial 20%).
   A marca em platform_settings impede que valores alterados no painel sejam sobrescritos. */
if (!one("SELECT value FROM platform_settings WHERE key = 'migration_insurance_percent_50_20'")) {
  run("UPDATE subscription_plans SET insurance_percent = 50 WHERE slug = 'premium'");
  run("UPDATE subscription_plans SET insurance_percent = 20 WHERE slug = 'essencial'");
  run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES ('migration_insurance_percent_50_20', '1', ?) ON CONFLICT(key) DO NOTHING",
    now(),
  );
}
/* Migração única: benefícios mensais do plano Premium.
   A marca em platform_settings impede que benefícios removidos no painel voltem no boot. */
if (!one("SELECT value FROM platform_settings WHERE key = 'migration_premium_benefits_v1'")) {
  try {
    const _p = db.query("SELECT benefits FROM subscription_plans WHERE slug = 'premium'").get() as { benefits: string } | null;
    if (_p) {
      const _arr = JSON.parse(_p.benefits || "[]");
      const _add = ["500 seguidores por mês", "900 curtidas por mês", "10000 visualizações por mês", "Contato direto no grupo do WhatsApp"];
      let _changed = false;
      for (const _a of _add) {
        if (!_arr.includes(_a)) { _arr.push(_a); _changed = true; }
      }
      if (_changed) run("UPDATE subscription_plans SET benefits = ? WHERE slug = 'premium'", JSON.stringify(_arr));
      run(
        "INSERT INTO platform_settings (key, value, updated_at) VALUES ('migration_premium_benefits_v1', '1', ?) ON CONFLICT(key) DO NOTHING",
        now(),
      );
    }
  } catch {}
}
/* Migração única: benefícios mensais do plano Essencial.
   A marca em platform_settings impede que benefícios removidos no painel voltem no boot. */
if (!one("SELECT value FROM platform_settings WHERE key = 'migration_essencial_benefits_v1'")) {
  try {
    const _e = db.query("SELECT benefits FROM subscription_plans WHERE slug = 'essencial'").get() as { benefits: string } | null;
    if (_e) {
      const _arr = JSON.parse(_e.benefits || "[]");
      const _add = ["200 seguidores por mês", "500 curtidas por mês", "5000 visualizações por mês"];
      let _changed = false;
      for (const _a of _add) {
        if (!_arr.includes(_a)) { _arr.push(_a); _changed = true; }
      }
      if (_changed) run("UPDATE subscription_plans SET benefits = ? WHERE slug = 'essencial'", JSON.stringify(_arr));
      run(
        "INSERT INTO platform_settings (key, value, updated_at) VALUES ('migration_essencial_benefits_v1', '1', ?) ON CONFLICT(key) DO NOTHING",
        now(),
      );
    }
  } catch {}
}

addColumn("coupons", "distribution", "TEXT");
addColumn("coupons", "eligibility_json", "TEXT NOT NULL DEFAULT '{}'");
addColumn("coupons", "released_at", "TEXT");
addColumn("coupons", "suspended_at", "TEXT");
addColumn("coupons", "canceled_at", "TEXT");
addColumn("coupons", "updated_at", "TEXT");
addColumn("coupons", "first_purchase_only", "INTEGER NOT NULL DEFAULT 0");

/* Recompensa de nível: raridade do cupom e o marco (10, 20, 30...) que o concedeu. */
addColumn("coupons", "rarity", "TEXT");
addColumn("coupon_grants", "milestone_level", "INTEGER");
db.exec(
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_grants_milestone ON coupon_grants(user_id, milestone_level) WHERE milestone_level IS NOT NULL",
);

/* Vínculo do colaborador com a conta de usuário que verá a aba Colaborador. */
addColumn("collaborators", "user_id", "TEXT");
db.exec(
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_collaborators_user ON collaborators(user_id) WHERE user_id IS NOT NULL",
);

/* Chave de idempotência do checkout: impede pedidos duplicados em cliques repetidos. */
addColumn("orders", "idempotency_key", "TEXT");
db.exec(
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency ON orders(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL",
);

/* Migração: preenche cost_cents (custo do distribuidor) a partir do catálogo oficial,
   apenas onde ainda não foi informado, para não sobrescrever ajustes manuais. */
const COST_SEED_MIGRATION: Record<string, number[]> = {
  seguidores: [218, 436, 654, 872, 1090, 1308, 1526, 1744, 1962, 2181],
  curtidas: [20, 40, 60, 80, 100, 120, 140, 160, 180, 200],
  visualizacoes: [0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0],
};
/* Migração única (marca em platform_settings): após rodar, custos deixados em branco no
   painel não são repreenchidos na inicialização. */
if (!one("SELECT value FROM platform_settings WHERE key = 'migration_cost_cents_v1'")) {
  const cats = q<{ id: string; slug: string }>("SELECT id, slug FROM catalog_categories");
  for (const cat of cats) {
    const costs = COST_SEED_MIGRATION[cat.slug];
    if (!costs) continue;
    const prods = q<{ id: string }>("SELECT id FROM catalog_products WHERE category_id = ?", cat.id);
    for (const prod of prods) {
      const pkgs = q<{ id: string; quantity: number; cost_cents: number | null }>(
        "SELECT id, quantity, cost_cents FROM catalog_packages WHERE product_id = ?",
        prod.id,
      );
      for (const pkg of pkgs) {
        if (pkg.cost_cents !== null) continue;
        const idx = pkg.quantity / 100 - 1;
        if (idx >= 0 && idx < costs.length) {
          run("UPDATE catalog_packages SET cost_cents = ?, updated_at = ? WHERE id = ?", costs[idx], now(), pkg.id);
        }
      }
    }
  }
  run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES ('migration_cost_cents_v1', '1', ?) ON CONFLICT(key) DO NOTHING",
    now(),
  );
}

/* Custo do distribuidor congelado no item do pedido: o valor do catálogo no
   momento da compra. Sem isso, meses passados mudariam ao mexer no catálogo. */
addColumn("order_items", "distributor_cost_cents", "INTEGER");
/* 1 = custo estimado (pedido anterior ao congelamento), não o custo real da compra. */
addColumn("order_items", "distributor_cost_estimated", "INTEGER NOT NULL DEFAULT 0");
if (!one("SELECT value FROM platform_settings WHERE key = 'migration_order_items_distributor_cost_v1'")) {
  run(
    `UPDATE order_items
        SET distributor_cost_cents = (
          SELECT COALESCE(p.cost_cents, 0) + COALESCE(p.extra_fee_cents, 0)
            FROM catalog_packages p WHERE p.id = order_items.package_id
        ),
            distributor_cost_estimated = 1
      WHERE distributor_cost_cents IS NULL AND package_id IS NOT NULL`,
  );
  run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES ('migration_order_items_distributor_cost_v1', '1', ?) ON CONFLICT(key) DO NOTHING",
    now(),
  );
}
/* Itens que uma execução anterior preencheu com o catálogo de hoje: o custo não é
   o da compra, então ficam marcados como estimados. Pedidos novos gravam o custo
   real na compra e continuam com estimated = 0. */
if (!one("SELECT value FROM platform_settings WHERE key = 'migration_order_items_distributor_cost_estimated_v1'")) {
  run(
    `UPDATE order_items SET distributor_cost_estimated = 1
      WHERE distributor_cost_cents IS NOT NULL
        AND order_id IN (
          SELECT id FROM orders WHERE created_at <= (
            SELECT updated_at FROM platform_settings
             WHERE key = 'migration_order_items_distributor_cost_v1'
          )
        )`,
  );
  run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES ('migration_order_items_distributor_cost_estimated_v1', '1', ?) ON CONFLICT(key) DO NOTHING",
    now(),
  );
}
/* Custo do distribuidor = custo do catálogo, sem as taxas adicionais. Os itens
   estimados são recalculados assim, com a quantidade de pacotes tirada da própria
   linha (quantidade do item ÷ quantidade do pacote). */
if (!one("SELECT value FROM platform_settings WHERE key = 'migration_order_items_distributor_cost_catalog_v1'")) {
  run(
    `UPDATE order_items
        SET distributor_cost_cents = (
          SELECT c.cost_cents * MAX(1, CAST(ROUND(order_items.quantity * 1.0 / c.quantity) AS INTEGER))
            FROM catalog_packages c WHERE c.id = order_items.package_id
        )
      WHERE distributor_cost_estimated = 1 AND package_id IS NOT NULL`,
  );
  run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES ('migration_order_items_distributor_cost_catalog_v1', '1', ?) ON CONFLICT(key) DO NOTHING",
    now(),
  );
}

/* ------------------------------------------------------------------ */
/* Seed                                                               */
/* ------------------------------------------------------------------ */

const DEFAULT_SETTINGS: Record<string, string> = {
  platform_name: "postsallay",
  appearance: "verde",
  logo_url: "",
  favicon_url: "",
  color_primary: "#812EFF",
  color_accent: "#F12F9B",
  color_highlight: "#FF7B35",
  whatsapp_number: "",
  support_email: "contato@postsallay.app",
  instagram_url: "https://instagram.com",
  tiktok_url: "",
  hero_eyebrow: "SERVIÇOS PARA INSTAGRAM",
  hero_title: "IMPULSIONE SUA PRESENÇA DIGITAL.",
  hero_subtitle:
    "Encontre serviços para fortalecer sua presença no Instagram com preços especiais e uma experiência simples.",
  hero_primary_label: "EXPLORAR CATÁLOGO",
  hero_secondary_label: "CONHECER PLANOS",
  hero_badge: "Atendimento humano · Preços transparentes",
  hero_image_url: "",
  notice_bar: "",
  seo_title: "postsallay — Serviços para Instagram",
  seo_description:
    "Serviços para seguidores, curtidas e visualizações no Instagram, com planos de assinatura e atendimento humano.",
  terms_text:
    "Ao utilizar a plataforma você concorda que os pedidos são registrados e concluídos por atendimento humano. Quando o PIX está disponível, o pagamento é feito pelo próprio site, com confirmação automática; nos demais casos, o pagamento e as condições são combinados no atendimento antes de qualquer cobrança. Não há garantia de resultados específicos de engajamento ou alcance.",
  privacy_text:
    "Coletamos apenas os dados necessários para atendimento dos pedidos: nome, e-mail e identificador público do Instagram. Seus dados não são vendidos. A senha é armazenada com hash irreversível. Você pode solicitar a exclusão da conta pelo canal de atendimento.",
  rules_title: "Regras e restrições",
  rules_text:
    "Estas regras valem para todas as pessoas que usam a plataforma. Ao navegar, criar conta ou fazer um pedido, você concorda com elas.\n\nCadastro e conta: informe dados verdadeiros e mantenha seus dados atualizados. Não crie contas falsas, duplicadas ou em nome de outra pessoa. Você é responsável por manter sua senha em segredo.\n\nPedidos e pagamentos: os pedidos são registrados no sistema e confirmados pelo atendimento. Preços, prazos e formas de pagamento são informados antes da cobrança. Não faça pagamento fora dos canais oficiais de atendimento.\n\nConteúdo e uso: não use a plataforma para atividades ilegais, ofensivas, abusivas ou que violem direitos de terceiros. Não tente acessar áreas restritas, automatizar ações indevidas ou prejudicar o funcionamento do site.\n\nEventos, cupons e Sorte: cada ação segue o regulamento próprio. É proibido fraudar sorteios, explorar erros do sistema ou usar informações falsas para obter vantagens.\n\nCancelamentos e bloqueios: pedidos e benefícios podem ser cancelados ou suspensos em caso de fraude, abuso ou descumprimento destas regras. Contas com indício de fraude podem ser bloqueadas.\n\nDúvidas sobre estas regras podem ser enviadas ao e-mail de suporte informado no site.",
  // Off by default: reset tokens are never exposed unless an operator opts in
  // and the request comes from loopback (see /auth/forgot).
  show_reset_link: "0",
  checkout_notice:
    "Ao confirmar, seu pedido é registrado. Se o PIX estiver disponível, o QR Code aparece na tela do pedido e a confirmação é automática. O pagamento também pode ser combinado com o atendimento pelo WhatsApp antes da execução.",
};

const FAQ_SEED = [
  {
    q: "Como funciona o pedido?",
    a: "Escolha um pacote no catálogo, faça login, confirme seu @ do Instagram e finalize. O pedido é registrado com um código único. Se o PIX estiver disponível, você paga na tela do pedido e o status muda sozinho para Pago. O atendimento pelo WhatsApp comercial fica disponível para dúvidas e para combinar o pagamento quando o PIX não estiver disponível.",
  },
  {
    q: "Preciso informar meu @ do Instagram?",
    a: "Sim. O identificador é obrigatório em todo pedido, porque é nele que o serviço é aplicado. Você pode cadastrá-lo no momento do cadastro ou atualizar na sua conta.",
  },
  {
    q: "O pagamento é automático?",
    a: "Sim, quando o PIX está disponível: você paga com QR Code ou código copia-e-cola na tela do pedido, e a confirmação chega sozinha em poucos instantes. Se o PIX não estiver disponível no momento, o pagamento é combinado pela equipe no WhatsApp antes da execução do serviço.",
  },
  {
    q: "Como funcionam os descontos de assinatura?",
    a: "Assinantes Essencial recebem desconto no catálogo elegível e assinantes Premium recebem desconto maior. O desconto é aplicado automaticamente no servidor assim que a assinatura é confirmada.",
  },
  {
    q: "Posso cancelar minha assinatura?",
    a: "Sim. O cancelamento pode ser solicitado na sua conta e passa a valer no fim do período já contratado, sem cobrança de nova mensalidade.",
  },
  {
    q: "Posso usar cupom junto com o desconto do plano?",
    a: "O acúmulo de descontos depende da configuração comercial da plataforma. Quando o acúmulo não é permitido, aplicamos automaticamente o desconto mais vantajoso.",
  },
];

const CATEGORY_SEED = [
  {
    slug: "seguidores",
    name: "Seguidores",
    description: "Fortaleça sua base de seguidores com pacotes progressivos.",
    icon: "users",
  },
  {
    slug: "curtidas",
    name: "Curtidas",
    description: "Mais alcance social para posts e campanhas.",
    icon: "heart",
  },
  {
    slug: "visualizacoes",
    name: "Visualizações",
    description: "Impulsione a entrega dos seus Reels e vídeos.",
    icon: "play",
  },
];

const PRICE_SEED: Record<string, number[]> = {
  seguidores: [542, 1084, 1626, 2170, 2712, 3252, 3795, 4337, 4878, 5421],
  curtidas: [60, 120, 179, 239, 297, 357, 417, 476, 536, 596],
  visualizacoes: [31, 65, 96, 129, 160, 191, 224, 256, 286, 319],
};

// Custo do distribuidor (cost_cents) por quantidade, em centavos de real.
// Fonte: catálogo oficial de serviços Instagram. Visualizações têm custo
// fracionário (< 1 centavo) e são armazenadas como número real.
const COST_SEED: Record<string, number[]> = {
  seguidores: [218, 436, 654, 872, 1090, 1308, 1526, 1744, 1962, 2181],
  curtidas: [20, 40, 60, 80, 100, 120, 140, 160, 180, 200],
  visualizacoes: [0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0],
};

const PRODUCT_NAME: Record<string, string> = {
  seguidores: "Seguidores no Instagram",
  curtidas: "Curtidas no Instagram",
  visualizacoes: "Visualizações em Reels",
};

function setSetting(key: string, value: string) {
  run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING",
    key,
    value,
    now(),
  );
}

export async function seed() {
  const t = now();

  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) setSetting(k, v);

  if (!one("SELECT id FROM pricing_rules LIMIT 1")) {
    run(
      `INSERT INTO pricing_rules (id, min_margin, target_margin, essential_discount, premium_discount, max_discount,
        upgrade_discount, upgrade_upfront_split, allow_stacking, allow_below_margin, taxes_percent, updated_at)
       VALUES ('default', 20, 35, 5, 10, 25, 25, 50, 0, 0, 0, ?)`,
      t,
    );
  }

  if (!one("SELECT id FROM subscription_plans LIMIT 1")) {
    run(
      `INSERT INTO subscription_plans (id, slug, name, tagline, price_cents, discount_percent, insurance_percent, sorte_credits_month, benefits, badge, highlight, active, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      uuid(),
      "essencial",
      "Essencial",
      "Para quem está começando a crescer",
      2490,
      5,
      20,
      2,
      JSON.stringify([
        "5% de desconto no catálogo elegível",
        "200 seguidores por mês",
        "500 curtidas por mês",
        "5000 visualizações por mês",
        "2 giros grátis na Sorte por mês",
        "Acesso a todos os serviços",
        "Histórico de pedidos",
        "Preços exclusivos para assinantes",
        "Renovação mensal",
      ]),
      null,
      0,
      1,
      t,
    );
    run(
      `INSERT INTO subscription_plans (id, slug, name, tagline, price_cents, discount_percent, insurance_percent, sorte_credits_month, benefits, badge, highlight, active, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      uuid(),
      "premium",
      "Premium",
      "Máximo desconto e prioridade no atendimento",
      4990,
      10,
      50,
      5,
      JSON.stringify([
        "10% de desconto no catálogo elegível",
        "500 seguidores por mês",
        "900 curtidas por mês",
        "10000 visualizações por mês",
        "5 giros grátis na Sorte por mês",
        "Contato direto no grupo do WhatsApp",
        "Acesso a todos os serviços",
        "Atendimento prioritário",
        "Histórico de pedidos",
        "Preços exclusivos Premium",
        "Renovação mensal",
      ]),
      "Mais escolhido",
      1,
      2,
      t,
    );
  }

  if (!one("SELECT id FROM catalog_categories LIMIT 1")) {
    CATEGORY_SEED.forEach((c, ci) => {
      const catId = uuid();
      run(
        `INSERT INTO catalog_categories (id, slug, name, description, icon, sort_order, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        catId,
        c.slug,
        c.name,
        c.description,
        c.icon,
        ci,
        t,
      );
      const productId = uuid();
      run(
        `INSERT INTO catalog_products (id, category_id, name, slug, description, active, featured, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, 0, ?)`,
        productId,
        catId,
        PRODUCT_NAME[c.slug],
        c.slug,
        c.description,
        ci === 0 ? 1 : 0,
        t,
      );
      PRICE_SEED[c.slug].forEach((price, i) => {
        const quantity = c.slug === "visualizacoes" ? (i + 1) * 1000 : (i + 1) * 100;
        const cost = COST_SEED[c.slug]?.[i] ?? null;
        const extraFee = Math.round(price * 0.05);
        run(
          `INSERT INTO catalog_packages (id, product_id, quantity, original_price_cents, cost_cents, extra_fee_cents, active, popularity, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
          uuid(),
          productId,
          quantity,
          price,
          cost,
          extraFee,
          quantity,
          i,
          t,
          t,
        );
      });
    });
  }

  const faqKey = one("SELECT key FROM platform_settings WHERE key = 'faq_json'");
  if (!faqKey) setSetting("faq_json", JSON.stringify(FAQ_SEED));

  // O pop-up de lançamento das aparências foi removido do site.
  run("DELETE FROM popups WHERE id = ?", "evento-todos-temas-aparencias");

  if (!one("SELECT id FROM gamification_settings WHERE id = 1")) {
    run(
      "INSERT INTO gamification_settings (id, enabled, points_json, daily_cap, achievements_json, updated_at) VALUES (1, 1, ?, ?, '[]', ?)",
      JSON.stringify(DEFAULT_POINTS),
      DEFAULT_DAILY_CAP,
      t,
    );
  }

  if (!one("SELECT id FROM gamification_challenges LIMIT 1")) {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const week = new Date(Date.now() + 7 * 86400_000);
    run(
      `INSERT INTO gamification_challenges (id, title, description, kind, metric, target, xp_reward, starts_at, ends_at, active, created_at)
       VALUES (?, ?, ?, 'daily', 'explore', 3, 20, ?, ?, 1, ?)`,
      uuid(),
      "Conheça três seções",
      "Abra três seções diferentes da plataforma hoje.",
      t,
      midnight.toISOString(),
      t,
    );
    run(
      `INSERT INTO gamification_challenges (id, title, description, kind, metric, target, xp_reward, starts_at, ends_at, active, created_at)
       VALUES (?, ?, ?, 'weekly', 'orders', 1, 50, ?, ?, 1, ?)`,
      uuid(),
      "Primeiro pedido confirmado",
      "Tenha um pedido confirmado pela equipe nesta semana.",
      t,
      week.toISOString(),
      t,
    );
  }

  const adminEmail = (process.env.ADMIN_EMAIL ?? "admin@postsallay.app").toLowerCase();
  if (!one("SELECT id FROM profiles WHERE role IN ('admin','superadmin') LIMIT 1")) {
    let password = process.env.ADMIN_PASSWORD;
    if (!password) {
      if (process.env.NODE_ENV === "production") {
        throw new Error("ADMIN_PASSWORD must be set in production");
      }
      password = `Dev-${crypto.randomUUID()}`;
      console.warn(`[seed] ADMIN_PASSWORD not set; generated dev password: ${password}`);
    }
    run(
      `INSERT INTO profiles (id, name, email, password_hash, instagram, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'superadmin', 'active', ?, ?)`,
      uuid(),
      "Administrador",
      adminEmail,
      await Bun.password.hash(password, { algorithm: "argon2id" }),
      null,
      t,
      t,
    );
    console.log(`[seed] administrador criado: ${adminEmail}`);
  }
}

/* ------------------------------------------------------------------ */
/* Versioned migrations                                                */
/* ------------------------------------------------------------------ */

type Migration = { version: number; name: string; up: () => void };

const MIGRATIONS: Migration[] = [
  {
    version: 2,
    name: "visualizacoes 1000-10000 + taxa 5% extra_fee",
    up: () => {
      // Visualizações: quantidades 100-1000 -> 1000-10000.
      db.exec(`
        UPDATE catalog_packages SET quantity = quantity * 10, updated_at = datetime('now')
        WHERE product_id IN (
          SELECT p.id FROM catalog_products p
          JOIN catalog_categories c ON c.id = p.category_id
          WHERE c.slug = 'visualizacoes'
        ) AND quantity <= 1000;
      `);
      // Taxa adicional de 5% em todos os pacotes.
      db.exec(`
        UPDATE catalog_packages SET extra_fee_cents = CAST(ROUND(original_price_cents * 0.05) AS INTEGER), updated_at = datetime('now')
        WHERE extra_fee_cents = 0 OR extra_fee_cents IS NULL;
      `);
    },
  },
  {
    version: 3,
    name: "sorte: entrega dos giros e prêmios secretos",
    up: () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS sorte_secret_prizes (
          slot INTEGER PRIMARY KEY,
          label TEXT NOT NULL,
          description TEXT,
          updated_at TEXT NOT NULL
        );
      `);
      const columns = db.query("PRAGMA table_info(sorte_spins)").all() as { name: string }[];
      const has = (name: string) => columns.some((c) => c.name === name);
      if (!has("fulfillment_status")) {
        db.exec("ALTER TABLE sorte_spins ADD COLUMN fulfillment_status TEXT NOT NULL DEFAULT 'pending'");
      }
      if (!has("fulfilled_at")) db.exec("ALTER TABLE sorte_spins ADD COLUMN fulfilled_at TEXT");
      if (!has("admin_note")) db.exec("ALTER TABLE sorte_spins ADD COLUMN admin_note TEXT");
      db.exec("CREATE INDEX IF NOT EXISTS idx_sorte_spins_prize ON sorte_spins(prize_kind, created_at)");
    },
  },
  {
    version: 4,
    name: "sorte: roleta editável e probabilidades dos prêmios",
    up: () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS sorte_prizes (
          id TEXT PRIMARY KEY,
          position INTEGER NOT NULL,
          kind TEXT NOT NULL,
          label TEXT NOT NULL,
          short TEXT NOT NULL,
          amount INTEGER,
          weight REAL NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      const count = (db.query("SELECT COUNT(*) AS c FROM sorte_prizes").get() as { c: number } | null)?.c ?? 0;
      if (count === 0) {
        const t = new Date().toISOString();
        for (const [index, slice] of DEFAULT_SORTE_SLICES.entries()) {
          db.query(
            "INSERT INTO sorte_prizes (id, position, kind, label, short, amount, weight, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
          ).run(slice.id, index, slice.kind, slice.label, slice.short, slice.amount, slice.weight, t, t);
        }
      }
    },
  },
  {
    version: 5,
    name: "sorte: giros grátis mensais nos planos Essencial e Premium",
    up: () => {
      const grant = [
        ["essencial", 2, "2 giros grátis na Sorte por mês"],
        ["premium", 5, "5 giros grátis na Sorte por mês"],
      ] as const;
      for (const [slug, credits, text] of grant) {
        run("UPDATE subscription_plans SET sorte_credits_month = ? WHERE slug = ? AND sorte_credits_month = 0", credits, slug);
        const row = one<{ id: string; benefits: string }>("SELECT id, benefits FROM subscription_plans WHERE slug = ?", slug);
        if (!row) continue;
        let list: string[] = [];
        try {
          const parsed = JSON.parse(row.benefits || "[]");
          if (Array.isArray(parsed)) list = parsed.map(String);
        } catch {}
        if (!list.some((b) => /giros? grátis/i.test(b))) {
          list.push(text);
          run("UPDATE subscription_plans SET benefits = ? WHERE id = ?", JSON.stringify(list), row.id);
        }
      }
      // Um crédito de plano por assinatura e mês (idempotência no banco).
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_sorte_credit_ledger_plan ON sorte_credit_ledger(ref) WHERE reason = 'plano'");
    },
  },
  {
    version: 6,
    name: "sorte: metas de giros e visualizações mais fáceis",
    up: () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS sorte_goal_rewards (
          user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          spins_goal INTEGER NOT NULL,
          spin_id TEXT,
          created_at TEXT NOT NULL,
          PRIMARY KEY (user_id, spins_goal)
        );
      `);
      run(
        "UPDATE sorte_prizes SET weight = weight * ?, updated_at = ? WHERE kind = 'visualizacoes' AND weight > 0",
        SORTE_VIEWS_BOOST,
        new Date().toISOString(),
      );
    },
  },
  {
    version: 7,
    name: "sorte: 1 giro grátis por dia",
    up: () => {
      db.exec(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_sorte_credit_ledger_daily ON sorte_credit_ledger(ref) WHERE reason = 'diario'",
      );
    },
  },
  {
    version: 8,
    name: "sorte: preço do giro 25% menor",
    up: () => {
      const row = one<{ value: string }>(
        "SELECT value FROM platform_settings WHERE key = ?",
        SORTE_SETTING_CREDIT_CENTS,
      );
      const current = parseSorteCreditCents(row?.value);
      if (current) {
        run(
          "UPDATE platform_settings SET value = ? WHERE key = ?",
          String(Math.round(current * 0.75)),
          SORTE_SETTING_CREDIT_CENTS,
        );
      }
    },
  },
  {
    version: 9,
    name: "sorte: oferta de assinante depois do giro (1 por dia)",
    up: () => {
      db.exec(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_sorte_credit_ledger_offer ON sorte_credit_ledger(ref) WHERE reason = 'oferta'",
      );
    },
  },
];

export function runMigrations() {
  const applied = new Set(
    (db.query("SELECT version FROM schema_migrations").all() as { version: number }[]).map((r) => r.version),
  );
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    const t = new Date().toISOString();
    db.transaction(() => {
      m.up();
      run("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)", m.version, m.name, t);
    })();
    console.log(`[migration] applied v${m.version}: ${m.name}`);
  }
  // Mark baseline as applied if no migrations recorded yet.
  if (!one("SELECT version FROM schema_migrations LIMIT 1")) {
    run("INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, 'baseline', ?)", new Date().toISOString());
  }
}

runMigrations();
