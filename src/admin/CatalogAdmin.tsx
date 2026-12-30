import { useState } from "react";
import { money, API_BASE, api } from "@/lib/api";
import { useToast } from "@/lib/store";
import { Icon } from "@/components/icons";
import { Alert, Button, Field, Input, Modal, Select, Textarea, Toggle } from "@/components/ui";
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

type Pkg = {
  id: string;
  quantity: number;
  originalPriceCents: number;
  promoPriceCents: number | null;
  costCents: number | null;
  extraFeeCents: number;
  essentialDiscount: number | null;
  premiumDiscount: number | null;
  active: boolean;
  isNew: boolean;
  isOffer: boolean;
  offerEndsAt: string | null;
  popularity: number;
  margin: number | null;
};

type Product = {
  id: string;
  name: string;
  description: string | null;
  featured: boolean;
  active: boolean;
  packages: Pkg[];
};

type Category = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  icon: string;
  active: boolean;
  channel?: string;
  products: Product[];
};

type CatalogData = { categories: Category[]; rules: { min_margin: number } };

const ICONS = ["users", "heart", "play", "eye", "spark", "star", "zap", "crown"];

export default function CatalogAdmin({ channel = "instagram" }: { channel?: "instagram" | "tiktok" }) {
  const { data, loading, error, reload } = useAdminData<CatalogData>("/admin/catalog");
  const offersData = useAdminData<{ offers: { id: string; channel: string; name: string; percent: number; active: boolean }[] }>(
    "/admin/offers",
  );
  const { save, busy } = useSaver();
  const toast = useToast();
  const isTiktok = channel === "tiktok";
  const categories = (data?.categories ?? []).filter((c) => (c.channel ?? "instagram") === channel);

  const [busyGeneral, setBusyGeneral] = useState(false);
  const generalOffer = (offersData.data?.offers ?? []).find(
    (o) => (o.channel ?? "instagram") === channel && o.name === "Desconto geral",
  );
  const generalPercent = generalOffer && generalOffer.active ? generalOffer.percent : 0;

  const [categoryModal, setCategoryModal] = useState<{ open: boolean; category?: Category }>({ open: false });
  const [productModal, setProductModal] = useState<{ open: boolean; product?: Product; categoryId?: string }>({
    open: false,
  });
  const [packageModal, setPackageModal] = useState<{
    open: boolean;
    pkg?: Pkg;
    productId?: string;
    productName?: string;
  }>({ open: false });
  const [deleting, setDeleting] = useState<{ kind: string; id: string; label: string } | null>(null);

  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});

  const toggleCategory = (id: string, force?: boolean) =>
    setOpenCategories((prev) => ({ ...prev, [id]: force ?? !prev[id] }));

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">{isTiktok ? "Catálogo TikTok" : "Catálogo"}</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">
            {isTiktok ? "Serviços e pacotes TikTok" : "Serviços e pacotes"}
          </h1>
          <p className="mt-1 text-xs text-mist">
            {isTiktok
              ? "Categorias, serviços e pacotes exibidos apenas na aba TikTok. As alterações valem na hora."
              : "Toda alteração é aplicada ao catálogo público imediatamente, sem republicar o site."}
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
          <Button size="sm" onClick={() => setCategoryModal({ open: true })} icon="plus">
            Nova categoria
          </Button>
        </div>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={5} />
      ) : (
        <>
          <AdminSection
            title="Desconto geral"
            description="Desconto aplicado a todos os serviços deste canal. Escolha o percentual ou desative."
          >
            <div className="flex flex-wrap items-center gap-3">
              <Select
                value={String(generalPercent)}
                disabled={busyGeneral}
                onChange={async (e) => {
                  const p = Number(e.target.value);
                  setBusyGeneral(true);
                  try {
                    if (p === 0) {
                      if (generalOffer) {
                        await api(`/admin/offers/${generalOffer.id}`, { method: "DELETE" });
                      }
                    } else if (generalOffer) {
                      await api(`/admin/offers/${generalOffer.id}`, {
                        method: "PATCH",
                        body: { percent: p, active: true, weekdays: [] },
                      });
                    } else {
                      await api("/admin/offers", {
                        method: "POST",
                        body: {
                          name: "Desconto geral",
                          description: "Desconto geral aplicado a todos os serviços.",
                          channel,
                          percent: p,
                          weekdays: [],
                          active: true,
                        },
                      });
                    }
                    await offersData.reload();
                    await reload();
                    toast("Desconto geral atualizado.", "success");
                  } catch (err) {
                    toast(err instanceof Error ? err.message : "Falha ao salvar.", "error");
                  } finally {
                    setBusyGeneral(false);
                  }
                }}
              >
                <option value="0">Desativado</option>
                <option value="5">5%</option>
                <option value="10">10%</option>
                <option value="15">15%</option>
                <option value="20">20%</option>
                <option value="25">25%</option>
              </Select>
              {busyGeneral && <span className="text-xs text-mist">Salvando…</span>}
            </div>
          </AdminSection>

          {categories.length === 0 && (
            <AdminSection title="Nenhuma categoria" description="Crie a primeira categoria para montar o catálogo.">
              <Button onClick={() => setCategoryModal({ open: true })} icon="plus">
                Criar categoria
              </Button>
            </AdminSection>
          )}

          {categories.map((category) => {
            const expanded = openCategories[category.id] ?? true;
            return (
              <AdminSection
                key={category.id}
                title={category.name}
                description={`/${category.slug} · ${category.products.length} serviço(s) · ${category.products.reduce((a, p) => a + p.packages.length, 0)} pacote(s)`}
                action={
                  <div className="flex flex-wrap gap-1.5">
                    <button className="btn btn-ghost btn-sm" onClick={() => toggleCategory(category.id)}>
                      {expanded ? "Recolher" : "Expandir"}
                    </button>
                    <Button variant="ghost" size="sm" onClick={() => setCategoryModal({ open: true, category })} icon="edit">
                      Editar
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setProductModal({ open: true, categoryId: category.id })}
                      icon="plus"
                    >
                      Serviço
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => setDeleting({ kind: "category", id: category.id, label: category.name })}
                      icon="trash"
                    >
                      Excluir
                    </Button>
                  </div>
                }
              >
                {!expanded ? null : category.products.length === 0 ? (
                  <p className="text-xs text-mist">Nenhum serviço nesta categoria ainda.</p>
                ) : (
                  <div className="space-y-4">
                    {category.products.map((product) => (
                      <div key={product.id} className="rounded-2xl border border-vetiver/8 bg-vetiver/5 p-4">
                        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-display text-[0.9rem] font-semibold">{product.name}</h3>
                              {!product.active && <span className="chip chip-muted">inativo</span>}
                              {product.featured && <span className="chip chip-violet">destaque</span>}
                            </div>
                            <p className="text-[0.7rem] text-mist">{product.description}</p>
                          </div>
                          <div className="flex gap-1.5">
                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={() => setProductModal({ open: true, product, categoryId: category.id })}
                            >
                              Editar
                            </button>
                            <Button
                              variant="soft"
                              size="sm"
                              onClick={() => setPackageModal({ open: true, productId: product.id, productName: product.name })}
                              icon="plus"
                            >
                              Pacote
                            </Button>
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={() => setDeleting({ kind: "product", id: product.id, label: product.name })}
                              aria-label="Excluir serviço"
                            >
                              <Icon name="trash" className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="tbl-wrap">
                          <table className="tbl">
                            <thead>
                              <tr>
                                <th>Qtd.</th>
                                <th>Normal</th>
                                <th>Promo</th>
                                <th>Custo</th>
                                <th>Margem</th>
                                <th>Desc. planos</th>
                                <th>Selos</th>
                                <th>Status</th>
                                <th className="tbl-actions text-right">Ações</th>
                              </tr>
                            </thead>
                            <tbody>
                              {product.packages.map((pkg) => (
                                <tr key={pkg.id}>
                                  <td data-label="Qtd." className="font-semibold">{pkg.quantity.toLocaleString("pt-BR")}</td>
                                  <td data-label="Normal">{money(pkg.originalPriceCents)}</td>
                                  <td data-label="Promo">{pkg.promoPriceCents ? money(pkg.promoPriceCents) : "—"}</td>
                                  <td data-label="Custo">{pkg.costCents === null ? <span className="text-flame">não informado</span> : money(pkg.costCents)}</td>
                                  <td data-label="Margem">
                                    {pkg.margin === null ? (
                                      <span className="text-mist">—</span>
                                    ) : (
                                      <span className={pkg.margin < 20 ? "text-pink" : "text-vetiver-dark"}>
                                        {pkg.margin.toFixed(1)}%
                                      </span>
                                    )}
                                  </td>
                                  <td data-label="Desc. planos" className="text-mist">
                                    {pkg.essentialDiscount ?? "—"} / {pkg.premiumDiscount ?? "—"}
                                  </td>
                                  <td data-label="Selos">
                                    <div className="flex flex-wrap gap-1">
                                      {pkg.isOffer && <span className="chip chip-flame !px-1.5 !py-0 !text-[0.55rem]">oferta</span>}
                                      {pkg.isNew && <span className="chip chip-violet !px-1.5 !py-0 !text-[0.55rem]">novo</span>}
                                      {pkg.popularity >= 40 && <span className="chip !px-1.5 !py-0 !text-[0.55rem]">popular</span>}
                                    </div>
                                  </td>
                                  <td data-label="Status">
                                    {pkg.active ? (
                                      <span className="chip chip-green">ativo</span>
                                    ) : (
                                      <span className="chip chip-muted">inativo</span>
                                    )}
                                  </td>
                                  <td data-label="Ações">
                                    <div className="flex justify-end gap-1.5">
                                      <button
                                        className="btn btn-ghost btn-sm"
                                        onClick={() => setPackageModal({ open: true, pkg, productId: product.id, productName: product.name })}
                                      >
                                        Editar
                                      </button>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() =>
                                          void save(
                                            `dup-${pkg.id}`,
                                            () => fetch(`${API_BASE}/api/admin/packages/${pkg.id}/duplicate`, { method: "POST", credentials: "include" }).then(async (r) => {
                                              if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao duplicar");
                                            }),
                                            "Pacote duplicado.",
                                          ).then((ok) => {
                                            if (ok) void reload();
                                          })
                                        }
                                        loading={busy === `dup-${pkg.id}`}
                                        aria-label="Duplicar"
                                      >
                                        <Icon name="copy" className="h-3.5 w-3.5" />
                                      </Button>
                                      <button
                                        className="btn btn-danger btn-sm"
                                        onClick={() => setDeleting({ kind: "package", id: pkg.id, label: `${pkg.quantity} ${product.name}` })}
                                        aria-label="Excluir pacote"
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
                      </div>
                    ))}
                  </div>
                )}
              </AdminSection>
            );
          })}

          <Alert tone="info">
            {isTiktok
              ? "Estes itens aparecem somente na aba TikTok. Preços, promoções e cupons do TikTok ficam separados do Instagram."
              : "Os preços do catálogo público são calculados a partir destes valores e do desconto do plano do usuário."}{" "}
            Alterações são aplicadas na próxima atualização da página do cliente.
          </Alert>
        </>
      )}

      {categoryModal.open && (
        <CategoryEditor
          category={categoryModal.category}
          channel={channel}
          onClose={() => setCategoryModal({ open: false })}
          onSaved={() => {
            setCategoryModal({ open: false });
            void reload();
          }}
        />
      )}

      {productModal.open && (
        <ProductEditor
          product={productModal.product}
          categoryId={productModal.categoryId!}
          onClose={() => setProductModal({ open: false })}
          onSaved={() => {
            setProductModal({ open: false });
            void reload();
          }}
        />
      )}

      {packageModal.open && (
        <PackageEditor
          pkg={packageModal.pkg}
          productId={packageModal.productId!}
          productName={packageModal.productName ?? ""}
          onClose={() => setPackageModal({ open: false })}
          onSaved={() => {
            setPackageModal({ open: false });
            void reload();
          }}
        />
      )}

      <ConfirmAction
        open={!!deleting}
        title={
          deleting?.kind === "category"
            ? `Excluir a categoria "${deleting.label}"?`
            : deleting?.kind === "product"
              ? `Excluir o serviço "${deleting?.label}"?`
              : `Excluir o pacote "${deleting?.label}"?`
        }
        question={
          deleting?.kind === "category"
            ? "Excluir esta categoria remove todos os serviços e pacotes vinculados."
            : deleting?.kind === "product"
              ? "Excluir este serviço remove todos os pacotes vinculados."
              : "Excluir este pacote tira a quantidade da venda imediatamente."
        }
        consequences={[
          "A exclusão é definitiva e não pode ser desfeita.",
          deleting?.kind === "category"
            ? "Serviços e pacotes vinculados são apagados junto."
            : "Pedidos antigos preservam os dados registrados.",
        ]}
        confirmWord={deleting?.kind === "category" ? deleting?.label : undefined}
        confirmLabel="Excluir"
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const path =
            deleting.kind === "category"
              ? `/admin/categories/${deleting.id}`
              : deleting.kind === "product"
                ? `/admin/products/${deleting.id}`
                : `/admin/packages/${deleting.id}`;
          const ok = await save("delete", () =>
            fetch(`${API_BASE}/api${path}`, { method: "DELETE", credentials: "include" }).then(async (r) => {
              if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao excluir");
            }),
          );
          if (ok) {
            toast("Registro excluído.", "success");
            setDeleting(null);
            await reload();
          }
        }}
      />
    </div>
  );
}

/* ------------------------------- category form ------------------------------ */

function CategoryEditor({
  category,
  channel = "instagram",
  onClose,
  onSaved,
}: {
  category?: Category;
  channel?: "instagram" | "tiktok";
  onClose: () => void;
  onSaved: () => void;
}) {
  const { save, busy } = useSaver();
  const [form, setForm] = useState({
    name: category?.name ?? "",
    slug: category?.slug ?? "",
    description: category?.description ?? "",
    icon: category?.icon ?? "spark",
    active: category?.active ?? true,
    channel: category?.channel ?? channel,
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={category ? "Editar categoria" : "Nova categoria"}
      description="Categorias agrupam serviços no catálogo público."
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
                fetch(`${API_BASE}/api/admin/categories${category ? `/${category.id}` : ""}`, {
                  method: category ? "PATCH" : "POST",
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
            Salvar categoria
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label="Nome" htmlFor="cat-name">
          <Input id="cat-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Slug (URL)" htmlFor="cat-slug" hint="Usado em /catalogo?cat=slug">
          <Input id="cat-slug" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} />
        </Field>
        <Field label="Descrição" htmlFor="cat-desc">
          <Textarea id="cat-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="Ícone">
          <Select value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })}>
            {ICONS.map((icon) => (
              <option key={icon} value={icon}>
                {icon}
              </option>
            ))}
          </Select>
        </Field>
        <Toggle checked={form.active} onChange={(active) => setForm({ ...form, active })} label="Visível no catálogo" />
      </div>
    </Modal>
  );
}

/* ------------------------------- product form ------------------------------- */

function ProductEditor({
  product,
  categoryId,
  onClose,
  onSaved,
}: {
  product?: Product;
  categoryId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { save, busy } = useSaver();
  const [form, setForm] = useState({
    name: product?.name ?? "",
    description: product?.description ?? "",
    featured: product?.featured ?? false,
    active: product?.active ?? true,
    categoryId,
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={product ? "Editar serviço" : "Novo serviço"}
      description="O serviço agrupa os pacotes exibidos no catálogo."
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
                fetch(`${API_BASE}/api/admin/products${product ? `/${product.id}` : ""}`, {
                  method: product ? "PATCH" : "POST",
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
            Salvar serviço
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label="Nome do serviço" htmlFor="prod-name">
          <Input id="prod-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Descrição" htmlFor="prod-desc">
          <Textarea id="prod-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <div className="flex flex-wrap gap-5 pt-1">
          <Toggle checked={form.featured} onChange={(featured) => setForm({ ...form, featured })} label="Destaque na home" />
          <Toggle checked={form.active} onChange={(active) => setForm({ ...form, active })} label="Ativo" />
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------- package form ------------------------------- */

function PackageEditor({
  pkg,
  productId,
  productName,
  onClose,
  onSaved,
}: {
  pkg?: Pkg;
  productId: string;
  productName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { save, busy } = useSaver();
  const [form, setForm] = useState({
    quantity: String(pkg?.quantity ?? 100),
    originalPrice: centsToInput(pkg?.originalPriceCents ?? 0),
    promoPrice: centsToInput(pkg?.promoPriceCents ?? null),
    cost: centsToInput(pkg?.costCents ?? null),
    extraFee: centsToInput(pkg?.extraFeeCents ?? 0),
    essentialDiscount: pkg?.essentialDiscount === null || pkg?.essentialDiscount === undefined ? "" : String(pkg.essentialDiscount),
    premiumDiscount: pkg?.premiumDiscount === null || pkg?.premiumDiscount === undefined ? "" : String(pkg.premiumDiscount),
    active: pkg?.active ?? true,
    isNew: pkg?.isNew ?? false,
    isOffer: pkg?.isOffer ?? false,
    offerEndsAt: pkg?.offerEndsAt ?? "",
    popularity: String(pkg?.popularity ?? 0),
    override: false,
    reason: "",
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={pkg ? `Editar pacote · ${pkg.quantity}` : "Novo pacote"}
      description={productName}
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
                fetch(`${API_BASE}/api/admin/packages${pkg ? `/${pkg.id}` : ""}`, {
                  method: pkg ? "PATCH" : "POST",
                  headers: { "content-type": "application/json" },
                  credentials: "include",
                  body: JSON.stringify({ ...form, productId }),
                }).then(async (r) => {
                  if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao salvar");
                }),
              );
              if (ok) onSaved();
            }}
          >
            Salvar pacote
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Quantidade" htmlFor="pkg-qty" hint="Ex.: 1000">
          <Input
            id="pkg-qty"
            inputMode="numeric"
            value={form.quantity}
            onChange={(e) => setForm({ ...form, quantity: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Popularidade" htmlFor="pkg-pop" hint="Maior valor aparece antes em populares">
          <Input
            id="pkg-pop"
            inputMode="numeric"
            value={form.popularity}
            onChange={(e) => setForm({ ...form, popularity: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Preço normal" htmlFor="pkg-original">
          <MoneyInput
            id="pkg-original"
            value={form.originalPrice}
            onChange={(originalPrice) => setForm({ ...form, originalPrice })}
          />
        </Field>
        <Field label="Preço promocional" htmlFor="pkg-promo" hint="Deixe vazio para não ter promoção">
          <MoneyInput
            id="pkg-promo"
            value={form.promoPrice}
            allowEmpty
            onChange={(promoPrice) => setForm({ ...form, promoPrice })}
          />
        </Field>
        <Field label="Custo do fornecedor" htmlFor="pkg-cost" hint="Usado no cálculo de margem">
          <MoneyInput id="pkg-cost" value={form.cost} allowEmpty onChange={(cost) => setForm({ ...form, cost })} />
        </Field>
        <Field label="Taxas adicionais" htmlFor="pkg-extra">
          <MoneyInput id="pkg-extra" value={form.extraFee} onChange={(extraFee) => setForm({ ...form, extraFee })} />
        </Field>
        <Field label="Desconto Essencial (%)" htmlFor="pkg-essential" hint="Vazio usa o valor do plano">
          <Input
            id="pkg-essential"
            inputMode="numeric"
            value={form.essentialDiscount}
            onChange={(e) => setForm({ ...form, essentialDiscount: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Desconto Premium (%)" htmlFor="pkg-premium" hint="Vazio usa o valor do plano">
          <Input
            id="pkg-premium"
            inputMode="numeric"
            value={form.premiumDiscount}
            onChange={(e) => setForm({ ...form, premiumDiscount: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label="Oferta termina em" htmlFor="pkg-offer-end">
          <Input
            id="pkg-offer-end"
            type="date"
            value={form.offerEndsAt ? form.offerEndsAt.slice(0, 10) : ""}
            onChange={(e) => setForm({ ...form, offerEndsAt: e.target.value })}
          />
        </Field>
      </div>

      <div className="mt-4 flex flex-wrap gap-5">
        <Toggle checked={form.active} onChange={(active) => setForm({ ...form, active })} label="Ativo" />
        <Toggle checked={form.isNew} onChange={(isNew) => setForm({ ...form, isNew })} label="Selo novo" />
        <Toggle checked={form.isOffer} onChange={(isOffer) => setForm({ ...form, isOffer })} label="Selo oferta" />
      </div>

      <div className="mt-5 rounded-2xl border border-flame/25 bg-flame/8 p-3.5">
        <div className="flex items-start gap-2.5">
          <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0 text-flame" />
          <div className="flex-1">
            <p className="text-[0.72rem] font-semibold text-[#59431c]">Autorização para margem/desconto fora do limite</p>
            <p className="mt-0.5 text-[0.68rem] leading-relaxed text-[#59431c]/80">
              Use somente quando necessário. A ação fica registrada no log de atividade.
            </p>
            <div className="mt-2.5 space-y-2">
              <Toggle
                checked={form.override}
                onChange={(override) => setForm({ ...form, override })}
                label="Autorizar exceção"
              />
              {form.override && (
                <Input
                  placeholder="Motivo da exceção"
                  value={form.reason}
                  onChange={(e) => setForm({ ...form, reason: e.target.value })}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
