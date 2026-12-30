import { useState } from "react";
import { Icon } from "@/components/icons";
import CatalogAdmin from "./CatalogAdmin";
import CouponsAdmin from "./CouponsAdmin";
import CampaignsAdmin from "./CampaignsAdmin";

type Tab = "catalog" | "coupons" | "campaigns";

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "catalog", label: "Catálogo", icon: "box" },
  { id: "coupons", label: "Cupons", icon: "gift" },
  { id: "campaigns", label: "Ofertas e pop-ups", icon: "megaphone" },
];

export default function TikTokAdmin() {
  const [tab, setTab] = useState<Tab>("catalog");

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Aba TikTok · Painel administrativo</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Gestão TikTok</h1>
          <p className="mt-1 text-xs text-mist">
            Catálogo, cupons e ofertas da aba TikTok. Tudo aqui vale só para a loja TikTok e fica separado do
            Instagram.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition ${
              tab === item.id
                ? "bg-vetiver text-ink"
                : "border border-vetiver/10 bg-vetiver/5 text-bark/70 hover:bg-vetiver/10"
            }`}
          >
            <Icon name={item.icon} className="h-3.5 w-3.5" /> {item.label}
          </button>
        ))}
      </div>

      {tab === "catalog" && <CatalogAdmin channel="tiktok" />}
      {tab === "coupons" && <CouponsAdmin channel="tiktok" />}
      {tab === "campaigns" && <CampaignsAdmin channel="tiktok" />}
    </div>
  );
}
