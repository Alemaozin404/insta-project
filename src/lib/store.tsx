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
import { api, API_BASE } from "./api";
import { vary } from "./copy";
import type { Bootstrap, Category, PackageItem } from "./types";
import { Icon } from "@/components/icons";
import { Modal, Button } from "@/components/ui";
import { setHomeChannel, useChannel, type Channel } from "./channel";
import { applyAppearance, normalizeAppearance } from "./appearance";

/* ---------------------------------- toasts --------------------------------- */

type Toast = { id: number; message: string; tone: "success" | "error" | "info" };
const ToastCtx = createContext<(message: string, tone?: Toast["tone"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

function ToastHost({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toast-host pointer-events-none fixed bottom-4 left-1/2 z-200 flex w-full max-w-sm -translate-x-1/2 flex-col gap-2 px-4 sm:bottom-6 sm:left-auto sm:right-6 sm:translate-x-0">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm shadow-[0_20px_60px_-20px_rgba(0,0,0,.9)] backdrop-blur-xl ${
            t.tone === "error"
              ? "border-pink/40 bg-paper-2 text-[#E3A03A]"
              : t.tone === "success"
                ? "border-vetiver/35 bg-paper-2 text-[#8FC7A4]"
                : "border-vetiver/12 bg-paper-2 text-bark/85"
          }`}
          style={{ animation: "floatIn .3s cubic-bezier(.22,.61,.36,1) both" }}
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
  connection: "connecting" | "online" | "offline";
  refresh: () => Promise<Bootstrap | null>;
  setBoot: (updater: (prev: Bootstrap) => Bootstrap) => void;
  logout: () => Promise<void>;
};

const AppCtx = createContext<AppState>({
  boot: null,
  loading: true,
  error: null,
  connection: "connecting",
  refresh: async () => null,
  setBoot: () => {},
  logout: async () => {},
});
export const useApp = () => useContext(AppCtx);

export function AppProvider({ children }: { children: ReactNode }) {
  const { channel } = useChannel();
  const [boot, setBootState] = useState<Bootstrap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<"connecting" | "online" | "offline">("connecting");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const counter = useRef(0);

  const toast = useCallback((message: string, tone: Toast["tone"] = "info") => {
    const id = ++counter.current;
    // sistema de textos: cada toast conhecido ganha uma redação variada por seção
    const text = vary(message);
    setToasts((prev) => [...prev.slice(-2), { id, message: text, tone }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4800);
  }, []);

  // ── conexão com a API ─────────────────────────────────────────────────────
  // Uma única tentativa por vez (quem chamar durante uma requisição em curso
  // recebe a mesma promise), reconexão a cada 20s enquanto estiver offline e
  // parada imediata quando a API responde. O catálogo vem no mesmo payload,
  // então ele se atualiza sozinho na recuperação.
  const retryTimer = useRef<number | null>(null);
  const inFlight = useRef<Promise<Bootstrap | null> | null>(null);
  const refreshRef = useRef<() => Promise<Bootstrap | null>>(async () => null);
  // Última versão do site conhecida: o servidor manda sinal a cada 1s e o site
  // só re-busca o bootstrap quando a versão muda.
  const versionRef = useRef<string | null>(null);

  const applyVersion = useCallback((v: unknown) => {
    if (typeof v !== "string" || !v) return;
    const prev = versionRef.current;
    if (prev !== null && prev !== v) {
      void refreshRef.current();
      window.dispatchEvent(new CustomEvent("postsallay:sync", { detail: { version: v } }));
    }
    versionRef.current = v;
  }, []);

  const refresh = useCallback((): Promise<Bootstrap | null> => {
    if (inFlight.current) return inFlight.current;

    const attempt = (async () => {
      try {
        const data = await api<Bootstrap>("/bootstrap");
        if (typeof data.version === "string" && data.version) versionRef.current = data.version;
        setBootState(data);
        setError(null);
        setConnection("online");
        return data;
      } catch (err: any) {
        setError(err?.message ?? "Falha ao carregar a plataforma.");
        setConnection("offline");
        return null;
      } finally {
        setLoading(false);
      }
    })().then((data) => {
      inFlight.current = null;
      if (data) {
        // voltou: nenhuma nova tentativa fica agendada
        if (retryTimer.current !== null) {
          window.clearTimeout(retryTimer.current);
          retryTimer.current = null;
        }
      } else if (retryTimer.current === null) {
        retryTimer.current = window.setTimeout(() => {
          retryTimer.current = null;
          void refreshRef.current();
        }, 20_000);
      }
      return data;
    });

    inFlight.current = attempt;
    return attempt;
  }, [channel]);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    void refresh();

    // rede de volta / navegador offline: reage na hora, sem esperar o ciclo
    const onOnline = () => void refresh();
    const onOffline = () => setConnection("offline");
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (retryTimer.current !== null) {
        window.clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
    };
  }, [refresh]);

  // Sincronização em tempo real: a cada 1s o site pede o sinal de versão ao
  // servidor (e recebe sinais pelo SSE). Se a versão mudou, re-busca tudo.
  useEffect(() => {
    let stopped = false;
    let ticking = false;
    const tick = async () => {
      if (stopped || ticking || inFlight.current) return;
      if (document.visibilityState !== "visible") return;
      ticking = true;
      try {
        const res = await api<{ version?: string }>("/sync");
        applyVersion(res?.version);
      } catch {
        /* sem conexão: o refresh já cuida do estado offline */
      } finally {
        ticking = false;
      }
    };
    const id = window.setInterval(() => void tick(), 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [applyVersion]);

  // Atualização em tempo real via SSE: o servidor manda sinal a cada 1s.
  useEffect(() => {
    let es: EventSource | null = null;
    try {
      es = new EventSource(`${API_BASE || ""}/api/events`, { withCredentials: true });
      es.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          applyVersion(data?.version);
        } catch {
          /* ignore */
        }
      };
      es.onerror = () => {
        // EventSource tenta reconectar automaticamente.
      };
    } catch {
      /* ignore */
    }
    return () => {
      if (es) es.close();
    };
  }, [applyVersion]);

  useEffect(() => {
    if (boot?.accountBlocked) setBlockedOpen(true);
  }, [boot?.accountBlocked]);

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
    const isTikTokPage = typeof window !== "undefined" && window.location.pathname === "/tiktok";
    document.title = isTikTokPage
      ? `${boot.settings.platformName} — Serviços para TikTok`
      : boot.settings.seoTitle || boot.settings.platformName;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) {
      meta.setAttribute(
        "content",
        isTikTokPage
          ? "Seguidores, curtidas e visualizações para TikTok com oferta de fim de semana e atendimento humano. Veja preços e pacotes da loja TikTok."
          : boot.settings.seoDescription,
      );
    }

    // Aparência pessoal da conta (Minha conta → Perfil). Sem escolha pessoal, usa o padrão do site (Configurações → Aparências).
    const personal = boot.user?.appearance ? normalizeAppearance(boot.user.appearance) : null;
    applyAppearance(personal ?? normalizeAppearance(boot.settings.appearance));

    // Aba inicial do site (Configurações → Aba inicial).
    setHomeChannel(boot.settings.homeChannel === "tiktok" ? "tiktok" : "instagram");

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
    () => ({ boot, loading, error, connection, refresh, setBoot, logout }),
    [boot, loading, error, connection, refresh, setBoot, logout],
  );

  return (
    <ToastCtx.Provider value={toast}>
      <AppCtx.Provider value={value}>
        {children}
        <Modal
          open={blockedOpen}
          onClose={() => {}}
          title="Conta bloqueada"
          description="Seu acesso foi suspenso ou bloqueado."
          size="sm"
          footer={
            <Button
              variant="primary"
              onClick={() => {
                setBlockedOpen(false);
                void logout();
              }}
            >
              Sair da conta
            </Button>
          }
        >
          <p className="text-sm text-bark/80">
            Sua conta está bloqueada ou suspensa. Entre em contato com o suporte para mais informações.
          </p>
        </Modal>
        <ToastHost toasts={toasts} />
      </AppCtx.Provider>
    </ToastCtx.Provider>
  );
}

/* ----------------------------------- cart ---------------------------------- */

export type CartEntry = { packageId: string; quantity: number };
export type CartCoupon = { code: string; value: number; description: string | null };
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
  recoveryCoupon: CartCoupon | null;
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
  recoveryCoupon: null,
  add: () => {},
  setQty: () => {},
  remove: () => {},
  clear: () => {},
  has: () => false,
});
export const useCart = () => useContext(CartCtx);

const STORAGE_KEY = "postsallay_cart_v1";
const storageKeyFor = (channel: Channel) => (channel === "tiktok" ? "postsallay_cart_tiktok_v1" : STORAGE_KEY);

function readCart(key = STORAGE_KEY): CartEntry[] {
  try {
    const raw = localStorage.getItem(key);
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
  const { channel } = useChannel();
  return <CartInner key={channel} channel={channel}>{children}</CartInner>;
}

function CartInner({ children, channel }: { children: ReactNode; channel: Channel }) {
  const { boot, refresh } = useApp();
  const toast = useToast();
  const storageKey = storageKeyFor(channel);
  const [entries, setEntries] = useState<CartEntry[]>(() => readCart(storageKey));
  const [recoveryCoupon, setRecoveryCoupon] = useState<CartCoupon | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(entries));
    } catch {}
  }, [entries, storageKey]);

  const userId = boot?.user?.id ?? null;
  useEffect(() => {
    if (!userId) {
      setRecoveryCoupon(null);
      return;
    }
    let cancelled = false;
    void api<{ coupon: CartCoupon | null; unlocked: boolean }>("/cart/touch", {
      method: "POST",
      // O servidor registra sozinho desde quando o carrinho tem itens.
      body: entries.length > 0 ? { active: true } : { active: false },
    })
      .then((res) => {
        if (cancelled) return;
        setRecoveryCoupon(res.coupon ?? null);
        if (res.unlocked && res.coupon) {
          toast(
            `Cupom de ${res.coupon.value}% liberado (${res.coupon.code}): seu carrinho está esperando há mais de 2 dias.`,
            "success",
          );
          void refresh();
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId, entries, toast]);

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
      recoveryCoupon,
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
  }, [entries, lines, recoveryCoupon]);

  return <CartCtx.Provider value={value}>{children}</CartCtx.Provider>;
}
