import { useState } from "react";
import { dateBR, STATUS_LABELS, STATUS_TONE, API_BASE } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Button, Chip, Modal } from "@/components/ui";
import { AdminError, AdminLoading, ConfirmAction, useAdminData, useSaver } from "./shared";

type Payment = {
  id: string;
  amount: string;
  kind: string;
  status: string;
  dueAt: string | null;
  paidAt: string | null;
};

type SubRow = {
  id: string;
  userId: string;
  userName: string;
  email: string;
  planName: string;
  status: string;
  changeType: string;
  price: string;
  periodStart: string | null;
  periodEnd: string | null;
  cancelledAt: string | null;
  createdAt: string;
  payments: Payment[];
};

const FILTERS = [
  ["", "Todas"],
  ["pending_payment", "Aguardando pagamento"],
  ["active", "Ativas"],
  ["expired", "Vencidas"],
  ["cancelled", "Canceladas"],
] as const;

export default function SubscriptionsAdmin() {
  const { data, loading, error, reload } = useAdminData<{ subscriptions: SubRow[] }>("/admin/subscriptions");
  const { save, busy } = useSaver();
  const [filter, setFilter] = useState("");
  const [detail, setDetail] = useState<SubRow | null>(null);
  const [pendingPay, setPendingPay] = useState<string | null>(null);
  const [pendingActivate, setPendingActivate] = useState<SubRow | null>(null);
  const [pendingCancel, setPendingCancel] = useState<SubRow | null>(null);

  const rows = (data?.subscriptions ?? []).filter((s) => !filter || s.status === filter);

  const act = async (key: string, path: string, method: string, success: string) => {
    const ok = await save(key, () =>
      fetch(`${API_BASE}/api/admin${path}`, { method, credentials: "include" }).then(async (r) => {
        if (!r.ok) throw new Error((await r.json()).error ?? "Falha na operação");
      }),
    );
    if (ok) await reload();
    return ok;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Assinaturas</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Controle de assinaturas</h1>
          <p className="mt-1 text-xs text-mist">
            Confirme o pagamento para ativar benefícios. A plataforma não cobra automaticamente.
          </p>
        </div>
        <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
          <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map(([value, label]) => (
          <button
            key={value}
            onClick={() => setFilter(value)}
            className={`chip ${filter === value ? "chip-violet" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={5} />
      ) : rows.length === 0 ? (
        <div className="card p-10 text-center text-sm text-mist">Nenhuma assinatura neste filtro.</div>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Plano</th>
                <th>Tipo</th>
                <th>Status</th>
                <th>Período</th>
                <th>Pagamentos</th>
                <th className="text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((sub) => {
                const pending = sub.payments.filter((p) => p.status === "pending");
                return (
                  <tr key={sub.id}>
                    <td>
                      <p className="font-medium">{sub.userName}</p>
                      <p className="text-[0.66rem] text-mist">{sub.email}</p>
                    </td>
                    <td>
                      <p className="font-medium">{sub.planName}</p>
                      <p className="text-[0.66rem] text-mist">{sub.price}/mês</p>
                    </td>
                    <td className="capitalize text-mist">{sub.changeType}</td>
                    <td>
                      <Chip tone={STATUS_TONE[sub.status]}>{STATUS_LABELS[sub.status] ?? sub.status}</Chip>
                    </td>
                    <td className="text-[0.7rem] text-mist">
                      {dateBR(sub.periodStart)} → {dateBR(sub.periodEnd)}
                    </td>
                    <td>
                      {pending.length === 0 ? (
                        <span className="text-[0.7rem] text-mist">—</span>
                      ) : (
                        <div className="space-y-1">
                          {pending.map((p) => (
                            <div key={p.id} className="flex items-center gap-1.5">
                              <span className="text-[0.7rem]">{p.amount}</span>
                              <button
                                className="chip chip-green !px-1.5 !py-0 !text-[0.55rem]"
                                onClick={() => setPendingPay(p.id)}
                              >
                                confirmar
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <button className="btn btn-ghost btn-sm" onClick={() => setDetail(sub)}>
                          Detalhes
                        </button>
                        {sub.status === "pending_payment" && (
                          <Button
                            size="sm"
                            loading={busy === `confirm-${sub.id}`}
                            onClick={() => setPendingActivate(sub)}
                          >
                            Ativar
                          </Button>
                        )}
                        {sub.status === "active" && (
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => setPendingCancel(sub)}
                            loading={busy === `cancel-${sub.id}`}
                          >
                            Cancelar
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail ? `Assinatura · ${detail.userName}` : ""}
        description={detail ? `${detail.planName} · ${detail.price}/mês` : undefined}
        size="lg"
      >
        {detail && (
          <div className="space-y-4">
            <div className="grid gap-2 text-xs sm:grid-cols-2">
              <p className="flex justify-between gap-3">
                <span className="text-mist">Status</span>
                <Chip tone={STATUS_TONE[detail.status]}>{STATUS_LABELS[detail.status] ?? detail.status}</Chip>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-mist">Tipo</span>
                <span className="capitalize">{detail.changeType}</span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-mist">Início</span>
                <span>{dateBR(detail.periodStart)}</span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-mist">Fim do período</span>
                <span>{dateBR(detail.periodEnd)}</span>
              </p>
            </div>
            <div>
              <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-mist">Pagamentos</p>
              {detail.payments.length === 0 ? (
                <p className="text-xs text-mist">Nenhum pagamento registrado.</p>
              ) : (
                <ul className="space-y-2">
                  {detail.payments.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-black/20 px-3 py-2 text-xs">
                      <span>
                        <span className="font-semibold">{p.amount}</span>
                        <span className="ml-2 capitalize text-mist">{p.kind.replace(/_/g, " ")}</span>
                        {p.dueAt && <span className="ml-2 text-mist">vence {dateBR(p.dueAt)}</span>}
                      </span>
                      <span className="flex items-center gap-2">
                        <Chip tone={STATUS_TONE[p.status]}>{STATUS_LABELS[p.status] ?? p.status}</Chip>
                        {p.status === "pending" && (
                          <button
                            className="chip chip-green !px-1.5 !py-0 !text-[0.55rem]"
                            onClick={() => setPendingPay(p.id)}
                          >
                            confirmar
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmAction
        open={!!pendingPay}
        title="Confirmar pagamento?"
        question="O pagamento passa a contar como recebido e a assinatura pode ser ativada."
        consequences={["A operação é registrada no log de auditoria.", "Não pode ser desfeita sem cancelar o pagamento."]}
        confirmLabel="Confirmar pagamento"
        onClose={() => setPendingPay(null)}
        onConfirm={async () => {
          if (pendingPay) await act(`pay-${pendingPay}`, `/payments/${pendingPay}`, "PATCH", "Pagamento confirmado.");
          setPendingPay(null);
        }}
      />

      <ConfirmAction
        open={!!pendingActivate}
        title={`Ativar assinatura de ${pendingActivate?.userName}?`}
        question="Os benefícios do plano passam a valer imediatamente."
        consequences={["O desconto do plano passa a ser aplicado nos pedidos.", "A ativação é registrada no log."]}
        confirmLabel="Ativar"
        onClose={() => setPendingActivate(null)}
        onConfirm={async () => {
          if (pendingActivate) await act(`confirm-${pendingActivate.id}`, `/subscriptions/${pendingActivate.id}/confirm`, "POST", "Assinatura ativada.");
          setPendingActivate(null);
        }}
      />

      <ConfirmAction
        open={!!pendingCancel}
        title={`Cancelar assinatura de ${pendingCancel?.userName}?`}
        question="Os benefícios deixam de valer ao fim do período atual."
        consequences={["A assinatura não renova.", "Pagamentos já feitos não são reembolsados automaticamente."]}
        confirmLabel="Cancelar assinatura"
        confirmWord={pendingCancel?.userName}
        onClose={() => setPendingCancel(null)}
        onConfirm={async () => {
          if (pendingCancel) await act(`cancel-${pendingCancel.id}`, `/subscriptions/${pendingCancel.id}/cancel`, "POST", "Assinatura cancelada.");
          setPendingCancel(null);
        }}
      />
    </div>
  );
}
