import { Suspense, useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { useApp } from "@/lib/store";
import { Icon, LogoMark } from "@/components/icons";
import { Button, Skeleton } from "@/components/ui";

type NavItem = { to: string; label: string; icon: string };
type NavSection = { title: string; items: NavItem[] };

const NAV: NavSection[] = [
  {
    title: "Principal",
    items: [
      { to: "/admin", label: "Dashboard", icon: "layoutDashboard" },
      { to: "/admin/agente", label: "Agente", icon: "bot" },
    ],
  },
  {
    title: "Vendas",
    items: [
      { to: "/admin/catalogo", label: "Catálogo", icon: "storefront" },
      { to: "/admin/tiktok", label: "TikTok", icon: "play" },
      { to: "/admin/precos", label: "Preços", icon: "tag" },
      { to: "/admin/planos", label: "Planos", icon: "creditCard" },
      { to: "/admin/cupons", label: "Cupons", icon: "coupon" },
      { to: "/admin/colaboradores", label: "Colaboradores", icon: "groups" },
      { to: "/admin/pedidos", label: "Pedidos", icon: "receipt" },
      { to: "/admin/ofertas", label: "Ofertas", icon: "megaphone" },
    ],
  },
  {
    title: "Assinantes",
    items: [
      { to: "/admin/assinaturas", label: "Assinaturas", icon: "users" },
      { to: "/admin/usuarios", label: "Usuários", icon: "person" },
    ],
  },
  {
    title: "Jogo",
    items: [
      { to: "/admin/sorte", label: "Sorte", icon: "gift" },
      { to: "/admin/gamificacao", label: "Gamificação", icon: "crown" },
    ],
  },
  {
    title: "Análises",
    items: [
      { to: "/admin/lucro", label: "Lucro", icon: "trendingUp" },
      { to: "/admin/lucro-individual", label: "Lucro individual", icon: "barChart" },
      { to: "/admin/simulacao", label: "Simulação", icon: "calculator" },
      { to: "/admin/metricas", label: "Métricas", icon: "chartLine" },
      { to: "/admin/atividade", label: "Atividade", icon: "activity" },
    ],
  },
  {
    title: "Marketing",
    items: [
      { to: "/admin/ofertas-automaticas", label: "Ofertas automáticas", icon: "zap" },
      { to: "/admin/checkout", label: "Checkout parado", icon: "clock" },
      { to: "/admin/notificacoes", label: "Notificações", icon: "notification" },
    ],
  },
  {
    title: "Sistema",
    items: [
      { to: "/admin/configuracoes", label: "Configurações", icon: "settings" },
      { to: "/admin/seguranca", label: "Segurança", icon: "shield" },
      { to: "/admin/diagnostico", label: "Diagnóstico", icon: "bug" },
      { to: "/admin/backup", label: "Backup", icon: "backup" },
    ],
  },
];

function isItemActive(pathname: string, to: string): boolean {
  if (to === "/admin") return pathname === "/admin";
  return pathname === to || pathname.startsWith(`${to}/`);
}

export default function AdminLayout() {
  const { boot, loading } = useApp();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  if (loading) {
    return (
      <div className="container-x py-16">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="mt-6 h-96 w-full rounded-3xl" />
      </div>
    );
  }

  const user = boot?.user;
  if (!boot) {
    return (
      <div className="container-x flex min-h-[70vh] items-center justify-center py-20">
        <div className="card max-w-md p-7 text-center">
          <h1 className="mt-4 font-display text-xl font-bold">Painel indisponível</h1>
          <p className="mt-2 text-sm leading-relaxed text-mist">
            A API do postsallay não está acessível neste momento.
          </p>
          <div className="mt-5">
            <Link to="/" className="btn btn-ghost">
              Voltar ao site
            </Link>
          </div>
        </div>
      </div>
    );
  }
  if (!user || (user.role !== "admin" && user.role !== "superadmin")) {
    return (
      <div className="container-x flex min-h-[70vh] items-center justify-center py-20">
        <div className="card max-w-md p-7 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-pink/30 bg-pink/10 text-pink">
            <Icon name="lock" className="h-5 w-5" />
          </div>
          <h1 className="mt-4 font-display text-xl font-bold">Área restrita</h1>
          <p className="mt-2 text-sm leading-relaxed text-mist">
            Esta área é protegida no servidor. Entre com uma conta autorizada pela administração.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            {!user && (
              <Link to="/entrar?next=/admin" className="btn btn-primary">
                Entrar
              </Link>
            )}
            <Link to="/" className="btn btn-ghost">
              Voltar ao site
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const nav = (
    <nav className="flex flex-col gap-3" aria-label="Menu administrativo">
      {NAV.map((section) => (
        <div key={section.title}>
          <p className="admin-nav-title mb-1 px-2.5 text-[0.56rem] font-semibold uppercase tracking-[0.22em] text-mist">
            {section.title}
          </p>
          <div className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              const active = isItemActive(location.pathname, item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`admin-nav-link ${active ? "is-active" : ""}`}
                  aria-current={active ? "page" : undefined}
                >
                  <Icon name={item.icon} className="admin-nav-icon h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="admin-shell min-h-screen">
      <span className="admin-ambient" aria-hidden="true" />
      <header className="sticky top-0 z-50 border-b border-vetiver/10 bg-paper/85 backdrop-blur-xl">
        <div className="container-x flex h-16 items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <LogoMark className="h-7 w-7" />
            <div>
              <p className="font-display text-[0.8rem] font-extrabold tracking-[0.18em]">
                {boot?.settings.platformName ?? "postsallay"}
              </p>
              <p className="text-[0.6rem] uppercase tracking-[0.16em] text-flame">
                Painel administrativo
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 sm:flex">
              <Link to="/" className="btn btn-ghost btn-sm">
                <Icon name="external" className="h-3.5 w-3.5" /> Ver site
              </Link>
              <span
                className="chip max-w-[16rem] truncate"
                title={`${user.name} · ${user.role}`}
              >
                {user.name.split(" ")[0]} · {user.role === "superadmin" ? "superadmin" : "admin"}
              </span>
            </div>
            <button
              onClick={() => setOpen((v) => !v)}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-vetiver/15 bg-vetiver/5 md:hidden"
              aria-label="Menu do painel"
              aria-expanded={open}
            >
              <Icon name={open ? "close" : "menu"} className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <div className="container-x flex gap-6 py-6">
        <aside className="hidden w-48 shrink-0 md:block lg:w-56">
          <div className="admin-nav-panel sticky top-24">{nav}</div>
        </aside>

        {open && (
          <div className="fixed inset-0 z-60 md:hidden">
            <div
              className="absolute inset-0 bg-ink/60 backdrop-blur-sm"
              onClick={() => setOpen(false)}
            />
            <div className="absolute inset-y-0 left-0 w-72 overflow-y-auto border-r border-vetiver/10 bg-paper p-3">
              <div className="mb-3 flex justify-end">
                <Button variant="ghost" size="sm" onClick={() => setOpen(false)} icon="close">
                  Fechar
                </Button>
              </div>
              <div className="admin-nav-panel">{nav}</div>
            </div>
          </div>
        )}

        <main
          key={location.pathname}
          className="admin-main min-w-0 flex-1 overflow-x-clip"
          style={{ animation: "floatIn .3s ease both" }}
        >
          <Suspense
            fallback={
              <div className="space-y-3" role="status" aria-label="Carregando">
                <Skeleton className="h-10 w-56" />
                <Skeleton className="h-64 w-full rounded-2xl" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
