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
      <div className="relative min-h-screen overflow-hidden">
        <div className="container-x py-12">
          <Skeleton className="h-16 w-72" />
          <Skeleton className="mt-4 h-6 w-96" />
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <Skeleton key={i} className="h-72 rounded-3xl" />
            ))}
          </div>
        </div>
      </div>
    );
  }
  if (!boot) {
    return (
      <div className="container-x py-24">
        <div className="mx-auto max-w-md text-center">
          <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-pink/30 bg-pink/10">
            <Icon name="warning" className="h-7 w-7 text-pink" />
          </div>
          <h1 className="display text-3xl">Catálogo indisponível</h1>
          <p className="mt-4 text-white/70">
            A API do CINEFLUX não está acessível neste momento. Tente novamente em instantes.
          </p>
          <Link to="/" className="btn btn-primary mt-6">
            Voltar ao início
          </Link>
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
    <div className="relative min-h-screen overflow-hidden">
      {/* cinematic backdrop */}
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="cinema-orb cinema-orb-violet" />
        <div className="cinema-orb cinema-orb-pink" />
        <div className="cinema-orb cinema-orb-flame" />
        <div className="cinema-grid" />
      </div>

      <div className="container-x py-10 sm:py-16">
        {/* HERO */}
        <header className="relative mb-10 sm:mb-14">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-2xl">
              <p className="eyebrow mb-4 flex items-center gap-2">
                <span className="h-px w-8 bg-gradient-to-r from-violet to-transparent" />
                Catálogo oficial
              </p>
              <h1 className="display text-5xl leading-[0.9] sm:text-7xl lg:text-8xl">
                <span className="block text-white">ESCOLHA</span>
                <span className="block grad-text">O PODER.</span>
              </h1>
              <p className="mt-5 max-w-xl text-sm leading-relaxed text-mist sm:text-base">
                Pacotes para Instagram com preços calculados no servidor. Descontos de assinatura
                aplicados automaticamente no valor final.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="cinema-stat">
                <span className="cinema-stat-value">{totalResults}</span>
                <span className="cinema-stat-label">pacotes</span>
              </div>
              {planDiscount > 0 && (
                <div className="cinema-stat cinema-stat-green">
                  <span className="cinema-stat-value">−{planDiscount}%</span>
                  <span className="cinema-stat-label">assinante</span>
                </div>
              )}
            </div>
          </div>

          <div className="mt-8 h-px w-full bg-gradient-to-r from-transparent via-white/20 to-transparent" />
        </header>

        {!boot.settings.whatsappConfigured && (
          <div className="mb-6">
            <Alert tone="warning">
              O WhatsApp comercial ainda não foi configurado. Seus pedidos serão registrados normalmente, mas o
              redirecionamento automático ficará indisponível até a configuração no painel.
            </Alert>
          </div>
        )}

        {/* COMMAND CENTER */}
        <div className="cinema-bar sticky top-16 z-30 mb-10 sm:top-20">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Icon
                name="search"
                className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-mist"
              />
              <Input
                placeholder="Pesquisar serviço, quantidade…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="cinema-input pl-11"
                aria-label="Pesquisar no catálogo"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={sort}
                onChange={(e) => setSort(e.target.value as Sort)}
                aria-label="Ordenar"
                className="cinema-select"
              >
                <option value="recommended">Recomendado</option>
                <option value="price-asc">Menor preço</option>
                <option value="price-desc">Maior preço</option>
                <option value="popular">Mais populares</option>
              </Select>
              <button
                onClick={() => setOffersOnly((v) => !v)}
                className={`cinema-toggle ${offersOnly ? "cinema-toggle-on" : ""}`}
                aria-pressed={offersOnly}
              >
                <Icon name="tag" className="h-3.5 w-3.5" /> Ofertas
              </button>
              <button
                onClick={() => setNewOnly((v) => !v)}
                className={`cinema-toggle ${newOnly ? "cinema-toggle-on" : ""}`}
                aria-pressed={newOnly}
              >
                <Icon name="spark" className="h-3.5 w-3.5" /> Novidades
              </button>
            </div>
          </div>

          <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
            <button
              onClick={() => {
                params.delete("cat");
                setParams(params, { replace: true });
              }}
              className={`cinema-pill ${activeCat === "all" ? "cinema-pill-active" : ""}`}
            >
              Todas
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  params.set("cat", c.slug);
                  setParams(params, { replace: true });
                }}
                className={`cinema-pill ${activeCat === c.slug || activeCat === c.id ? "cinema-pill-active" : ""}`}
              >
                <Icon name={c.icon} className="h-3.5 w-3.5" /> {c.name}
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
          <div className="space-y-12">
            {visible.map((cat, ci) => (
              <section key={cat.id} className="cinema-section">
                <div className="mb-6 flex items-center gap-4">
                  <div className="cinema-cat-icon">
                    <Icon name={cat.icon} className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="display text-2xl sm:text-3xl">{cat.name}</h2>
                    <p className="text-xs text-mist">{cat.description}</p>
                  </div>
                  <div className="ml-auto hidden h-px flex-1 bg-gradient-to-r from-white/15 to-transparent sm:block" />
                </div>

                {cat.products.map((product) => (
                  <div key={product.id} className="mb-8">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="font-display text-lg font-semibold text-white">{product.name}</h3>
                        <p className="text-xs text-mist">{product.description}</p>
                      </div>
                      <span className="cinema-chip-muted">entrega via atendimento</span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                      {sortPackages(product.packages).map((pkg, i) => {
                        const inCart = has(pkg.id);
                        return (
                          <button
                            key={pkg.id}
                            onClick={() => {
                              add(pkg.id, 1);
                              toast(
                                `${pkg.quantity.toLocaleString("pt-BR")} ${cat.name.toLowerCase()} no carrinho.`,
                                "success",
                              );
                            }}
                            style={{ animationDelay: `${(ci * 4 + i) * 60}ms` }}
                            className="cinema-card group"
                            aria-label={`Adicionar ${pkg.quantity} ${cat.name} por ${pkg.price}`}
                          >
                            {/* glow layer */}
                            <span className="cinema-card-glow" />

                            <div className="relative flex items-start justify-between">
                              <span className="cinema-qty">{pkg.quantity.toLocaleString("pt-BR")}</span>
                              {inCart ? (
                                <span className="cinema-check">
                                  <Icon name="check" className="h-3.5 w-3.5" strokeWidth={3} />
                                </span>
                              ) : (
                                <span className="cinema-plus">
                                  <Icon name="plus" className="h-3.5 w-3.5" />
                                </span>
                              )}
                            </div>

                            <div className="relative mt-3">
                              {pkg.discountPercent > 0 && (
                                <p className="text-[0.7rem] text-mist line-through">{pkg.basePrice}</p>
                              )}
                              <p className="cinema-price">{pkg.price}</p>
                            </div>

                            <div className="relative mt-3 flex flex-wrap gap-1.5">
                              {pkg.isOffer && <span className="cinema-badge cinema-badge-flame">OFERTA</span>}
                              {pkg.isNew && <span className="cinema-badge cinema-badge-violet">NOVO</span>}
                              {pkg.discountPercent > 0 && (
                                <span className="cinema-badge cinema-badge-green">−{pkg.discountPercent}%</span>
                              )}
                              {pkg.popular && !pkg.isNew && !pkg.isOffer && pkg.discountPercent === 0 && (
                                <span className="cinema-badge cinema-badge-muted">POPULAR</span>
                              )}
                            </div>

                            <div className="cinema-add-hint">
                              <Icon name="cart" className="h-3.5 w-3.5" /> Adicionar
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </section>
            ))}
          </div>
        )}

        <div className="cinema-cta mt-14">
          <div>
            <p className="font-display text-lg font-bold">Quer economizar em todos os pedidos?</p>
            <p className="mt-1 text-sm text-mist">
              Assinantes têm desconto automático no catálogo, aplicado no servidor.
            </p>
          </div>
          <div className="flex gap-3">
            <Button variant="ghost" size="sm" onClick={openCart} icon="cart">
              Ver carrinho
            </Button>
            <Link to="/planos" className="btn btn-primary btn-sm">
              Conhecer planos
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
