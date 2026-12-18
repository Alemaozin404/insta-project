export type PublicUser = {
  id: string;
  name: string;
  email: string;
  instagram: string | null;
  role: "user" | "admin" | "superadmin";
  status: "active" | "blocked";
  instagramChanges: number;
  instagramChangedAt: string | null;
  createdAt: string;
};

export type Settings = {
  platformName: string;
  logoUrl: string;
  faviconUrl: string;
  colorPrimary: string;
  colorAccent: string;
  colorHighlight: string;
  whatsappConfigured: boolean;
  supportEmail: string;
  instagramUrl: string;
  tiktokUrl: string;
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
  heroPrimaryLabel: string;
  heroSecondaryLabel: string;
  heroBadge: string;
  heroImageUrl: string;
  noticeBar: string;
  seoTitle: string;
  seoDescription: string;
  checkoutNotice: string;
  terms: string;
  privacy: string;
};

export type PackageItem = {
  id: string;
  quantity: number;
  priceCents: number;
  price: string;
  basePriceCents: number;
  basePrice: string;
  originalPriceCents: number;
  originalPrice: string;
  discountPercent: number;
  discountCents: number;
  isOffer: boolean;
  isNew: boolean;
  popular: boolean;
  available: boolean;
  offerEndsAt: string | null;
};

export type Product = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  featured: boolean;
  packages: PackageItem[];
};

export type Category = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  icon: string;
  imageUrl: string | null;
  products: Product[];
};

export type PlanView = {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  priceCents: number;
  price: string;
  period: string;
  discountPercent: number;
  insurancePercent: number;
  /** Prazo de entrega em horas definido no painel de planos. */
  deliveryHours: number;
  benefits: string[];
  badge: string | null;
  highlight: boolean;
  active: boolean;
};

export type Popup = {
  id: string;
  type: "modal" | "banner" | "toast" | "card" | "new_package";
  title: string;
  description: string | null;
  imageUrl: string | null;
  ctaLabel: string | null;
  ctaUrl: string | null;
  priority: number;
  frequency: string;
  startsAt: string | null;
  endsAt: string | null;
  categoryId: string | null;
};

export type Promotion = {
  id: string;
  name: string;
  description: string | null;
  bannerText: string | null;
  discountPercent: number;
  categoryId: string | null;
  endsAt: string | null;
};

export type Bootstrap = {
  settings: Settings;
  catalog: Category[];
  plans: PlanView[];
  faq: { q: string; a: string }[];
  promotions: Promotion[];
  popups: Popup[];
  pricing: {
    essentialDiscount: number;
    premiumDiscount: number;
    allowStacking: boolean;
    upgradeDiscount: number;
    upgradeUpfrontSplit: number;
    /** Percentual de imposto já incluído nos preços. */
    taxesPercent: number;
    /** Prazo de entrega em horas: sem plano e por plano. */
    deliveryHours: {
      withoutPlan: number;
      byPlanSlug: Record<string, number>;
    };
  };
  user: PublicUser | null;
  accountBlocked?: boolean;
  subscription: {
    planName: string;
    planSlug: string;
    planId: string;
    discountPercent: number;
    periodEnd: string | null;
  } | null;
};

export type OrderItemView = {
  id: string;
  categoryName: string;
  productName: string;
  quantity: number;
  unitOriginal: string;
  unitFinal: string;
  unitOriginalCents: number;
  unitFinalCents: number;
  lineTotal: string;
  lineTotalCents: number;
};

export type OrderView = {
  id: string;
  code: string;
  status: string;
  statusLabel: string;
  customerName: string;
  customerEmail: string;
  instagram: string;
  channel?: "instagram" | "tiktok";
  subtotal: string;
  subtotalCents: number;
  planDiscount: string;
  planDiscountCents: number;
  couponDiscount: string;
  couponDiscountCents: number;
  discountCents: number;
  subscriptionDiscountPercent: number;
  planName: string | null;
  couponCode: string | null;
  total: string;
  totalCents: number;
  notes: string | null;
  whatsappMessage: string;
  whatsappSentAt: string | null;
  createdAt: string;
  /** Prazo de entrega em horas e o limite calculado a partir da criação. */
  deliveryHours?: number;
  deliveryDeadline?: string | null;
  items: OrderItemView[];
};

export type SubscriptionPayload = {
  current: null | {
    id: string;
    planName: string;
    planSlug: string;
    planId: string;
    price: string;
    priceCents: number;
    discountPercent: number;
    status: string;
    startedAt: string | null;
    periodEnd: string | null;
    nextRenewalAt: string | null;
    cancelledAt: string | null;
  };
  pending: null | {
    id: string;
    planId: string;
    planName: string;
    planSlug: string;
    changeType: string;
    price: string;
    status: string;
    createdAt: string;
    payments: { id: string; amount: string; amountCents: number; kind: string; status: string; dueAt: string | null }[];
  };
  history: {
    id: string;
    planName: string;
    planSlug: string;
    status: string;
    changeType: string;
    price: string;
    startedAt: string | null;
    periodEnd: string | null;
    cancelledAt: string | null;
    createdAt: string;
  }[];
  payments: {
    id: string;
    amount: string;
    kind: string;
    status: string;
    dueAt: string | null;
    paidAt: string | null;
    createdAt: string;
  }[];
};
