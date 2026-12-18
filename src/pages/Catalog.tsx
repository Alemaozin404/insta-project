import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { useApp, useCart, useToast } from "@/lib/store";
import { includedTax, money } from "@/lib/api";
import { useCopyPack } from "@/lib/copy";
import type { Category, PackageItem } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Alert, Button, EmptyState, Skeleton } from "@/components/ui";
import { useChannel } from "@/lib/channel";

type Sort = "recommended" | "price-asc" | "price-desc" | "popular";

const SORT_OPTIONS: { value: Sort; label: string }[] = [
  { value: "recommended", label: "Recomendado" },
  { value: "price-asc", label: "Menor preço" },
  { value: "price-desc", label: "Maior preço" },
  { value: "popular", label: "Mais populares" },
];

export default function Catalog() {
  const { boot, loading, error, refresh } = useApp();
  const { add, has } = useCart();
  const toast = useToast();
  const { openCart } = useOutletContext<{ openCart: () => void }>();
  const [params, setParams] = useSearchParams();
  const { isTiktok } = useChannel();

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("recommended");
  const [offersOnly, setOffersOnly] = useState(false);
  const [newOnly, setNewOnly] = useState(false);
  const [retrying, setRetrying] = useState(false);
  // só ativamos a revelação por scroll quando o navegador suporta e o usuário
  // não pediu menos movimento; caso contrário o conteúdo permanece visível
  // (decidido no primeiro render para não piscar conteúdo escondido)
  const [revealReady] = useState(
    () => typeof IntersectionObserver !== "undefined",
  );
  const [panelCompact, setPanelCompact] = useState(false);
  const firstCatPaint = useRef(true);

  const activeCat = params.get("cat") ?? "all";
  const categories: Category[] = boot?.catalog ?? [];

  useEffect(() => {
    if (boot) document.title = `Catálogo · ${boot.settings.platformName}`;
  }, [boot]);

  // recolhe o painel de filtros ao rolar para baixo, devolvendo espaço à lista
  useEffect(() => {
    const onScroll = () => setPanelCompact(window.scrollY > 90);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // A reconexão automática vive no store (uma tentativa por vez, a cada 20s,
  // compartilhada por toda a aplicação). Aqui não duplicamos o intervalo — o
  // botão abaixo continua servindo para tentar na hora.

  const retry = async () => {
    setRetrying(true);
    try {
      await refresh();
    } finally {
      setRetrying(false);
    }
  };

  // uma frase por ação, escolhida uma única vez por montagem desta seção
  const texts = useCopyPack([
    "catalog.offline.title",
    "catalog.offline.text",
    "catalog.offline.retry",
    "catalog.offline.home",
    "catalog.empty.title",
    "catalog.empty.text",
    "catalog.filters.clear",
    "catalog.whatsapp.missing",
  ] as const);


  // a digitação não espera a lista inteira filtrar: o termo acompanha com atraso
  // mínimo, mantendo o campo responsivo em catálogos maiores
  const deferredSearch = useDeferredValue(search);
  const term = deferredSearch.trim().toLowerCase();

  const visible = useMemo(() => {
    return categories
      .filter((c) => activeCat === "all" || c.slug === activeCat || c.id === activeCat)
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

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of categories) {
      map.set(
        c.id,
        c.products.reduce((acc, p) => acc + p.packages.length, 0),
      );
    }
    return map;
  }, [categories]);

  // revela cada seção assim que ela entra na tela (uma única vez por nó)
  useEffect(() => {
    if (!revealReady) return;
    const nodes = Array.from(
      document.querySelectorAll<HTMLElement>(".cine-root [data-reveal]:not(.is-in)"),
    );
    if (nodes.length === 0) return;

    const reveal = (node: HTMLElement) => {
      node.classList.add("is-in");
      observer.unobserve(node);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          reveal(entry.target as HTMLElement);
        }
      },
      { rootMargin: "0px 0px 10% 0px", threshold: 0 },
    );

    nodes.forEach((node) => observer.observe(node));

    // Fallback: se o observer não disparar para alguma seção (ex.: scroll
    // rápido/arrasto), revela todas após 1,5s para evitar conteúdo invisível.
    const fallback = window.setTimeout(() => {
      nodes.forEach((node) => {
        if (!node.classList.contains("is-in")) node.classList.add("is-in");
      });
      // Garante que os tiles individuais também fiquem visíveis.
      document.querySelectorAll<HTMLElement>(".cine-tile").forEach((tile) => {
        tile.style.opacity = "1";
        tile.style.transform = "none";
      });
    }, 1500);

    return () => {
      observer.disconnect();
      window.clearTimeout(fallback);
    };
  }, [revealReady, visible]);

  // ao trocar de categoria, conduz o olhar até a seção correspondente
  useEffect(() => {
    if (firstCatPaint.current) {
      firstCatPaint.current = false;
      return;
    }
    if (activeCat === "all") return;
    const target = categories.find((c) => c.slug === activeCat || c.id === activeCat);
    const node = target ? document.getElementById(`cat-${target.id}`) : null;
    if (!node) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  }, [activeCat, categories]);

  const sortPackages = (packages: PackageItem[]) => {
    const list = [...packages];
    if (sort === "price-asc") list.sort((a, b) => a.priceCents - b.priceCents);
    if (sort === "price-desc") list.sort((a, b) => b.priceCents - a.priceCents);
    if (sort === "popular")
      list.sort((a, b) => Number(b.popular) - Number(a.popular) || b.quantity - a.quantity);
    return list;
  };

  const setCategory = (value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set("cat", value);
    else next.delete("cat");
    setParams(next, { replace: true });
  };

  const clearFilters = () => {
    setSearch("");
    setOffersOnly(false);
    setNewOnly(false);
    const next = new URLSearchParams(params);
    next.delete("cat");
    setParams(next, { replace: true });
  };

  if (loading) {
    return (
      <div className="cine-root">
        <div className="container-x py-12">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="mt-6 h-14 w-72" />
          <Skeleton className="mt-4 h-5 w-80" />
          <Skeleton className="mt-10 h-24 w-full rounded-3xl" />
          <div className="cine-cards mt-8">
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
              <Skeleton key={i} className="h-36 rounded-2xl" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!boot) {
    return (
      <div className="container-x py-24">
        <div
          className="mx-auto max-w-md text-center"
          role="alert"
          aria-busy={retrying || undefined}
        >
          <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-pink/30 bg-pink/10">
            <Icon name="warning" className="h-7 w-7 text-pink" />
          </div>
          <h1 className="display text-3xl">{texts["catalog.offline.title"]}</h1>
          <p className="mt-4 text-white/70">{texts["catalog.offline.text"]}</p>
          {error && <p className="mt-2 text-sm text-mist">{error}</p>}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <Button loading={retrying} onClick={() => void retry()}>
              {texts["catalog.offline.retry"]}
            </Button>
            <Link to="/" className="btn btn-ghost btn-sm">
              {texts["catalog.offline.home"]}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const totalResults = visible.reduce(
    (acc, c) => acc + c.products.reduce((a, p) => a + p.packages.length, 0),
    0,
  );
  const planDiscount = boot.subscription?.discountPercent ?? 0;
  const filtersActive = Boolean(term) || offersOnly || newOnly || activeCat !== "all";

  return (
    <div className={`cine-root ${revealReady ? "cine-reveal-ready" : ""}`}>
      <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
        <defs>
          <filter id="cineWater" x="-20%" y="-20%" width="140%" height="140%">
            <feTurbulence type="fractalNoise" baseFrequency="0.012 0.018" numOctaves="2" seed="3" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="6" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>
      {/* fundo cinematográfico */}
      <div className="cine-backdrop" aria-hidden="true">
        <div className="cine-beam" />
        <div className="cine-orb cine-orb-violet" />
        <div className="cine-orb cine-orb-pink" />
        <div className="cine-orb cine-orb-flame" />
        <div className="cine-grid" />
      </div>

      <div className="container-x py-8 sm:py-12">
        {/* HERO */}
        <header className="cine-hero mb-8 sm:mb-10">
          <div className="flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0 max-w-2xl">
              <p className="cine-eyebrow">
                <span className="cine-eyebrow-line" />
                <span className="cine-eyebrow-dot" />
                Catálogo oficial
              </p>
              <h1 className="cine-title">
                <span className="block text-white">ESCOLHA</span>
                <span className="cine-title-soft block">O PODER.</span>
              </h1>
              <p className="cine-lead">
                {isTiktok
                  ? "Pacotes exclusivos para TikTok com preços calculados no servidor. Ofertas e cupons da aba TikTok aplicados no checkout."
                  : "Pacotes para Instagram com preços calculados no servidor. Descontos de assinatura aplicados automaticamente no valor final."}
              </p>
            </div>

            <div className="cine-stats">
              <div className="cine-stat">
                <span key={totalResults} className="cine-stat-value">
                  {totalResults}
                </span>
                <span className="cine-stat-label">pacotes</span>
              </div>
              {planDiscount > 0 && (
                <div className="cine-stat cine-stat-accent">
                  <span className="cine-stat-value">−{planDiscount}%</span>
                  <span className="cine-stat-label">assinante</span>
                </div>
              )}
            </div>
          </div>

          <div className="cine-hairline" />
        </header>

        {!boot.settings.whatsappConfigured && (
          <div className="mb-5">
            <Alert tone="warning">{texts["catalog.whatsapp.missing"]}</Alert>
          </div>
        )}

        {/* PAINEL DE COMANDO */}
        <section
          className={`cine-panel ${filtersActive ? "cine-panel-live" : ""} ${panelCompact ? "cine-panel-compact" : ""}`}
          aria-label="Pesquisa e filtros do catálogo"
        >
          <div className="cine-panel-water" aria-hidden="true" />
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
            <div className="cine-search">
              <Icon name="search" className="cine-search-icon" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Pesquisar serviço, quantidade…"
                className="cine-search-input"
                aria-label="Pesquisar no catálogo"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="cine-search-clear"
                  aria-label="Limpar pesquisa"
                >
                  <Icon name="close" className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as Sort)}
                className="cine-select w-full sm:w-auto"
                aria-label="Ordenar pacotes"
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setOffersOnly((v) => !v)}
                className={`cine-chip flex-1 justify-center sm:flex-none ${offersOnly ? "cine-chip-on" : ""}`}
                aria-pressed={offersOnly}
              >
                <Icon name="tag" className="h-3.5 w-3.5" /> Ofertas
              </button>

              <button
                type="button"
                onClick={() => setNewOnly((v) => !v)}
                className={`cine-chip flex-1 justify-center sm:flex-none ${newOnly ? "cine-chip-on" : ""}`}
                aria-pressed={newOnly}
              >
                <Icon name="spark" className="h-3.5 w-3.5" /> Novidades
              </button>
            </div>
          </div>

          <div className="cine-pills-wrap">
            <div className="cine-pills" role="group" aria-label="Filtrar por categoria">
              <button
                type="button"
                aria-pressed={activeCat === "all"}
                onClick={() => setCategory(null)}
                className={`cine-pill ${activeCat === "all" ? "cine-pill-on" : ""}`}
              >
                Todas
              </button>
              {categories.map((c) => {
                const isActive = activeCat === c.slug || activeCat === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setCategory(c.slug)}
                    className={`cine-pill ${isActive ? "cine-pill-on" : ""}`}
                  >
                    <Icon name={c.icon} className="h-3.5 w-3.5" />
                    {c.name}
                    {categoryCounts.get(c.id) ? (
                      <span className="cine-pill-count">{categoryCounts.get(c.id)}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          {/* leitores de tela recebem o resultado dos filtros sem ruído visual */}
          <p
            role="status"
            aria-live="polite"
            style={{
              position: "absolute",
              width: 1,
              height: 1,
              overflow: "hidden",
              clip: "rect(0 0 0 0)",
              whiteSpace: "nowrap",
            }}
          >
            {totalResults} {totalResults === 1 ? "pacote" : "pacotes"} em {visible.length}{" "}
            {visible.length === 1 ? "categoria" : "categorias"}
          </p>

          <div className="cine-meta">
            <span>
              <strong key={totalResults}>{totalResults}</strong>{" "}
              {totalResults === 1 ? "pacote" : "pacotes"}
            </span>
            <span className="cine-meta-sep" aria-hidden="true" />
            <span>
              <strong key={visible.length}>{visible.length}</strong>{" "}
              {visible.length === 1 ? "categoria" : "categorias"}
            </span>
            {filtersActive && (
              <button type="button" onClick={clearFilters} className="cine-meta-clear">
                <Icon name="close" className="h-3 w-3" /> {texts["catalog.filters.clear"]}
              </button>
            )}
          </div>
        </section>

        {/* CATEGORIAS / PRODUTOS */}
        {visible.length === 0 ? (
          <EmptyState
            icon="search"
            title={texts["catalog.empty.title"]}
            description={texts["catalog.empty.text"]}
            action={
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                {texts["catalog.filters.clear"]}
              </Button>
            }
          />
        ) : (
          <div key={activeCat} className="cine-flow space-y-10 sm:space-y-12 cine-tab-enter">
            {visible.map((cat, ci) => {
              const catTotal = cat.products.reduce((a, p) => a + p.packages.length, 0);
              const multiProduct = cat.products.length > 1;

              return (
                <section
                  key={cat.id}
                  className="cine-cat"
                  data-reveal
                  aria-labelledby={`cat-${cat.id}`}
                >
                  <div className="cine-cat-head">
                    <div className="cine-cat-icon">
                      <Icon name={cat.icon} className="h-5 w-5" />
                    </div>
                    <div className="cine-cat-text">
                      <h2 id={`cat-${cat.id}`} className="cine-cat-title">
                        {cat.name}
                      </h2>
                      {cat.description && <p className="cine-cat-desc">{cat.description}</p>}
                    </div>
                    <span className="cine-cat-count">
                      {catTotal} {catTotal === 1 ? "pacote" : "pacotes"}
                    </span>
                    <div className="cine-rule" aria-hidden="true" />
                  </div>

                  {cat.products.map((product) => (
                    <div key={product.id} className="mb-6 last:mb-0">
                      {multiProduct && (
                        <div className="cine-product-label">
                          <span className="cine-product-name">{product.name}</span>
                          <span className="cine-product-rule" aria-hidden="true" />
                        </div>
                      )}

                      <div className="cine-cards">
                        {sortPackages(product.packages).map((pkg, i) => {
                          const inCart = has(pkg.id);
                          const tax = includedTax(pkg.priceCents, boot.pricing.taxesPercent);
                          const oldPriceCents = Math.max(pkg.originalPriceCents ?? 0, pkg.basePriceCents);
                          const hasOldPrice = oldPriceCents > pkg.priceCents;
                          const savePercent = hasOldPrice
                            ? Math.round((1 - pkg.priceCents / oldPriceCents) * 100)
                            : 0;
                          const status = pkg.isOffer
                            ? { label: "OFERTA", tone: "flame" }
                            : pkg.isNew
                              ? { label: "NOVO", tone: "violet" }
                              : product.featured
                                ? { label: "RECOMENDADO", tone: "muted" }
                                : pkg.popular
                                  ? { label: "POPULAR", tone: "muted" }
                                  : null;

                          return (
                            <button
                              key={pkg.id}
                              type="button"
                              onClick={() => {
                                add(pkg.id, 1);
                                toast(
                                  `${pkg.quantity.toLocaleString("pt-BR")} ${cat.name.toLowerCase()} no carrinho.`,
                                  "success",
                                );
                              }}
                              style={{ animationDelay: `${Math.min(ci * 4 + i, 6) * 55}ms` }}
                              className={`cine-tile ${pkg.isOffer ? "cine-tile-offer" : ""}`}
                              aria-label={
                                inCart
                                  ? `Adicionar mais 1 de ${pkg.quantity} ${cat.name} por ${pkg.price}. Já está no carrinho.`
                                  : `Adicionar ${pkg.quantity} ${cat.name} por ${pkg.price}`
                              }
                            >
                              <span className="cine-tile-sheen" aria-hidden="true" />

                              <span className="cine-tile-top">
                                <span className="cine-qty">
                                  {pkg.quantity.toLocaleString("pt-BR")}
                                </span>
                                <span
                                  className={`cine-mark ${inCart ? "cine-mark-in" : "cine-mark-add"}`}
                                  aria-hidden="true"
                                >
                                  <Icon
                                    name={inCart ? "check" : "plus"}
                                    className="h-3.5 w-3.5"
                                    strokeWidth={inCart ? 3 : 2}
                                  />
                                </span>
                              </span>

                              <span className="cine-price">
                                {hasOldPrice && (
                                  <span className="cine-price-old">{money(oldPriceCents)}</span>
                                )}
                                <span className="cine-price-now">{pkg.price}</span>
                              </span>

                              {tax > 0 && (
                                <span className="block text-[0.55rem] leading-tight text-mist">
                                  Impostos incluídos: {money(tax)}
                                </span>
                              )}

                              {(status || hasOldPrice) && (
                                <span className="cine-badges">
                                  {status && (
                                    <span className={`cine-badge cine-badge-${status.tone}`}>
                                      {status.label}
                                    </span>
                                  )}
                                  {pkg.discountPercent > 0 ? (
                                    <span className="cine-badge cine-badge-green">
                                      −{pkg.discountPercent}%
                                    </span>
                                  ) : savePercent > 0 ? (
                                    <span className="cine-badge cine-badge-green">−{savePercent}%</span>
                                  ) : null}
                                </span>
                              )}

                              <span className="cine-tile-cta">
                                <Icon name="cart" className="h-3.5 w-3.5" />{" "}
                                {inCart ? "Adicionar mais" : "Adicionar"}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </section>
              );
            })}
          </div>
        )}

        {/* CONVERSÃO */}
        <section className="cine-cta" data-reveal>
          <div>
            <p className="cine-cta-title">Quer economizar em todos os pedidos?</p>
            <p className="cine-cta-text">
              Assinantes têm desconto automático no catálogo, aplicado no servidor.
            </p>
          </div>
          <div className="cine-cta-actions">
            <Button variant="ghost" size="sm" onClick={openCart} icon="cart">
              Ver carrinho
            </Button>
            <Link to="/planos" className="btn btn-primary btn-sm">
              Conhecer planos
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
