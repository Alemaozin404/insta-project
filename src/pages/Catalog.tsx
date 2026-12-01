import { useEffect, useMemo, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { useApp, useCart, useToast } from "@/lib/store";
import type { Category, PackageItem } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Alert, Button, EmptyState, Input, Select, Skeleton } from "@/components/ui";

type Sort = "recommended" | "price-asc" | "price-desc" | "popular";

export default function Catalog() {
  const { boot, loading } = useApp();
  const { add, has } = useCart();
  const toast = useToast();
  const { openCart } = useOutletContext<{ openCart: () => void }>();
  const [params, setParams] = useSearchParams();

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("recommended");
  const [offersOnly, setOffersOnly] = useState(false);
  const [newOnly, setNewOnly] = useState(false);

  const activeCat = params.get("cat") ?? "all";
  const categories = boot?.catalog ?? [];

  useEffect(() => {
    if (boot) document.title = `Catálogo · ${boot.settings.platformName}`;
  }, [boot]);

  const term = search.trim().toLowerCase();

  const visible = useMemo(() => {
    return categories
      .filter((c: Category) => activeCat === "all" || c.slug === activeCat || c.id === activeCat)
      .map((c) => ({
        ...c,
        products: c.products
          .map((p) => ({
            ...p,
            packages: p.packages.filter((pkg) => {
              if (offersOnly && !pkg.isOffer) return false;
              if (newOnly && !pkg.isNew) return false;
              if (!term) return true;
              return (
                c.name.toLowerCase().includes(term) ||
                p.name.toLowerCase().includes(term) ||
                String(pkg.quantity).includes(term)
              );
            }),
          }))
          .filter((p) => p.packages.length > 0),
      }))
      .filter((c) => c.products.length > 0);
  }, [categories, activeCat, term, offersOnly, newOnly]);

  const sortPackages = (packages: PackageItem[]) => {
    const list = [...packages];
    if (sort === "price-asc") list.sort((a, b) => a.priceCents - b.priceCents);
    if (sort === "price-desc") list.sort((a, b) => b.priceCents - a.priceCents);
    if (sort === "popular") list.sort((a, b) => Number(b.popular) - Number(a.popular) || b.quantity - a.quantity);
    return list;
  };

  if (loading) {
    return (
      <div className="container-x py-12">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="mt-6 h-12 w-full" />
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-64 rounded-3xl" />
          ))}
        </div>
      </div>
    );
  }
  if (!boot) {
    return (
      <div className="container-x py-20">
        <div className="mx-auto max-w-md text-center">
          <h1 className="display text-3xl">Catálogo indisponível</h1>
          <p className="mt-4 text-white/70">
            A API do CINEFLUX não está acessível neste momento. Tente novamente em instantes.
          </p>
          <Link to="/" className="btn btn-primary mt-6">Voltar ao início</Link>
        </div>
      </div>
    );
  }

  const totalResults = visible.reduce(
    (acc, c) => acc + c.products.reduce((a, p) => a + p.packages.length, 0),
    0,
  );
  const planDiscount = boot.subscription?.discountPercent ?? 0;

  const clearFilters = () => {
    setSearch("");
    setOffersOnly(false);
    setNewOnly(false);
    params.delete("cat");
    setParams(params, { replace: true });
  };

  return (
    <div className="container-x py-10 sm:py-14">
      <div className="mb-8 flex flex-col gap-5 sm:mb-10 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow mb-3">Catálogo</p>
          <h1 className="display text-4xl sm:text-5xl">
            Nossos <span className="grad-text">pacotes</span>
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-mist">
            Preços já incluem o desconto da sua assinatura, quando ativa. O valor final é recalculado no servidor
            antes da confirmação.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip">{totalResults} pacotes</span>
          {planDiscount > 0 && (
            <span className="chip chip-green">
              <Icon name="crown" className="h-3 w-3" /> {planDiscount}% de desconto ativo
            </span>
          )}
        </div>
      </div>

      {!boot.settings.whatsappConfigured && (
        <div className="mb-6">
          <Alert tone="warning">
            O WhatsApp comercial ainda não foi configurado. Seus pedidos serão registrados normalmente, mas o
            redirecionamento automático ficará indisponível até a configuração no painel.
          </Alert>
        </div>
      )}

      <div className="card sticky top-16 z-30 mb-8 p-3 sm:top-20 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Icon
              name="search"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mist"
            />
            <Input
              placeholder="Pesquisar serviço ou quantidade…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-10"
              aria-label="Pesquisar no catálogo"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              aria-label="Ordenar"
              className="w-auto min-w-44"
            >
              <option value="recommended">Ordenar: recomendado</option>
              <option value="price-asc">Menor preço</option>
              <option value="price-desc">Maior preço</option>
              <option value="popular">Mais populares</option>
            </Select>
            <button
              onClick={() => setOffersOnly((v) => !v)}
              className={`btn btn-sm ${offersOnly ? "btn-soft" : "btn-ghost"}`}
              aria-pressed={offersOnly}
            >
              <Icon name="tag" className="h-3.5 w-3.5" /> Ofertas
            </button>
            <button
              onClick={() => setNewOnly((v) => !v)}
              className={`btn btn-sm ${newOnly ? "btn-soft" : "btn-ghost"}`}
              aria-pressed={newOnly}
            >
              <Icon name="spark" className="h-3.5 w-3.5" /> Novidades
            </button>
          </div>
        </div>

        <div className="mt-3 flex gap-1.5 overflow-x-auto pb-0.5">
          <button
            onClick={() => {
              params.delete("cat");
              setParams(params, { replace: true });
            }}
            className={`chip shrink-0 ${activeCat === "all" ? "chip-violet" : ""}`}
          >
            Todas as categorias
          </button>
          {categories.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                params.set("cat", c.slug);
                setParams(params, { replace: true });
              }}
              className={`chip shrink-0 ${activeCat === c.slug || activeCat === c.id ? "chip-violet" : ""}`}
            >
              <Icon name={c.icon} className="h-3 w-3" /> {c.name}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon="search"
          title="Nenhum pacote encontrado"
          description="Tente outra pesquisa ou remova os filtros para ver o catálogo completo."
          action={
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Limpar filtros
            </Button>
          }
        />
      ) : (
        <div className="space-y-8">
          {visible.map((cat) => (
            <section key={cat.id}>
              <div className="mb-4 flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-gradient-to-br from-violet/30 to-pink/20">
                  <Icon name={cat.icon} className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-bold">{cat.name}</h2>
                  <p className="text-[0.72rem] text-mist">{cat.description}</p>
                </div>
              </div>

              {cat.products.map((product) => (
                <div key={product.id} className="card mb-4 p-4 sm:p-5">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-[0.95rem] font-semibold">{product.name}</h3>
                      <p className="text-[0.7rem] text-mist">{product.description}</p>
                    </div>
                    <span className="chip chip-muted">entrega via atendimento</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                    {sortPackages(product.packages).map((pkg) => (
                      <button
                        key={pkg.id}
                        onClick={() => {
                          add(pkg.id, 1);
                          toast(
                            `${pkg.quantity.toLocaleString("pt-BR")} ${cat.name.toLowerCase()} no carrinho.`,
                            "success",
                          );
                        }}
                        className="group relative flex flex-col items-start gap-1 rounded-xl border border-white/10 bg-white/[0.025] p-3 text-left transition hover:-translate-y-0.5 hover:border-pink/40 hover:bg-pink/5"
                        aria-label={`Adicionar ${pkg.quantity} ${cat.name} por ${pkg.price}`}
                      >
                        <div className="flex w-full items-start justify-between">
                          <span className="font-display text-base font-bold">
                            {pkg.quantity.toLocaleString("pt-BR")}
                          </span>
                          {has(pkg.id) ? (
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-400/20 text-emerald-300">
                              <Icon name="check" className="h-3 w-3" strokeWidth={3} />
                            </span>
                          ) : (
                            <span className="flex h-5 w-5 items-center justify-center rounded-full border border-white/15 text-white/40 transition group-hover:border-pink/50 group-hover:text-pink">
                              <Icon name="plus" className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div className="mt-1">
                          {pkg.discountPercent > 0 && (
                            <p className="text-[0.66rem] text-mist line-through">{pkg.basePrice}</p>
                          )}
                          <p className="font-display text-[0.95rem] font-bold text-white">{pkg.price}</p>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {pkg.isOffer && <span className="chip chip-flame !px-1.5 !py-0 !text-[0.58rem]">OFERTA</span>}
                          {pkg.isNew && <span className="chip chip-violet !px-1.5 !py-0 !text-[0.58rem]">NOVO</span>}
                          {pkg.discountPercent > 0 && (
                            <span className="chip chip-green !px-1.5 !py-0 !text-[0.58rem]">
                              −{pkg.discountPercent}%
                            </span>
                          )}
                          {pkg.popular && !pkg.isNew && !pkg.isOffer && pkg.discountPercent === 0 && (
                            <span className="chip chip-muted !px-1.5 !py-0 !text-[0.58rem]">POPULAR</span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}

      <div className="mt-12 flex flex-col items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:flex-row">
        <div>
          <p className="font-display text-sm font-semibold">Quer economizar em todos os pedidos?</p>
          <p className="mt-0.5 text-xs text-mist">
            Assinantes têm desconto automático no catálogo, aplicado no servidor.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={openCart} icon="cart">
            Ver carrinho
          </Button>
          <Link to="/planos" className="btn btn-primary btn-sm">
            Conhecer planos
          </Link>
        </div>
      </div>
    </div>
  );
}
