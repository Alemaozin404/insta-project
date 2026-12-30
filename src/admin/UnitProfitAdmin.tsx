import { useMemo, useState } from "react";
import { dateTimeBR } from "@/lib/api";
import { Icon, InstagramIcon, TikTokIcon } from "@/components/icons";
import { Alert } from "@/components/ui";
import type { SorteProfit } from "../../server/sorte-profit-core";
import { AdminError, AdminLoading, AdminSection, StatCard, useAdminData } from "./shared";

type UnitPackage = {
  id: string;
  quantity: number;
  salePriceCents: number;
  salePrice: string;
  normalPriceCents: number;
  normalPrice: string;
  offerApplied: boolean;
  distributorCostCents: number | null;
  distributorCost: string | null;
  extraFeeCents: number;
  extraFee: string;
  netProfitCents: number | null;
  netProfit: string | null;
  marginPercent: number | null;
};

type UnitCategory = {
  id: string;
  name: string;
  products: { id: string; name: string; packages: UnitPackage[] }[];
};

type UnitProfit = {
  channels: Record<"instagram" | "tiktok", UnitCategory[]>;
  taxesPercent: number;
  offer: { id: string; name: string; percent: number; active: boolean; endsAt: string | null; nextStartsAt: string | null } | null;
  sorte: SorteProfit;
};

const percentLabel = (value: number | null) =>
  value === null ? "—" : `${value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

const marginTone = (margin: number | null) =>
  margin === null ? "text-mist" : margin < 20 ? "text-pink" : margin < 40 ? "text-flame" : "text-vetiver-dark";

export default function UnitProfitAdmin() {
  const { data, loading, error, reload } = useAdminData<UnitProfit>("/admin/unit-profit");
  const [channel, setChannel] = useState<"tiktok" | "instagram" | "sorte">("tiktok");

  const categories = channel === "sorte" ? [] : (data?.channels?.[channel] ?? []);

  const allPackages = useMemo(
    () => categories.flatMap((cat) => cat.products.flatMap((p) => p.packages)),
    [categories],
  );
  const withCost = allPackages.filter((p) => p.netProfitCents !== null);
  const best = withCost.length
    ? withCost.reduce((acc, p) => ((p.netProfitCents ?? 0) > (acc.netProfitCents ?? 0) ? p : acc))
    : null;
  const averageMargin = withCost.length
    ? withCost.reduce((acc, p) => acc + (p.marginPercent ?? 0), 0) / withCost.length
    : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Financeiro · somente leitura</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Lucro individual</h1>
          <p className="mt-1 max-w-2xl text-xs text-mist">
            Quanto sobra por unidade de cada serviço do catálogo: preço de venda, custo do distribuidor, margem e lucro
            líquido. Nada aqui altera preços; para editar, use Catálogo ou Preços e margens.
          </p>
        </div>
        <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
          <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
        </button>
      </div>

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
        <button
          key="sorte"
          type="button"
          onClick={() => setChannel("sorte")}
          className={`flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition ${
            channel === "sorte"
              ? "bg-vetiver text-ink"
              : "border border-vetiver/10 bg-vetiver/5 text-bark/70 hover:bg-vetiver/10"
          }`}
        >
          <Icon name="gift" className="h-3.5 w-3.5" /> Sorte
        </button>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={6} />
      ) : channel === "sorte" ? (
        data.sorte ? (
          <SorteProfitPanel sorte={data.sorte} />
        ) : (
          <Alert tone="warning">Os dados do jogo Sorte não estão disponíveis nesta versão da API.</Alert>
        )
      ) : (
        <>
          {channel === "tiktok" && data.offer && (
            <Alert tone={data.offer.active ? "info" : "warning"}>
              {data.offer.active ? (
                <>
                  Oferta automática ativa: <strong>{data.offer.name}</strong> ({data.offer.percent}% OFF). O preço de
                  venda abaixo já está com o desconto
                  {data.offer.endsAt ? ` (termina ${dateTimeBR(data.offer.endsAt)})` : ""}. O preço normal aparece ao lado
                  do preço de venda.
                </>
              ) : (
                <>
                  Oferta automática <strong>{data.offer.name}</strong> ({data.offer.percent}% OFF) fora do ar agora
                  {data.offer.nextStartsAt ? `; volta em ${dateTimeBR(data.offer.nextStartsAt)}` : ""}. Os valores abaixo
                  usam o preço normal.
                </>
              )}
            </Alert>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Pacotes ativos"
              value={allPackages.length}
              hint={channel === "tiktok" ? "na loja TikTok" : "na loja Instagram"}
              icon="box"
              tone="violet"
            />
            <StatCard
              label="Margem média"
              value={percentLabel(averageMargin)}
              hint="dos pacotes com custo informado"
              icon="chart"
              tone="green"
            />
            <StatCard
              label="Com custo informado"
              value={`${withCost.length}/${allPackages.length}`}
              hint="sem custo = lucro não calculado"
              icon="check"
            />
            <StatCard
              label="Maior lucro por unidade"
              value={best?.netProfit ?? "—"}
              hint={best ? `${best.quantity.toLocaleString("pt-BR")} unidades · ${percentLabel(best.marginPercent)}` : "informe o custo no catálogo"}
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
                          <th>Preço</th>
                          <th>Custo</th>
                          <th>Taxas</th>
                          <th>Margem</th>
                          <th className="text-right">Lucro/un.</th>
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
                              <td data-label="Preço">
                                <p className="font-display font-semibold">{pkg.salePrice}</p>
                                {pkg.offerApplied && (
                                  <p className="text-[0.66rem] text-flame">
                                    normal {pkg.normalPrice} · oferta automática
                                  </p>
                                )}
                              </td>
                              <td data-label="Custo">
                                {pkg.distributorCost === null ? (
                                  <span className="text-flame">não informado</span>
                                ) : (
                                  pkg.distributorCost
                                )}
                              </td>
                              <td data-label="Taxas" className="text-mist">{pkg.extraFeeCents > 0 ? pkg.extraFee : "—"}</td>
                              <td data-label="Margem">
                                {pkg.marginPercent === null ? (
                                  <span className="text-mist">—</span>
                                ) : (
                                  <span className={marginTone(pkg.marginPercent)}>{percentLabel(pkg.marginPercent)}</span>
                                )}
                              </td>
                              <td data-label="Lucro/un." className="text-right">
                                {pkg.netProfit === null ? (
                                  <span className="text-mist">—</span>
                                ) : (
                                  <span
                                    className={`font-display text-base font-bold tabular-nums ${
                                      (pkg.netProfitCents ?? 0) > 0 ? "text-vetiver-dark" : "text-pink"
                                    }`}
                                  >
                                    {pkg.netProfit}
                                  </span>
                                )}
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
            Lucro líquido por unidade = preço de venda − custo do distribuidor − taxas adicionais. Margem = lucro líquido ÷
            preço de venda. Os impostos ({data.taxesPercent}%) já estão dentro do preço e ficam no lucro, como no Lucro do
            mês. Descontos de plano ou cupom não entram nesta conta.
          </Alert>
        </>
      )}
    </div>
  );
}

function Metric({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-vetiver/8 bg-vetiver/[0.02] p-3">
      <p className="text-[0.62rem] font-semibold uppercase tracking-wider text-mist">{label}</p>
      <p className={`mt-1 font-display text-base font-bold tabular-nums ${tone ?? ""}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[0.66rem] text-mist">{hint}</p>}
    </div>
  );
}

const numberLabel = (value: number, decimals = 2) =>
  value.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: decimals });

function SorteProfitPanel({ sorte }: { sorte: SorteProfit }) {
  const r = sorte.real;
  return (
    <div className="space-y-5">
      <Alert tone="info">
        O jogo Sorte vende créditos de {sorte.creditPrice} cada e paga prêmios com custo do catálogo. O custo esperado
        por giro usa as chances da roleta salva na aba Sorte. O custo de cada prêmio é o custo do distribuidor do pacote
        equivalente no catálogo (ou o custo por unidade da categoria). Impostos e descontos não entram nestas contas.
      </Alert>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Valor de 1 giro"
          value={sorte.creditPrice}
          hint={`${sorte.slices} fatias na roleta`}
          icon="gift"
          tone="violet"
        />
        <StatCard
          label="Custo esperado por giro"
          value={sorte.expectedCostCents > 0 && sorte.expectedCostCents < 1 ? "menos de R$ 0,01" : sorte.expectedCost}
          hint={
            sorte.expectedCostCents > 0 && sorte.expectedCostCents < 1
              ? `custo esperado: ${sorte.expectedCost} por giro`
              : "prêmios ponderados pela chance"
          }
          icon="box"
          tone="flame"
        />
        <StatCard
          label="Lucro esperado por giro"
          value={sorte.expectedProfit}
          hint={sorte.expectedProfitCents >= 0 ? `${percentLabel(sorte.expectedMarginPercent)} de margem` : "prejuízo por giro"}
          icon="trending"
          tone={sorte.expectedProfitCents >= 0 ? "green" : "pink"}
        />
        <StatCard
          label="Margem por giro"
          value={percentLabel(sorte.expectedMarginPercent)}
          hint={`desconto máx. seguro: ${percentLabel(sorte.maxDiscountPercent)}`}
          icon="chart"
          tone={sorte.expectedMarginPercent >= 30 ? "green" : "flame"}
        />
      </div>

      {sorte.unknownCostSlices > 0 && (
        <Alert tone="warning">
          {sorte.unknownCostSlices} {sorte.unknownCostSlices === 1 ? "fatia não tem" : "fatias não têm"} custo no
          catálogo (ex.: prêmio secreto ou quantidade sem pacote equivalente). Elas ficam fora do custo esperado e do custo
          real, então o lucro mostrado é o máximo possível.
        </Alert>
      )}

      <AdminSection
        title="Margem por rodada"
        description="Chance de cada grupo, custo esperado por giro e custo real dos giros já feitos."
      >
        <div className="mb-4 grid gap-2 rounded-xl border border-vetiver/8 bg-vetiver/[0.03] p-3 text-[0.72rem] text-mist sm:grid-cols-2 lg:grid-cols-4">
          <p>
            Prêmios secretos: <strong className="text-bark">{sorte.odds.secreto}</strong>
          </p>
          <p>
            Seguidores, curtidas e views: <strong className="text-bark">{sorte.odds.social}</strong>
          </p>
          <p>
            Jogue de novo: <strong className="text-bark">{sorte.odds.jogarDeNovo}</strong>
          </p>
          <p>
            Perdeu a vez: <strong className="text-bark">{sorte.odds.perdeu}</strong>
          </p>
        </div>
        <div className="tbl-wrap">
          <table className="tbl tbl-compact">
            <thead>
              <tr>
                <th>Tipo de prêmio</th>
                <th>Fatias</th>
                <th>Chance por giro</th>
                <th>Custo por prêmio</th>
                <th>Custo esperado/giro</th>
                <th>Giros reais</th>
                <th className="text-right">Custo real</th>
              </tr>
            </thead>
            <tbody>
              {sorte.kinds.map((item) => (
                <tr key={item.kind}>
                  <td data-label="Tipo de prêmio" className="font-medium">{item.kindLabel}</td>
                  <td data-label="Fatias">{item.slices}</td>
                  <td data-label="Chance por giro">{item.chance > 0 ? item.chanceLabel : "—"}</td>
                  <td data-label="Custo por prêmio">{item.unitCost ?? <span className="text-mist">sem custo</span>}</td>
                  <td data-label="Custo esperado/giro">{item.expectedCost}</td>
                  <td data-label="Giros reais">{item.realSpins}</td>
                  <td data-label="Custo real" className="text-right">
                    {item.realCostCents > 0 ? item.realCost : item.realSpins > 0 ? "—" : "R$ 0,00"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AdminSection>

      <AdminSection
        title="Prêmios e margem por quantidade de rodadas"
        description="O que esperar ao vender N giros: prêmios por grupo, chance de ganhar ao menos um prêmio social e margem."
      >
        <div className="tbl-wrap">
          <table className="tbl tbl-compact">
            <thead>
              <tr>
                <th>Rodadas</th>
                <th>Prêmios sociais</th>
                <th>Secretos</th>
                <th>Jogue de novo</th>
                <th>Perdeu</th>
                <th>Chance de ≥1 social</th>
                <th>Custo esperado</th>
                <th>Receita</th>
                <th>Lucro</th>
                <th className="text-right">Margem</th>
              </tr>
            </thead>
            <tbody>
              {sorte.rounds.map((row) => (
                <tr key={row.spins}>
                  <td data-label="Rodadas" className="font-semibold">{row.spins}</td>
                  <td data-label="Prêmios sociais">{numberLabel(row.socialExpected)}</td>
                  <td data-label="Secretos">{numberLabel(row.secretExpected, 4)}</td>
                  <td data-label="Jogue de novo">{numberLabel(row.replayExpected)}</td>
                  <td data-label="Perdeu">{numberLabel(row.loseExpected)}</td>
                  <td data-label="Chance de ≥1 social">{percentLabel(row.anySocialChancePercent)}</td>
                  <td data-label="Custo esperado">{row.cost}</td>
                  <td data-label="Receita">{row.revenue}</td>
                  <td data-label="Lucro">{row.profit}</td>
                  <td data-label="Margem" className={`text-right font-semibold ${marginTone(row.marginPercent)}`}>
                    {percentLabel(row.marginPercent)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AdminSection>

      <AdminSection
        title="Compra de giros: desconto e margem"
        description="Cada crédito vale o preço do giro. O desconto máximo seguro é o maior desconto que ainda deixa lucro depois do custo esperado dos giros do pacote."
      >
        <div className="tbl-wrap">
          <table className="tbl tbl-compact">
            <thead>
              <tr>
                <th>Pacote</th>
                <th>Preço cheio</th>
                <th>Custo esperado</th>
                <th>Lucro esperado</th>
                <th>Margem</th>
                <th>Desconto máx. seguro</th>
                <th className="text-right">Com 10% de desconto</th>
              </tr>
            </thead>
            <tbody>
              {sorte.packs.map((pack) => (
                <tr key={pack.credits}>
                  <td data-label="Pacote" className="font-medium">
                    {pack.credits} {pack.credits === 1 ? "crédito" : "créditos"}
                  </td>
                  <td data-label="Preço cheio">{pack.price}</td>
                  <td data-label="Custo esperado">{pack.cost}</td>
                  <td data-label="Lucro esperado">{pack.profit}</td>
                  <td data-label="Margem" className={marginTone(pack.marginPercent)}>{percentLabel(pack.marginPercent)}</td>
                  <td data-label="Desconto máx. seguro">
                    <span className="font-semibold">{percentLabel(pack.maxDiscountPercent)}</span>
                  </td>
                  <td data-label="Com 10% de desconto" className="text-right">
                    <p className="font-semibold">{pack.discount10Price}</p>
                    <p className="text-[0.66rem] text-mist">
                      lucro {pack.discount10Profit} · {percentLabel(pack.discount10MarginPercent)}
                    </p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AdminSection>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Giros registrados"
          value={r.spins}
          hint={`hoje: ${r.spinsToday} · 7 dias: ${r.spins7d} · ${r.players} jogadores`}
          icon="refresh"
          tone="violet"
        />
        <StatCard
          label="Taxa de prêmio real"
          value={percentLabel(r.winRatePercent)}
          hint={`${r.winningSpins} giros premiados · ${r.replaySpins} jogos grátis`}
          icon="spark"
        />
        <StatCard
          label="Receita realizada"
          value={r.revenue}
          hint={`${r.billableSpins} giros cobrados × ${sorte.creditPrice}`}
          icon="cart"
          tone="green"
        />
        <StatCard
          label="Lucro realizado"
          value={r.profit}
          hint={`margem ${percentLabel(r.marginPercent)} · custo dos prêmios ${r.prizeCost}`}
          icon="trending"
          tone={r.profitCents >= 0 ? "green" : "pink"}
        />
      </div>

      <AdminSection
        title="Resultado real do jogo"
        description="Compras de crédito, carteira dos jogadores e prêmios já ganhos. Nada aqui altera dados."
      >
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <Metric
            label="Compras de crédito"
            value={`${r.purchases} pedidos`}
            hint={`${r.creditsBought} créditos · ticket médio ${r.avgTicket}`}
          />
          <Metric
            label="Créditos pagos"
            value={`${r.creditsPaid} de ${r.creditsBought}`}
            hint={`recebido ${r.paid} · pendente ${r.pending}`}
          />
          <Metric
            label="Carteira dos jogadores"
            value={`${r.walletCredits} créditos`}
            hint={`passivo ${r.walletLiability} · custo futuro esperado ${r.walletExpectedCost}`}
          />
          <Metric
            label="Lucro futuro da carteira"
            value={r.walletExpectedProfit}
            hint="se todos os créditos em carteira forem girados"
          />
          <Metric
            label="Prêmios a entregar"
            value={r.pendingPrizes}
            hint={`entregues ${r.deliveredPrizes} · cancelados ${r.cancelledPrizes}`}
          />
          <Metric
            label="Custo real dos prêmios"
            value={r.prizeCost}
            hint={
              r.unknownCostWins > 0
                ? `${r.unknownCostWins} prêmio(s) sem custo no catálogo`
                : "prêmios ganhos com custo conhecido"
            }
          />
          <Metric
            label="Créditos comprados"
            value={r.purchased}
            hint={`${r.creditsPending} créditos aguardando confirmação de pagamento`}
          />
          <Metric
            label="Giros grátis (jogue de novo)"
            value={r.replaySpins}
            hint={`${r.billableSpins} giros cobrados no total`}
          />
        </div>
      </AdminSection>

      <Alert tone="info">
        Margem por giro = (valor do giro − custo esperado) ÷ valor do giro. Receita realizada = giros cobrados (todos menos
        “jogue de novo”) × {sorte.creditPrice}. Lucro realizado = receita realizada − custo dos prêmios ganhos com custo
        conhecido. O desconto máximo seguro por pacote usa a mesma proporção da margem por giro.
      </Alert>
    </div>
  );
}
