import { useState } from "react";
import { api, dateTimeBR } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Alert, Button, Field, Input, Modal, Select, Textarea, Toggle } from "@/components/ui";
import { AdminError, AdminLoading, AdminSection, ConfirmAction, useAdminData, useSaver } from "./shared";

type Offer = {
  id: string;
  channel: string;
  name: string;
  description: string | null;
  percent: number;
  starts_at: string | null;
  ends_at: string | null;
  weekdays: number[];
  active: boolean;
  created_at: string;
};

const WEEKDAYS = [
  [0, "Domingo"],
  [1, "Segunda"],
  [2, "Terça"],
  [3, "Quarta"],
  [4, "Quinta"],
  [5, "Sexta"],
  [6, "Sábado"],
] as const;

const weekdayNames = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

function toInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(d)
    .replace(" ", "T");
}

function fromInput(value: string) {
  if (!value) return null;
  return `${value}:00-03:00`;
}

function scheduleLabel(offer: Offer) {
  const days = offer.weekdays.length ? offer.weekdays.map((d) => weekdayNames[d]).join(", ") : "todos os dias";
  const range =
    offer.starts_at || offer.ends_at
      ? `${offer.starts_at ? `de ${dateTimeBR(offer.starts_at)} ` : ""}${offer.ends_at ? `até ${dateTimeBR(offer.ends_at)}` : "sem fim"}`
      : "sem data de início ou fim";
  return `${days} · ${range}`;
}

export default function OffersAdmin() {
  const { data, loading, error, reload } = useAdminData<{ offers: Offer[] }>("/admin/offers");
  const [form, setForm] = useState<{ open: boolean; item?: Offer }>({ open: false });
  const [removing, setRemoving] = useState<Offer | null>(null);
  const { save } = useSaver();

  const offers = data?.offers ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Descontos automáticos</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Ofertas automáticas</h1>
          <p className="mt-1 max-w-2xl text-xs text-mist">
            Desconto aplicado sozinho no catálogo e no checkout, sem cupom. Configure percentual, dias da semana e
            período. A oferta de fim de semana do TikTok (sábado e domingo, 15%) fica aqui e pode ser alterada sem
            publicar o site de novo.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
          <Button size="sm" icon="plus" onClick={() => setForm({ open: true })}>
            Nova oferta automática
          </Button>
        </div>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}
      {loading || !data ? (
        <AdminLoading rows={3} />
      ) : offers.length === 0 ? (
        <AdminSection title="Nenhuma oferta automática" description="Crie uma oferta para aplicar desconto sem cupom.">
          <Button icon="plus" onClick={() => setForm({ open: true })}>
            Criar oferta
          </Button>
        </AdminSection>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {offers.map((offer) => (
            <div key={offer.id} className="card p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold">{offer.name}</h2>
                  <p className="mt-0.5 text-[0.72rem] text-mist">{offer.description}</p>
                </div>
                <span className={offer.active ? "chip chip-green" : "chip chip-muted"}>
                  {offer.active ? "ativa" : "inativa"}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <span className="chip chip-flame">{offer.percent}% OFF</span>
                <span className="chip">{offer.channel === "tiktok" ? "TikTok" : "Instagram"}</span>
              </div>
              <p className="mt-3 text-[0.7rem] text-mist">{scheduleLabel(offer)}</p>
              <div className="mt-4 flex gap-1.5">
                <button className="btn btn-ghost btn-sm" onClick={() => setForm({ open: true, item: offer })}>
                  Editar
                </button>
                <button className="btn btn-danger btn-sm" onClick={() => setRemoving(offer)}>
                  Excluir
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Alert tone="info">
        A oferta vale no horário de Brasília. Sem dias marcados, ela vale todos os dias dentro do período. O desconto
        aparece no catálogo com contador e fica gravado no pedido.
      </Alert>

      {form.open && (
        <OfferEditor
          item={form.item}
          onClose={() => setForm({ open: false })}
          onSaved={() => {
            setForm({ open: false });
            void reload();
          }}
        />
      )}

      <ConfirmAction
        open={!!removing}
        title={`Excluir a oferta "${removing?.name ?? ""}"?`}
        question="O desconto automático deixa de valer imediatamente no site."
        consequences={["A exclusão é definitiva.", "Pedidos já criados guardam o desconto aplicado."]}
        confirmLabel="Excluir oferta"
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const ok = await save("delete", () => api(`/admin/offers/${removing.id}`, { method: "DELETE" }));
          if (ok) {
            setRemoving(null);
            await reload();
          }
        }}
      />
    </div>
  );
}

function OfferEditor({ item, onClose, onSaved }: { item?: Offer; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSaver();
  const [form, setForm] = useState({
    name: item?.name ?? "",
    description: item?.description ?? "",
    channel: item?.channel ?? "tiktok",
    percent: String(item?.percent ?? 15),
    startsAt: toInput(item?.starts_at ?? null),
    endsAt: toInput(item?.ends_at ?? null),
    weekdays: item?.weekdays ?? [0, 6],
    active: item?.active ?? true,
  });

  const toggleDay = (day: number) =>
    setForm((prev) => ({
      ...prev,
      weekdays: prev.weekdays.includes(day)
        ? prev.weekdays.filter((d) => d !== day)
        : [...prev.weekdays, day].sort(),
    }));

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={item ? "Editar oferta automática" : "Nova oferta automática"}
      description="A oferta vale no horário de Brasília (UTC-3), sem precisar de cupom."
      footer={
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="ghost" block onClick={onClose}>
            Cancelar
          </Button>
          <Button
            block
            loading={busy === "save"}
            onClick={async () => {
              const payload = {
                name: form.name,
                description: form.description,
                channel: form.channel,
                percent: Number(form.percent),
                startsAt: fromInput(form.startsAt),
                endsAt: fromInput(form.endsAt),
                weekdays: form.weekdays,
                active: form.active,
              };
              const ok = await save("save", () =>
                api(item ? `/admin/offers/${item.id}` : "/admin/offers", {
                  method: item ? "PATCH" : "POST",
                  body: payload,
                }),
              );
              if (ok) onSaved();
            }}
          >
            Salvar oferta
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome" htmlFor="oa-name">
          <Input id="oa-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Desconto (%)" htmlFor="oa-percent">
          <Input
            id="oa-percent"
            inputMode="numeric"
            value={form.percent}
            onChange={(e) => setForm({ ...form, percent: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Canal" htmlFor="oa-channel">
          <Select id="oa-channel" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
            <option value="tiktok">TikTok</option>
            <option value="instagram">Instagram</option>
          </Select>
        </Field>
        <div className="flex items-end">
          <label className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-vetiver/10 bg-vetiver/5 p-3">
            <span className="text-xs font-semibold">Oferta ativa</span>
            <Toggle checked={form.active} onChange={(v) => setForm({ ...form, active: v })} />
          </label>
        </div>
        <Field label="Início (opcional)" htmlFor="oa-start" hint="Horário de Brasília">
          <Input
            id="oa-start"
            type="datetime-local"
            value={form.startsAt}
            onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
          />
        </Field>
        <Field label="Fim (opcional)" htmlFor="oa-end" hint="Horário de Brasília">
          <Input
            id="oa-end"
            type="datetime-local"
            value={form.endsAt}
            onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
          />
        </Field>
        <Field label="Descrição" htmlFor="oa-desc" className="sm:col-span-2">
          <Textarea
            id="oa-desc"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </Field>
      </div>
      <div className="mt-3">
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-mist">
          Dias da semana (vazio = todos os dias)
        </p>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map(([value, label]) => {
            const on = form.weekdays.includes(value);
            return (
              <button
                key={value}
                type="button"
                onClick={() => toggleDay(value)}
                aria-pressed={on}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  on ? "bg-vetiver text-ink" : "border border-vetiver/10 bg-vetiver/5 text-bark/70 hover:bg-vetiver/10"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
