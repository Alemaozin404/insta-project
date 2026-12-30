import { Link } from "react-router-dom";
import { numberBR } from "@/lib/api";
import { Icon } from "@/components/icons";
import { AdminError, AdminLoading, Bars, LineChart, StatCard, useAdminData } from "./shared";

type Stats = {
  cards: {
    totalUsers: number;
    activeUsers: number;
    essential: number;
    premium: number;
    expired: number;
    ordersTotal: number;
    awaiting: number;
    completed: number;
    subscriptionRevenue: number;
    subscriptionRevenueLabel: string;
    orderRevenue: number;
    orderRevenueLabel: string;
    couponsUsed: number;
    activeOffers: number;
    collaboratorCommission: number;
    collaboratorCommissionLabel: string;
    collaboratorCommissionPending: number;
    collaboratorCommissionPendingLabel: string;
    collaboratorSales: number;
    collaboratorSalesLabel: string;
  };
  revenueDaily: { day: string; value: number }[];
  subscriptionDaily: { day: string; value: number }[];
  usersDaily: { day: string; value: number }[];
  monthly: { month: string; value: number }[];
  byCategory: { name: string; count: number; value: number }[];
  topProducts: { name: string; category: string; quantity: number; value: number }[];
};

export default function Dashboard() {
  const { data, loading, error, reload } = useAdminData<Stats>("/admin/stats");

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Painel</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Visão geral</h1>
          <p className="mt-1 text-xs text-mist">
            Métricas de usuários, pedidos e assinaturas calculadas a partir dos dados registrados.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
          <Link to="/admin/pedidos" className="btn btn-primary btn-sm">
            Ver pedidos
          </Link>
        </div>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}
      {loading || !data ? (
        <AdminLoading rows={6} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Usuários" value={numberBR(data.cards.totalUsers)} hint={`${data.cards.activeUsers} compraram nos últimos 30 dias`} icon="users" tone="violet" />
            <StatCard
              label="Assinantes"
              value={numberBR(data.cards.essential + data.cards.premium)}
              hint={`${data.cards.essential} essencial · ${data.cards.premium} premium · ${data.cards.expired} vencidas`}
              icon="crown"
              tone="pink"
            />
            <StatCard
              label="Pedidos"
              value={numberBR(data.cards.ordersTotal)}
              hint={`${data.cards.awaiting} aguardando · ${data.cards.completed} concluídos`}
              icon="cart"
              tone="flame"
            />
            <StatCard
              label="Receita registrada"
              value={data.cards.orderRevenueLabel}
              hint={`+ ${data.cards.subscriptionRevenueLabel} em assinaturas confirmadas`}
              icon="trending"
              tone="green"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Cupons utilizados" value={numberBR(data.cards.couponsUsed)} icon="gift" />
            <StatCard label="Campanhas ativas" value={numberBR(data.cards.activeOffers)} icon="megaphone" />
            <StatCard label="Assinaturas vencidas" value={numberBR(data.cards.expired)} icon="clock" />
            <StatCard label="Assinaturas confirmadas" value={data.cards.subscriptionRevenueLabel} icon="card" />
            <StatCard
              label="Comissões de colaboradores"
              value={data.cards.collaboratorCommissionLabel}
              hint={`${data.cards.collaboratorCommissionPendingLabel} pendentes · ${data.cards.collaboratorSalesLabel} em vendas`}
              icon="heart"
              tone="pink"
            />
            <Link to="/admin/colaboradores" className="card flex items-center justify-between p-4 transition hover:bg-vetiver/5">
              <div>
                <p className="text-[0.66rem] font-semibold uppercase tracking-[0.1em] text-mist">Colaboradores</p>
                <p className="mt-3 font-display text-sm font-bold">Ver totais por cupom</p>
              </div>
              <Icon name="arrowRight" className="h-4 w-4 text-mist" />
            </Link>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="card p-5">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="font-display text-sm font-semibold">Receita de pedidos</h2>
                  <p className="text-[0.7rem] text-mist">Pedidos pagos e concluídos por dia (14 dias)</p>
                </div>
                <span className="chip chip-violet">R$</span>
              </div>
              {data.revenueDaily.every((d) => !Number(d.value)) ? (
                <p className="py-8 text-center text-xs text-mist">Sem dados no período.</p>
              ) : (
                <Bars data={data.revenueDaily.map((d) => ({ label: d.day, value: d.value }))} labelFormat={(v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} />
              )}
            </div>

            <div className="card p-5">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="font-display text-sm font-semibold">Assinaturas confirmadas</h2>
                  <p className="text-[0.7rem] text-mist">Pagamentos confirmados por dia (14 dias)</p>
                </div>
                <span className="chip chip-green">R$</span>
              </div>
              {data.subscriptionDaily.every((d) => !Number(d.value)) ? (
                <p className="py-8 text-center text-xs text-mist">Sem dados no período.</p>
              ) : (
                <Bars data={data.subscriptionDaily.map((d) => ({ label: d.day, value: d.value }))} tone="from-vetiver to-vetiver" labelFormat={(v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} />
              )}
            </div>

            <div className="card p-5">
              <div className="mb-4">
                <h2 className="font-display text-sm font-semibold">Novos usuários</h2>
                <p className="text-[0.7rem] text-mist">Cadastros por dia (14 dias)</p>
              </div>
              <LineChart data={data.usersDaily.map((d) => ({ label: d.day, value: d.value }))} />
            </div>

            <div className="card p-5">
              <div className="mb-4">
                <h2 className="font-display text-sm font-semibold">Receita mensal</h2>
                <p className="text-[0.7rem] text-mist">Total de pedidos por mês</p>
              </div>
              {data.monthly.length === 0 ? (
                <p className="py-8 text-center text-xs text-mist">Sem dados no período.</p>
              ) : (
                <ul className="space-y-2.5">
                  {data.monthly.map((m) => {
                    const max = Math.max(...data.monthly.map((x) => x.value), 1);
                    return (
                      <li key={m.month} className="flex items-center gap-3">
                        <span className="w-16 shrink-0 text-[0.7rem] text-mist">{m.month}</span>
                        <span className="h-2 flex-1 overflow-hidden rounded-full bg-vetiver/6">
                          <span
                            className="block h-full rounded-full bg-gradient-to-r from-violet to-pink"
                            style={{ width: `${Math.max(3, (m.value / max) * 100)}%` }}
                          />
                        </span>
                        <span className="w-24 shrink-0 text-right text-[0.72rem] font-medium">
                          {m.value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="card overflow-hidden">
              <div className="border-b border-vetiver/8 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold">Pedidos por categoria</h2>
              </div>
              {data.byCategory.length === 0 ? (
                <p className="px-5 py-8 text-center text-xs text-mist">Nenhum pedido registrado ainda.</p>
              ) : (
                <div className="tbl-wrap border-0">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Categoria</th>
                        <th>Itens</th>
                        <th>Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byCategory.map((row) => (
                        <tr key={row.name}>
                          <td data-label="Categoria" className="font-medium">{row.name}</td>
                          <td data-label="Itens">{numberBR(row.count)}</td>
                          <td data-label="Valor">{row.value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="card overflow-hidden">
              <div className="border-b border-vetiver/8 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold">Pacotes mais solicitados</h2>
              </div>
              {data.topProducts.length === 0 ? (
                <p className="px-5 py-8 text-center text-xs text-mist">Nenhum pedido registrado ainda.</p>
              ) : (
                <div className="tbl-wrap border-0">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Serviço</th>
                        <th>Categoria</th>
                        <th>Quantidade</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.topProducts.map((row, i) => (
                        <tr key={`${row.name}-${i}`}>
                          <td data-label="Serviço" className="font-medium">{row.name}</td>
                          <td data-label="Categoria" className="text-mist">{row.category}</td>
                          <td data-label="Quantidade">{numberBR(row.quantity)}</td>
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
