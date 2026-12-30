import { useEffect, useState } from "react";
import { api, money } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Button, Field, Input } from "@/components/ui";
import { AdminError, AdminLoading, AdminSection, StatCard, useAdminData, useSaver } from "./shared";

type Profit = {
  month: string;
  reservePercent: number;
  months: string[];
  sales: {
    totalCents: number;
    ordersCents: number;
    ordersCount: number;
    subscriptionsCents: number;
    subscriptionsCount: number;
  };
  deductions: {
    collaboratorsCents: number;
    distributorCents: number;
    distributorItems: number;
    distributorMissingItems: number;
    distributorEstimatedCents: number;
    taxesCents: number;
    taxesPercent: number;
    reserveCents: number;
    reservePercent: number;
  };
  profitCents: number;
  costsCents: number;
  profitPercent: number;
  collaborators: { name: string; commissionCents: number; orders: number; salesCents: number }[];
};

const MONTH_NAMES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

const percentLabel = (value: number) => `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

function monthLabel(month: string) {
  const [year, m] = month.split("-");
  const name = MONTH_NAMES[Number(m) - 1] ?? month;
  return `${name} de ${year}`;
}

export default function ProfitAdmin() {
  const [month, setMonth] = useState("");
  const { data, loading, error, reload } = useAdminData<Profit>(
    `/admin/profit${month ? `?month=${month}` : ""}`,
  );
  const [reserve, setReserve] = useState("");
  const { save, busy } = useSaver();

  useEffect(() => {
    if (data) setReserve(String(data.reservePercent));
  }, [data]);

  const monthOptions = data?.months?.length ? data.months : [new Date().toISOString().slice(0, 7)];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Financeiro</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Lucro do mês</h1>
          <p className="mt-1 text-xs text-mist">
            Vendas do mês menos o pagamento de colaboradores, o custo do distribuidor e a reserva para mais vendas.
            Os impostos já vêm dentro do valor pago e ficam no lucro.
          </p>
        </div>
        <div className="flex gap-2">
          <select
            className="field h-9 w-44 text-xs"
            value={data?.month ?? month}
            onChange={(e) => setMonth(e.target.value)}
            aria-label="Escolher o mês"
          >
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
        </div>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={5} />
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-[1.3fr_1fr]">
            <div className="card relative overflow-hidden p-5 sm:p-6">
              <span
                className="pointer-events-none absolute -right-10 -top-16 h-48 w-48 rounded-full bg-gradient-to-br from-vetiver/25 to-vetiver/5 blur-2xl"
                aria-hidden="true"
              />
              <div className="relative">
                <p className="text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-mist">Total de lucro</p>
                <p className="mt-2 font-display text-4xl font-bold tracking-tight text-vetiver-dark tabular-nums">
                  {money(data.profitCents)}
                </p>
                <p className="mt-1.5 text-xs text-mist">
                  {monthLabel(data.month)} · {percentLabel(data.profitPercent)} das vendas ficam de lucro
                </p>
              </div>
            </div>

            <div className="card relative overflow-hidden p-5 sm:p-6">
              <div className="relative">
                <p className="text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-mist">Total de custos</p>
                <p className="mt-2 font-display text-4xl font-bold tracking-tight text-pink tabular-nums">
                  {money(data.costsCents)}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-mist">
                  Colaboradores {money(data.deductions.collaboratorsCents)} · Distribuidor{" "}
                  {money(data.deductions.distributorCents)} · Reserva {money(data.deductions.reserveCents)}
                </p>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard
              label="Vendas do mês"
              value={money(data.sales.totalCents)}
              hint={`${data.sales.ordersCount} pedidos · ${data.sales.subscriptionsCount} assinaturas`}
              icon="cart"
              tone="violet"
            />
            <StatCard
              label="Pagar colaboradores"
              value={money(data.deductions.collaboratorsCents)}
              hint={`${data.collaborators.length} colaboradores com comissão no mês`}
              icon="heart"
              tone="pink"
            />
            <StatCard
              label="Distribuidor (já pago)"
              value={money(data.deductions.distributorCents)}
              hint={`${data.deductions.distributorItems} itens enviados no mês`}
              icon="box"
              tone="flame"
            />
            <StatCard
              label={`Reserva (${data.deductions.reservePercent}%)`}
              value={money(data.deductions.reserveCents)}
              hint="Guardado para mais vendas"
              icon="card"
            />
            <StatCard
              label="Impostos no lucro"
              value={money(data.deductions.taxesCents)}
              hint={`${data.deductions.taxesPercent}% já incluído nos pedidos`}
              icon="check"
            />

          </div>

          <AdminSection
            title="Como o lucro foi calculado"
            description={monthLabel(data.month)}
          >
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="text-right">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td data-label="Item">
                      Pedidos pagos e concluídos
                      <p className="text-[0.66rem] text-mist">{data.sales.ordersCount} pedidos</p>
                    </td>
                    <td data-label="Valor" className="text-right font-medium">{money(data.sales.ordersCents)}</td>
                  </tr>
                  <tr>
                    <td data-label="Item">
                      Assinaturas confirmadas
                      <p className="text-[0.66rem] text-mist">{data.sales.subscriptionsCount} pagamentos</p>
                    </td>
                    <td data-label="Valor" className="text-right font-medium">{money(data.sales.subscriptionsCents)}</td>
                  </tr>
                  <tr>
                    <td data-label="Item" className="font-semibold">Total em vendas</td>
                    <td data-label="Valor" className="text-right font-semibold">{money(data.sales.totalCents)}</td>
                  </tr>
                  <tr>
                    <td data-label="Item">(-) Colaboradores</td>
                    <td data-label="Valor" className="text-right text-pink">{money(data.deductions.collaboratorsCents)}</td>
                  </tr>
                  <tr>
                    <td data-label="Item">
                      (-) Distribuidor (pago na compra)
                      <p className="text-[0.66rem] text-mist">Descontado na hora de enviar o pedido</p>
                    </td>
                    <td data-label="Valor" className="text-right text-pink">{money(data.deductions.distributorCents)}</td>
                  </tr>
                  <tr>
                    <td data-label="Item">
                      (-) Reserva para mais vendas
                      <p className="text-[0.66rem] text-mist">{data.deductions.reservePercent}% do total em vendas</p>
                    </td>
                    <td data-label="Valor" className="text-right text-pink">{money(data.deductions.reserveCents)}</td>
                  </tr>
                  <tr>
                    <td data-label="Item" className="font-semibold">Total de custos</td>
                    <td data-label="Valor" className="text-right font-semibold text-pink">{money(data.costsCents)}</td>
                  </tr>
                  <tr>
                    <td data-label="Item" className="font-semibold">Total de lucro</td>
                    <td data-label="Valor" className="text-right font-display text-base font-bold text-vetiver-dark">
                      {money(data.profitCents)}
                    </td>
                  </tr>
                  <tr>
                    <td data-label="Item">
                      Impostos já incluídos no lucro
                      <p className="text-[0.66rem] text-mist">
                        {data.deductions.taxesPercent}% do valor pago nos pedidos. Não é descontado.
                      </p>
                    </td>
                    <td data-label="Valor" className="text-right text-vetiver-dark">{money(data.deductions.taxesCents)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </AdminSection>

          <AdminSection
            title="Comissões de colaboradores no mês"
            description="Cada linha mostra quanto o colaborador recebe pelas vendas com o cupom dele."
          >
            {data.collaborators.length === 0 ? (
              <p className="py-6 text-center text-xs text-mist">Nenhuma venda com cupom de colaborador no mês.</p>
            ) : (
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Colaborador</th>
                      <th>Pedidos</th>
                      <th>Vendas com cupom</th>
                      <th className="text-right">Comissão</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.collaborators.map((row) => (
                      <tr key={row.name}>
                        <td data-label="Colaborador" className="font-medium">{row.name}</td>
                        <td data-label="Pedidos">{row.orders}</td>
                        <td data-label="Vendas com cupom">{money(row.salesCents)}</td>
                        <td data-label="Comissão" className="text-right font-semibold">{money(row.commissionCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AdminSection>

          <AdminSection
            title="Reserva para mais vendas"
            description="Porcentagem do total em vendas que fica separada antes de fechar o lucro."
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="w-40">
                <Field label="Porcentagem (%)" htmlFor="reserve-percent">
                  <Input
                    id="reserve-percent"
                    type="number"
                    min={0}
                    max={100}
                    value={reserve}
                    onChange={(e) => setReserve(e.target.value)}
                  />
                </Field>
              </div>
              <Button
                loading={busy === "reserve"}
                onClick={async () => {
                  const ok = await save(
                    "reserve",
                    () => api("/admin/profit/reserve", { method: "PUT", body: { percent: Number(reserve) } }),
                    "Reserva atualizada.",
                  );
                  if (ok) await reload();
                }}
              >
                Salvar reserva
              </Button>
            </div>
            {data.deductions.distributorEstimatedCents > 0 && (
              <p className="mt-4 rounded-xl border border-vetiver/8 bg-vetiver/5 p-3 text-[0.72rem] leading-relaxed text-mist">
                {money(data.deductions.distributorEstimatedCents)} do distribuidor vêm de pedidos antigos, com custo
                estimado pelo custo do catálogo de hoje. O custo real da compra só é guardado nos pedidos novos.
              </p>
            )}
            {data.deductions.distributorMissingItems > 0 && (
              <p className="mt-4 rounded-xl border border-vetiver/8 bg-vetiver/5 p-3 text-[0.72rem] leading-relaxed text-mist">
                {data.deductions.distributorMissingItems} itens do mês foram salvos sem custo do distribuidor. Esses
                itens entraram com custo zero. O custo é guardado no pedido, então mudar o catálogo não altera meses
                anteriores.
              </p>
            )}
          </AdminSection>
        </>
      )}
    </div>
  );
}
