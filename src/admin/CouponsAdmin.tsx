import { useState } from "react";
import { api, dateBR, money, API_BASE } from "@/lib/api";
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
  first_purchase_only: number;
  status: string;
  description: string | null;
  campaign_name: string | null;
  benefit_type: string | null;
  special_benefit: string | null;
  distribution: string | null;
  collaboratorId?: string | null;
  collaboratorName?: string | null;
  released_at: string | null;
  suspended_at: string | null;
  canceled_at: string | null;
  uses: number;
  issued?: number;
  redeemed?: number;
  available?: number;
  state?: string;
  counts?: { uses: number; issued: number; redeemed: number; available: number };
  channel?: string;
  created_at: string;
};

type Center = {
  coupons: Coupon[];
  totals: {
    coupons: number;
    issued: number;
    redeemed: number;
    available: number;
    draft: number;
    awaiting: number;
    suspended: number;
    canceled: number;
    expired: number;
  };
};

const STATE_LABEL: Record<string, string> = {
  draft: "rascunho",
  awaiting: "aguardando liberação",
  available: "disponível",
  released: "liberado",
  redeemed: "resgatado",
  expired: "expirado",
  suspended: "suspenso",
  canceled: "cancelado",
  active: "disponível",
  inactive: "inativo",
};

export default function CouponsAdmin({ channel = "instagram" }: { channel?: "instagram" | "tiktok" }) {
  const { data, loading, error, reload } = useAdminData<Center>("/admin/coupons/center");
  const catalog = useAdminData<{ categories: { id: string; name: string; channel?: string }[] }>("/admin/catalog");
  const plans = useAdminData<{ plans: { id: string; name: string }[] }>("/admin/plans");
  const isTiktok = channel === "tiktok";
  const coupons = (data?.coupons ?? []).filter((c) => (c.channel ?? "instagram") === channel);
  const totals = data
    ? {
        coupons: coupons.length,
        issued: coupons.reduce((a, c) => a + (c.counts?.issued ?? 0), 0),
        redeemed: coupons.reduce((a, c) => a + (c.counts?.redeemed ?? 0), 0),
        available: coupons.reduce((a, c) => a + (c.counts?.available ?? 0), 0),
        draft: coupons.filter((c) => (c.state ?? c.status) === "draft").length,
        expired: coupons.filter((c) => (c.state ?? c.status) === "expired").length,
      }
    : { coupons: 0, issued: 0, redeemed: 0, available: 0, draft: 0, expired: 0 };
  const [editing, setEditing] = useState<Coupon | null>(null);
  const [creating, setCreating] = useState(false);
  const [releasing, setReleasing] = useState<Coupon | null>(null);
  const [suspending, setSuspending] = useState<Coupon | null>(null);
  const [canceling, setCanceling] = useState<Coupon | null>(null);
  const [removing, setRemoving] = useState<Coupon | null>(null);
  const { save } = useSaver();

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">{isTiktok ? "Promoções TikTok" : "Promoções"}</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">
            {isTiktok ? "Cupons TikTok" : "Cupons"}
          </h1>
          <p className="mt-1 text-xs text-mist">
            {isTiktok
              ? "Cupons válidos apenas para pedidos da aba TikTok, com as mesmas regras e limites."
              : "Cupons são validados no servidor com limite de uso, elegibilidade e valor mínimo."}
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
      ) : coupons.length === 0 ? (
        <AdminSection title="Nenhum cupom criado" description="Crie cupons de 5% a 100% com regras de uso.">
          <Button onClick={() => setCreating(true)} icon="plus">
            Criar cupom
          </Button>
        </AdminSection>
      ) : (
        <>
          <div className="mb-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["cupons", totals.coupons],
              ["emitidos", totals.issued],
              ["liberados", totals.available],
              ["resgatados", totals.redeemed],
              ["rascunhos", totals.draft],
              ["expirados", totals.expired],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl border border-vetiver/10 bg-vetiver/[0.02] px-3 py-2">
                <p className="text-[0.58rem] uppercase tracking-wider text-bark/40">{label}</p>
                <p className="mt-0.5 font-display text-lg font-bold">{value}</p>
              </div>
            ))}
          </div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Benefício</th>
                  <th>Distribuição</th>
                  <th>Quantidade</th>
                  <th>Validade</th>
                  <th>Estado</th>
                  <th className="tbl-actions text-right">Ações</th>
                </tr>
              </thead>
              <tbody>
                {coupons.map((coupon) => {
                  const state = coupon.state ?? coupon.status;
                  return (
                    <tr key={coupon.id}>
                      <td data-label="Código">
                        <p className="font-display font-semibold tracking-wider">{coupon.code}</p>
                        {coupon.campaign_name && <p className="text-[0.68rem] font-medium text-bark/75">{coupon.campaign_name}</p>}
                        {coupon.description && <p className="text-[0.66rem] text-mist">{coupon.description}</p>}
                        {coupon.collaboratorName && (
                          <p className="text-[0.62rem] text-violet">colaborador: {coupon.collaboratorName}</p>
                        )}
                      </td>
                      <td data-label="Benefício" className="font-medium">
                        {coupon.valueLabel}
                        {coupon.benefit_type === "special" && coupon.special_benefit && (
                          <p className="text-[0.64rem] text-flame">{coupon.special_benefit}</p>
                        )}
                      </td>
                      <td data-label="Distribuição">
                        {coupon.distribution ? (
                          <span className="chip !px-1.5 !py-0 !text-[0.55rem]">
                            {coupon.distribution === "individual"
                              ? "individual"
                              : coupon.distribution === "group"
                                ? "grupo"
                                : "geral"}
                          </span>
                        ) : (
                          <span className="text-[0.7rem] text-mist">compartilhado</span>
                        )}
                        {coupon.first_purchase_only ? (
                          <p className="mt-1 text-[0.6rem] text-violet">só 1ª compra</p>
                        ) : null}
                      </td>
                      <td data-label="Quantidade">
                        {coupon.available ?? 0} disponíveis
                        {coupon.max_uses !== null ? ` / ${coupon.max_uses}` : ""}
                        <p className="text-[0.64rem] text-mist">
                          {coupon.redeemed ?? 0} resgatados · {coupon.max_uses_per_user}/usuário
                        </p>
                      </td>
                      <td data-label="Validade" className="text-[0.72rem] text-mist">
                        {coupon.starts_at ? `de ${dateBR(coupon.starts_at)}` : "sem início"}
                        <br />
                        {coupon.ends_at ? `até ${dateBR(coupon.ends_at)}` : "sem fim"}
                      </td>
                      <td data-label="Estado">
                        <span
                          className={`chip ${
                            state === "available" || state === "released" || state === "active"
                              ? "chip-green"
                              : state === "suspended" || state === "canceled"
                                ? "chip-flame"
                                : "chip-muted"
                          }`}
                        >
                          {STATE_LABEL[state] ?? state}
                        </span>
                        {coupon.requires_approval ? (
                          <p className="mt-1 text-[0.6rem] text-flame">requer aprovação</p>
                        ) : null}
                      </td>
                      <td data-label="Ações">
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex justify-end gap-1.5">
                            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(coupon)}>
                              Editar
                            </button>
                            <button className="btn btn-primary btn-sm" onClick={() => setReleasing(coupon)}>
                              Liberar
                            </button>
                          </div>
                          <div className="flex justify-end gap-1.5">
                            {state !== "canceled" && state !== "expired" && (
                              <button className="btn btn-ghost btn-sm" onClick={() => setSuspending(coupon)}>
                                Suspender
                              </button>
                            )}
                            {state !== "canceled" && (
                              <button className="btn btn-danger btn-sm" onClick={() => setCanceling(coupon)}>
                                Cancelar
                              </button>
                            )}
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={() => setRemoving(coupon)}
                              aria-label="Excluir cupom"
                            >
                              <Icon name="trash" className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Alert tone="warning">
        Criar, liberar, distribuir, suspender e cancelar são ações exclusivas da administração, registradas em
        auditoria. O usuário só consulta os cupons recebidos. Cupons de 100% e benefícios especiais seguem sinalizados
        para aprovação, e o servidor recusa cupons cancelados, suspensos, expirados, esgotados ou fora da liberação.
      </Alert>

      {(creating || editing) && (
        <CouponEditor
          coupon={editing ?? undefined}
          channel={channel}
          categories={(catalog.data?.categories ?? []).filter((c) => (c.channel ?? "instagram") === channel)}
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

      {releasing && (
        <CouponReleaseModal
          coupon={releasing}
          plans={plans.data?.plans ?? []}
          onClose={() => setReleasing(null)}
          onDone={() => {
            setReleasing(null);
            void reload();
          }}
        />
      )}

      <ConfirmAction
        open={!!suspending}
        title={`Suspender o cupom "${suspending?.code}"?`}
        question="Cupons suspensos deixam de funcionar para todos até nova liberação administrativa."
        consequences={[
          "Resgates já feitos permanecem no histórico.",
          "A suspensão é imediata e auditada.",
        ]}
        confirmWord={suspending?.code}
        confirmLabel="Suspender cupom"
        onClose={() => setSuspending(null)}
        onConfirm={async () => {
          if (!suspending) return;
          const ok = await save("suspend", () =>
            api(`/admin/coupons/${suspending.id}/suspend`, { method: "POST", body: {} }),
            "Cupom suspenso.",
          );
          if (ok) {
            setSuspending(null);
            await reload();
          }
        }}
      />

      <ConfirmAction
        open={!!canceling}
        title={`Cancelar o cupom "${canceling?.code}"?`}
        question="O cupom e todas as liberações disponíveis deixam de valer imediatamente. Esta ação é auditada."
        consequences={[
          "Quem ainda não usou perde o benefício.",
          "O histórico de resgates já feitos é preservado.",
        ]}
        confirmWord={canceling?.code}
        confirmLabel="Cancelar cupom"
        onClose={() => setCanceling(null)}
        onConfirm={async () => {
          if (!canceling) return;
          const ok = await save("cancel", () =>
            api(`/admin/coupons/${canceling.id}/cancel`, { method: "POST", body: {} }),
            "Cupom cancelado.",
          );
          if (ok) {
            setCanceling(null);
            await reload();
          }
        }}
      />

      <ConfirmAction
        open={!!removing}
        title={
          removing?.collaboratorId
            ? `Desativar o cupom "${removing.code}" do colaborador ${removing.collaboratorName}?`
            : `Excluir o cupom "${removing?.code}"?`
        }
        question={
          removing?.collaboratorId
            ? "Este cupom pertence a um colaborador. O cupom e o vínculo de comissão são desativados, mas o colaborador e o histórico de comissões são preservados."
            : "Os pedidos antigos mantêm o desconto registrado, mas o cupom deixa de funcionar imediatamente."
        }
        consequences={
          removing?.collaboratorId
            ? [
                "O cupom deixa de funcionar e não gera novas comissões.",
                "O colaborador, os resgates e todas as comissões já registradas continuam no histórico.",
                "O vínculo pode ser reativado depois na aba Colaboradores.",
              ]
            : [
                "A exclusão é definitiva e não pode ser desfeita.",
                "Pedidos já feitos preservam o desconto aplicado.",
              ]
        }
        confirmWord={removing?.code}
        confirmLabel={removing?.collaboratorId ? "Desativar cupom" : "Excluir cupom"}
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const ok = await save(
            "delete",
            () =>
              fetch(`${API_BASE}/api/admin/coupons/${removing.id}`, { method: "DELETE", credentials: "include" }).then(
                async (r) => {
                  if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao excluir");
                },
              ),
            removing.collaboratorId
              ? "Cupom desativado. Colaborador e comissões preservados."
              : "Cupom excluído.",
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
  channel = "instagram",
  categories,
  plans,
  onClose,
  onSaved,
}: {
  coupon?: Coupon;
  channel?: "instagram" | "tiktok";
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
    firstPurchaseOnly: !!coupon?.first_purchase_only,
    status: coupon?.status ?? "draft",
    description: coupon?.description ?? "",
    campaignName: coupon?.campaign_name ?? "",
    benefitType: coupon?.benefit_type ?? coupon?.type ?? "percent",
    specialBenefit: coupon?.special_benefit ?? "",
    channel: coupon?.channel ?? channel,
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
        <Field label="Tipo de benefício" htmlFor="c-benefit">
          <Select
            id="c-benefit"
            value={form.benefitType}
            onChange={(e) => setForm({ ...form, benefitType: e.target.value })}
          >
            <option value="percent">Desconto percentual</option>
            <option value="fixed">Desconto em valor</option>
            <option value="special">Benefício especial</option>
          </Select>
        </Field>
        {form.benefitType === "special" && (
          <Field label="Benefício especial" htmlFor="c-special" hint="Ex.: brinde, prioridade, serviço extra">
            <Input
              id="c-special"
              value={form.specialBenefit}
              onChange={(e) => setForm({ ...form, specialBenefit: e.target.value })}
              maxLength={120}
            />
          </Field>
        )}
        <Field label="Nome da campanha" htmlFor="c-campaign" hint="Opcional, para identificação interna">
          <Input
            id="c-campaign"
            value={form.campaignName}
            onChange={(e) => setForm({ ...form, campaignName: e.target.value })}
            maxLength={80}
          />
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
        <Field label="Estado" htmlFor="c-status">
          <Select id="c-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="draft">Rascunho</option>
            <option value="awaiting">Aguardando liberação</option>
            <option value="released">Liberado (após distribuir)</option>
            <option value="active">Disponível (compartilhado)</option>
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
        <Toggle
          checked={form.firstPurchaseOnly}
          onChange={(firstPurchaseOnly) => setForm({ ...form, firstPurchaseOnly })}
          label="Exclusivo para a primeira compra"
        />
        {form.firstPurchaseOnly && (
          <p className="mt-2 text-[0.7rem] text-mist">
            Vale apenas para quem ainda não fez nenhum pedido. Pedidos cancelados ou reembolsados não contam.
          </p>
        )}
        {form.type === "percent" && form.value === "100" && (
          <p className="mt-2 text-[0.7rem] text-flame">
            Cupom de 100% — a aprovação é obrigatória e o pedido ficará sinalizado no painel.
          </p>
        )}
        {form.benefitType === "special" && (
          <p className="mt-2 text-[0.7rem] text-flame">
            Benefício especial exige aprovação administrativa no pedido.
          </p>
        )}
      </div>
    </Modal>
  );
}

const LEVELS = Array.from({ length: 100 }, (_, i) => i + 1);
const LEVEL_PRESETS = [1, 5, 10, 25, 50];

function CouponReleaseModal({
  coupon,
  plans,
  onClose,
  onDone,
}: {
  coupon: Coupon;
  plans: { id: string; name: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { save, busy } = useSaver();
  const [minLevel, setMinLevel] = useState(1);
  const [requiresProfile, setRequiresProfile] = useState(false);
  const [planId, setPlanId] = useState("");

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`Liberar cupom ${coupon.code}`}
      description="Escolha o nível a partir do qual todos os usuários desbloqueiam o cupom. Toda liberação é registrada em auditoria."
      footer={
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="ghost" block onClick={onClose}>
            Cancelar
          </Button>
          <Button
            block
            loading={busy === "release"}
            onClick={async () => {
              const body = {
                mode: "general",
                eligibility: { minXp: 0, minLevel, requiresProfile, planId: planId || null },
              };
              const ok = await save(
                "release",
                () => api(`/admin/coupons/${coupon.id}/release`, { method: "POST", body }),
                `Cupom liberado para todos a partir do nível ${minLevel}.`,
              );
              if (ok) onDone();
            }}
          >
            Liberar para nível {minLevel}+
          </Button>
        </div>
      }
    >
      <div className="rounded-2xl border border-violet/25 bg-violet/[0.06] p-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-[0.62rem] uppercase tracking-wider text-bark/45">Nível mínimo</p>
            <p className="mt-1 font-display text-3xl font-bold leading-none">{minLevel}</p>
          </div>
          <p className="max-w-[16rem] text-right text-[0.68rem] leading-relaxed text-mist">
            Todo usuário que atingir este nível ou mais desbloqueia o cupom automaticamente na lista dele.
          </p>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {LEVEL_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setMinLevel(preset)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                minLevel === preset
                  ? "border-violet/60 bg-violet/20 text-bark"
                  : "border-vetiver/10 bg-vetiver/[0.02] text-bark/70 hover:border-vetiver/25"
              }`}
            >
              Nível {preset}
            </button>
          ))}
        </div>

        <div className="mt-3">
          <Field label="Nível" htmlFor="c-release-level" hint="1 = todos os usuários">
            <Select
              id="c-release-level"
              value={String(minLevel)}
              onChange={(event) => setMinLevel(Math.max(1, Math.min(100, Number(event.target.value) || 1)))}
            >
              {LEVELS.map((level) => (
                <option key={level} value={level}>
                  Nível {level}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Plano exigido" htmlFor="c-release-plan" hint="Opcional">
          <Select id="c-release-plan" value={planId} onChange={(event) => setPlanId(event.target.value)}>
            <option value="">Qualquer plano</option>
            {plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.name}
              </option>
            ))}
          </Select>
        </Field>
        <label className="flex items-center gap-2 self-end text-xs text-bark/80">
          <input
            type="checkbox"
            checked={requiresProfile}
            onChange={(event) => setRequiresProfile(event.target.checked)}
          />
          Exigir nome e Instagram preenchidos
        </label>
      </div>

      <p className="mt-3 rounded-xl border border-vetiver/8 bg-vetiver/[0.02] px-3 py-2 text-[0.66rem] leading-relaxed text-mist">
        O cupom é liberado para todos que já atingiram o nível {minLevel} ou mais. Usuários que chegarem ao nível
        depois também recebem, na próxima liberação. Quem já tem o cupom não recebe de novo.
      </p>
    </Modal>
  );
}
