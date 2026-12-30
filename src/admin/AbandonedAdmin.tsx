import { useState } from "react";
import { api, dateTimeBR } from "@/lib/api";
import { useToast } from "@/lib/store";
import { Icon } from "@/components/icons";
import { Alert, Button } from "@/components/ui";
import { AdminError, AdminLoading, useAdminData, useSaver } from "./shared";

type AbandonedItem = {
  userId: string;
  userName: string;
  email: string;
  instagram: string | null;
  channel: "instagram" | "tiktok";
  items: { packageId: string; label: string; productName: string; quantity: number; lineTotalCents: number }[];
  subtotalCents: number;
  subtotal: string;
  idleMinutes: number;
  updatedAt: string;
  remindedAt: string | null;
};

function idleLabel(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

export default function AbandonedAdmin() {
  const { data, loading, error, reload } = useAdminData<{ items: AbandonedItem[] }>("/admin/checkout-abandonments");
  const { save, busy } = useSaver();
  const toast = useToast();
  const items = data?.items ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Retomada de vendas</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Checkout parado</h1>
          <p className="mt-1 max-w-2xl text-xs text-mist">
            Clientes que chegaram ao checkout com itens e não criaram o pedido em até 10 minutos. Envie um lembrete por
            e-mail com o link para continuar. Quem finalizou o pedido sai da lista sozinho.
          </p>
        </div>
        <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
          <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
        </button>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}
      {loading || !data ? (
        <AdminLoading rows={4} />
      ) : items.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-sm text-mist">Nenhum checkout parado neste momento.</p>
        </div>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Itens</th>
                <th>Valor</th>
                <th>Parado há</th>
                <th>Lembrete</th>
                <th className="tbl-actions text-right">Contato</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.userId}>
                  <td data-label="Cliente">
                    <p className="font-medium">{item.userName}</p>
                    <p className="text-[0.66rem] text-mist">{item.email}</p>
                    <p className="text-[0.64rem] text-mist">
                      {item.channel === "tiktok" ? "TikTok" : "Instagram"}
                      {item.instagram ? ` · @${item.instagram}` : ""}
                    </p>
                  </td>
                  <td data-label="Itens" className="text-[0.72rem] text-mist">
                    {item.items.map((i) => (
                      <p key={i.packageId}>{i.label}</p>
                    ))}
                  </td>
                  <td data-label="Valor" className="font-medium">{item.subtotal}</td>
                  <td data-label="Parado há" className="text-[0.72rem] text-mist" title={dateTimeBR(item.updatedAt)}>
                    {idleLabel(item.idleMinutes)}
                  </td>
                  <td data-label="Lembrete" className="text-[0.68rem] text-mist">
                    {item.remindedAt ? `enviado ${dateTimeBR(item.remindedAt)}` : "—"}
                  </td>
                  <td data-label="Contato">
                    <div className="flex justify-end gap-1.5">
                      <Button
                        size="sm"
                        loading={busy === `remind:${item.userId}`}
                        onClick={async () => {
                          await save(`remind:${item.userId}`, async () => {
                            const res = await api<{ ok: boolean; skipped?: boolean; message?: string; error?: string }>(
                              `/admin/checkout-abandonments/${item.userId}/remind`,
                              { method: "POST" },
                            );
                            if (!res.ok) {
                              throw new Error(res.message || res.error || "Não foi possível enviar o lembrete.");
                            }
                            toast("Lembrete enviado por e-mail.", "success");
                            await reload();
                          });
                        }}
                      >
                        Enviar lembrete
                      </Button>
                      <a href={`mailto:${item.email}`} className="btn btn-ghost btn-sm">
                        E-mail
                      </a>
                      <button
                        className="btn btn-ghost btn-sm"
                        disabled={busy === `dismiss:${item.userId}`}
                        onClick={async () => {
                          await save(`dismiss:${item.userId}`, async () => {
                            await api(`/admin/checkout-abandonments/${item.userId}/dismiss`, { method: "POST" });
                            await reload();
                          });
                        }}
                      >
                        Dispensar
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Alert tone="info">
        O lembrete por e-mail usa o envio configurado (Brevo). Sem essa configuração, use o botão “E-mail” para abrir o
        seu cliente de mensagens.
      </Alert>
    </div>
  );
}

