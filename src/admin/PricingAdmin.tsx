import { useEffect, useState } from "react";
import { money, API_BASE } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Alert, Button, Field, Input, Modal, Toggle } from "@/components/ui";
import {
  AdminError,
  AdminLoading,
  AdminSection,
  ConfirmAction,
  MoneyInput,
  StatCard,
  centsToInput,
  useAdminData,
  useSaver,
} from "./shared";

type RuleData = {
  rules: {
    minMargin: number;
    targetMargin: number;
    essentialDiscount: number;
    premiumDiscount: number;
    maxDiscount: number;
    upgradeDiscount: number;
    upgradeUpfrontSplit: number;
    allowStacking: boolean;
    allowBelowMargin: boolean;
    taxesPercent: number;
  };
  rows: {
    id: string;
    categoryName: string;
    productName: string;
    quantity: number;
    originalPriceCents: number;
    originalPrice: string;
    promoPriceCents: number | null;
    promoPrice: string | null;
    costCents: number | null;
    cost: string | null;
    extraFee: string;
    margin: number | null;
    premiumPrice: string;
    premiumMargin: number | null;
    alerts: string[];
  }[];
};

const ALERT_LABEL: Record<string, string> = {
  "custo-nao-informado": "Custo não informado",
  "margem-baixa": "Margem abaixo do mínimo",
  "preco-abaixo-do-custo": "Preço abaixo do custo",
  "abaixo-da-meta": "Abaixo da meta",
};

export default function PricingAdmin() {
  const { data, loading, error, reload } = useAdminData<RuleData>("/admin/pricing");
  const { save, busy } = useSaver();
  const [rules, setRules] = useState<RuleData["rules"] | null>(null);
  const [editing, setEditing] = useState<RuleData["rows"][number] | null>(null);
  const [confirmRules, setConfirmRules] = useState(false);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    if (data) setRules(data.rules);
  }, [data]);

  if (loading || !data || !rules) {
    return (
      <div className="space-y-4">
        <AdminLoading rows={3} />
        {error && <AdminError message={error} onRetry={() => void reload()} />}
      </div>
    );
  }

  const withoutCost = data.rows.filter((r) => r.costCents === null).length;
  const lowMargin = data.rows.filter((r) => r.margin !== null && r.margin < data.rules.minMargin).length;
  const belowCost = data.rows.filter((r) => r.alerts.includes("preco-abaixo-do-custo")).length;
  const avgMargin =
    data.rows.filter((r) => r.margin !== null).reduce((a, r) => a + (r.margin ?? 0), 0) /
      Math.max(1, data.rows.filter((r) => r.margin !== null).length) || 0;

  const filtered = data.rows.filter((r) =>
    `${r.categoryName} ${r.productName} ${r.quantity}`.toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Financeiro</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Preços e margens</h1>
          <p className="mt-1 text-xs text-mist">
            Defina custos, preços e limites. O servidor bloqueia promoções fora dos limites sem autorização
            registrada.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Margem média" value={`${avgMargin.toFixed(1)}%`} hint={`Meta: ${data.rules.targetMargin}%`} icon="chart" tone="green" />
        <StatCard label="Abaixo do mínimo" value={lowMargin} hint={`Mínimo: ${data.rules.minMargin}%`} icon="warning" tone="flame" />
        <StatCard label="Preço abaixo do custo" value={belowCost} hint="Corrigir imediatamente" icon="warning" tone="pink" />
        <StatCard label="Sem custo informado" value={withoutCost} hint="Margem não calculada" icon="info" tone="violet" />
      </div>

      <AdminSection
        title="Regras de precificação"
        description="Aplicadas a todo o catálogo e validades no servidor ao salvar pacotes."
        action={
          <Button
            size="sm"
            loading={busy === "rules"}
            onClick={() => setConfirmRules(true)}
          >
            Salvar regras
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(
            [
              ["minMargin", "Margem mínima (%)"],
              ["targetMargin", "Margem alvo (%)"],
              ["maxDiscount", "Desconto máximo (%)"],
              ["essentialDiscount", "Desconto Essencial (%)"],
              ["premiumDiscount", "Desconto Premium (%)"],
              ["upgradeDiscount", "Desconto upgrade (%)"],
              ["upgradeUpfrontSplit", "Entrada do upgrade (%)"],
              ["taxesPercent", "Impostos incluídos no preço (%)"],
            ] as const
          ).map(([key, label]) => (
            <Field key={key} label={label} htmlFor={`rule-${key}`}>
              <Input
                id={`rule-${key}`}
                inputMode="numeric"
                value={String(rules[key])}
                onChange={(e) =>
                  setRules({ ...rules, [key]: Number(e.target.value.replace(/\D/g, "") || 0) })
                }
              />
            </Field>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-6">
          <Toggle
            checked={rules.allowStacking}
            onChange={(allowStacking) => setRules({ ...rules, allowStacking })}
            label="Permitir acúmulo de desconto do plano com cupom"
          />
          <Toggle
            checked={rules.allowBelowMargin}
            onChange={(allowBelowMargin) => setRules({ ...rules, allowBelowMargin })}
            label="Permitir margem abaixo do mínimo por padrão"
          />
        </div>
      </AdminSection>

      <AdminSection
        title="Tabela de preços"
        description="Margem = (preço de venda − custo total) ÷ preço de venda × 100"
        action={
          <div className="relative w-56">
            <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mist" />
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrar…" className="py-2 pl-9 text-xs" />
          </div>
        }
      >
        {filtered.length === 0 ? (
          <p className="text-xs text-mist">Nenhum pacote encontrado.</p>
        ) : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Categoria</th>
                  <th>Serviço</th>
                  <th>Qtd.</th>
                  <th>Venda</th>
                  <th>Custo</th>
                  <th>Margem</th>
                  <th>Premium</th>
                  <th>Alertas</th>
                  <th className="tbl-actions text-right">Ação</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.id}>
                    <td data-label="Categoria" className="text-mist">{row.categoryName}</td>
                    <td data-label="Serviço" className="font-medium">{row.productName}</td>
                    <td data-label="Qtd.">{row.quantity.toLocaleString("pt-BR")}</td>
                    <td data-label="Venda">{row.promoPrice ?? row.originalPrice}</td>
                    <td data-label="Custo">{row.cost ?? <span className="text-flame">—</span>}</td>
                    <td data-label="Margem">
                      {row.margin === null ? (
                        <span className="text-mist">—</span>
                      ) : (
                        <span className={row.margin < data.rules.minMargin ? "text-pink" : row.margin < data.rules.targetMargin ? "text-flame" : "text-vetiver-dark"}>
                          {row.margin.toFixed(1)}%
                        </span>
                      )}
                    </td>
                    <td data-label="Premium">
                      <p>{row.premiumPrice}</p>
                      <p className={`text-[0.66rem] ${(row.premiumMargin ?? 0) < data.rules.minMargin ? "text-pink" : "text-mist"}`}>
                        {row.premiumMargin === null ? "—" : `${row.premiumMargin.toFixed(1)}%`}
                      </p>
                    </td>
                    <td data-label="Alertas">
                      <div className="flex flex-wrap gap-1">
                        {row.alerts.length === 0 ? (
                          <span className="chip chip-green !px-1.5 !py-0 !text-[0.55rem]">ok</span>
                        ) : (
                          row.alerts.map((a) => (
                            <span key={a} className="chip chip-pink !px-1.5 !py-0 !text-[0.55rem]">
                              {ALERT_LABEL[a] ?? a}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td data-label="Ação" className="text-right">
                      <button className="btn btn-ghost btn-sm" onClick={() => setEditing(row)}>
                        Editar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminSection>

      <Alert tone="info">
        Promoções com desconto acima de {data.rules.maxDiscount}% ou margem abaixo de {data.rules.minMargin}% são
        recusadas pelo servidor, salvo autorização explícita registrada no log.
      </Alert>

      {editing && (
        <PriceEditor
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
          }}
        />
      )}

      <ConfirmAction
        open={confirmRules}
        title="Salvar regras de precificação?"
        question="As regras passam a valer para todo o catálogo."
        consequences={[
          "Margens mínimas e descontos são aplicados pelo servidor.",
          "A alteração é registrada no log de auditoria.",
        ]}
        confirmLabel="Salvar regras"
        onClose={() => setConfirmRules(false)}
        onConfirm={async () => {
          const ok = await save("rules", () =>
            fetch("/api/admin/pricing/rules", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              credentials: "include",
              body: JSON.stringify(rules),
            }).then(async (r) => {
              if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao salvar");
            }),
          );
          if (ok) await reload();
          setConfirmRules(false);
        }}
      />
    </div>
  );
}

function PriceEditor({
  row,
  onClose,
  onSaved,
}: {
  row: RuleData["rows"][number];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { save, busy } = useSaver();
  const [confirmSave, setConfirmSave] = useState(false);
  const [form, setForm] = useState({
    quantity: String(row.quantity),
    originalPrice: centsToInput(row.originalPriceCents),
    promoPrice: centsToInput(row.promoPriceCents),
    cost: centsToInput(row.costCents),
    extraFee: centsToInput(0),
    override: false,
    reason: "",
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={`${row.quantity} ${row.productName.toLowerCase()}`}
      description={`${row.categoryName} · margem atual ${row.margin === null ? "não calculada" : row.margin.toFixed(1) + "%"}`}
      footer={
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="ghost" block onClick={onClose}>
            Cancelar
          </Button>
          <Button
            block
            loading={busy === "save"}
            onClick={() => setConfirmSave(true)}
          >
            Salvar preços
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Quantidade" htmlFor="price-qty">
          <Input
            id="price-qty"
            inputMode="numeric"
            value={form.quantity}
            onChange={(e) => setForm({ ...form, quantity: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Taxas adicionais" htmlFor="price-extra">
          <MoneyInput id="price-extra" value={form.extraFee} onChange={(extraFee) => setForm({ ...form, extraFee })} />
        </Field>
        <Field label="Preço normal" htmlFor="price-original">
          <MoneyInput
            id="price-original"
            value={form.originalPrice}
            onChange={(originalPrice) => setForm({ ...form, originalPrice })}
          />
        </Field>
        <Field label="Preço promocional" htmlFor="price-promo">
          <MoneyInput
            id="price-promo"
            value={form.promoPrice}
            allowEmpty
            onChange={(promoPrice) => setForm({ ...form, promoPrice })}
          />
        </Field>
        <Field label="Custo do fornecedor" htmlFor="price-cost">
          <MoneyInput id="price-cost" value={form.cost} allowEmpty onChange={(cost) => setForm({ ...form, cost })} />
        </Field>
      </div>

      <div className="mt-4 rounded-2xl border border-vetiver/10 bg-vetiver/5 p-3.5 text-xs text-mist">
        <p className="flex items-center justify-between">
          <span>Preço de venda</span>
          <span className="font-semibold text-bark">
            {money(
              Math.round(
                Number((form.promoPrice || form.originalPrice || "0").replace(/\./g, "").replace(",", ".")) * 100,
              ) || 0,
            )}
          </span>
        </p>
        <p className="mt-1 flex items-center justify-between">
          <span>Custo informado</span>
          <span className="font-semibold text-bark">{form.cost ? `R$ ${form.cost}` : "—"}</span>
        </p>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-4">
        <Toggle
          checked={form.override}
          onChange={(override) => setForm({ ...form, override })}
          label="Autorizar exceção de margem/desconto"
        />
        {form.override && (
          <Input
            placeholder="Motivo registrado no log"
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
            className="flex-1"
          />
        )}
      </div>

      <ConfirmAction
        open={confirmSave}
        title="Salvar preços deste pacote?"
        question="Preço normal, promocional, custo e quantidade serão atualizados."
        consequences={[
          "O servidor recalcula a margem e valida os limites.",
          "A alteração é registrada no log de auditoria.",
        ]}
        confirmLabel="Salvar preços"
        onClose={() => setConfirmSave(false)}
        onConfirm={async () => {
          const ok = await save("save", () =>
            fetch(`${API_BASE}/api/admin/packages/${row.id}`, {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              credentials: "include",
              body: JSON.stringify(form),
            }).then(async (r) => {
              if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao salvar");
            }),
          );
          if (ok) onSaved();
          setConfirmSave(false);
        }}
      />
    </Modal>
  );
}
