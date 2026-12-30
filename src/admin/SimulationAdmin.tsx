import { useMemo, useState } from "react";
import { Icon, InstagramIcon, TikTokIcon } from "@/components/icons";
import { Alert } from "@/components/ui";
import { AdminError, AdminLoading, AdminSection, StatCard, useAdminData } from "./shared";

type Scenario = {
  priceCents: number;
  price: string;
  netProfitCents: number | null;
  netProfit: string | null;
  marginPercent: number | null;
};

type SimPackage = {
  id: string;
  quantity: number;
  distributorCost: string | null;
  extraFee: string;
  offerAvailable: boolean;
  normal: Scenario;
  withOffer: Scenario;
  withCoupon: Scenario;
  offerAndCoupon: Scenario;
};

type SimCategory = {
  id: string;
  name: string;
  products: { id: string; name: string; packages: SimPackage[] }[];
};

type Simulation = {
  couponPercent: number;
  taxesPercent: number;
  offer: { id: string; name: string; percent: number; active: boolean } | null;
  coupons: { code: string; percent: number }[];
  channels: Record<"instagram" | "tiktok", SimCategory[]>;
};

const percentLabel = (value: number | null) =>
  value === null ? "—" : `${value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

const profitTone = (scenario: Scenario) =>
  scenario.netProfitCents === null
    ? "text-mist"
    : scenario.netProfitCents <= 0
      ? "text-pink"
      : scenario.marginPercent !== null && scenario.marginPercent < 20
        ? "text-flame"
        : "text-vetiver-dark";

function ScenarioCell({ scenario, off }: { scenario: Scenario; off?: boolean }) {
  if (off) return <span className="text-mist">—</span>;
  return (
    <>
      <p className="font-display font-semibold tabular-nums">{scenario.price}</p>
      {scenario.netProfit === null ? (
        <p className="text-[0.66rem] text-mist">sem custo informado</p>
      ) : (
        <p className={`text-[0.66rem] tabular-nums ${profitTone(scenario)}`}>
          lucro {scenario.netProfit} · {percentLabel(scenario.marginPercent)}
        </p>
      )}
    </>
  );
}

export default function SimulationAdmin() {
  const [channel, setChannel] = useState<"tiktok" | "instagram">("tiktok");
  const [percentInput, setPercentInput] = useState("10");
  const [appliedPercent, setAppliedPercent] = useState(10);
  const { data, loading, error, reload } = useAdminData<Simulation>(
    `/admin/simulation?couponPercent=${appliedPercent}`,
  );

  const categories = data?.channels?.[channel] ?? [];
  const allPackages = useMemo(
    () => categories.flatMap((cat) => cat.products.flatMap((p) => p.packages)),
    [categories],
  );
  const withCost = allPackages.filter((p) => p.normal.netProfitCents !== null);
  const worst = withCost.length
    ? withCost.reduce((acc, pkg) => {
        const scenario = pkg.offerAvailable ? pkg.offerAndCoupon : pkg.withCoupon;
        const current = acc.pkg.offerAvailable ? acc.pkg.offerAndCoupon : acc.pkg.withCoupon;
        return (scenario.netProfitCents ?? 0) < (current.netProfitCents ?? 0) ? { pkg, scenario } : acc;
      }, { pkg: withCost[0], scenario: withCost[0].offerAvailable ? withCost[0].offerAndCoupon : withCost[0].withCoupon })
    : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Math.max(0, Math.min(100, Math.round(Number(percentInput.replace(",", ".")) || 0)));
    setPercentInput(String(parsed));
    setAppliedPercent(parsed);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Financeiro · somente leitura</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Simulação</h1>
          <p className="mt-1 max-w-2xl text-xs text-mist">
            Quanto sobra de lucro em cada pacote: sem oferta nem cupom, só com oferta, só com cupom e com oferta + cupom.
            Nada aqui altera preços ou grava pedidos.
          </p>
        </div>
        <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
          <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
        </button>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["tiktok", "TikTok", TikTokIcon],
              ["instagram", "Instagram", InstagramIcon],
            ] as const
          ).map(([id, label, IconComp]) => (
            <button
              key={id}
              type="button"
              onClick={() => setChannel(id)}
              className={`flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition ${
                channel === id
                  ? "bg-vetiver text-ink"
                  : "border border-vetiver/10 bg-vetiver/5 text-bark/70 hover:bg-vetiver/10"
              }`}
            >
              <IconComp className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="flex items-end gap-2">
          <label className="block">
            <span className="mb-1 block text-[0.66rem] font-semibold uppercase tracking-[0.1em] text-mist">
              Cupom (%)
            </span>
            <input
              className="field w-24"
              inputMode="numeric"
              value={percentInput}
              onChange={(e) => setPercentInput(e.target.value.replace(/[^\d]/g, ""))}
              aria-label="Percentual do cupom simulado"
            />
          </label>
          <button type="submit" className="btn btn-primary btn-sm">
            Simular
          </button>
        </form>
      </div>

      {data && data.coupons.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[0.66rem] text-mist">Cupons ativos:</span>
          {data.coupons.map((coupon) => (
            <button
              key={coupon.code}
              type="button"
              onClick={() => {
                setPercentInput(String(coupon.percent));
                setAppliedPercent(coupon.percent);
              }}
              className={`rounded-full border px-3 py-1 text-[0.68rem] font-semibold transition ${
                data.couponPercent === coupon.percent
                  ? "border-vetiver/40 bg-vetiver/15 text-bark"
                  : "border-vetiver/10 bg-vetiver/5 text-bark/70 hover:bg-vetiver/10"
              }`}
            >
              {coupon.code} · {coupon.percent}%
            </button>
          ))}
        </div>
      )}

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={6} />
      ) : (
        <>
          <Alert tone={data.offer?.active ? "info" : "warning"}>
            {data.offer?.active ? (
              <>
                Oferta automática ativa no TikTok: <strong>{data.offer.name}</strong> ({data.offer.percent}% OFF). Os
                cenários com oferta usam esse desconto.
              </>
            ) : (
              <>Nenhuma oferta automática ativa agora. Os cenários com oferta repetem o preço normal no TikTok.</>
            )}
          </Alert>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Pacotes simulados"
              value={allPackages.length}
              hint={channel === "tiktok" ? "na loja TikTok" : "na loja Instagram"}
              icon="box"
              tone="violet"
            />
            <StatCard
              label="Cupom simulado"
              value={`${data.couponPercent}%`}
              hint="desconto aplicado sobre o preço"
              icon="gift"
            />
            <StatCard
              label="Oferta automática"
              value={data.offer?.active ? `${data.offer.percent}%` : "Inativa"}
              hint={data.offer?.active ? data.offer.name : "sem desconto de oferta"}
              icon="zap"
              tone="flame"
            />
            <StatCard
              label="Menor lucro possível"
              value={worst?.scenario.netProfit ?? "—"}
              hint={
                worst
                  ? `${worst.pkg.quantity.toLocaleString("pt-BR")} un. · ${percentLabel(worst.scenario.marginPercent)} · cupom${
                      worst.pkg.offerAvailable ? " + oferta" : ""
                    }`
                  : "informe o custo no catálogo"
              }
              icon="trending"
              tone="pink"
            />
          </div>

          {categories.length === 0 ? (
            <div className="card p-10 text-center">
              <p className="text-sm text-mist">Nenhum pacote ativo neste canal.</p>
            </div>
          ) : (
            <div className="space-y-5">
              {categories.map((cat) => (
                <AdminSection
                  key={cat.id}
                  title={cat.name}
                  description={`${cat.products.reduce((acc, p) => acc + p.packages.length, 0)} pacotes`}
                >
                  <div className="tbl-wrap">
                    <table className="tbl tbl-compact">
                      <thead>
                        <tr>
                          <th>Serviço</th>
                          <th>Custo</th>
                          <th>Sem oferta nem cupom</th>
                          <th>Só oferta</th>
                          <th>Só cupom ({data.couponPercent}%)</th>
                          <th>Oferta + cupom</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cat.products.flatMap((product) =>
                          product.packages.map((pkg) => (
                            <tr key={pkg.id}>
                              <td data-label="Serviço">
                                <p className="font-medium">
                                  {pkg.quantity.toLocaleString("pt-BR")} {cat.name.toLowerCase()}
                                </p>
                                <p className="text-[0.66rem] text-mist">{product.name}</p>
                              </td>
                              <td data-label="Custo">
                                {pkg.distributorCost === null ? (
                                  <span className="text-flame">não informado</span>
                                ) : (
                                  <>
                                    <p className="tabular-nums">{pkg.distributorCost}</p>
                                    {pkg.extraFee !== "R$ 0,00" && (
                                      <p className="text-[0.66rem] text-mist">taxas {pkg.extraFee}</p>
                                    )}
                                  </>
                                )}
                              </td>
                              <td data-label="Sem oferta nem cupom">
                                <ScenarioCell scenario={pkg.normal} />
                              </td>
                              <td data-label="Só oferta">
                                <ScenarioCell scenario={pkg.withOffer} off={!pkg.offerAvailable} />
                              </td>
                              <td data-label="Só cupom (%)">
                                <ScenarioCell scenario={pkg.withCoupon} />
                              </td>
                              <td data-label="Oferta + cupom">
                                <ScenarioCell
                                  scenario={pkg.offerAndCoupon}
                                  off={!pkg.offerAvailable}
                                />
                              </td>
                            </tr>
                          )),
                        )}
                      </tbody>
                    </table>
                  </div>
                </AdminSection>
              ))}
            </div>
          )}

          <Alert tone="info">
            Lucro líquido = preço recebido − custo do distribuidor − taxas adicionais. Margem = lucro ÷ preço. Os impostos
            ({data.taxesPercent}%) já estão dentro do preço e ficam no lucro. Esta simulação não inclui desconto de plano,
            seguro, comissão de colaborador nem reserva de lucro do mês.
          </Alert>
        </>
      )}
    </div>
  );
}
