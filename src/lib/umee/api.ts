import { api } from "@/lib/api";
import type { ReceivedCoupons, UmeeState } from "./types";

export type ExploreResponse = {
  awarded: boolean;
  duplicate?: boolean;
  reason?: "disabled" | "daily_cap";
  unlocked?: string[];
  state: UmeeState;
};

export const umeeApi = {
  state: () => api<UmeeState>("/gamification/me"),
  explore: (path: string) => api<ExploreResponse>("/gamification/explore", { method: "POST", body: { path } }),
  preferences: (patch: { enabled?: boolean; notifications?: boolean }) =>
    api<UmeeState>("/gamification/preferences", { method: "PATCH", body: patch }),
  receivedCoupons: () => api<ReceivedCoupons>("/coupons/mine"),
};
