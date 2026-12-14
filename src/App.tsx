import { Route, Routes } from "react-router-dom";
import { SiteLayout } from "@/components/Layout";
import Home from "@/pages/Home";
import Catalog from "@/pages/Catalog";
import Plans from "@/pages/Plans";
import Checkout from "@/pages/Checkout";
import Referral from "@/pages/Referral";
import OrderSuccess from "@/pages/OrderSuccess";
import Account from "@/pages/Account";
import Legal from "@/pages/Legal";
import NotFound from "@/pages/NotFound";
import Loading from "@/pages/Loading";
import { ForgotPage, LoginPage, RegisterPage, ResetPage } from "@/pages/Auth";
import AdminLayout from "@/admin/AdminLayout";
import Dashboard from "@/admin/Dashboard";
import CatalogAdmin from "@/admin/CatalogAdmin";
import PricingAdmin from "@/admin/PricingAdmin";
import PlansAdmin from "@/admin/PlansAdmin";
import CouponsAdmin from "@/admin/CouponsAdmin";
import CollaboratorsAdmin from "@/admin/CollaboratorsAdmin";
import ProfitAdmin from "@/admin/ProfitAdmin";
import CampaignsAdmin from "@/admin/CampaignsAdmin";
import OrdersAdmin from "@/admin/OrdersAdmin";
import SubscriptionsAdmin from "@/admin/SubscriptionsAdmin";
import UsersAdmin from "@/admin/UsersAdmin";
import SettingsAdmin from "@/admin/SettingsAdmin";
import ActivityAdmin from "@/admin/ActivityAdmin";
import SecurityAdmin from "@/admin/SecurityAdmin";
import Diagnostico from "@/admin/Diagnostico";
import { UmeeAdminPage, UmeeProgressPage } from "@/lib/umee";

export default function App() {
  return (
    <Routes>
      <Route element={<SiteLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/loading" element={<Loading />} />
        <Route path="/carregando" element={<Loading />} />
        <Route path="/catalogo" element={<Catalog />} />
        <Route path="/planos" element={<Plans />} />
        <Route path="/c/:code" element={<Referral />} />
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
        <Route path="*" element={<NotFound />} />
      </Route>

      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<Dashboard />} />
        <Route path="catalogo" element={<CatalogAdmin />} />
        <Route path="precos" element={<PricingAdmin />} />
        <Route path="planos" element={<PlansAdmin />} />
        <Route path="cupons" element={<CouponsAdmin />} />
        <Route path="colaboradores" element={<CollaboratorsAdmin />} />
        <Route path="lucro" element={<ProfitAdmin />} />
        <Route path="ofertas" element={<CampaignsAdmin />} />
        <Route path="pedidos" element={<OrdersAdmin />} />
        <Route path="assinaturas" element={<SubscriptionsAdmin />} />
        <Route path="usuarios" element={<UsersAdmin />} />
        <Route path="configuracoes" element={<SettingsAdmin />} />
        <Route path="seguranca" element={<SecurityAdmin />} />
        <Route path="atividade" element={<ActivityAdmin />} />
        <Route path="diagnostico" element={<Diagnostico />} />
        <Route path="gamificacao" element={<UmeeAdminPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
