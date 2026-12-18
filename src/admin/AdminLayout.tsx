import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useApp } from "@/lib/store";
import { Icon, LogoMark } from "@/components/icons";
import { Button, Skeleton } from "@/components/ui";

const NAV = [
  { to: "/admin", label: "Visão geral", icon: "chart", end: true },
  { to: "/admin/catalogo", label: "Catálogo", icon: "box" },
  { to: "/admin/tiktok", label: "TikTok", icon: "play" },
  { to: "/admin/precos", label: "Preços e margens", icon: "tag" },
  { to: "/admin/planos", label: "Planos", icon: "crown" },
  { to: "/admin/cupons", label: "Cupons", icon: "gift" },
  { to: "/admin/colaboradores", label: "Colaboradores", icon: "heart" },
  { to: "/admin/lucro", label: "Lucro do mês", icon: "trending" },
  { to: "/admin/ofertas", label: "Ofertas e pop-ups", icon: "megaphone" },
  { to: "/admin/pedidos", label: "Pedidos", icon: "cart" },
  { to: "/admin/assinaturas", label: "Assinaturas", icon: "card" },
  { to: "/admin/usuarios", label: "Usuários", icon: "users" },
  { to: "/admin/seguranca", label: "Segurança (2FA)", icon: "shield" },
  { to: "/admin/configuracoes", label: "Configurações", icon: "settings" },
  { to: "/admin/atividade", label: "Atividade", icon: "clock" },
  { to: "/admin/diagnostico", label: "Diagnóstico (ADRE)", icon: "shield" },
  { to: "/admin/gamificacao", label: "Gamificação (UMEE)", icon: "crown" },
];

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
            <Link to="/" className="btn btn-ghost">Voltar ao site</Link>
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
    <nav className="flex flex-col gap-0.5">
      <p className="mb-1 px-2.5 text-[0.56rem] font-semibold uppercase tracking-[0.22em] text-white/35">
        Gestão
      </p>
      {NAV.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) => `admin-nav-link ${isActive ? "is-active" : ""}`}
        >
          <Icon name={item.icon} className="admin-nav-icon h-4 w-4 shrink-0" />
          {item.label}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="admin-shell min-h-screen">
      <span className="admin-ambient" aria-hidden="true" />
      <header className="sticky top-0 z-50 border-b border-white/8 bg-ink/85 backdrop-blur-xl">
        <span
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-violet/60 to-transparent"
          aria-hidden="true"
        />
        <div className="container-x flex h-16 items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <LogoMark className="h-7 w-7" />
            <div>
              <p className="font-display text-[0.8rem] font-extrabold tracking-[0.18em]">
                {boot?.settings.platformName ?? "postsallay"}
              </p>
              <p className="text-[0.6rem] uppercase tracking-[0.16em] text-flame">Painel administrativo</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/" className="btn btn-ghost btn-sm hidden sm:inline-flex">
              <Icon name="external" className="h-3.5 w-3.5" /> Ver site
            </Link>
            <Link to="/conta" className="chip max-w-[9rem] truncate" title={`${user.name} · ${user.role}`}>
              {user.name.split(" ")[0]} · {user.role === "superadmin" ? "superadmin" : "admin"}
            </Link>
            <button
              onClick={() => setOpen((v) => !v)}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 md:hidden"
              aria-label="Menu do painel"
            >
              <Icon name={open ? "close" : "menu"} className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <div className="container-x flex gap-6 py-6">
        <aside className="hidden w-44 shrink-0 md:block lg:w-56">
          <div className="admin-nav-panel sticky top-24">{nav}</div>
        </aside>

        {open && (
          <div className="fixed inset-0 z-60 md:hidden">
            <div className="absolute inset-0 bg-ink/85 backdrop-blur-md" onClick={() => setOpen(false)} />
            <div className="absolute inset-y-0 left-0 w-72 border-r border-white/10 bg-gradient-to-b from-[#120b22] to-[#08050f] p-3">
              <div className="mb-3 flex justify-end">
                <Button variant="ghost" size="sm" onClick={() => setOpen(false)} icon="close">
                  Fechar
                </Button>
              </div>
              <div className="admin-nav-panel">{nav}</div>
            </div>
          </div>
        )}

        <main key={location.pathname} className="min-w-0 flex-1 overflow-x-clip" style={{ animation: "floatIn .3s ease both" }}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
