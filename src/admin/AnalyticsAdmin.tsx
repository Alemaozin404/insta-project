import { useState } from "react";
import { numberBR } from "@/lib/api";
import { AdminError, AdminLoading, Bars, StatCard, useAdminData } from "./shared";

type Analytics = {
  days: number;
  cards: {
    visits: number;
    channelClicks: number;
    tiktokClicks: number;
    checkoutViews: number;
    addToCart: number;
    orders: number;
    revenueCents: number;
    revenue: string;
    conversionPercent: number;
    abandoned: number;
  };
  dailyViews: { day: string; value: number }[];
  byChannel: { channel: string; orders: number; revenueCents: number; revenue: string }[];
  topProducts: {
    channel: string;
    category: string;
    product: string;
    quantity: number;
    orders: number;
    revenueCents: number;
    revenue: string;
  }[];
};

export default function AnalyticsAdmin() {
  const [days, setDays] = useState("14");
  const { data, loading, error, reload } = useAdminData<Analytics>(`/admin/analytics?days=${days}`);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Medição própria</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Métricas do site</h1>
          <p className="mt-1 max-w-2xl text-xs text-mist">
            Visitas, cliques na aba TikTok, checkouts iniciados e vendas por pacote. Dados gravados no próprio banco,
            sem cookies de terceiros.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="field w-auto py-2 text-xs"
            value={days}
            onChange={(e) => setDays(e.target.value)}
            aria-label="Período"
          >
            <option value="7">Últimos 7 dias</option>
            <option value="14">Últimos 14 dias</option>
            <option value="30">Últimos 30 dias</option>
            <option value="90">Últimos 90 dias</option>
          </select>
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            Atualizar
          </button>
        </div>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}
      {loading || !data ? (
        <AdminLoading rows={6} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Visitas" value={numberBR(data.cards.visits)} hint={`últimos ${data.days} dias`} icon="chart" tone="violet" />
            <StatCard label="Cliques no TikTok" value={numberBR(data.cards.tiktokClicks)} hint="botões que levam à aba TikTok" icon="play" tone="pink" />
            <StatCard label="Checkouts iniciados" value={numberBR(data.cards.checkoutViews)} hint={`${data.cards.addToCart} itens adicionados ao carrinho`} icon="cart" tone="flame" />
            <StatCard label="Pedidos" value={numberBR(data.cards.orders)} hint={`${data.cards.revenue} · conversão ${data.cards.conversionPercent}%`} icon="trending" tone="green" />
          </div>

          <div className="card p-5">
            <div className="mb-4">
              <h2 className="font-display text-sm font-semibold">Visitas por dia</h2>
              <p className="text-[0.7rem] text-mist">Páginas abertas no site</p>
            </div>
            <Bars
              data={data.dailyViews.map((d) => ({ label: d.day, value: d.value }))}
              labelFormat={(v) => `${v} visitas`}
            />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="card overflow-hidden">
              <div className="border-b border-vetiver/8 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold">Pedidos por canal</h2>
              </div>
              <div className="tbl-wrap border-0">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Canal</th>
                      <th>Pedidos</th>
                      <th>Receita</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byChannel.map((row) => (
                      <tr key={row.channel}>
                        <td data-label="Canal" className="font-medium">{row.channel === "tiktok" ? "TikTok" : "Instagram"}</td>
                        <td data-label="Pedidos">{numberBR(row.orders)}</td>
                        <td data-label="Receita">{row.revenue}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card overflow-hidden">
              <div className="border-b border-vetiver/8 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold">Pacotes mais vendidos</h2>
              </div>
              {data.topProducts.length === 0 ? (
                <p className="px-5 py-8 text-center text-xs text-mist">Nenhum pedido no período.</p>
              ) : (
                <div className="tbl-wrap border-0">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Canal</th>
                        <th>Pacote</th>
                        <th>Qtd.</th>
                        <th>Receita</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.topProducts.map((row, i) => (
                        <tr key={`${row.channel}-${row.product}-${row.category}-${i}`}>
                          <td data-label="Canal" className="text-mist">{row.channel === "tiktok" ? "TikTok" : "Instagram"}</td>
                          <td data-label="Pacote">
                            <p className="font-medium">{row.category}</p>
                            <p className="text-[0.66rem] text-mist">{row.product}</p>
                          </td>
                          <td data-label="Qtd.">{numberBR(row.quantity)}</td>
                          <td data-label="Receita">{row.revenue}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
