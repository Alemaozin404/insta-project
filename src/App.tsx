import { Suspense, lazy, useEffect } from "react";
import { Route, Routes } from "react-router-dom";
import { SiteLayout } from "@/components/Layout";
import { FestiveTheme } from "@/components/FestiveBanner";
import Home from "@/pages/Home";
import { useChannel } from "@/lib/channel";

/* Site público: Home entra no pacote inicial; o resto carrega sob demanda. */
const Catalog = lazy(() => import("@/pages/Catalog"));
const Plans = lazy(() => import("@/pages/Plans"));
const Checkout = lazy(() => import("@/pages/Checkout"));
const Referral = lazy(() => import("@/pages/Referral"));
const AffiliateReferral = lazy(() =>
  import("@/pages/Referral").then((m) => ({ default: m.AffiliateReferral })),
);
const AffiliateJoin = lazy(() =>
  import("@/pages/Referral").then((m) => ({ default: m.AffiliateJoin })),
);
const OrderSuccess = lazy(() => import("@/pages/OrderSuccess"));
const Account = lazy(() => import("@/pages/Account"));
const Legal = lazy(() => import("@/pages/Legal"));
const Cookies = lazy(() => import("@/pages/Cookies"));
const EventRules = lazy(() => import("@/pages/EventRules"));
const Sorte = lazy(() => import("@/pages/Sorte"));
const SorteRules = lazy(() => import("@/pages/SorteRules"));
const NotFound = lazy(() => import("@/pages/NotFound"));
const Loading = lazy(() => import("@/pages/Loading"));
const LoginPage = lazy(() => import("@/pages/Auth").then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import("@/pages/Auth").then((m) => ({ default: m.RegisterPage })));
const ForgotPage = lazy(() => import("@/pages/Auth").then((m) => ({ default: m.ForgotPage })));
const ResetPage = lazy(() => import("@/pages/Auth").then((m) => ({ default: m.ResetPage })));
const UmeeProgressPage = lazy(() => import("@/lib/umee/page"));

/* Admin: pacote separado do site público. */
const AdminLayout = lazy(() => import("@/admin/AdminLayout"));
const Dashboard = lazy(() => import("@/admin/Dashboard"));
const SorteAdmin = lazy(() => import("@/admin/SorteAdmin"));
const AgentAdmin = lazy(() => import("@/admin/AgentAdmin"));
const CatalogAdmin = lazy(() => import("@/admin/CatalogAdmin"));
const TikTokAdmin = lazy(() => import("@/admin/TikTokAdmin"));
const PricingAdmin = lazy(() => import("@/admin/PricingAdmin"));
const PlansAdmin = lazy(() => import("@/admin/PlansAdmin"));
const CouponsAdmin = lazy(() => import("@/admin/CouponsAdmin"));
const CollaboratorsAdmin = lazy(() => import("@/admin/CollaboratorsAdmin"));
const ProfitAdmin = lazy(() => import("@/admin/ProfitAdmin"));
const CampaignsAdmin = lazy(() => import("@/admin/CampaignsAdmin"));
const OrdersAdmin = lazy(() => import("@/admin/OrdersAdmin"));
const SubscriptionsAdmin = lazy(() => import("@/admin/SubscriptionsAdmin"));
const UsersAdmin = lazy(() => import("@/admin/UsersAdmin"));
const SettingsAdmin = lazy(() => import("@/admin/SettingsAdmin"));
const ActivityAdmin = lazy(() => import("@/admin/ActivityAdmin"));
const SecurityAdmin = lazy(() => import("@/admin/SecurityAdmin"));
const Diagnostico = lazy(() => import("@/admin/Diagnostico"));
const OffersAdmin = lazy(() => import("@/admin/OffersAdmin"));
const AbandonedAdmin = lazy(() => import("@/admin/AbandonedAdmin"));
const NotificationsAdmin = lazy(() => import("@/admin/NotificationsAdmin"));
const AnalyticsAdmin = lazy(() => import("@/admin/AnalyticsAdmin"));
const BackupAdmin = lazy(() => import("@/admin/BackupAdmin"));
const UnitProfitAdmin = lazy(() => import("@/admin/UnitProfitAdmin"));
const SimulationAdmin = lazy(() => import("@/admin/SimulationAdmin"));
const UmeeAdminPage = lazy(() => import("@/lib/umee/admin"));

/** Tela de espera enquanto o pacote da rota carrega. */
function PageFallback() {
  return (
    <div
      className="flex min-h-[60vh] items-center justify-center"
      role="status"
      aria-label="Carregando"
    >
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-vetiver/20 border-t-vetiver" />
    </div>
  );
}

/** Entrada direta /tiktok: ativa a aba TikTok, com título e descrição próprios. */
const TIKTOK_TITLE = "postsallay — Serviços para TikTok";
const TIKTOK_DESC =
  "Seguidores, curtidas e visualizações para TikTok com oferta de fim de semana e atendimento humano. Veja preços e pacotes da loja TikTok.";

function TikTokEntry() {
  const { setChannel } = useChannel();
  useEffect(() => {
    setChannel("tiktok");
    document.title = TIKTOK_TITLE;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute("content", TIKTOK_DESC);
    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.rel = "canonical";
      document.head.appendChild(canonical);
    }
    canonical.href = `${window.location.origin}/tiktok`;
  }, [setChannel]);
  return <Home />;
}

export default function App() {
  return (
    <>
      <FestiveTheme />
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route element={<SiteLayout />}>
            <Route path="/" element={<Home />} />
            <Route path="/instagram" element={<Home />} />
            <Route path="/tiktok" element={<TikTokEntry />} />
            <Route path="/loading" element={<Loading />} />
            <Route path="/carregando" element={<Loading />} />
            <Route path="/catalogo" element={<Catalog />} />
            <Route path="/planos" element={<Plans />} />
            <Route path="/c/:code" element={<Referral />} />
            <Route path="/a/:code" element={<AffiliateReferral />} />
            <Route path="/afiliado/:code" element={<AffiliateJoin />} />
            <Route path="/checkout" element={<Checkout />} />
            <Route path="/pedido/:code" element={<OrderSuccess />} />
            <Route path="/conta" element={<Account />} />
            <Route path="/progresso" element={<UmeeProgressPage />} />
            <Route path="/entrar" element={<LoginPage />} />
            <Route path="/criar-conta" element={<RegisterPage />} />
            <Route path="/recuperar-senha" element={<ForgotPage />} />
            <Route path="/redefinir-senha" element={<ResetPage />} />
            <Route path="/termos" element={<Legal />} />
            <Route path="/privacidade" element={<Legal />} />
            <Route path="/regras" element={<Legal />} />
            <Route path="/cookies" element={<Cookies />} />
            <Route path="/eventos/regulamento" element={<EventRules />} />
            <Route path="/sorte" element={<Sorte />} />
            <Route path="/sorte/regulamento" element={<SorteRules />} />
            <Route path="*" element={<NotFound />} />
          </Route>

          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<Dashboard />} />
            <Route path="agente" element={<AgentAdmin />} />
            <Route path="catalogo" element={<CatalogAdmin />} />
            <Route path="tiktok" element={<TikTokAdmin />} />
            <Route path="precos" element={<PricingAdmin />} />
            <Route path="planos" element={<PlansAdmin />} />
            <Route path="cupons" element={<CouponsAdmin />} />
            <Route path="colaboradores" element={<CollaboratorsAdmin />} />
            <Route path="lucro" element={<ProfitAdmin />} />
            <Route path="lucro-individual" element={<UnitProfitAdmin />} />
            <Route path="simulacao" element={<SimulationAdmin />} />
            <Route path="ofertas" element={<CampaignsAdmin />} />
            <Route path="pedidos" element={<OrdersAdmin />} />
            <Route path="sorte" element={<SorteAdmin />} />
            <Route path="assinaturas" element={<SubscriptionsAdmin />} />
            <Route path="usuarios" element={<UsersAdmin />} />
            <Route path="configuracoes" element={<SettingsAdmin />} />
            <Route path="seguranca" element={<SecurityAdmin />} />
            <Route path="atividade" element={<ActivityAdmin />} />
            <Route path="diagnostico" element={<Diagnostico />} />
            <Route path="ofertas-automaticas" element={<OffersAdmin />} />
            <Route path="checkout" element={<AbandonedAdmin />} />
            <Route path="notificacoes" element={<NotificationsAdmin />} />
            <Route path="metricas" element={<AnalyticsAdmin />} />
            <Route path="backup" element={<BackupAdmin />} />
            <Route path="gamificacao" element={<UmeeAdminPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </>
  );
}
