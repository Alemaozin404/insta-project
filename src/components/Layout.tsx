import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useApp, useCart, useToast } from "@/lib/store";
import { money } from "@/lib/api";
import type { Popup } from "@/lib/types";
import { Icon, InstagramIcon, LogoMark, TikTokIcon, WhatsAppIcon } from "./icons";
import { useChannel } from "@/lib/channel";
import { Alert, Button } from "./ui";
import { CinemaPopup } from "./CinemaPopup";
import { PaugeAssistant } from "@/lib/pauge";
import { UmeeHost } from "@/lib/umee";
import { saveReferral, saveReferralAffiliate } from "@/lib/referral";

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

  const links = [
    { to: "/", label: "Início", end: true },
    { to: "/catalogo", label: "Catálogo" },
    { to: "/planos", label: "Planos" },
    ...(user ? [{ to: "/conta", label: "Minha conta" }] : []),
  ];

  return (
    <>
      {isTiktok && (
        <div className="relative z-40 border-b border-white/8 bg-gradient-to-r from-[#25f4ee]/20 via-transparent to-[#fe2c55]/25 px-4 py-2 text-center text-[0.72rem] font-semibold tracking-wide text-white/90">
          Aba TikTok ativa · preços, ofertas e cupons do TikTok
        </div>
      )}
      {settings?.noticeBar ? (
        <div className="relative z-40 border-b border-white/8 bg-violet/15 px-4 py-2 text-center text-[0.72rem] font-medium tracking-wide text-white/85">
          {settings.noticeBar}
        </div>
      ) : null}

      <header
        className={`sticky top-0 z-50 transition-all duration-300 ${
          scrolled ? "border-b border-white/8 bg-ink/80 backdrop-blur-xl" : "border-b border-transparent"
        }`}
      >
        <div className="container-x flex h-16 items-center justify-between gap-4 sm:h-18">
          <Link to="/" className="flex items-center gap-2.5" aria-label={settings?.platformName ?? "Início"}>
            {settings?.logoUrl ? (
              <img src={settings.logoUrl} alt={settings.platformName} className="h-8 w-auto object-contain" />
            ) : (
              <LogoMark className="h-8 w-8" />
            )}
            <span className="font-display text-[0.95rem] font-extrabold tracking-[0.22em] text-white">
              {settings?.platformName ?? "postsallay"}
            </span>
          </Link>

          <nav
            ref={navRef}
            onMouseLeave={resetNavPill}
            className="relative hidden items-center gap-7 md:flex"
          >
            <span
              aria-hidden
              className="pointer-events-none absolute rounded-full border border-white/20 bg-white/[0.09] shadow-[0_0_0_1px_rgba(255,255,255,0.04),0_8px_24px_-12px_rgba(129,46,255,0.6)] backdrop-blur-md transition-all duration-300 ease-out"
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
                className="nav-link relative z-10"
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

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setChannel(isTiktok ? "instagram" : "tiktok")}
              className={`tt-switch ${isTiktok ? "tt-switch-on" : ""}`}
              aria-label={isTiktok ? "Voltar para a aba Instagram" : "Entrar na aba TikTok"}
              title={isTiktok ? "Voltar para a aba Instagram" : "Entrar na aba TikTok"}
            >
              {isTiktok ? <InstagramIcon className="h-3.5 w-3.5" /> : <TikTokIcon className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{isTiktok ? "Instagram" : "TikTok"}</span>
            </button>
            <button
              onClick={onOpenCart}
              className="relative flex h-10 items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3.5 text-sm text-white/85 transition hover:border-white/20 hover:bg-white/10"
              aria-label={`Abrir carrinho (${count})`}
            >
              <Icon name="cart" className="h-4 w-4" />
              <span className="hidden text-xs font-semibold sm:inline">Carrinho</span>
              {count > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-gradient-to-br from-violet to-pink px-1 text-[0.65rem] font-bold text-white shadow-lg">
                  {count}
                </span>
              )}
            </button>

            {user ? (
              <div className="relative hidden sm:block">
                <button
                  onClick={() => setAccount((v) => !v)}
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 transition hover:border-white/20"
                  aria-haspopup="menu"
                  aria-expanded={account}
                  aria-label="Abrir menu da conta"
                  title="Minha conta"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-violet/70 to-pink/60 text-xs font-bold">
                    {user.name.slice(0, 1).toUpperCase()}
                  </span>
                </button>
                {account && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setAccount(false)} />
                    <div
                      className="absolute right-0 top-12 z-50 w-60 overflow-hidden rounded-2xl border border-white/12 bg-[#120c20] p-1.5 shadow-[0_30px_80px_-20px_rgba(0,0,0,.9)]"
                      role="menu"
                      style={{ animation: "floatIn .2s ease both" }}
                    >
                      <div className="px-3 py-2.5">
                        <p className="truncate text-sm font-semibold">{user.name}</p>
                        <p className="truncate text-[0.7rem] text-mist">{user.email}</p>
                        {boot?.subscription && (
                          <span className="chip chip-violet mt-2">
                            <Icon name="crown" className="h-3 w-3" />
                            {boot.subscription.planName}
                          </span>
                        )}
                      </div>
                      <div className="my-1 h-px bg-white/8" />
                      <Link
                        to="/conta"
                        className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-white/80 hover:bg-white/6 hover:text-white"
                      >
                        <Icon name="user" className="h-4 w-4" /> Minha conta
                      </Link>
                                            <Link to="/conta#pedidos" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-white/80 hover:bg-white/6 hover:text-white">
                        <Icon name="box" className="h-4 w-4" /> Meus pedidos
                      </Link>
                      <Link to="/progresso" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-white/80 hover:bg-white/6 hover:text-white">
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
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-white/70 hover:bg-pink/10 hover:text-pink"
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
                  setChannel(isTiktok ? "instagram" : "tiktok");
                  setMenu(false);
                  navigate("/");
                }}
                className={`tt-switch mb-3 w-full justify-center ${isTiktok ? "tt-switch-on" : ""}`}
              >
                {isTiktok ? <InstagramIcon className="h-4 w-4" /> : <TikTokIcon className="h-4 w-4" />}
                {isTiktok ? "Voltar para a aba Instagram" : "Entrar na aba TikTok"}
              </button>
              {user ? (
                <>
                  <div className="mnav-user">
                    <span className="mnav-avatar">{user.name.slice(0, 1).toUpperCase()}</span>
                    <span className="mnav-user-info">
                      <span className="mnav-user-name">{user.name}</span>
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
  const year = new Date().getFullYear();

  return (
    <footer className="mt-24 border-t border-white/8 bg-[#08060f]/60">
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
                  className="rounded-full border border-white/10 bg-white/5 p-2.5 text-white/70 transition hover:text-white"
                  aria-label="Instagram"
                >
                  <InstagramIcon className="h-4 w-4" />
                </a>
              )}
              {settings?.whatsappConfigured && (
                <Link
                  to="/catalogo"
                  className="rounded-full border border-white/10 bg-white/5 p-2.5 text-white/70 transition hover:text-white"
                  aria-label="Falar pelo WhatsApp nos pedidos"
                >
                  <WhatsAppIcon className="h-4 w-4" />
                </Link>
              )}
              <a
                href={`mailto:${settings?.supportEmail ?? ""}`}
                className="rounded-full border border-white/10 bg-white/5 p-2.5 text-white/70 transition hover:text-white"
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
                <Link className="hover:text-white" to="/catalogo">
                  Catálogo
                </Link>
              </li>
              <li>
                <Link className="hover:text-white" to="/planos">
                  Planos de assinatura
                </Link>
              </li>
              <li>
                <Link className="hover:text-white" to="/conta">
                  Minha conta
                </Link>
              </li>
              <li>
                <Link className="hover:text-white" to="/checkout">
                  Meu carrinho
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="eyebrow mb-4">Institucional</h4>
            <ul className="space-y-2.5 text-sm text-mist">
              <li>
                <Link className="hover:text-white" to="/termos">
                  Termos de uso
                </Link>
              </li>
              <li>
                <Link className="hover:text-white" to="/privacidade">
                  Privacidade
                </Link>
              </li>
              <li>
                <Link className="hover:text-white" to="/catalogo">
                  Como funciona
                </Link>
              </li>
              <li>
                <Link className="hover:text-white" to="/admin">
                  Área administrativa
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="eyebrow mb-4">Atendimento</h4>
            <ul className="space-y-2.5 text-sm text-mist">
              <li className="flex items-center gap-2">
                <Icon name="mail" className="h-4 w-4" />
                <a className="hover:text-white" href={`mailto:${settings?.supportEmail}`}>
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

        <div className="mt-12 flex flex-col gap-3 border-t border-white/8 pt-6 text-[0.72rem] text-mist sm:flex-row sm:items-center sm:justify-between">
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
      <div className="absolute inset-0 bg-ink/80 backdrop-blur-sm" onClick={onClose} />
      <aside
        className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col border-l border-white/10 bg-[#0c0817]"
        style={{ animation: "floatIn .3s cubic-bezier(.22,.61,.36,1) both" }}
        aria-label="Carrinho"
      >
        <div className="flex items-center justify-between border-b border-white/8 px-5 py-4">
          <div>
            <h3 className="font-display text-base font-bold">Seu pedido</h3>
            <p className="text-[0.72rem] text-mist">
              {count === 0 ? "Nenhum item" : `${count} ${count === 1 ? "pacote" : "pacotes"} selecionado${count === 1 ? "" : "s"}`}
            </p>
          </div>
          <button onClick={onClose} className="rounded-full border border-white/10 bg-white/5 p-2" aria-label="Fechar carrinho">
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {lines.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="mb-3 rounded-2xl border border-white/10 bg-white/5 p-3 text-white/50">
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
                <li key={line.pkg.id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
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
                      className="rounded-lg p-1.5 text-white/40 transition hover:bg-pink/10 hover:text-pink"
                      aria-label="Remover item"
                    >
                      <Icon name="trash" className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <div className="flex items-center gap-1 rounded-full border border-white/10 bg-black/30 p-1">
                      <button
                        className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/10"
                        onClick={() => setQty(line.pkg.id, line.qty - 1)}
                        aria-label="Diminuir"
                      >
                        <Icon name="minus" className="h-3 w-3" />
                      </button>
                      <span className="w-6 text-center text-xs font-semibold">{line.qty}</span>
                      <button
                        className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/10 disabled:opacity-40"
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
          <div className="border-t border-white/8 bg-black/25 px-5 py-4">
            {recoveryCoupon && (
              <button
                onClick={() => {
                  onClose();
                  navigate(`/checkout?cupom=${recoveryCoupon.code}`);
                }}
                className="mb-3 flex w-full items-center gap-3 rounded-2xl border border-[#9df3cd]/30 bg-[#9df3cd]/10 p-3 text-left transition hover:border-[#9df3cd]/50"
              >
                <Icon name="gift" className="h-4 w-4 shrink-0 text-[#9df3cd]" />
                <span className="text-[0.72rem] leading-snug text-[#c9f7e5]">
                  <strong className="font-semibold">Cupom de {recoveryCoupon.value}% liberado</strong> — seu carrinho está
                  parado há mais de 2 dias. Use <strong className="tracking-wider">{recoveryCoupon.code}</strong>.
                </span>
                <Icon name="chevronRight" className="ml-auto h-3.5 w-3.5 shrink-0 text-[#9df3cd]" />
              </button>
            )}
            {savings > 0 && (
              <div className="mb-2 flex items-center justify-between text-xs text-[#9df3cd]">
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
            <button onClick={onClose} className="mt-2 w-full py-2 text-xs text-mist hover:text-white">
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
        <div className="fixed bottom-4 left-1/2 z-90 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 sm:left-6 sm:translate-x-0">
          <div
            className="flex items-start gap-3 rounded-2xl border border-violet/35 bg-[#140c26]/95 p-4 shadow-[0_25px_70px_-20px_rgba(129,46,255,.7)] backdrop-blur-xl"
            style={{ animation: "floatIn .4s cubic-bezier(.22,.61,.36,1) both" }}
          >
            <div className="rounded-xl bg-gradient-to-br from-violet to-pink p-2 text-white">
              <Icon name="megaphone" className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{banner.title}</p>
              {banner.description && <p className="mt-0.5 text-xs leading-relaxed text-mist">{banner.description}</p>}
              {banner.ctaLabel && (
                <button onClick={() => go(banner)} className="mt-2 text-xs font-semibold text-[#d9c2ff] hover:underline">
                  {banner.ctaLabel} →
                </button>
              )}
            </div>
            <button onClick={() => close(banner)} className="text-white/40 hover:text-white" aria-label="Fechar aviso">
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

  // cortina de entrada, exibida uma única vez por sessão (desativada se o
  // usuário pediu menos movimento)
  const [curtain, setCurtain] = useState(() => {
    try {
      return !sessionStorage.getItem("postsallay-entered");
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!curtain) return;
    const t = window.setTimeout(() => {
      setCurtain(false);
      try {
        sessionStorage.setItem("postsallay-entered", "1");
      } catch {
        /* ignore */
      }
    }, 5000);
    return () => window.clearTimeout(t);
  }, [curtain]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [location.pathname]);

  // Link do colaborador ou do afiliado em qualquer página: `?cupom=`, `?ref=`,
  // `?afiliado=` ou `?aff=`.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const code = params.get("cupom") ?? params.get("ref");
    if (code) saveReferral(code);
    const aff = params.get("afiliado") ?? params.get("aff");
    if (aff) saveReferralAffiliate(aff);
  }, [location.search]);

  useEffect(() => {
    const main = document.querySelector("main");
    if (!main) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("is-visible");
            io.unobserve(e.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" },
    );
    const revealAll = () => {
      const sections = Array.from(main.querySelectorAll("section"));
      sections.forEach((el, i) => {
        // painéis fixos (ex.: filtro do catálogo) não devem entrar no
        // sistema de scroll-reveal: precisam ficar sempre visíveis
        if (el.classList.contains("cine-panel") || el.querySelector(":scope > .cine-panel") || el.querySelector(".cine-panel")) return;
        if (!el.classList.contains("reveal")) el.classList.add("reveal");
        if (!el.style.getPropertyValue("--reveal-delay"))
          (el as HTMLElement).style.setProperty("--reveal-delay", `${Math.min(i, 6) * 70}ms`);
        if (!el.classList.contains("is-visible")) io.observe(el);
      });
    };
    revealAll();
    const mo = new MutationObserver(() => revealAll());
    mo.observe(main, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      io.disconnect();
    };
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip">
      {curtain && (
        <div className="site-curtain" aria-hidden="true">
          <div className="site-curtain-vignette" />
          <div className="site-curtain-grain" />
          <div className="site-curtain-content">
            <span className="site-curtain-eyebrow">apresenta</span>
            <h1 className="site-curtain-title">postsallay</h1>
            <span className="site-curtain-tag">A experiência cinematográfica que você merece</span>
            <div className="site-curtain-bar" />
          </div>
        </div>
      )}
      <Header onOpenCart={() => setCartOpen(true)} />
      <main key={location.pathname} className="flex-1" style={{ animation: "floatIn .45s cubic-bezier(.22,.61,.36,1) both" }}>
        <Outlet context={{ openCart: () => setCartOpen(true) }} />
      </main>
      <Footer />
      <CartDrawer open={cartOpen} onClose={() => setCartOpen(false)} />
      <PopupHost />
      {isAdminOrCeo && <PaugeAssistant />}
      <UmeeHost />
    </div>
  );
}

