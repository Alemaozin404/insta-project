import { useState } from "react";
import { dateBR, money, API_BASE } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Alert, Button, Field, Input, Modal, Select, Textarea, Toggle } from "@/components/ui";
import {
  AdminError,
  AdminLoading,
  AdminSection,
  ConfirmAction,
  MoneyInput,
  useAdminData,
  useSaver,
} from "./shared";

type Coupon = {
  id: string;
  code: string;
  type: "percent" | "fixed";
  value: number;
  valueLabel: string;
  starts_at: string | null;
  ends_at: string | null;
  max_uses: number | null;
  max_uses_per_user: number;
  min_purchase_cents: number;
  category_id: string | null;
  required_plan_id: string | null;
  eligible: string;
  requires_approval: number;
  status: string;
  description: string | null;
  uses: number;
  created_at: string;
};

export default function CouponsAdmin() {
  const { data, loading, error, reload } = useAdminData<{ coupons: Coupon[] }>("/admin/coupons");
  const catalog = useAdminData<{ categories: { id: string; name: string }[] }>("/admin/catalog");
  const plans = useAdminData<{ plans: { id: string; name: string }[] }>("/admin/plans");
  const [editing, setEditing] = useState<Coupon | null>(null);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<Coupon | null>(null);
  const { save } = useSaver();

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Promoções</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Cupons</h1>
          <p className="mt-1 text-xs text-mist">
            Cupons são validados no servidor com limite de uso, elegibilidade e valor mínimo.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
          <Button size="sm" icon="plus" onClick={() => setCreating(true)}>
            Novo cupom
          </Button>
        </div>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={4} />
      ) : data.coupons.length === 0 ? (
        <AdminSection title="Nenhum cupom criado" description="Crie cupons de 5% a 100% com regras de uso.">
          <Button onClick={() => setCreating(true)} icon="plus">
            Criar cupom
          </Button>
        </AdminSection>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Código</th>
                <th>Desconto</th>
                <th>Usos</th>
                <th>Validade</th>
                <th>Regras</th>
                <th>Status</th>
                <th className="text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {data.coupons.map((coupon) => (
                <tr key={coupon.id}>
                  <td>
                    <p className="font-display font-semibold tracking-wider">{coupon.code}</p>
                    {coupon.description && <p className="text-[0.68rem] text-mist">{coupon.description}</p>}
                  </td>
                  <td className="font-medium">{coupon.valueLabel}</td>
                  <td>
                    {coupon.uses}
                    {coupon.max_uses !== null ? ` / ${coupon.max_uses}` : ""}
                    <p className="text-[0.66rem] text-mist">{coupon.max_uses_per_user}/usuário</p>
                  </td>
                  <td className="text-[0.72rem] text-mist">
                    {coupon.starts_at ? `de ${dateBR(coupon.starts_at)}` : "sem início"}
                    <br />
                    {coupon.ends_at ? `até ${dateBR(coupon.ends_at)}` : "sem fim"}
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      {coupon.min_purchase_cents > 0 && (
                        <span className="chip !px-1.5 !py-0 !text-[0.55rem]">
                          mín. {money(coupon.min_purchase_cents)}
                        </span>
                      )}
                      <span className="chip !px-1.5 !py-0 !text-[0.55rem]">
                        {coupon.eligible === "all"
                          ? "todos"
                          : coupon.eligible === "subscribers"
                            ? "assinantes"
                            : "não assinantes"}
                      </span>
                      {coupon.category_id && <span className="chip !px-1.5 !py-0 !text-[0.55rem]">categoria</span>}
                      {coupon.required_plan_id && <span className="chip !px-1.5 !py-0 !text-[0.55rem]">plano</span>}
                      {coupon.requires_approval ? (
                        <span className="chip chip-flame !px-1.5 !py-0 !text-[0.55rem]">aprovação</span>
                      ) : null}
                    </div>
                  </td>
                  <td>
                    {coupon.status === "active" ? (
                      <span className="chip chip-green">ativo</span>
                    ) : (
                      <span className="chip chip-muted">inativo</span>
                    )}
                  </td>
                  <td>
                    <div className="flex justify-end gap-1.5">
                      <button className="btn btn-ghost btn-sm" onClick={() => setEditing(coupon)}>
                        Editar
                      </button>
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() => setRemoving(coupon)}
                        aria-label="Excluir cupom"
                      >
                        <Icon name="trash" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Alert tone="warning">
        Cupons de 100% exigem autorização administrativa e ficam sinalizados para aprovação nos pedidos. O servidor
        recusa cupons expirados, esgotados, fora da elegibilidade ou já usados pelo mesmo usuário.
      </Alert>

      {(creating || editing) && (
        <CouponEditor
          coupon={editing ?? undefined}
          categories={catalog.data?.categories ?? []}
          plans={plans.data?.plans ?? []}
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
        open={!!removing}
        title={`Excluir o cupom "${removing?.code}"?`}
        question="Os pedidos antigos mantêm o desconto registrado, mas o cupom deixa de funcionar imediatamente."
        consequences={[
          "A exclusão é definitiva e não pode ser desfeita.",
          "Pedidos já feitos preservam o desconto aplicado.",
        ]}
        confirmWord={removing?.code}
        confirmLabel="Excluir cupom"
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const ok = await save("delete", () =>
            fetch(`${API_BASE}/api/admin/coupons/${removing.id}`, { method: "DELETE", credentials: "include" }).then(
              async (r) => {
                if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao excluir");
              },
            ),
          );
          if (ok) {
            setRemoving(null);
            await reload();
          }
        }}
      />
    </div>
  );
}

function CouponEditor({
  coupon,
  categories,
  plans,
  onClose,
  onSaved,
}: {
  coupon?: Coupon;
  categories: { id: string; name: string }[];
  plans: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { save, busy } = useSaver();
  const [form, setForm] = useState({
    code: coupon?.code ?? "",
    type: coupon?.type ?? "percent",
    value: coupon ? (coupon.type === "fixed" ? (coupon.value / 100).toFixed(2).replace(".", ",") : String(coupon.value)) : "",
    startsAt: coupon?.starts_at?.slice(0, 10) ?? "",
    endsAt: coupon?.ends_at?.slice(0, 10) ?? "",
    maxUses: coupon?.max_uses === null || coupon?.max_uses === undefined ? "" : String(coupon.max_uses),
    maxUsesPerUser: String(coupon?.max_uses_per_user ?? 1),
    minPurchase: coupon?.min_purchase_cents ? (coupon.min_purchase_cents / 100).toFixed(2).replace(".", ",") : "",
    categoryId: coupon?.category_id ?? "",
    requiredPlanId: coupon?.required_plan_id ?? "",
    eligible: coupon?.eligible ?? "all",
    requiresApproval: !!coupon?.requires_approval,
    status: coupon?.status ?? "active",
    description: coupon?.description ?? "",
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={coupon ? `Editar cupom ${coupon.code}` : "Novo cupom"}
      description="Defina o desconto e as regras de uso."
      footer={
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="ghost" block onClick={onClose}>
            Cancelar
          </Button>
          <Button
            block
            loading={busy === "save"}
            onClick={async () => {
              const ok = await save("save", () =>
                fetch(`${API_BASE}/api/admin/coupons${coupon ? `/${coupon.id}` : ""}`, {
                  method: coupon ? "PATCH" : "POST",
                  headers: { "content-type": "application/json" },
                  credentials: "include",
                  body: JSON.stringify(form),
                }).then(async (r) => {
                  if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao salvar");
                }),
              );
              if (ok) onSaved();
            }}
          >
            Salvar cupom
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Código" htmlFor="c-code" hint="Somente letras e números">
          <Input
            id="c-code"
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
            className="uppercase tracking-widest"
          />
        </Field>
        <Field label="Tipo de desconto" htmlFor="c-type">
          <Select
            id="c-type"
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value as "percent" | "fixed" })}
          >
            <option value="percent">Percentual (%)</option>
            <option value="fixed">Valor fixo (R$)</option>
          </Select>
        </Field>
        <Field label={form.type === "percent" ? "Percentual (1-100)" : "Valor do desconto"} htmlFor="c-value">
          {form.type === "percent" ? (
            <Input
              id="c-value"
              inputMode="numeric"
              value={form.value}
              onChange={(e) => setForm({ ...form, value: e.target.value.replace(/\D/g, "") })}
            />
          ) : (
            <MoneyInput id="c-value" value={form.value} onChange={(value) => setForm({ ...form, value })} />
          )}
        </Field>
        <Field label="Valor mínimo do pedido" htmlFor="c-min">
          <MoneyInput id="c-min" value={form.minPurchase} allowEmpty onChange={(minPurchase) => setForm({ ...form, minPurchase })} />
        </Field>
        <Field label="Início" htmlFor="c-start">
          <Input id="c-start" type="date" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
        </Field>
        <Field label="Encerramento" htmlFor="c-end">
          <Input id="c-end" type="date" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
        </Field>
        <Field label="Máximo de usos" htmlFor="c-max" hint="Vazio = ilimitado">
          <Input
            id="c-max"
            inputMode="numeric"
            value={form.maxUses}
            onChange={(e) => setForm({ ...form, maxUses: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Usos por usuário" htmlFor="c-max-user">
          <Input
            id="c-max-user"
            inputMode="numeric"
            value={form.maxUsesPerUser}
            onChange={(e) => setForm({ ...form, maxUsesPerUser: e.target.value.replace(/\D/g, "") || "1" })}
          />
        </Field>
        <Field label="Categoria permitida" htmlFor="c-cat">
          <Select id="c-cat" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            <option value="">Todas as categorias</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Plano exigido" htmlFor="c-plan">
          <Select
            id="c-plan"
            value={form.requiredPlanId}
            onChange={(e) => setForm({ ...form, requiredPlanId: e.target.value })}
          >
            <option value="">Qualquer plano</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Elegibilidade" htmlFor="c-eligible">
          <Select id="c-eligible" value={form.eligible} onChange={(e) => setForm({ ...form, eligible: e.target.value })}>
            <option value="all">Todos os usuários</option>
            <option value="subscribers">Somente assinantes</option>
            <option value="non_subscribers">Somente não assinantes</option>
          </Select>
        </Field>
        <Field label="Status" htmlFor="c-status">
          <Select id="c-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="active">Ativo</option>
            <option value="inactive">Inativo</option>
          </Select>
        </Field>
      </div>

      <div className="mt-3">
        <Field label="Descrição interna" htmlFor="c-desc">
          <Textarea id="c-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
      </div>

      <div className="mt-4">
        <Toggle
          checked={form.requiresApproval}
          onChange={(requiresApproval) => setForm({ ...form, requiresApproval })}
          label="Requer aprovação administrativa"
        />
        {form.type === "percent" && form.value === "100" && (
          <p className="mt-2 text-[0.7rem] text-flame">
            Cupom de 100% — a aprovação é obrigatória e o pedido ficará sinalizado no painel.
          </p>
        )}
      </div>
    </Modal>
  );
}
