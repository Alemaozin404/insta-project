import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "./api";
import { vary } from "./copy";
import type { Bootstrap, Category, PackageItem } from "./types";
import { Icon } from "@/components/icons";

/* ---------------------------------- toasts --------------------------------- */

type Toast = { id: number; message: string; tone: "success" | "error" | "info" };
const ToastCtx = createContext<(message: string, tone?: Toast["tone"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

function ToastHost({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-200 flex w-full max-w-sm -translate-x-1/2 flex-col gap-2 px-4 sm:bottom-6 sm:left-auto sm:right-6 sm:translate-x-0">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm shadow-[0_20px_60px_-20px_rgba(0,0,0,.9)] backdrop-blur-xl ${
            t.tone === "error"
              ? "border-pink/40 bg-[#25101f] text-[#ffd6ea]"
              : t.tone === "success"
                ? "border-emerald-400/35 bg-[#0f1f1a] text-[#c9f7e5]"
                : "border-white/12 bg-[#161027] text-white/85"
          }`}
          style={{ animation: "fadeUp .3s cubic-bezier(.22,.61,.36,1) both" }}
        >
          <Icon
            name={t.tone === "error" ? "warning" : t.tone === "success" ? "checkCircle" : "info"}
            className="mt-0.5 h-4 w-4 shrink-0"
          />
          <span className="leading-snug">{t.message}</span>
        </div>
      ))}
    </div>
  );
}

/* ----------------------------------- app ----------------------------------- */

type AppState = {
  boot: Bootstrap | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<Bootstrap | null>;
  setBoot: (updater: (prev: Bootstrap) => Bootstrap) => void;
  logout: () => Promise<void>;
};

const AppCtx = createContext<AppState>({
  boot: null,
  loading: true,
  error: null,
  refresh: async () => null,
  setBoot: () => {},
  logout: async () => {},
});
export const useApp = () => useContext(AppCtx);

export function AppProvider({ children }: { children: ReactNode }) {
  const [boot, setBootState] = useState<Bootstrap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);

  const toast = useCallback((message: string, tone: Toast["tone"] = "info") => {
    const id = ++counter.current;
    // sistema de textos: cada toast conhecido ganha uma redação variada por seção
    const text = vary(message);
    setToasts((prev) => [...prev.slice(-2), { id, message: text, tone }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4800);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api<Bootstrap>("/bootstrap");
      setBootState(data);
      setError(null);
      return data;
    } catch (err: any) {
      setError(err?.message ?? "Falha ao carregar a plataforma.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Keep prices, plans and campaigns fresh without a page reload.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 90_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const setBoot = useCallback((updater: (prev: Bootstrap) => Bootstrap) => {
    setBootState((prev) => (prev ? updater(prev) : prev));
  }, []);

  const logout = useCallback(async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    setBootState((prev) =>
      prev ? { ...prev, user: null, subscription: null, catalog: prev.catalog } : prev,
    );
    toast("Sessão encerrada.", "info");
    await refresh();
  }, [refresh, toast]);

  useEffect(() => {
    if (!boot) return;
    document.title = boot.settings.seoTitle || boot.settings.platformName;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute("content", boot.settings.seoDescription);

    // Brand colours configured in the admin panel.
    const root = document.documentElement.style;
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
    if (hex.test(boot.settings.colorPrimary)) root.setProperty("--color-violet", boot.settings.colorPrimary);
    if (hex.test(boot.settings.colorAccent)) root.setProperty("--color-pink", boot.settings.colorAccent);
    if (hex.test(boot.settings.colorHighlight)) root.setProperty("--color-flame", boot.settings.colorHighlight);
    if (boot.settings.faviconUrl) {
      let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!link) {
        link = document.createElement("link");
        link.rel = "icon";
        document.head.appendChild(link);
      }
      link.href = boot.settings.faviconUrl;
    }
  }, [boot]);

  const value = useMemo<AppState>(
    () => ({ boot, loading, error, refresh, setBoot, logout }),
    [boot, loading, error, refresh, setBoot, logout],
  );

  return (
    <ToastCtx.Provider value={toast}>
      <AppCtx.Provider value={value}>
        {children}
        <ToastHost toasts={toasts} />
      </AppCtx.Provider>
    </ToastCtx.Provider>
  );
}

/* ----------------------------------- cart ---------------------------------- */

export type CartEntry = { packageId: string; quantity: number };
export type ResolvedCartLine = {
  pkg: PackageItem;
  qty: number;
  categoryName: string;
  productName: string;
  lineTotalCents: number;
};

type CartState = {
  entries: CartEntry[];
  lines: ResolvedCartLine[];
  count: number;
  subtotalCents: number;
  add: (packageId: string, qty?: number) => void;
  setQty: (packageId: string, qty: number) => void;
  remove: (packageId: string) => void;
  clear: () => void;
  has: (packageId: string) => boolean;
};

const CartCtx = createContext<CartState>({
  entries: [],
  lines: [],
  count: 0,
  subtotalCents: 0,
  add: () => {},
  setQty: () => {},
  remove: () => {},
  clear: () => {},
  has: () => false,
});
export const useCart = () => useContext(CartCtx);

const STORAGE_KEY = "cineflux_cart_v1";

function readCart(): CartEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e: any) => e && typeof e.packageId === "string")
      .map((e: any) => ({ packageId: e.packageId, quantity: Math.max(1, Math.min(10, Number(e.quantity) || 1)) }))
      .slice(0, 20);
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { boot } = useApp();
  const [entries, setEntries] = useState<CartEntry[]>(() => readCart());

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch {}
  }, [entries]);

  const lines = useMemo<ResolvedCartLine[]>(() => {
    if (!boot) return [];
    const found: ResolvedCartLine[] = [];
    for (const entry of entries) {
      for (const cat of boot.catalog as Category[]) {
        for (const product of cat.products) {
          const pkg = product.packages.find((p) => p.id === entry.packageId);
          if (pkg) {
            found.push({
              pkg,
              qty: entry.quantity,
              categoryName: cat.name,
              productName: product.name,
              lineTotalCents: pkg.priceCents * entry.quantity,
            });
          }
        }
      }
    }
    return found;
  }, [boot, entries]);

  const value = useMemo<CartState>(() => {
    const subtotal = lines.reduce((acc, l) => acc + l.lineTotalCents, 0);
    return {
      entries,
      lines,
      count: lines.reduce((acc, l) => acc + l.qty, 0),
      subtotalCents: subtotal,
      add: (packageId, qty = 1) =>
        setEntries((prev) => {
          const existing = prev.find((e) => e.packageId === packageId);
          if (existing) {
            return prev.map((e) =>
              e.packageId === packageId ? { ...e, quantity: Math.min(10, e.quantity + qty) } : e,
            );
          }
          return [...prev, { packageId, quantity: qty }].slice(0, 20);
        }),
      setQty: (packageId, qty) =>
        setEntries((prev) =>
          prev
            .map((e) => (e.packageId === packageId ? { ...e, quantity: Math.max(0, Math.min(10, qty)) } : e))
            .filter((e) => e.quantity > 0),
        ),
      remove: (packageId) => setEntries((prev) => prev.filter((e) => e.packageId !== packageId)),
      clear: () => setEntries([]),
      has: (packageId) => entries.some((e) => e.packageId === packageId),
    };
  }, [entries, lines]);

  return <CartCtx.Provider value={value}>{children}</CartCtx.Provider>;
}
