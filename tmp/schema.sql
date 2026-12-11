CREATE TABLE admin_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  actor_email TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  details TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE cart_activity (
  user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE catalog_categories (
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
CREATE TABLE catalog_packages (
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
CREATE TABLE catalog_products (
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
CREATE TABLE collaborator_commissions (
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
CREATE TABLE collaborator_messages (
  id TEXT PRIMARY KEY,
  collaborator_id TEXT NOT NULL REFERENCES collaborators(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE TABLE collaborator_month_awards (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL UNIQUE,
  collaborator_id TEXT NOT NULL REFERENCES collaborators(id) ON DELETE CASCADE,
  coupon_id TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  sales_cents INTEGER NOT NULL DEFAULT 0,
  orders INTEGER NOT NULL DEFAULT 0,
  granted_at TEXT NOT NULL,
  collected_at TEXT
);
CREATE TABLE collaborators (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  coupon_id TEXT NOT NULL UNIQUE REFERENCES coupons(id) ON DELETE CASCADE,
  commission_percent INTEGER NOT NULL DEFAULT 5,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
, user_id TEXT);
CREATE TABLE coupon_grants (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'available',
  issued_at TEXT NOT NULL,
  redeemed_at TEXT,
  revoked_at TEXT, milestone_level INTEGER,
  UNIQUE (coupon_id, user_id)
);
CREATE TABLE coupon_redemptions (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  order_id TEXT,
  discount_cents INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE coupons (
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
, campaign_name TEXT, benefit_type TEXT, special_benefit TEXT, distribution TEXT, eligibility_json TEXT NOT NULL DEFAULT '{}', released_at TEXT, suspended_at TEXT, canceled_at TEXT, updated_at TEXT, first_purchase_only INTEGER NOT NULL DEFAULT 0, rarity TEXT);
CREATE TABLE gamification_achievements (
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL,
  xp_awarded INTEGER NOT NULL DEFAULT 0,
  unlocked_at TEXT NOT NULL,
  PRIMARY KEY (user_id, achievement_id)
);
CREATE TABLE gamification_challenge_completions (
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  challenge_id TEXT NOT NULL REFERENCES gamification_challenges(id) ON DELETE CASCADE,
  xp_awarded INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, challenge_id)
);
CREATE TABLE gamification_challenges (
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
CREATE TABLE gamification_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  event_key TEXT NOT NULL,
  points INTEGER NOT NULL,
  source_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, event_key)
);
CREATE TABLE gamification_preferences (
  user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  notifications INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE TABLE gamification_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  points_json TEXT NOT NULL DEFAULT '{}',
  daily_cap INTEGER NOT NULL DEFAULT 120,
  achievements_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
, weekly_cap INTEGER NOT NULL DEFAULT 500, timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo', week_starts_on INTEGER NOT NULL DEFAULT 1, category_caps_json TEXT NOT NULL DEFAULT '{}', activities_json TEXT NOT NULL DEFAULT '{"explore":true,"order":true,"subscription":true,"profile":true}', suspended_until TEXT);
CREATE TABLE login_tickets (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  package_id TEXT,
  category_name TEXT NOT NULL,
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_original_cents INTEGER NOT NULL,
  unit_final_cents INTEGER NOT NULL,
  line_total_cents INTEGER NOT NULL
, distributor_cost_cents INTEGER, distributor_cost_estimated INTEGER NOT NULL DEFAULT 0);
CREATE TABLE orders (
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
, idempotency_key TEXT, insurance_cents INTEGER NOT NULL DEFAULT 0);
CREATE TABLE password_resets (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE popups (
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
CREATE TABLE pricing_rules (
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
CREATE TABLE profiles (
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
, instagram_followers INTEGER, instagram_checked_at TEXT);
CREATE TABLE promotions (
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
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset INTEGER NOT NULL
);
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE subscription_payments (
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
CREATE TABLE subscription_plans (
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
, insurance_percent INTEGER NOT NULL DEFAULT 15);
CREATE TABLE subscriptions (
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
CREATE TABLE user_totp (
  user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  backup_codes TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  confirmed_at TEXT
);
CREATE INDEX idx_admin_logs_created ON admin_logs(created_at);
CREATE INDEX idx_collaborator_commissions_collaborator ON collaborator_commissions(collaborator_id, created_at);
CREATE INDEX idx_collaborator_commissions_order ON collaborator_commissions(order_id);
CREATE INDEX idx_collaborator_messages_collaborator ON collaborator_messages(collaborator_id, created_at);
CREATE INDEX idx_collaborator_month_awards_collaborator ON collaborator_month_awards(collaborator_id, month);
CREATE INDEX idx_collaborators_status ON collaborators(status);
CREATE UNIQUE INDEX idx_collaborators_user ON collaborators(user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX idx_coupon_grants_milestone ON coupon_grants(user_id, milestone_level) WHERE milestone_level IS NOT NULL;
CREATE INDEX idx_coupon_grants_user ON coupon_grants(user_id, status);
CREATE INDEX idx_coupon_use ON coupon_redemptions(coupon_id, user_id);
CREATE INDEX idx_gamification_events_user ON gamification_events(user_id, created_at);
CREATE INDEX idx_order_items_order ON order_items(order_id);
CREATE UNIQUE INDEX idx_orders_idempotency ON orders(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_orders_user ON orders(user_id);
CREATE INDEX idx_packages_product ON catalog_packages(product_id);
CREATE INDEX idx_payments_sub ON subscription_payments(subscription_id);
CREATE INDEX idx_products_category ON catalog_products(category_id);
CREATE INDEX idx_rate_limits_reset ON rate_limits(reset);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE UNIQUE INDEX idx_subs_one_active ON subscriptions(user_id) WHERE status = 'active';
CREATE UNIQUE INDEX idx_subs_one_pending ON subscriptions(user_id) WHERE status = 'pending_payment';
CREATE INDEX idx_subs_user ON subscriptions(user_id);
