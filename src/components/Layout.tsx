import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useApp, useCart, useToast } from "@/lib/store";
import { api, money } from "@/lib/api";
import type { Popup } from "@/lib/types";
import { Icon, InstagramIcon, LogoMark, TikTokIcon, WhatsAppIcon } from "./icons";
import { useChannel } from "@/lib/channel";
import { Alert, Button } from "./ui";
import { UserAvatar } from "./UserAvatar";
import { CinemaPopup } from "./CinemaPopup";
import SubscriptionPreferenceModal from "./SubscriptionPreferenceModal";
import EventTicketPopup from "./EventTicketPopup";
import CookieNotice from "./CookieNotice";
import FestiveBanner from "./FestiveBanner";
import { PaugeAssistant } from "@/lib/pauge";
import { UmeeHost } from "@/lib/umee/ui";
import { saveReferral, saveReferralAffiliate } from "@/lib/referral";
import { track } from "@/lib/track";
import { subscribeToPush } from "@/lib/push";

/* ---------------------------------- header --------------------------------- */

export function Header({ onOpenCart }: { onOpenCart: () => void }) {
  const { boot, logout } = useApp();
  const { count } = useCart();
  const { isTiktok, setChannel } = useChannel();
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  const [account, setAccount] = useState(false);
  const location = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const [navPill, setNavPill] = useState({ left: 0, top: 0, width: 0, height: 0, opacity: 0 });
  const moveNavPill = (el: HTMLElement | null) => {
    const nav = navRef.current;
    if (!nav || !el) {
      setNavPill((p) => ({ ...p, opacity: 0 }));
      return;
    }
    const nr = nav.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    const px = 14;
    const py = 6;
    setNavPill({
      left: er.left - nr.left - px,
      top: er.top - nr.top - py,
      width: er.width + px * 2,
      height: er.height + py * 2,
      opacity: 1,
    });
  };
  const resetNavPill = () => {
    const nav = navRef.current;
    if (!nav) return;
    const active = nav.querySelector('a[aria-current="page"]') as HTMLElement | null;
    moveNavPill(active);
  };
  useEffect(() => {
    const id = window.setTimeout(() => resetNavPill(), 60);
    return () => window.clearTimeout(id);
  }, [location.pathname, boot]);
  const navigate = useNavigate();

  // Medição simples: visita por rota e visita ao catálogo.
  useEffect(() => {
    track("page_view", { path: location.pathname });
    if (location.pathname.startsWith("/catalogo")) track("catalog_view", { path: location.pathname });
  }, [location.pathname]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setMenu(false);
    setAccount(false);
  }, [location.pathname]);

  // menu mobile: trava o scroll do fundo e fecha com Esc
  useEffect(() => {
    if (!menu) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const settings = boot?.settings;
  const user = boot?.user;
  const isAdmin = user?.role === "admin" || user?.role === "superadmin";

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [unread, setUnread] = useState(0);
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported",
  );
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const seenNotifIds = useRef<Set<string>>(new Set());
  const loadNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const data = await api<{ notifications: any[]; unread: number }>("/notifications");
      const list = data.notifications ?? [];
      // Notificação nativa no aparelho para novas não lidas (fallback quando o
      // push no aparelho não está ativo).
      if (notifPermission === "granted" && "Notification" in window && !pushSubscribed) {
        for (const n of list) {
          if (!n.read && !seenNotifIds.current.has(n.id)) {
            try {
              new Notification(n.title, { body: n.body ?? undefined, icon: "/favicon.ico" });
            } catch {
              /* ignore */
            }
          }
          seenNotifIds.current.add(n.id);
        }
      } else {
        for (const n of list) seenNotifIds.current.add(n.id);
      }
      setNotifications(list);
      setUnread(data.unread ?? 0);
    } catch {
      /* ignore */
    }
  }, [user, notifPermission, pushSubscribed]);
  useEffect(() => {
    void loadNotifications();
    if (!user) return;
    const id = window.setInterval(() => void loadNotifications(), 60_000);
    const onSync = () => void loadNotifications();
    window.addEventListener("postsallay:sync", onSync);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("postsallay:sync", onSync);
    };
  }, [user, loadNotifications]);

  // Garante a assinatura de push no aparelho quando a permissão já foi dada.
  useEffect(() => {
    if (!user || notifPermission !== "granted") return;
    let cancelled = false;
    (async () => {
      try {
        const data = await api<{ publicKey: string }>("/push/vapid-public-key");
        const ok = await subscribeToPush(data.publicKey);
        if (!cancelled) setPushSubscribed(ok);
      } catch {
        if (!cancelled) setPushSubscribed(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, notifPermission]);

  const links = [
    { to: "/", label: "Início", end: true },
    { to: "/catalogo", label: "Catálogo" },
    { to: "/planos", label: "Planos" },
    { to: "/sorte", label: "Sorte" },
    ...(user ? [{ to: "/conta", label: "Minha conta" }] : []),
  ];

  return (
    <>
      {isTiktok && (
        <div className="relative z-40 border-b border-vetiver/8 bg-gradient-to-r from-[#5a6b4f]/20 via-transparent to-[#47573e]/25 px-4 py-2 text-center text-[0.72rem] font-semibold tracking-wide text-bark/90">
          Aba TikTok ativa · preços, ofertas e cupons do TikTok
        </div>
      )}
      {settings?.noticeBar ? (
        <div className="relative z-40 border-b border-vetiver/8 bg-violet/15 px-4 py-2 text-center text-[0.72rem] font-medium tracking-wide text-bark/85">
          {settings.noticeBar}
        </div>
      ) : null}

      <header
        className={`sticky top-0 z-50 ${
          scrolled ? "border-b border-vetiver/8 bg-ink/90" : "border-b border-transparent"
        }`}
      >
        <div className="container-x flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 sm:gap-x-4 md:min-h-[4.5rem] md:py-0">
          <Link to="/" className="site-brand flex shrink-0 items-center gap-2 sm:gap-2.5" aria-label={settings?.platformName ?? "Início"}>
            {settings?.logoUrl ? (
              <img src={settings.logoUrl} alt={settings.platformName} className="site-brand-mark h-7 w-auto object-contain sm:h-8" />
            ) : (
              <LogoMark className="site-brand-mark h-7 w-7 sm:h-8 sm:w-8" />
            )}
            <span className="site-brand-name font-display text-[0.78rem] font-extrabold tracking-[0.15em] text-bark sm:text-[0.95rem] sm:tracking-[0.22em]">
              {settings?.platformName ?? "postsallay"}
            </span>
          </Link>

          <nav
            ref={navRef}
            onMouseLeave={resetNavPill}
            className="relative hidden items-center gap-5 md:order-last md:flex md:w-full md:justify-center xl:order-none xl:w-auto xl:gap-7"
          >
            <span
              aria-hidden
              className="pointer-events-none absolute rounded-full border border-vetiver/20 bg-vetiver/[0.09] shadow-[0_0_0_1px_rgba(255,255,255,0.04),0_8px_24px_-12px_rgba(90,107,79,0.6)]"
              style={{
                left: navPill.left,
                top: navPill.top,
                width: navPill.width,
                height: navPill.height,
                opacity: navPill.opacity,
              }}
            />
            {links.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.end}
                className="nav-link relative z-10 whitespace-nowrap"
                onMouseEnter={(e) => moveNavPill(e.currentTarget)}
              >
                {({ isActive }) => <span data-active={isActive}>{link.label}</span>}
              </NavLink>
            ))}
            {isAdmin && (
              <Link
                to="/admin"
                className="nav-link relative z-10 flex items-center gap-1.5 text-flame"
                onMouseEnter={(e) => moveNavPill(e.currentTarget)}
              >
                <Icon name="shield" className="h-3.5 w-3.5" /> Painel
              </Link>
            )}
          </nav>

          <div className="flex items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                track("channel_click", { path: isTiktok ? "/instagram" : "/tiktok" });
                setChannel(isTiktok ? "instagram" : "tiktok");
              }}
              className={`tt-switch ${isTiktok ? "tt-switch-on" : ""}`}
              aria-label={isTiktok ? "Voltar para a aba Instagram" : "Entrar na aba TikTok"}
              title={isTiktok ? "Voltar para a aba Instagram" : "Entrar na aba TikTok"}
            >
              {isTiktok ? <InstagramIcon className="h-3.5 w-3.5" /> : <TikTokIcon className="h-3.5 w-3.5" />}
              <span className="hidden lg:inline">{isTiktok ? "Instagram" : "TikTok"}</span>
            </button>
            <button
              onClick={onOpenCart}
              className="site-cart relative flex h-9 items-center gap-1.5 rounded-full border border-vetiver/10 bg-vetiver/5 px-2.5 text-sm text-bark/85 transition hover:border-vetiver/20 hover:bg-vetiver/10 sm:h-10 sm:gap-2 sm:px-3.5"
              aria-label={`Abrir carrinho (${count})`}
            >
              <Icon name="cart" className="h-4 w-4" />
              <span className="hidden text-xs font-semibold lg:inline">Carrinho</span>
              {count > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-gradient-to-br from-violet to-pink px-1 text-[0.65rem] font-bold text-bark shadow-lg">
                  {count}
                </span>
              )}
            </button>

            {user && (
              <div className="relative">
                <button
                  onClick={() => setNotifOpen((v) => !v)}
                  className="site-action relative flex h-9 w-9 items-center justify-center rounded-full border border-vetiver/10 bg-vetiver/5 transition hover:border-vetiver/20 sm:h-10 sm:w-10"
                  aria-label="Notificações"
                  title="Notificações"
                >
                  <Icon name="bell" className="h-4 w-4" />
                  {unread > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-gradient-to-br from-violet to-pink px-1 text-[0.65rem] font-bold text-bark shadow-lg">
                      {unread > 9 ? "9+" : unread}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setNotifOpen(false)} />
                    <div className="absolute right-0 top-12 z-50 w-80 overflow-hidden rounded-2xl border border-vetiver/12 bg-paper-2 shadow-[0_30px_80px_-20px_rgba(0,0,0,.9)]" style={{ animation: "floatIn .2s ease both" }}>
                      <div className="flex items-center justify-between border-b border-vetiver/8 px-4 py-3">
                        <p className="text-sm font-semibold">Notificações</p>
                        {unread > 0 && (
                          <button
                            onClick={async () => {
                              await api("/notifications/read-all", { method: "POST" }).catch(() => {});
                              setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
                              setUnread(0);
                            }}
                            className="text-xs text-mist hover:text-bark"
                          >
                            Marcar todas como lidas
                          </button>
                        )}
                      </div>
                      {notifPermission !== "granted" && notifPermission !== "unsupported" && (
                        <div className="border-b border-vetiver/8 px-4 py-2">
                          <button
                            onClick={async () => {
                              if (!("Notification" in window)) return;
                              const perm = await Notification.requestPermission();
                              setNotifPermission(perm);
                              if (perm === "granted") {
                                try {
                                  const data = await api<{ publicKey: string }>("/push/vapid-public-key");
                                  const ok = await subscribeToPush(data.publicKey);
                                  setPushSubscribed(ok);
                                } catch {
                                  setPushSubscribed(false);
                                }
                              }
                            }}
                            className="text-xs text-[#3f4d39] hover:underline"
                          >
                            Ativar notificações no aparelho
                          </button>
                        </div>
                      )}
                      <div className="max-h-96 overflow-y-auto">
                        {notifications.length === 0 ? (
                          <p className="px-4 py-6 text-center text-sm text-mist">Nenhuma notificação.</p>
                        ) : (
                          notifications.map((n) => (
                            <button
                              key={n.id}
                              onClick={async () => {
                                if (!n.read) {
                                  await api(`/notifications/${n.id}/read`, { method: "POST" }).catch(() => {});
                                  setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
                                  setUnread((u) => Math.max(0, u - 1));
                                }
                                setNotifOpen(false);
                                if (n.link) navigate(n.link);
                              }}
                              className={`block w-full border-b border-vetiver/6 px-4 py-3 text-left transition hover:bg-vetiver/5 ${n.read ? "opacity-70" : ""}`}
                            >
                              <p className="text-sm font-semibold">{n.title}</p>
                              {n.body && <p className="mt-0.5 text-xs leading-relaxed text-mist">{n.body}</p>}
                              <p className="mt-1 text-[0.65rem] text-bark/40">{new Date(n.createdAt).toLocaleString("pt-BR")}</p>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {user ? (
              <div className="relative">
                <button
                  onClick={() => setAccount((v) => !v)}
                  className="site-action flex h-9 w-9 items-center justify-center rounded-full border border-vetiver/10 bg-vetiver/5 transition hover:border-vetiver/20 sm:h-10 sm:w-10"
                  aria-haspopup="menu"
                  aria-expanded={account}
                  aria-label="Abrir menu da conta"
                  title="Minha conta"
                >
                  <UserAvatar user={user} className="h-7 w-7 text-[0.65rem] sm:h-8 sm:w-8 sm:text-xs" />
                </button>
                {account && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setAccount(false)} />
                    <div
                      className="absolute right-0 top-12 z-50 w-60 overflow-hidden rounded-2xl border border-vetiver/12 bg-paper-2 p-1.5 shadow-[0_30px_80px_-20px_rgba(0,0,0,.9)]"
                      role="menu"
                      style={{ animation: "floatIn .2s ease both" }}
                    >
                      <div className="px-3 py-2.5">
                        <p className="truncate text-sm font-semibold">{user.nickname || user.name}</p>
                        <p className="truncate text-[0.7rem] text-mist">
                          {user.nickname ? `@${user.nickname} · ` : ""}
                          {user.email}
                        </p>
                        {boot?.subscription && (
                          <span className="chip chip-violet mt-2">
                            <Icon name="crown" className="h-3 w-3" />
                            {boot.subscription.planName}
                          </span>
                        )}
                      </div>
                      <div className="my-1 h-px bg-vetiver/8" />
                      <Link
                        to="/conta"
                        className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-bark/80 hover:bg-vetiver/6 hover:text-bark"
                      >
                        <Icon name="user" className="h-4 w-4" /> Minha conta
                      </Link>
                                            <Link to="/conta#pedidos" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-bark/80 hover:bg-vetiver/6 hover:text-bark">
                        <Icon name="box" className="h-4 w-4" /> Meus pedidos
                      </Link>
                      <Link to="/progresso" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-bark/80 hover:bg-vetiver/6 hover:text-bark">
                        <Icon name="crown" className="h-4 w-4" /> Meu progresso
                      </Link>
                      {isAdmin && (
                        <Link
                          to="/admin"
                          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-flame hover:bg-flame/10"
                        >
                          <Icon name="shield" className="h-4 w-4" /> Painel administrativo
                        </Link>
                      )}
                      <button
                        onClick={async () => {
                          await logout();
                          navigate("/");
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-bark/70 hover:bg-pink/10 hover:text-pink"
                      >
                        <Icon name="logout" className="h-4 w-4" /> Sair
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="hidden items-center gap-2 sm:flex">
                <Link to="/entrar" className="btn btn-ghost btn-sm">
                  Entrar
                </Link>
                <Link to="/criar-conta" className="btn btn-primary btn-sm">
                  Criar conta
                </Link>
              </div>
            )}

            <button
              onClick={() => setMenu(true)}
              className="mnav-trigger md:hidden"
              aria-label="Abrir menu"
              aria-haspopup="dialog"
              aria-expanded={menu}
            >
              <Icon name="menu" className="h-5 w-5" />
            </button>
          </div>

          {!user && (
            <div className="order-last flex w-full items-center gap-2 sm:hidden">
              <Link to="/entrar" className="btn btn-ghost btn-sm flex-1">
                Entrar
              </Link>
              <Link to="/criar-conta" className="btn btn-primary btn-sm flex-1">
                Criar conta
              </Link>
            </div>
          )}
        </div>
      </header>

      {menu && (
        <div className="mnav-root md:hidden" role="dialog" aria-modal="true" aria-label="Menu de navegação">
          <div className="mnav-backdrop" onClick={() => setMenu(false)} aria-hidden="true" />
          <div className="mnav-aurora" aria-hidden="true" />
          <div className="mnav-grain" aria-hidden="true" />

          <div className="mnav-panel">
            <div className="mnav-head">
              <Link to="/" onClick={() => setMenu(false)} className="mnav-brand">
                {settings?.logoUrl ? (
                  <img src={settings.logoUrl} alt="" className="h-8 w-auto object-contain" />
                ) : (
                  <LogoMark className="h-8 w-8" />
                )}
                <span className="mnav-brand-text">
                  <span className="mnav-brand-name">{settings?.platformName ?? "postsallay"}</span>
                  <span className="mnav-brand-sub">experiência cinematográfica</span>
                </span>
              </Link>
              <button
                type="button"
                onClick={() => setMenu(false)}
                className="mnav-close"
                aria-label="Fechar menu"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>

            <div className="mnav-film" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((hole) => (
                <i key={hole} />
              ))}
            </div>

            <nav className="mnav-nav" aria-label="Navegação principal">
              <p className="mnav-eyebrow">
                <span className="mnav-eyebrow-line" />
                sessão
              </p>

              {links.map((link, i) => (
                <NavLink
                  key={link.to}
                  to={link.to}
                  end={link.end}
                  onClick={() => setMenu(false)}
                  className={({ isActive }) => `mnav-link${isActive ? " is-active" : ""}`}
                  style={{ "--i": i } as CSSProperties}
                >
                  <span className="mnav-index">{String(i + 1).padStart(2, "0")}</span>
                  <span className="mnav-label">{link.label}</span>
                  <Icon name="arrowRight" className="mnav-arrow" />
                </NavLink>
              ))}

              {user && (
                <NavLink
                  to="/progresso"
                  onClick={() => setMenu(false)}
                  className={({ isActive }) => `mnav-link${isActive ? " is-active" : ""}`}
                  style={{ "--i": links.length } as CSSProperties}
                >
                  <span className="mnav-index">{String(links.length + 1).padStart(2, "0")}</span>
                  <span className="mnav-label">Meu progresso</span>
                  <Icon name="arrowRight" className="mnav-arrow" />
                </NavLink>
              )}

              {isAdmin && (
                <NavLink
                  to="/admin"
                  onClick={() => setMenu(false)}
                  className={({ isActive }) => `mnav-link mnav-link-admin${isActive ? " is-active" : ""}`}
                  style={{ "--i": links.length + (user ? 1 : 0) } as CSSProperties}
                >
                  <span className="mnav-index">
                    <Icon name="shield" className="h-3.5 w-3.5" />
                  </span>
                  <span className="mnav-label">Painel administrativo</span>
                  <Icon name="arrowRight" className="mnav-arrow" />
                </NavLink>
              )}
            </nav>

            <div className="mnav-foot">
              <button
                type="button"
                onClick={() => {
                  track("channel_click", { path: isTiktok ? "/instagram" : "/tiktok" });
                  setChannel(isTiktok ? "instagram" : "tiktok");
                  setMenu(false);
                  navigate(isTiktok ? "/" : "/tiktok");
                }}
                className={`tt-switch mb-3 w-full justify-center ${isTiktok ? "tt-switch-on" : ""}`}
              >
                {isTiktok ? <InstagramIcon className="h-4 w-4" /> : <TikTokIcon className="h-4 w-4" />}
                {isTiktok ? "Voltar para a aba Instagram" : "Entrar na aba TikTok"}
              </button>
              {user ? (
                <>
                  <div className="mnav-user">
                    <UserAvatar user={user} className="h-9 w-9 text-sm" />
                    <span className="mnav-user-info">
                      <span className="mnav-user-name">{user.nickname || user.name}</span>
                      <span className="mnav-user-mail">{user.email}</span>
                    </span>
                    {boot?.subscription && (
                      <span className="chip chip-violet shrink-0">
                        <Icon name="crown" className="h-3 w-3" />
                        {boot.subscription.planName}
                      </span>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    block
                    icon="logout"
                    onClick={async () => {
                      await logout();
                      setMenu(false);
                      navigate("/");
                    }}
                  >
                    Sair da conta
                  </Button>
                </>
              ) : (
                <>
                  <Link to="/entrar" onClick={() => setMenu(false)} className="btn btn-ghost btn-block">
                    Entrar
                  </Link>
                  <Link to="/criar-conta" onClick={() => setMenu(false)} className="btn btn-primary btn-block">
                    Criar conta
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* --------------------------------- footer ---------------------------------- */

export function Footer() {
  const { boot } = useApp();
  const { isTiktok } = useChannel();
  const settings = boot?.settings;
  const isAdmin = boot?.user?.role === "admin" || boot?.user?.role === "superadmin";
  const year = new Date().getFullYear();

  return (
    <footer className="mt-24 border-t border-vetiver/8 bg-paper-2/60">
      <div className="container-x py-14">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-1">
            <div className="flex items-center gap-2.5">
              {settings?.logoUrl ? (
                <img src={settings.logoUrl} alt="" className="h-8 w-auto" />
              ) : (
                <LogoMark className="h-8 w-8" />
              )}
              <span className="font-display text-sm font-extrabold tracking-[0.22em]">
                {settings?.platformName ?? "postsallay"}
              </span>
            </div>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-mist">
              {isTiktok
                ? "Serviços para fortalecer sua presença no TikTok, com preços transparentes e atendimento humano."
                : "Serviços para fortalecer sua presença no Instagram, com preços transparentes e atendimento humano."}
            </p>
            <div className="mt-5 flex gap-2">
              {settings?.instagramUrl && (
                <a
                  href={settings.instagramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full border border-vetiver/10 bg-vetiver/5 p-2.5 text-bark/70 transition hover:text-bark"
                  aria-label="Instagram"
                >
                  <InstagramIcon className="h-4 w-4" />
                </a>
              )}
              {settings?.whatsappConfigured && (
                <Link
                  to="/catalogo"
                  className="rounded-full border border-vetiver/10 bg-vetiver/5 p-2.5 text-bark/70 transition hover:text-bark"
                  aria-label="Falar pelo WhatsApp nos pedidos"
                >
                  <WhatsAppIcon className="h-4 w-4" />
                </Link>
              )}
              <a
                href={`mailto:${settings?.supportEmail ?? ""}`}
                className="rounded-full border border-vetiver/10 bg-vetiver/5 p-2.5 text-bark/70 transition hover:text-bark"
                aria-label="E-mail"
              >
                <Icon name="mail" className="h-4 w-4" />
              </a>
            </div>
          </div>

          <div>
            <h4 className="eyebrow mb-4">Navegar</h4>
            <ul className="space-y-2.5 text-sm text-mist">
              <li>
                <Link className="hover:text-bark" to="/catalogo">
                  Catálogo
                </Link>
              </li>
              <li>
                <Link className="hover:text-bark" to="/planos">
                  Planos de assinatura
                </Link>
              </li>
              <li>
                <Link className="hover:text-bark" to="/conta">
                  Minha conta
                </Link>
              </li>
              <li>
                <Link className="hover:text-bark" to="/checkout">
                  Meu carrinho
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="eyebrow mb-4">Institucional</h4>
            <ul className="space-y-2.5 text-sm text-mist">
              <li>
                <Link className="hover:text-bark" to="/termos">
                  Termos de uso
                </Link>
              </li>
              <li>
                <Link className="hover:text-bark" to="/regras">
                  Regras e restrições
                </Link>
              </li>
              <li>
                <Link className="hover:text-bark" to="/privacidade">
                  Privacidade
                </Link>
              </li>
              <li>
                <Link className="hover:text-bark" to="/cookies">
                  Cookies
                </Link>
              </li>
              <li>
                <Link className="hover:text-bark" to="/eventos/regulamento">
                  Regulamento dos eventos
                </Link>
              </li>
              <li>
                <Link className="hover:text-bark" to="/sorte/regulamento">
                  Regulamento da Sorte
                </Link>
              </li>
              <li>
                <Link className="hover:text-bark" to="/catalogo">
                  Como funciona
                </Link>
              </li>
              {isAdmin && (
                <li>
                  <Link className="hover:text-bark" to="/admin">
                    Área administrativa
                  </Link>
                </li>
              )}
            </ul>
          </div>

          <div>
            <h4 className="eyebrow mb-4">Atendimento</h4>
            <ul className="space-y-2.5 text-sm text-mist">
              <li className="flex items-center gap-2">
                <Icon name="mail" className="h-4 w-4" />
                <a className="hover:text-bark" href={`mailto:${settings?.supportEmail}`}>
                  {settings?.supportEmail || "—"}
                </a>
              </li>
              <li className="flex items-start gap-2 leading-relaxed">
                <Icon name="clock" className="mt-0.5 h-4 w-4" />
                Confirmação de pedidos pelo WhatsApp comercial
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-vetiver/8 pt-6 text-[0.72rem] text-mist sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {year} {settings?.platformName ?? "postsallay"}. Todos os direitos reservados.
          </p>
          <p>
            Pedidos são registrados no sistema e confirmados por atendimento humano. Nenhuma cobrança é feita
            automaticamente.
          </p>
        </div>
      </div>
    </footer>
  );
}

/* -------------------------------- cart drawer ------------------------------ */

export function CartDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { lines, subtotalCents, setQty, remove, count, recoveryCoupon } = useCart();
  const { boot } = useApp();
  const toast = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  const savings = lines.reduce(
    (acc, l) => acc + (l.pkg.basePriceCents - l.pkg.priceCents) * l.qty,
    0,
  );

  return (
    <div className="fixed inset-0 z-100">
      <div className="absolute inset-0 bg-ink/90" onClick={onClose} />
      <aside
        className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col border-l border-vetiver/10 bg-paper-2"
        style={{ animation: "floatIn .3s cubic-bezier(.22,.61,.36,1) both" }}
        aria-label="Carrinho"
      >
        <div className="flex items-center justify-between border-b border-vetiver/8 px-5 py-4">
          <div>
            <h3 className="font-display text-base font-bold">Seu pedido</h3>
            <p className="text-[0.72rem] text-mist">
              {count === 0 ? "Nenhum item" : `${count} ${count === 1 ? "pacote" : "pacotes"} selecionado${count === 1 ? "" : "s"}`}
            </p>
          </div>
          <button onClick={onClose} className="rounded-full border border-vetiver/10 bg-vetiver/5 p-2" aria-label="Fechar carrinho">
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {lines.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="mb-3 rounded-2xl border border-vetiver/10 bg-vetiver/5 p-3 text-bark/50">
                <Icon name="cart" className="h-6 w-6" />
              </div>
              <p className="text-sm text-mist">Seu carrinho está vazio.</p>
              <Button
                variant="ghost"
                size="sm"
                className="mt-5"
                onClick={() => {
                  onClose();
                  navigate("/catalogo");
                }}
              >
                Explorar catálogo
              </Button>
            </div>
          ) : (
            <ul className="space-y-3">
              {lines.map((line) => (
                <li key={line.pkg.id} className="rounded-2xl border border-vetiver/10 bg-vetiver/[0.03] p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[0.68rem] uppercase tracking-wider text-mist">{line.categoryName}</p>
                      <p className="mt-0.5 text-sm font-semibold">
                        {line.pkg.quantity.toLocaleString("pt-BR")} {line.productName.split(" ")[0].toLowerCase()}
                      </p>
                      {line.pkg.discountPercent > 0 && (
                        <span className="chip chip-green mt-1.5">
                          {line.pkg.discountPercent}% assinante
                        </span>
                      )}
                    </div>
                    <button
                      onClick={() => remove(line.pkg.id)}
                      className="rounded-lg p-1.5 text-bark/40 transition hover:bg-pink/10 hover:text-pink"
                      aria-label="Remover item"
                    >
                      <Icon name="trash" className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <div className="flex items-center gap-1 rounded-full border border-vetiver/10 bg-vetiver/6 p-1">
                      <button
                        className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-vetiver/10"
                        onClick={() => setQty(line.pkg.id, line.qty - 1)}
                        aria-label="Diminuir"
                      >
                        <Icon name="minus" className="h-3 w-3" />
                      </button>
                      <span className="w-6 text-center text-xs font-semibold">{line.qty}</span>
                      <button
                        className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-vetiver/10 disabled:opacity-40"
                        onClick={() => setQty(line.pkg.id, line.qty + 1)}
                        disabled={line.qty >= 10}
                        aria-label="Aumentar"
                      >
                        <Icon name="plus" className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="text-right">
                      {Math.max(line.pkg.originalPriceCents ?? 0, line.pkg.basePriceCents) > line.pkg.priceCents && (
                        <p className="text-[0.68rem] text-mist line-through">
                          {money(Math.max(line.pkg.originalPriceCents ?? 0, line.pkg.basePriceCents) * line.qty)}
                        </p>
                      )}
                      <p className="font-display text-sm font-bold">
                        {money(line.pkg.priceCents * line.qty)}
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {lines.length > 0 && (
          <div className="border-t border-vetiver/8 bg-vetiver/5 px-5 py-4">
            {recoveryCoupon && (
              <button
                onClick={() => {
                  onClose();
                  navigate(`/checkout?cupom=${recoveryCoupon.code}`);
                }}
                className="mb-3 flex w-full items-center gap-3 rounded-2xl border border-[#2f6b4f]/30 bg-[#2f6b4f]/10 p-3 text-left transition hover:border-[#2f6b4f]/50"
              >
                <Icon name="gift" className="h-4 w-4 shrink-0 text-[#2f6b4f]" />
                <span className="text-[0.72rem] leading-snug text-[#2f6b4f]">
                  <strong className="font-semibold">Cupom de {recoveryCoupon.value}% liberado</strong> — seu carrinho está
                  parado há mais de 2 dias. Use <strong className="tracking-wider">{recoveryCoupon.code}</strong>.
                </span>
                <Icon name="chevronRight" className="ml-auto h-3.5 w-3.5 shrink-0 text-[#2f6b4f]" />
              </button>
            )}
            {savings > 0 && (
              <div className="mb-2 flex items-center justify-between text-xs text-[#2f6b4f]">
                <span>Economia da assinatura</span>
                <span>−{money(savings)}</span>
              </div>
            )}
            <div className="mb-4 flex items-center justify-between">
              <span className="text-sm text-mist">Subtotal</span>
              <span className="font-display text-xl font-bold">
                                  {money(subtotalCents)}
              </span>
            </div>
            {!boot?.settings.whatsappConfigured && (
              <div className="mb-3">
                <Alert tone="warning">
                  O WhatsApp comercial ainda não foi configurado no painel. O pedido será registrado, mas você
                  não será redirecionado automaticamente.
                </Alert>
              </div>
            )}
            <Button
              block
              size="lg"
              iconRight="arrowRight"
              onClick={() => {
                onClose();
                navigate("/checkout");
              }}
            >
              Finalizar pedido
            </Button>
            <button onClick={onClose} className="mt-2 w-full py-2 text-xs text-mist hover:text-bark">
              Continuar comprando
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}

/* -------------------------------- popup host ------------------------------- */

const seenKey = (id: string) => `postsallay_popup_${id}`;

function shouldShow(popup: Popup): boolean {
  if (popup.frequency === "always") return true;
  let stamp: number | null = null;
  try {
    if (popup.frequency === "once_per_session") {
      stamp = sessionStorage.getItem(seenKey(popup.id)) ? Date.now() : null;
    } else {
      const raw = localStorage.getItem(seenKey(popup.id));
      stamp = raw ? Number(raw) : null;
    }
  } catch {
    return true;
  }
  if (!stamp) return true;
  const elapsed = Date.now() - stamp;
  if (popup.frequency === "once_per_day") return elapsed > 86400_000;
  if (popup.frequency === "once_per_week") return elapsed > 7 * 86400_000;
  return false;
}

function markSeen(popup: Popup) {
  try {
    if (popup.frequency === "once_per_session") sessionStorage.setItem(seenKey(popup.id), "1");
    else localStorage.setItem(seenKey(popup.id), String(Date.now()));
  } catch {}
}

export function PopupHost() {
  const { boot } = useApp();
  const [current, setCurrent] = useState<Popup | null>(null);
  const [banner, setBanner] = useState<Popup | null>(null);
  const navigate = useNavigate();

  const candidates = useMemo(() => (boot?.popups ?? []).filter(shouldShow), [boot]);

  useEffect(() => {
    if (!candidates.length || current || banner) return;
    const modal = candidates.find((p) => p.type === "modal" || p.type === "new_package");
    const strip = candidates.find((p) => p.type === "banner" || p.type === "toast");
    const timer = window.setTimeout(() => {
      if (modal) setCurrent(modal);
      else if (strip) setBanner(strip);
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [candidates, current, banner]);

  const close = (popup: Popup) => {
    markSeen(popup);
    if (current?.id === popup.id) setCurrent(null);
    if (banner?.id === popup.id) setBanner(null);
  };

  const go = (popup: Popup) => {
    close(popup);
    if (popup.ctaUrl) {
      if (popup.ctaUrl.startsWith("http")) window.open(popup.ctaUrl, "_blank", "noopener");
      else navigate(popup.ctaUrl);
      return;
    }
    navigate(popup.categoryId ? `/catalogo?cat=${popup.categoryId}` : "/catalogo");
  };

  if (!current && !banner) return null;

  return (
    <>
      {current && (
        <CinemaPopup popup={current} onClose={() => close(current)} onGo={() => go(current)} />
      )}

      {banner && !current && (
        <div className="popup-banner fixed bottom-4 left-1/2 z-90 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 sm:left-6 sm:translate-x-0">
          <div
            className="flex items-start gap-3 rounded-2xl border border-violet/35 bg-paper-2 p-4 shadow-[0_25px_70px_-20px_rgba(90,107,79,.7)]"
            style={{ animation: "floatIn .4s cubic-bezier(.22,.61,.36,1) both" }}
          >
            <div className="rounded-xl bg-gradient-to-br from-violet to-pink p-2 text-bark">
              <Icon name="megaphone" className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{banner.title}</p>
              {banner.description && <p className="mt-0.5 text-xs leading-relaxed text-mist">{banner.description}</p>}
              {banner.ctaLabel && (
                <button onClick={() => go(banner)} className="mt-2 text-xs font-semibold text-[#3f4d39] hover:underline">
                  {banner.ctaLabel} →
                </button>
              )}
            </div>
            <button onClick={() => close(banner)} className="text-bark/40 hover:text-bark" aria-label="Fechar aviso">
              <Icon name="close" className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/* ---------------------------------- shell ---------------------------------- */

export function SiteLayout() {
  const [cartOpen, setCartOpen] = useState(false);
  const location = useLocation();
  const { boot } = useApp();
  const isAdminOrCeo = boot?.user?.role === "admin" || boot?.user?.role === "superadmin";
  const tabs: { to: string; label: string; icon: string; end?: boolean }[] = [
    { to: "/", label: "Início", icon: "home", end: true },
    { to: "/catalogo", label: "Catálogo", icon: "box" },
    { to: "/planos", label: "Planos", icon: "crown" },
    { to: "/sorte", label: "Sorte", icon: "gift" },
    ...(isAdminOrCeo ? [{ to: "/admin", label: "Painel", icon: "shield" }] : []),
    boot?.user ? { to: "/conta", label: "Conta", icon: "user" } : { to: "/entrar", label: "Entrar", icon: "user" },
  ];

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [location.pathname]);

  // Link do colaborador ou do afiliado em qualquer página: `?cupom=`, `?ref=`,
  // `?afiliado=` ou `?aff=`.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const code = params.get("cupom") ?? params.get("ref");
    if (code) {
      // Código de usuário (UUID) vira indicação de usuário, não cupom.
      if (code.length > 20 || code.includes("-")) {
        try { localStorage.setItem("postsallay_referral_user", code); } catch {}
      } else {
        saveReferral(code);
      }
    }
    const aff = params.get("afiliado") ?? params.get("aff");
    if (aff) saveReferralAffiliate(aff);
  }, [location.search]);

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-0">
      <FestiveBanner />
      <Header onOpenCart={() => setCartOpen(true)} />
      <SubscriptionPreferenceModal />
      <EventTicketPopup />
      <main key={location.pathname} className="flex-1">
        <Suspense
          fallback={
            <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label="Carregando">
              <span className="h-8 w-8 animate-spin rounded-full border-2 border-vetiver/20 border-t-vetiver" />
            </div>
          }
        >
          <Outlet context={{ openCart: () => setCartOpen(true) }} />
        </Suspense>
      </main>
      <Footer />
      <CookieNotice />
      <nav className="m-tabbar md:hidden" aria-label="Atalhos principais">
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) => `m-tabbar-item${isActive ? " is-active" : ""}`}
          >
            <Icon name={tab.icon} />
            <span>{tab.label}</span>
          </NavLink>
        ))}
      </nav>
      <CartDrawer open={cartOpen} onClose={() => setCartOpen(false)} />
      <PopupHost />
      {isAdminOrCeo && <PaugeAssistant />}
      <UmeeHost />
    </div>
  );
}

