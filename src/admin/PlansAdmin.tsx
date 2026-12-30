import { useState } from "react";
import { API_BASE } from "@/lib/api";
import { useToast } from "@/lib/store";
import type { PlanView } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Button, Field, Input, Modal, Textarea, Toggle } from "@/components/ui";
import {
  AdminError,
  AdminLoading,
  AdminSection,
  ConfirmAction,
  MoneyInput,
  centsToInput,
  useAdminData,
  useSaver,
} from "./shared";

type PlanRow = PlanView & { archived: boolean; tagline: string | null; subscribers: number };

export default function PlansAdmin() {
  const { data, loading, error, reload } = useAdminData<{ plans: PlanRow[]; noPlanDeliveryHours?: number }>(
    "/admin/plans",
  );
  const [editing, setEditing] = useState<PlanRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [archiving, setArchiving] = useState<PlanRow | null>(null);
  const { save, busy } = useSaver();

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Assinaturas</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Planos</h1>
          <p className="mt-1 text-xs text-mist">
            Preços, benefícios e descontos são aplicados no catálogo assim que uma assinatura é confirmada.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
          <Button size="sm" icon="plus" onClick={() => setCreating(true)}>
            Novo plano
          </Button>
        </div>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {data && (
        <NoPlanDeliveryCard initial={data.noPlanDeliveryHours ?? 24} onSaved={() => void reload()} />
      )}

      {loading || !data ? (
        <AdminLoading rows={3} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.plans.map((plan) => (
            <div key={plan.id} className={`card p-5 ${plan.archived ? "opacity-70" : ""}`}>
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="font-display text-lg font-bold">{plan.name}</h2>
                  <p className="text-[0.7rem] text-mist">/{plan.slug}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {plan.highlight && <span className="chip chip-pink">destaque</span>}
                  {plan.archived ? (
                    <span className="chip chip-muted">arquivado</span>
                  ) : plan.active ? (
                    <span className="chip chip-green">ativo</span>
                  ) : (
                    <span className="chip chip-muted">inativo</span>
                  )}
                </div>
              </div>

              <p className="mt-3 font-display text-3xl font-extrabold">{plan.price}</p>
              <p className="text-[0.7rem] text-mist">
                /{plan.period === "monthly" ? "mês" : plan.period} · {plan.discountPercent}% de desconto
              </p>
              <p className="mt-2 text-[0.7rem] text-mist">
                Prazo de entrega: até {plan.deliveryHours} horas
              </p>
              <p className="mt-1 text-[0.7rem] text-mist">{plan.subscribers} assinante(s) ativo(s)</p>
              {plan.sorteCreditsPerMonth > 0 && (
                <p className="mt-2 text-[0.7rem] font-semibold text-vetiver-dark">
                  {plan.sorteCreditsPerMonth} {plan.sorteCreditsPerMonth === 1 ? "giro grátis" : "giros grátis"} na Sorte por mês
                </p>
              )}

              <ul className="mt-3 space-y-1.5">
                {plan.benefits.map((b) => (
                  <li key={b} className="flex items-start gap-2 text-[0.75rem] text-bark/70">
                    <Icon name="check" className="mt-0.5 h-3 w-3 shrink-0 text-vetiver-dark" />
                    {b}
                  </li>
                ))}
              </ul>

              <div className="mt-4 flex gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => setEditing(plan)} icon="edit">
                  Editar
                </Button>
                <Button size="sm" variant="danger" onClick={() => setArchiving(plan)} icon="trash">
                  {plan.subscribers > 0 ? "Arquivar" : "Excluir"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {(creating || editing) && (
        <PlanEditor
          plan={editing ?? undefined}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={() => {
            setCreating(false);
            setEditing(null);
            void reload();
          }}
        />
      )}

      <ConfirmAction
        open={!!archiving}
        title={archiving && archiving.subscribers > 0 ? `Arquivar o plano "${archiving.name}"?` : `Excluir o plano "${archiving?.name}"?`}
        question={
          archiving && archiving.subscribers > 0
            ? `O plano tem ${archiving.subscribers} assinante(s) e será arquivado, deixando de aparecer no site, mas mantendo o histórico.`
            : "A exclusão é definitiva e não pode ser desfeita."
        }
        consequences={
          archiving && archiving.subscribers > 0
            ? ["Assinantes ativos continuam com os benefícios do plano arquivado.", "O plano deixa de aparecer para novas assinaturas."]
            : ["Planos sem assinantes ativos são apagados por completo."]
        }
        confirmWord={archiving && archiving.subscribers === 0 ? archiving.name : undefined}
        confirmLabel={archiving && archiving.subscribers > 0 ? "Arquivar plano" : "Excluir plano"}
        onClose={() => setArchiving(null)}
        onConfirm={async () => {
          if (!archiving) return;
          const ok = await save("archive", () =>
            fetch(`${API_BASE}/api/admin/plans/${archiving.id}`, { method: "DELETE", credentials: "include" }).then(
              async (r) => {
                if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao excluir");
              },
            ),
          );
          if (ok) {
            setArchiving(null);
            await reload();
          }
        }}
      />

      <p className="text-[0.7rem] text-mist">
        {busy ? "Salvando…" : "As alterações de preço e desconto valem para novas assinaturas e para o catálogo dos assinantes atuais, conforme o percentual do plano."}
      </p>
    </div>
  );
}

function NoPlanDeliveryCard({ initial, onSaved }: { initial: number; onSaved: () => void }) {
  const toast = useToast();
  const { save, busy } = useSaver();
  const [hours, setHours] = useState(String(initial));

  return (
    <div className="card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 className="font-display text-base font-bold">Prazo sem plano</h2>
        <p className="mt-1 text-[0.7rem] text-mist">
          Quem não tem assinatura recebe o pedido nesse prazo. Vale para novos pedidos.
        </p>
      </div>
      <div className="flex items-end gap-2">
        <Field label="Horas" htmlFor="no-plan-delivery" hint="1 a 720">
          <Input
            id="no-plan-delivery"
            inputMode="numeric"
            value={hours}
            onChange={(e) => setHours(e.target.value.replace(/\D/g, ""))}
          />
        </Field>
        <Button
          loading={busy === "save"}
          onClick={async () => {
            const ok = await save("save", () =>
              fetch(`${API_BASE}/api/admin/plans/delivery-without-plan`, {
                method: "PUT",
                headers: { "content-type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ hours: Number(hours) }),
              }).then(async (r) => {
                if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao salvar");
              }),
            );
            if (ok) {
              toast("Prazo sem plano salvo.", "success");
              onSaved();
            }
          }}
        >
          Salvar
        </Button>
      </div>
    </div>
  );
}

function PlanEditor({
  plan,
  onClose,
  onSaved,
}: {
  plan?: PlanRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const { save, busy } = useSaver();
  const [form, setForm] = useState({
    name: plan?.name ?? "",
    tagline: plan?.tagline ?? "",
    price: centsToInput(plan?.priceCents ?? 0),
    discountPercent: String(plan?.discountPercent ?? 0),
    deliveryHours: String(plan?.deliveryHours ?? ""),
    sorteCreditsPerMonth: String(plan?.sorteCreditsPerMonth ?? 0),
    period: plan?.period ?? "monthly",
    badge: plan?.badge ?? "",
    benefits: (plan?.benefits ?? []).join("\n"),
    highlight: plan?.highlight ?? false,
    active: plan?.active ?? true,
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={plan ? `Editar ${plan.name}` : "Novo plano"}
      description="Preço mensal, desconto no catálogo, giros grátis na Sorte e benefícios exibidos no site."
      footer={
        <div>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={busy === "save"}
            onClick={async () => {
              const body = {
                ...form,
                discountPercent: Number(form.discountPercent || 0),
                deliveryHours: form.deliveryHours.trim() === "" ? null : Number(form.deliveryHours),
                sorteCreditsPerMonth: Number(form.sorteCreditsPerMonth || 0),
                benefits: form.benefits.split("\n").map((b) => b.trim()).filter(Boolean),
              };
              const ok = await save("save", () =>
                fetch(`${API_BASE}/api/admin/plans${plan ? `/${plan.id}` : ""}`, {
                  method: plan ? "PATCH" : "POST",
                  headers: { "content-type": "application/json" },
                  credentials: "include",
                  body: JSON.stringify(body),
                }).then(async (r) => {
                  if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao salvar");
                }),
              );
              if (ok) {
                toast("Plano salvo.", "success");
                onSaved();
              }
            }}
          >
            Salvar plano
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome" htmlFor="plan-name">
          <Input id="plan-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Mensalidade" htmlFor="plan-price">
          <MoneyInput id="plan-price" value={form.price} onChange={(price) => setForm({ ...form, price })} />
        </Field>
        <Field label="Desconto no catálogo (%)" htmlFor="plan-discount" hint="0 a 90">
          <Input
            id="plan-discount"
            inputMode="numeric"
            value={form.discountPercent}
            onChange={(e) => setForm({ ...form, discountPercent: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field
          label="Prazo de entrega (horas)"
          htmlFor="plan-delivery"
          hint="1 a 720. Sem plano o prazo é 24 horas."
        >
          <Input
            id="plan-delivery"
            inputMode="numeric"
            value={form.deliveryHours}
            onChange={(e) => setForm({ ...form, deliveryHours: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field
          label="Giros grátis na Sorte por mês"
          htmlFor="plan-sorte-credits"
          hint="Creditados uma vez por mês para assinantes ativos. 0 = sem giros grátis."
        >
          <Input
            id="plan-sorte-credits"
            inputMode="numeric"
            value={form.sorteCreditsPerMonth}
            onChange={(e) => setForm({ ...form, sorteCreditsPerMonth: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Selo (opcional)" htmlFor="plan-badge">
          <Input id="plan-badge" value={form.badge} onChange={(e) => setForm({ ...form, badge: e.target.value })} />
        </Field>
        <Field label="Chamada curta" htmlFor="plan-tagline" className="sm:col-span-2">
          <Input id="plan-tagline" value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} />
        </Field>
      </div>

      <div className="mt-3">
        <Field label="Benefícios (um por linha)" htmlFor="plan-benefits">
          <Textarea
            id="plan-benefits"
            rows={6}
            value={form.benefits}
            onChange={(e) => setForm({ ...form, benefits: e.target.value })}
          />
        </Field>
      </div>

      <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
        <Toggle checked={form.active} onChange={(active) => setForm({ ...form, active })} label="Visível no site" />
        <Toggle checked={form.highlight} onChange={(highlight) => setForm({ ...form, highlight })} label="Destacar plano" />
      </div>
    </Modal>
  );
}
