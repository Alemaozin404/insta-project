import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useApp } from "@/lib/store";
import { Icon, LogoMark } from "@/components/icons";
import { Button, Skeleton } from "@/components/ui";

const NAV = [
  { to: "/admin", label: "Visão geral", icon: "chart", end: true },
  { to: "/admin/catalogo", label: "Catálogo", icon: "box" },
  { to: "/admin/precos", label: "Preços e margens", icon: "tag" },
  { to: "/admin/planos", label: "Planos", icon: "crown" },
  { to: "/admin/cupons", label: "Cupons", icon: "gift" },
  { to: "/admin/ofertas", label: "Ofertas e pop-ups", icon: "megaphone" },
  { to: "/admin/pedidos", label: "Pedidos", icon: "cart" },
  { to: "/admin/assinaturas", label: "Assinaturas", icon: "card" },
  { to: "/admin/usuarios", label: "Usuários", icon: "users" },
  { to: "/admin/seguranca", label: "Segurança (2FA)", icon: "shield" },
  { to: "/admin/configuracoes", label: "Configurações", icon: "settings" },
  { to: "/admin/atividade", label: "Atividade", icon: "clock" },
  { to: "/admin/diagnostico", label: "Diagnóstico (ADRE)", icon: "shield" },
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
            A API do CINEFLUX não está acessível neste momento.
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
      {NAV.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) =>
            `flex items-center gap-2.5 rounded-xl px-3 py-2 text-[0.82rem] font-medium transition ${
              isActive ? "bg-white/10 text-white" : "text-white/60 hover:bg-white/5 hover:text-white"
            }`
          }
        >
          <Icon name={item.icon} className="h-4 w-4 shrink-0" />
          {item.label}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-50 border-b border-white/8 bg-ink/85 backdrop-blur-xl">
        <div className="container-x flex h-16 items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <LogoMark className="h-7 w-7" />
            <div>
              <p className="font-display text-[0.8rem] font-extrabold tracking-[0.18em]">
                {boot?.settings.platformName ?? "CINEFLUX"}
              </p>
              <p className="text-[0.6rem] uppercase tracking-[0.16em] text-flame">Painel administrativo</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/" className="btn btn-ghost btn-sm hidden sm:inline-flex">
              <Icon name="external" className="h-3.5 w-3.5" /> Ver site
            </Link>
            <Link to="/conta" className="chip">
              {user.name.split(" ")[0]} · {user.role === "superadmin" ? "superadmin" : "admin"}
            </Link>
            <button
              onClick={() => setOpen((v) => !v)}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 lg:hidden"
              aria-label="Menu do painel"
            >
              <Icon name={open ? "close" : "menu"} className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <div className="container-x flex gap-6 py-6">
        <aside className="hidden w-56 shrink-0 lg:block">
          <div className="sticky top-24">{nav}</div>
        </aside>

        {open && (
          <div className="fixed inset-0 z-60 lg:hidden">
            <div className="absolute inset-0 bg-ink/85 backdrop-blur-md" onClick={() => setOpen(false)} />
            <div className="absolute inset-y-0 left-0 w-72 border-r border-white/10 bg-[#0c0817] p-4">
              <div className="mb-4 flex justify-end">
                <Button variant="ghost" size="sm" onClick={() => setOpen(false)} icon="close">
                  Fechar
                </Button>
              </div>
              {nav}
            </div>
          </div>
        )}

        <main key={location.pathname} className="min-w-0 flex-1" style={{ animation: "fadeUp .3s ease both" }}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
