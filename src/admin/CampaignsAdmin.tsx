import { useState } from "react";
import { dateBR, dateTimeBR, API_BASE } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Alert, Button, Field, Input, Modal, Select, Textarea, Toggle } from "@/components/ui";
import {
  AdminError,
  AdminLoading,
  AdminSection,
  ConfirmAction,
  useAdminData,
  useSaver,
} from "./shared";

type Promotion = {
  id: string;
  name: string;
  description: string | null;
  banner_text: string | null;
  category_id: string | null;
  discount_percent: number;
  starts_at: string | null;
  ends_at: string | null;
  max_uses: number | null;
  uses: number;
  audience: string;
  status: string;
  channel?: string;
};

type Popup = {
  id: string;
  type: string;
  title: string;
  description: string | null;
  image_url: string | null;
  cta_label: string | null;
  cta_url: string | null;
  audience: string;
  category_id: string | null;
  priority: number;
  starts_at: string | null;
  ends_at: string | null;
  frequency: string;
  status: string;
  channel?: string;
};

const POPUP_TYPES = [
  ["modal", "Modal central"],
  ["banner", "Banner flutuante"],
  ["toast", "Notificação discreta"],
  ["card", "Card promocional"],
  ["new_package", "Aviso de novo pacote"],
] as const;

const FREQUENCIES = [
  ["once_per_session", "Uma vez por sessão"],
  ["once_per_day", "Uma vez por dia"],
  ["once_per_week", "Uma vez por semana"],
  ["always", "Sempre"],
] as const;

const AUDIENCES = [
  ["all", "Todos"],
  ["subscribers", "Assinantes"],
  ["non_subscribers", "Não assinantes"],
  ["essential", "Plano Essencial"],
  ["premium", "Plano Premium"],
] as const;

export default function CampaignsAdmin({ channel = "instagram" }: { channel?: "instagram" | "tiktok" }) {
  const [tab, setTab] = useState<"offers" | "popups">("offers");
  const offers = useAdminData<{ promotions: Promotion[] }>("/admin/promotions");
  const popups = useAdminData<{ popups: Popup[] }>("/admin/popups");
  const catalog = useAdminData<{ categories: { id: string; name: string; channel?: string }[] }>("/admin/catalog");
  const { save } = useSaver();
  const isTiktok = channel === "tiktok";
  const promotions = (offers.data?.promotions ?? []).filter((p) => (p.channel ?? "instagram") === channel);
  const popupList = (popups.data?.popups ?? []).filter((p) => (p.channel ?? "instagram") === channel);

  const [offerForm, setOfferForm] = useState<{ open: boolean; item?: Promotion }>({ open: false });
  const [popupForm, setPopupForm] = useState<{ open: boolean; item?: Popup }>({ open: false });
  const [removing, setRemoving] = useState<{ kind: "promotion" | "popup"; id: string; label: string } | null>(null);

  const categories = (catalog.data?.categories ?? []).filter((c) => (c.channel ?? "instagram") === channel);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">{isTiktok ? "Campanhas TikTok" : "Campanhas"}</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">
            {isTiktok ? "Ofertas e pop-ups TikTok" : "Ofertas e pop-ups"}
          </h1>
          <p className="mt-1 text-xs text-mist">
            {isTiktok
              ? "Ofertas e pop-ups exibidos apenas na aba TikTok, com público-alvo, datas e frequência."
              : "Controle o que aparece no catálogo e na home, com público-alvo, datas e frequência."}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => {
              void offers.reload();
              void popups.reload();
            }}
            className="btn btn-ghost btn-sm"
          >
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
          <Button
            size="sm"
            icon="plus"
            onClick={() => (tab === "offers" ? setOfferForm({ open: true }) : setPopupForm({ open: true }))}
          >
            {tab === "offers" ? "Nova oferta" : "Novo pop-up"}
          </Button>
        </div>
      </div>

      <div className="flex gap-1.5">
        {(
          [
            ["offers", "Ofertas", "tag", promotions.length],
            ["popups", "Pop-ups", "megaphone", popupList.length],
          ] as const
        ).map(([id, label, icon, count]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition ${
              tab === id ? "bg-vetiver text-ink" : "border border-vetiver/10 bg-vetiver/5 text-bark/70 hover:bg-vetiver/10"
            }`}
          >
            <Icon name={icon} className="h-3.5 w-3.5" /> {label}
            <span className={tab === id ? "text-ink/60" : "text-mist"}>{count}</span>
          </button>
        ))}
      </div>

      {tab === "offers" ? (
        <>
          {offers.error && <AdminError message={offers.error} onRetry={() => void offers.reload()} />}
          {offers.loading || !offers.data ? (
            <AdminLoading rows={3} />
          ) : promotions.length === 0 ? (
            <AdminSection title="Nenhuma oferta" description="Crie campanhas para destacar pacotes na home.">
              <Button onClick={() => setOfferForm({ open: true })} icon="plus">
                Criar oferta
              </Button>
            </AdminSection>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {promotions.map((promo) => (
                <div key={promo.id} className="card p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="font-display text-base font-bold">{promo.name}</h2>
                      <p className="mt-0.5 text-[0.72rem] text-mist">{promo.description}</p>
                    </div>
                    <span className={promo.status === "active" ? "chip chip-green" : "chip chip-muted"}>
                      {promo.status === "active" ? "ativa" : "inativa"}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <span className="chip chip-flame">{promo.discount_percent}% OFF</span>
                    <span className="chip">
                      {AUDIENCES.find(([v]) => v === promo.audience)?.[1] ?? promo.audience}
                    </span>
                    {promo.category_id && (
                      <span className="chip">
                        {categories.find((c) => c.id === promo.category_id)?.name ?? "categoria"}
                      </span>
                    )}
                  </div>
                  <p className="mt-3 text-[0.68rem] text-mist">
                    {promo.starts_at ? `de ${dateBR(promo.starts_at)} ` : ""}
                    {promo.ends_at ? `até ${dateBR(promo.ends_at)}` : "sem data de fim"}
                    {promo.max_uses ? ` · ${promo.uses}/${promo.max_uses} usos` : ""}
                  </p>
                  <div className="mt-4 flex gap-1.5">
                    <button className="btn btn-ghost btn-sm" onClick={() => setOfferForm({ open: true, item: promo })}>
                      Editar
                    </button>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => setRemoving({ kind: "promotion", id: promo.id, label: promo.name })}
                    >
                      Excluir
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          {popups.error && <AdminError message={popups.error} onRetry={() => void popups.reload()} />}
          {popups.loading || !popups.data ? (
            <AdminLoading rows={3} />
          ) : popupList.length === 0 ? (
            <AdminSection title="Nenhum pop-up" description="Crie avisos e campanhas exibidas no catálogo.">
              <Button onClick={() => setPopupForm({ open: true })} icon="plus">
                Criar pop-up
              </Button>
            </AdminSection>
          ) : (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Título</th>
                    <th>Tipo</th>
                    <th>Público</th>
                    <th>Período</th>
                    <th>Frequência</th>
                    <th>Prioridade</th>
                    <th>Status</th>
                    <th className="tbl-actions text-right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {popupList.map((popup) => (
                    <tr key={popup.id}>
                      <td data-label="Título">
                        <p className="font-medium">{popup.title}</p>
                        <p className="text-[0.66rem] text-mist">{popup.description}</p>
                      </td>
                      <td data-label="Tipo" className="text-mist">{POPUP_TYPES.find(([v]) => v === popup.type)?.[1] ?? popup.type}</td>
                      <td data-label="Público" className="text-mist">{AUDIENCES.find(([v]) => v === popup.audience)?.[1] ?? popup.audience}</td>
                      <td data-label="Período" className="text-[0.7rem] text-mist">
                        {popup.starts_at ? dateBR(popup.starts_at) : "—"} → {popup.ends_at ? dateBR(popup.ends_at) : "—"}
                      </td>
                      <td data-label="Frequência" className="text-mist">{FREQUENCIES.find(([v]) => v === popup.frequency)?.[1] ?? popup.frequency}</td>
                      <td data-label="Prioridade">{popup.priority}</td>
                      <td data-label="Status">
                        <span className={popup.status === "active" ? "chip chip-green" : "chip chip-muted"}>
                          {popup.status === "active" ? "ativo" : "inativo"}
                        </span>
                      </td>
                      <td data-label="Ações">
                        <div className="flex justify-end gap-1.5">
                          <button className="btn btn-ghost btn-sm" onClick={() => setPopupForm({ open: true, item: popup })}>
                            Editar
                          </button>
                          <button
                            className="btn btn-danger btn-sm"
                            onClick={() => setRemoving({ kind: "popup", id: popup.id, label: popup.title })}
                            aria-label="Excluir pop-up"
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
          <div className="mt-4">
            <Alert tone="info">
              Os pop-ups respeitam público, datas e frequência no navegador. Nunca exibimos o mesmo aviso repetidamente
              para o visitante que já o fechou.
            </Alert>
          </div>
        </>
      )}

      {offerForm.open && (
        <OfferEditor
          item={offerForm.item}
          channel={channel}
          categories={categories}
          onClose={() => setOfferForm({ open: false })}
          onSaved={() => {
            setOfferForm({ open: false });
            void offers.reload();
          }}
        />
      )}

      {popupForm.open && (
        <PopupEditor
          item={popupForm.item}
          channel={channel}
          categories={categories}
          onClose={() => setPopupForm({ open: false })}
          onSaved={() => {
            setPopupForm({ open: false });
            void popups.reload();
          }}
        />
      )}

      <ConfirmAction
        open={!!removing}
        title={removing?.kind === "promotion" ? `Excluir a oferta "${removing?.label}"?` : `Excluir o pop-up "${removing?.label}"?`}
        question="A campanha deixa de aparecer imediatamente no site."
        consequences={[
          "A exclusão é definitiva e não pode ser desfeita.",
          "Pedidos e acessos antigos não são afetados.",
        ]}
        confirmWord={removing?.label}
        confirmLabel={removing?.kind === "promotion" ? "Excluir oferta" : "Excluir pop-up"}
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const ok = await save("delete", () =>
            fetch(`${API_BASE}/api/admin/${removing.kind === "promotion" ? "promotions" : "popups"}/${removing.id}`, {
              method: "DELETE",
              credentials: "include",
            }).then(async (r) => {
              if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao excluir");
            }),
          );
          if (ok) {
            setRemoving(null);
            void (removing.kind === "promotion" ? offers.reload() : popups.reload());
          }
        }}
      />
    </div>
  );
}

function OfferEditor({
  item,
  channel = "instagram",
  categories,
  onClose,
  onSaved,
}: {
  item?: Promotion;
  channel?: "instagram" | "tiktok";
  categories: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { save, busy } = useSaver();
  const [form, setForm] = useState({
    name: item?.name ?? "",
    description: item?.description ?? "",
    bannerText: item?.banner_text ?? "",
    categoryId: item?.category_id ?? "",
    discountPercent: String(item?.discount_percent ?? 0),
    startsAt: item?.starts_at?.slice(0, 10) ?? "",
    endsAt: item?.ends_at?.slice(0, 10) ?? "",
    maxUses: item?.max_uses ? String(item.max_uses) : "",
    audience: item?.audience ?? "all",
    status: item?.status ?? "active",
    channel: item?.channel ?? channel,
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={item ? "Editar oferta" : "Nova oferta"}
      description="Aparece na home e no catálogo enquanto estiver ativa e dentro do período."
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
                fetch(`${API_BASE}/api/admin/promotions${item ? `/${item.id}` : ""}`, {
                  method: item ? "PATCH" : "POST",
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
            Salvar oferta
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome" htmlFor="o-name">
          <Input id="o-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Desconto (%)" htmlFor="o-discount">
          <Input
            id="o-discount"
            inputMode="numeric"
            value={form.discountPercent}
            onChange={(e) => setForm({ ...form, discountPercent: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Início" htmlFor="o-start">
          <Input id="o-start" type="date" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
        </Field>
        <Field label="Fim" htmlFor="o-end">
          <Input id="o-end" type="date" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
        </Field>
        <Field label="Categoria" htmlFor="o-cat">
          <Select id="o-cat" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            <option value="">Todas</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Público" htmlFor="o-audience">
          <Select id="o-audience" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}>
            {AUDIENCES.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Limite de utilizações" htmlFor="o-max" hint="Vazio = sem limite">
          <Input
            id="o-max"
            inputMode="numeric"
            value={form.maxUses}
            onChange={(e) => setForm({ ...form, maxUses: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Status" htmlFor="o-status">
          <Select id="o-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="active">Ativa</option>
            <option value="inactive">Inativa</option>
          </Select>
        </Field>
      </div>
      <div className="mt-3 grid gap-3">
        <Field label="Descrição" htmlFor="o-desc">
          <Textarea id="o-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="Texto do banner" htmlFor="o-banner">
          <Input id="o-banner" value={form.bannerText} onChange={(e) => setForm({ ...form, bannerText: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

function PopupEditor({
  item,
  channel = "instagram",
  categories,
  onClose,
  onSaved,
}: {
  item?: Popup;
  channel?: "instagram" | "tiktok";
  categories: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { save, busy } = useSaver();
  const [form, setForm] = useState({
    type: item?.type ?? "modal",
    title: item?.title ?? "",
    description: item?.description ?? "",
    imageUrl: item?.image_url ?? "",
    ctaLabel: item?.cta_label ?? "",
    ctaUrl: item?.cta_url ?? "",
    audience: item?.audience ?? "all",
    categoryId: item?.category_id ?? "",
    priority: String(item?.priority ?? 0),
    startsAt: item?.starts_at?.slice(0, 10) ?? "",
    endsAt: item?.ends_at?.slice(0, 10) ?? "",
    frequency: item?.frequency ?? "once_per_day",
    status: item?.status ?? "active",
    channel: item?.channel ?? channel,
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={item ? "Editar pop-up" : "Novo pop-up"}
      description="Configure formato, público, período e frequência de exibição."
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
                fetch(`${API_BASE}/api/admin/popups${item ? `/${item.id}` : ""}`, {
                  method: item ? "PATCH" : "POST",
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
            Salvar pop-up
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Formato" htmlFor="p-type">
          <Select id="p-type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {POPUP_TYPES.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Público" htmlFor="p-audience">
          <Select id="p-audience" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}>
            {AUDIENCES.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Título" htmlFor="p-title" className="sm:col-span-2">
          <Input id="p-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="Descrição" htmlFor="p-desc" className="sm:col-span-2">
          <Textarea id="p-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="Imagem (URL)" htmlFor="p-image" className="sm:col-span-2">
          <Input id="p-image" value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} placeholder="https://…" />
        </Field>
        <Field label="Texto do botão" htmlFor="p-cta">
          <Input id="p-cta" value={form.ctaLabel} onChange={(e) => setForm({ ...form, ctaLabel: e.target.value })} placeholder="Ver oferta" />
        </Field>
        <Field label="Link de destino" htmlFor="p-cta-url" hint="Ex.: /catalogo">
          <Input id="p-cta-url" value={form.ctaUrl} onChange={(e) => setForm({ ...form, ctaUrl: e.target.value })} />
        </Field>
        <Field label="Categoria" htmlFor="p-cat">
          <Select id="p-cat" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            <option value="">Todas</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Prioridade" htmlFor="p-priority" hint="Maior aparece primeiro">
          <Input
            id="p-priority"
            inputMode="numeric"
            value={form.priority}
            onChange={(e) => setForm({ ...form, priority: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Início" htmlFor="p-start">
          <Input id="p-start" type="date" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
        </Field>
        <Field label="Encerramento" htmlFor="p-end">
          <Input id="p-end" type="date" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
        </Field>
        <Field label="Frequência" htmlFor="p-freq">
          <Select id="p-freq" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
            {FREQUENCIES.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status" htmlFor="p-status">
          <Select id="p-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="active">Ativo</option>
            <option value="inactive">Inativo</option>
          </Select>
        </Field>
      </div>
      <p className="mt-3 text-[0.68rem] text-mist">
        A campanha passa a valer imediatamente após salvar. O público é verificado no servidor ao carregar o site.
      </p>
    </Modal>
  );
}
