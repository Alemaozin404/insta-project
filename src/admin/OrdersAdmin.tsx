import { useEffect, useState } from "react";
import { dateTimeBR, STATUS_LABELS, STATUS_TONE, API_BASE } from "@/lib/api";
import { useToast } from "@/lib/store";
import { Icon, WhatsAppIcon } from "@/components/icons";
import { Alert, Button, Chip, Field, Input, Modal, Select, Textarea } from "@/components/ui";
import { AdminError, AdminLoading, ConfirmAction, useAdminData, useSaver } from "./shared";
import { CopyButton as CopyBtn } from "@/components/ui";

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  pending: "pendente",
  approved: "aprovado",
  rejected: "recusado",
  cancelled: "cancelado",
  refunded: "estornado",
  charged_back: "contestado",
};

type OrderRow = {
  id: string;
  code: string;
  status: string;
  statusLabel: string;
  customerName: string;
  customerEmail: string;
  instagram: string;
  total: string;
  planName: string | null;
  couponCode: string | null;
  items: number;
  createdAt: string;
};

type OrderDetail = {
  order: {
    id: string;
    code: string;
    status: string;
    statusLabel: string;
    customerName: string;
    customerEmail: string;
    instagram: string;
    subtotal: string;
    planDiscount: string;
    couponDiscount: string;
    offerDiscount: string;
    offerDiscountCents: number;
    offerPercent: number | null;
    offerName: string | null;
    channel: string;
    planName: string | null;
    planDiscountPercent: number;
    couponCode: string | null;
    total: string;
    paymentStatus?: string | null;
    paymentId?: string | null;
    paymentMethod?: string | null;
    paidAt?: string | null;
    notes: string | null;
    whatsappMessage: string;
    createdAt: string;
    userId: string;
  };
  items: {
    id: string;
    category_name: string;
    product_name: string;
    quantity: number;
    lineTotal: string;
    unitFinal: string;
  }[];
};

export default function OrdersAdmin() {
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<OrderRow | null>(null);
  const { save, busy } = useSaver();
  const toast = useToast();

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const path = `/admin/orders?status=${encodeURIComponent(status)}&q=${encodeURIComponent(debounced)}`;
  const { data, loading, error, reload } = useAdminData<{
    orders: OrderRow[];
    statuses: { value: string; label: string }[];
  }>(path);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Operação</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Pedidos</h1>
          <p className="mt-1 text-xs text-mist">
            Pedidos chegam como aguardando atendimento até a confirmação manual do pagamento.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
        </div>
      </div>

      <div className="card flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mist" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por código, nome, e-mail ou @…"
            className="py-2 pl-9 text-xs"
          />
        </div>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="py-2 text-xs sm:w-56">
          <option value="">Todos os status</option>
          {(data?.statuses ?? []).map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </Select>
        {data && <span className="chip shrink-0">{data.orders.length} pedidos</span>}
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={5} />
      ) : data.orders.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-sm text-mist">Nenhum pedido encontrado com estes filtros.</p>
        </div>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Código</th>
                <th>Cliente</th>
                <th>Instagram</th>
                <th>Itens</th>
                <th>Total</th>
                <th>Status</th>
                <th>Data</th>
                <th className="tbl-actions text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((order) => (
                <tr key={order.id}>
                  <td data-label="Código" className="font-display font-semibold">#{order.code}</td>
                  <td data-label="Cliente">
                    <p className="font-medium">{order.customerName}</p>
                    <p className="text-[0.66rem] text-mist">{order.customerEmail}</p>
                  </td>
                  <td data-label="Instagram" className="text-mist">@{order.instagram}</td>
                  <td data-label="Itens">{order.items}</td>
                  <td data-label="Total" className="font-medium">{order.total}</td>
                  <td data-label="Status">
                    <Chip tone={STATUS_TONE[order.status]}>{order.statusLabel}</Chip>
                  </td>
                  <td data-label="Data" className="text-[0.7rem] text-mist">{dateTimeBR(order.createdAt)}</td>
                  <td data-label="Ações" className="text-right">
                    <div className="flex justify-end gap-1.5">
                      <button className="btn btn-ghost btn-sm" onClick={() => setSelected(order.code)}>
                        Abrir
                      </button>
                      <button
                        className="btn btn-ghost btn-sm text-pink"
                        onClick={() => setToDelete(order)}
                        title="Excluir pedido"
                      >
                        <Icon name="trash" className="h-3.5 w-3.5" /> Excluir
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <OrderDetailModal
          code={selected}
          onClose={() => setSelected(null)}
          onChanged={() => void reload()}
          onDeleted={() => {
            setSelected(null);
            void reload();
          }}
        />
      )}

      <ConfirmAction
        open={!!toDelete}
        title={`Excluir pedido #${toDelete?.code ?? ""}?`}
        question="O pedido e os itens vinculados serão apagados do banco de dados. Esta ação não pode ser desfeita."
        consequences={[
          toDelete ? `Cliente: ${toDelete.customerName} (${toDelete.customerEmail}).` : "",
          toDelete ? `Total do pedido: ${toDelete.total}.` : "",
          "Os usos de cupom vinculados a este pedido também são removidos.",
          "A exclusão fica registrada no log de auditoria.",
        ].filter(Boolean)}
        confirmWord={toDelete?.code}
        confirmLabel="Excluir pedido"
        onClose={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          const ok = await save("delete", () =>
            fetch(`${API_BASE}/api/admin/orders/${toDelete.code}`, {
              method: "DELETE",
              credentials: "include",
            }).then(async (r) => {
              if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao excluir");
            }),
          );
          if (ok) {
            toast(`Pedido #${toDelete.code} excluído.`, "success");
            setToDelete(null);
            await reload();
          }
        }}
      />
    </div>
  );
}

function OrderDetailModal({
  code,
  onClose,
  onChanged,
  onDeleted,
}: {
  code: string;
  onClose: () => void;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const { data, loading, error, reload } = useAdminData<OrderDetail>(`/admin/orders/${code}`);
  const { save, busy } = useSaver();
  const toast = useToast();
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState("");
  const [confirmSave, setConfirmSave] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!data) return;
    setNotes(data.order.notes ?? "");
    setStatus(data.order.status);
  }, [data]);

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={`Pedido #${code}`}
      description={data ? `${dateTimeBR(data.order.createdAt)} · ${data.order.customerName}` : undefined}
      footer={
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="danger" block onClick={() => setConfirmDelete(true)} disabled={!data}>
            Excluir pedido
          </Button>
          <Button variant="ghost" block onClick={onClose}>
            Fechar
          </Button>
          <Button
            block
            loading={busy === "save"}
            onClick={() => setConfirmSave(true)}
          >
            Salvar alterações
          </Button>
        </div>
      }
    >
      {error && <AdminError message={error} onRetry={() => void reload()} />}
      {loading || !data ? (
        <AdminLoading rows={3} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={STATUS_TONE[data.order.status]}>{data.order.statusLabel}</Chip>
            <span className="chip">@{data.order.instagram}</span>
            <span className="chip chip-muted">{data.order.customerEmail}</span>
            {data.order.planName && <span className="chip chip-violet">Plano {data.order.planName}</span>}
            {data.order.couponCode && <span className="chip chip-flame">Cupom {data.order.couponCode}</span>}
            {data.order.offerName && (
              <span className="chip chip-flame">
                {data.order.offerName}
                {data.order.offerPercent ? ` · ${data.order.offerPercent}%` : ""}
              </span>
            )}
            <span className="chip chip-muted">{data.order.channel === "tiktok" ? "TikTok" : "Instagram"}</span>
            {data.order.paymentStatus && (
              <span className={data.order.paymentStatus === "approved" ? "chip chip-green" : "chip chip-flame"}>
                PIX {PAYMENT_STATUS_LABELS[data.order.paymentStatus] ?? data.order.paymentStatus}
              </span>
            )}
          </div>

          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Serviço</th>
                  <th>Quantidade</th>
                  <th>Unitário</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td data-label="Serviço">
                      <p className="font-medium">{item.category_name}</p>
                      <p className="text-[0.66rem] text-mist">{item.product_name}</p>
                    </td>
                    <td data-label="Quantidade">{item.quantity.toLocaleString("pt-BR")}</td>
                    <td data-label="Unitário">{item.unitFinal}</td>
                    <td data-label="Total" className="font-medium">{item.lineTotal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-2 rounded-xl border border-vetiver/8 bg-vetiver/5 p-3 text-xs sm:grid-cols-2">
            <p className="flex justify-between">
              <span className="text-mist">Subtotal</span>
              <span>{data.order.subtotal}</span>
            </p>
            {(data.order.offerDiscountCents ?? 0) > 0 && (
              <p className="flex justify-between">
                <span className="text-mist">
                  Desconto da oferta{data.order.offerPercent ? ` (${data.order.offerPercent}%)` : ""} — já incluído no subtotal
                </span>
                <span>−{data.order.offerDiscount}</span>
              </p>
            )}
            <p className="flex justify-between">
              <span className="text-mist">Desconto do plano</span>
              <span>−{data.order.planDiscount}</span>
            </p>
            <p className="flex justify-between">
              <span className="text-mist">Desconto de cupom</span>
              <span>−{data.order.couponDiscount}</span>
            </p>
            <p className="flex justify-between font-semibold">
              <span>Total</span>
              <span>{data.order.total}</span>
            </p>
            {(data.order.paymentId || data.order.paidAt) && (
              <p className="flex justify-between sm:col-span-2">
                <span className="text-mist">
                  Pagamento PIX{data.order.paymentId ? ` · ID ${data.order.paymentId}` : ""}
                </span>
                <span>{data.order.paidAt ? `Pago em ${dateTimeBR(data.order.paidAt)}` : "Aguardando confirmação"}</span>
              </p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Status do pedido" htmlFor="order-status">
              <Select id="order-status" value={status} onChange={(e) => setStatus(e.target.value)}>
                {Object.entries(STATUS_LABELS)
                  .filter(([key]) => ["awaiting", "reviewing", "awaiting_payment", "paid", "processing", "completed", "cancelled", "refunded"].includes(key))
                  .map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Observações internas" htmlFor="order-notes">
              <Textarea id="order-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[0.7rem] font-semibold uppercase tracking-wider text-mist">
                Mensagem enviada ao WhatsApp
              </p>
              <div className="flex gap-1.5">
                <CopyBtn value={data.order.whatsappMessage} label="Copiar" />
              </div>
            </div>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-vetiver/8 bg-vetiver/6 p-3 text-[0.72rem] leading-relaxed text-bark/75">
              {data.order.whatsappMessage}
            </pre>
            <p className="mt-2 flex items-center gap-1.5 text-[0.68rem] text-mist">
              <WhatsAppIcon className="h-3.5 w-3.5" /> O envio ao WhatsApp não confirma pagamento. Use o status do
              pedido para acompanhar.
            </p>
          </div>

          {data.order.notes && (
            <Alert tone="info">Observação registrada: {data.order.notes}</Alert>
          )}
        </div>
      )}

      <ConfirmAction
        open={confirmSave}
        title={`Salvar alterações no pedido #${code}?`}
        question="Status e observações internas serão atualizados."
        consequences={[
          status !== data?.order.status ? `Status: ${data?.order.statusLabel} → ${status}.` : "Status mantido.",
          "A alteração é registrada no log de auditoria.",
        ]}
        confirmLabel="Salvar"
        onClose={() => setConfirmSave(false)}
        onConfirm={async () => {
          const ok = await save("save", () =>
            fetch(`${API_BASE}/api/admin/orders/${code}`, {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ status, notes }),
            }).then(async (r) => {
              if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao salvar");
            }),
          );
          if (ok) {
            toast("Pedido atualizado.", "success");
            await reload();
            onChanged();
          }
          setConfirmSave(false);
        }}
      />

      <ConfirmAction
        open={confirmDelete}
        title={`Excluir pedido #${code}?`}
        question="O pedido e os itens vinculados serão apagados do banco de dados. Esta ação não pode ser desfeita."
        consequences={[
          data ? `Cliente: ${data.order.customerName} (${data.order.customerEmail}).` : "",
          data ? `Total do pedido: ${data.order.total}.` : "",
          "Os usos de cupom vinculados a este pedido também são removidos.",
          "A exclusão fica registrada no log de auditoria.",
        ].filter(Boolean)}
        confirmWord={code}
        confirmLabel="Excluir pedido"
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => {
          const ok = await save("delete", () =>
            fetch(`${API_BASE}/api/admin/orders/${code}`, {
              method: "DELETE",
              credentials: "include",
            }).then(async (r) => {
              if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao excluir");
            }),
          );
          if (ok) {
            toast(`Pedido #${code} excluído.`, "success");
            setConfirmDelete(false);
            onDeleted();
          }
        }}
      />
    </Modal>
  );
}

