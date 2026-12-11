/** Contratos do UMEE compartilhados pela interface e pelo motor. */

export type UmeePoints = { explore: number; order: number; subscription: number; profile: number };

export type UmeeAchievement = {
  id: string;
  title: string;
  description: string;
  metric: string;
  target: number;
  hidden: boolean;
  xp: number;
  unlocked: boolean;
  unlockedAt: string | null;
};

export type UmeeChallenge = {
  id: string;
  title: string;
  description: string | null;
  kind: string;
  metric: string;
  target: number;
  xp: number;
  startsAt: string;
  endsAt: string | null;
  progress: number;
  completed: boolean;
  completedAt: string | null;
};

export type UmeeHistoryEntry = { kind: string; title: string; points: number; at: string };

export type UmeeCategoryProgress = { id: string; points: number };

export type UmeeEconomy = {
  dailyCap: number;
  weeklyCap: number;
  dailyUsed: number;
  weeklyUsed: number;
  dailyRemaining: number;
  weeklyRemaining: number;
  dailyResetsAt: string;
  weeklyResetsAt: string;
  timezone: string;
  weekStartsOn: number;
  suspended: boolean;
  suspendedUntil: string | null;
  categories: { id: string; cap: number; used: number; remaining: number | null }[];
  activities: Record<string, boolean>;
};

export type UmeeState = {
  enabled: boolean;
  globallyEnabled: boolean;
  points: UmeePoints;
  dailyCap: number;
  weeklyCap: number;
  dailyExplorePoints: number;
  economy: UmeeEconomy;
  progress: {
    xp: number;
    level: number;
    levelXp: number;
    nextLevelXp: number;
    xpIntoTier: number;
    xpTier: number;
    progressPct: number;
  };
  categories: UmeeCategoryProgress[];
  achievements: UmeeAchievement[];
  challenges: UmeeChallenge[];
  history: UmeeHistoryEntry[];
  preferences: { enabled: boolean; notifications: boolean };
  config: { version: number };
};

export type RecognitionKind = "achievement" | "level" | "challenge";

export type ReceivedCoupon = {
  grantId: string;
  code: string;
  name: string;
  description: string | null;
  benefitType: string;
  specialBenefit: string | null;
  type: string;
  value: number;
  rarity: string | null;
  startsAt: string | null;
  endsAt: string | null;
  requiresApproval: boolean;
  minPurchaseCents: number;
  maxUsesPerUser: number;
  status: "available" | "redeemed" | "expired" | "suspended" | "canceled";
  issuedAt: string;
  redeemedAt: string | null;
};

export type CouponHistoryEntry = {
  at: string;
  discountCents: number;
  code: string;
  orderCode: string | null;
};

export type ReceivedCoupons = {
  coupons: ReceivedCoupon[];
  history: CouponHistoryEntry[];
};

export type Recognition = {
  id: string;
  kind: RecognitionKind;
  title: string;
  description: string;
  xp: number;
  at: number;
};
