import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const DB_PATH = process.env.DB_PATH ?? "./data/app.db";
mkdirSync(path.dirname(path.resolve(DB_PATH)), { recursive: true });

export const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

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
  required_plan_id TEXT,
  eligible TEXT NOT NULL DEFAULT 'all',
  requires_approval INTEGER NOT NULL DEFAULT 0,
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

/* ------------------------------------------------------------------ */
/* Seed                                                               */
/* ------------------------------------------------------------------ */

const DEFAULT_SETTINGS: Record<string, string> = {
  platform_name: "CINEFLUX",
  logo_url: "",
  favicon_url: "",
  color_primary: "#812EFF",
  color_accent: "#F12F9B",
  color_highlight: "#FF7B35",
  whatsapp_number: "",
  support_email: "contato@cineflux.app",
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
  seo_title: "CINEFLUX — Serviços para Instagram",
  seo_description:
    "Serviços para seguidores, curtidas e visualizações no Instagram, com planos de assinatura e atendimento humano.",
  terms_text:
    "Ao utilizar a plataforma você concorda que os pedidos são registrados e concluídos por atendimento humano no WhatsApp. Prazos, formas de pagamento e condições são informados no atendimento antes de qualquer cobrança. Não há garantia de resultados específicos de engajamento ou alcance.",
  privacy_text:
    "Coletamos apenas os dados necessários para atendimento dos pedidos: nome, e-mail e identificador público do Instagram. Seus dados não são vendidos. A senha é armazenada com hash irreversível. Você pode solicitar a exclusão da conta pelo canal de atendimento.",
  // Off by default: reset tokens are never exposed unless an operator opts in
  // and the request comes from loopback (see /auth/forgot).
  show_reset_link: "0",
  checkout_notice:
    "Ao confirmar, seu pedido é registrado com status AGUARDANDO ATENDIMENTO. O pagamento e a execução só começam após o contato no WhatsApp.",
};

const FAQ_SEED = [
  {
    q: "Como funciona o pedido?",
    a: "Escolha um pacote no catálogo, faça login, confirme seu @ do Instagram e finalize. O pedido é registrado com um código único e você é levado ao WhatsApp comercial para combinar pagamento e prazo.",
  },
  {
    q: "Preciso informar meu @ do Instagram?",
    a: "Sim. O identificador é obrigatório em todo pedido, porque é nele que o serviço é aplicado. Você pode cadastrá-lo no momento do cadastro ou atualizar na sua conta.",
  },
  {
    q: "O pagamento é automático?",
    a: "Não. Nenhum pagamento é cobrado dentro da plataforma. O pedido fica como aguardando atendimento até a confirmação da equipe no WhatsApp.",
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
      `INSERT INTO subscription_plans (id, slug, name, tagline, price_cents, discount_percent, benefits, badge, highlight, active, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      uuid(),
      "essencial",
      "Essencial",
      "Para quem está começando a crescer",
      2490,
      5,
      JSON.stringify([
        "5% de desconto no catálogo elegível",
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
      `INSERT INTO subscription_plans (id, slug, name, tagline, price_cents, discount_percent, benefits, badge, highlight, active, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      uuid(),
      "premium",
      "Premium",
      "Máximo desconto e prioridade no atendimento",
      4990,
      10,
      JSON.stringify([
        "10% de desconto no catálogo elegível",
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
        const quantity = (i + 1) * 100;
        run(
          `INSERT INTO catalog_packages (id, product_id, quantity, original_price_cents, cost_cents, active, popularity, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, 1, ?, ?, ?, ?)`,
          uuid(),
          productId,
          quantity,
          price,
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

  const adminEmail = (process.env.ADMIN_EMAIL ?? "admin@cineflux.app").toLowerCase();
  if (!one("SELECT id FROM profiles WHERE role IN ('admin','superadmin') LIMIT 1")) {
    const password = process.env.ADMIN_PASSWORD ?? "Admin@2026";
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
