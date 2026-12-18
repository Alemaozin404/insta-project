import { useMemo, useState } from "react";
import { Link, useNavigate, useOutletContext } from "react-router-dom";
import { useApp, useCart, useToast } from "@/lib/store";
import { includedTax, money } from "@/lib/api";
import { Icon, InstagramIcon, TikTokIcon } from "@/components/icons";
import { useChannel } from "@/lib/channel";
import { Button, SectionHead, Skeleton } from "@/components/ui";

export default function Home() {
  const { boot, loading } = useApp();
  const { add } = useCart();
  const { openCart } = useOutletContext<{ openCart: () => void }>();
  const toast = useToast();
  const navigate = useNavigate();
  const { isTiktok, setChannel } = useChannel();

  const switchChannel = (next: "instagram" | "tiktok") => {
    setChannel(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (window.location.pathname === "/tiktok") navigate("/");
  };

  const [activeCategory, setActiveCategory] = useState(0);
  const categories = boot?.catalog ?? [];
  const cat = categories[activeCategory] ?? categories[0];
  const featuredPackages = useMemo(() => cat?.products.flatMap((p) => p.packages) ?? [], [cat]);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedPackage =
    featuredPackages.find((p) => p.id === selected) ?? featuredPackages[Math.floor(featuredPackages.length / 3)] ?? featuredPackages[0];

  if (loading) return <HomeSkeleton />;
  if (!boot) {
    return (
      <section className="relative overflow-hidden pb-16 pt-10 sm:pb-24 sm:pt-16">
        <div className="container-x relative">
          <h1 className="display hero-title-gradient text-[2.6rem] leading-[0.92] sm:text-6xl">postsallay</h1>
          <p className="mt-6 max-w-xl text-[0.95rem] leading-relaxed text-white/70 sm:text-base">
            {isTiktok
              ? "Serviços para TikTok com entrega rápida e segura. A plataforma completa está disponível quando o backend estiver conectado."
              : "Serviços para Instagram com entrega rápida e segura. A plataforma completa está disponível quando o backend estiver conectado."}
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link to="/catalogo" className="btn btn-primary btn-lg">EXPLORAR CATÁLOGO</Link>
            <Link to="/planos" className="btn btn-ghost btn-lg">CONHECER PLANOS</Link>
          </div>
        </div>
      </section>
    );
  }

  const settings = boot.settings;
  const allPackages = categories.flatMap((c) => c.products.flatMap((p) => p.packages));
  const cheapestPackage = allPackages.reduce(
    (min, pkg) => (pkg.priceCents < min.priceCents ? pkg : min),
    allPackages[0],
  );
  const cheapest = cheapestPackage?.price ?? "—";

  const addFeatured = () => {
    if (!selectedPackage) return;
    add(selectedPackage.id, 1);
    toast(`${selectedPackage.quantity.toLocaleString("pt-BR")} adicionado ao carrinho.`, "success");
    openCart();
  };

  return (
    <div>
      {/* ---------------------------------- hero --------------------------------- */}
      <section className="relative overflow-hidden pb-16 pt-10 sm:pb-24 sm:pt-16">
        <div className="ring-glow left-[-10%] top-[-10%] h-72 w-72 bg-violet/40 sm:h-96 sm:w-96" />
        <div className="ring-glow right-[-5%] top-[20%] h-64 w-64 bg-pink/30 sm:h-80 sm:w-80" />

        <div className="container-x relative grid items-center gap-12 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14">
          <div>
            {!isTiktok ? (
              <button type="button" onClick={() => switchChannel("tiktok")} className="tt-cta mb-5">
                <TikTokIcon className="h-4 w-4" />
                ENTRAR NA ABA TIKTOK
                <Icon name="arrowRight" className="h-4 w-4" />
              </button>
            ) : (
              <button type="button" onClick={() => switchChannel("instagram")} className="tt-switch tt-switch-on mb-5">
                <InstagramIcon className="h-4 w-4" />
                Voltar para a aba Instagram
              </button>
            )}

            <div className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/5 px-3.5 py-1.5 text-[0.68rem] font-semibold uppercase tracking-[0.12em] text-white/75 backdrop-blur">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#5ee7b0] opacity-70" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#5ee7b0]" />
              </span>
              {isTiktok ? "SERVIÇOS PARA TIKTOK" : settings.heroEyebrow || "SERVIÇOS PARA INSTAGRAM"}
            </div>

            <h1 className="display hero-title-gradient mt-6 text-[2.2rem] leading-[0.92] sm:text-5xl lg:text-[4.2rem]">
              {isTiktok ? "IMPULSIONE SUA PRESENÇA NO TIKTOK." : settings.heroTitle}
            </h1>

            <p className="mt-6 max-w-xl text-[0.95rem] leading-relaxed text-white/70 sm:text-base">
              {isTiktok
                ? "Serviços para seguidores, curtidas e visualizações no TikTok, com preços, ofertas e cupons exclusivos da aba TikTok."
                : settings.heroSubtitle}
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link to="/catalogo" className="btn btn-primary btn-lg">
                {isTiktok ? "EXPLORAR CATÁLOGO TIKTOK" : settings.heroPrimaryLabel || "EXPLORAR CATÁLOGO"}
                <Icon name="arrowRight" className="h-4 w-4" />
              </Link>
              <Link to="/planos" className="btn btn-ghost btn-lg">
                {settings.heroSecondaryLabel || "CONHECER PLANOS"}
              </Link>
            </div>

            <div className="mt-10 grid max-w-lg grid-cols-2 gap-4 border-t border-white/8 pt-6 sm:grid-cols-3">
              {[
                { label: "A partir de", value: cheapest },
                {
                  label: "Desconto assinante",
                  value: `até ${Math.max(...boot.plans.map((p) => p.discountPercent), 0)}%`,
                },
                { label: "Pedido com código", value: "100% rastreável" },
              ].map((item) => (
                <div key={item.label}>
                  <p className="font-display text-sm font-bold text-white sm:text-base">{item.value}</p>
                  <p className="mt-0.5 text-[0.66rem] uppercase tracking-wider text-mist">{item.label}</p>
                </div>
              ))}
            </div>
          </div>

          {/* live order card */}
          <div className="relative">
            <div className="absolute -inset-6 rounded-[2.5rem] bg-gradient-to-br from-violet/25 via-pink/15 to-transparent blur-2xl" />
            <div className="glass relative rounded-[1.75rem] p-5 shadow-[0_45px_120px_-40px_rgba(129,46,255,.75)] sm:p-6">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <p className="text-[0.62rem] uppercase tracking-[0.22em] text-mist">Pedido rápido</p>
                  <p className="mt-1 font-display text-base font-bold">Monte seu pacote</p>
                </div>
                <span className="chip chip-green">
                  <Icon name="shield" className="h-3 w-3" /> Preço do servidor
                </span>
              </div>

              <div className="mb-4 flex flex-wrap gap-1.5">
                {categories.map((c, i) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      setActiveCategory(i);
                      setSelected(null);
                    }}
                    className={`rounded-full px-3 py-1.5 text-[0.7rem] font-semibold transition ${
                      i === activeCategory
                        ? "bg-white text-ink"
                        : "border border-white/10 bg-white/5 text-white/70 hover:bg-white/10"
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                {featuredPackages.slice(0, 4).map((pkg) => {
                  const active = selectedPackage?.id === pkg.id;
                  return (
                    <button
                      key={pkg.id}
                      onClick={() => setSelected(pkg.id)}
                      className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
                        active
                          ? "border-pink/50 bg-pink/10"
                          : "border-white/8 bg-black/20 hover:border-white/20"
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                            active ? "border-pink bg-pink" : "border-white/25"
                          }`}
                        >
                          {active && <Icon name="check" className="h-2.5 w-2.5 text-white" strokeWidth={3.5} />}
                        </span>
                        <span className="text-[0.82rem] font-medium">
                          {pkg.quantity.toLocaleString("pt-BR")}{" "}
                          <span className="text-mist">{cat.name.toLowerCase()}</span>
                        </span>
                      </span>
                      <span className="text-right">
                        {(() => {
                          const oldPriceCents = Math.max(pkg.originalPriceCents ?? 0, pkg.basePriceCents);
                          return oldPriceCents > pkg.priceCents ? (
                            <span className="mr-2 text-[0.65rem] text-mist line-through">{money(oldPriceCents)}</span>
                          ) : null;
                        })()}
                        <span className="font-display text-[0.82rem] font-bold">{pkg.price}</span>
                        {includedTax(pkg.priceCents, boot.pricing.taxesPercent) > 0 && (
                          <span className="mt-0.5 block text-[0.55rem] font-normal text-mist">
                            Impostos incluídos: {money(includedTax(pkg.priceCents, boot.pricing.taxesPercent))}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-white/8 pt-4">
                <div>
                  <p className="text-[0.62rem] uppercase tracking-wider text-mist">Total do pacote</p>
                  <p className="font-display text-xl font-bold">{selectedPackage?.price ?? "—"}</p>
                </div>
                <Button size="sm" onClick={addFeatured} iconRight="arrowRight">
                  Adicionar
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* -------------------------------- marquee -------------------------------- */}
      <div className="relative overflow-hidden border-y border-white/8 bg-white/[0.02] py-3">
        <div className="marquee-track gap-10">
          {[...categories, ...categories, ...categories, ...categories].map((c, i) => (
            <span key={`${c.id}-${i}`} className="flex items-center gap-2 whitespace-nowrap text-[0.7rem] uppercase tracking-[0.25em] text-white/35">
              <Icon name={c.icon} className="h-3 w-3" />
              {c.name}
              <span className="text-pink/60">✦</span>
            </span>
          ))}
        </div>
      </div>

      {/* -------------------------------- services -------------------------------- */}
      <section id="servicos" className="container-x py-16 sm:py-24">
        <SectionHead
          eyebrow={isTiktok ? "Catálogo TikTok" : "Catálogo"}
          title={
            <>
              Escolha o que <span className="grad-text">impulsionar</span>
            </>
          }
          description={
            isTiktok
              ? "Pacotes exclusivos para TikTok, com preços próprios, ofertas e cupons da aba TikTok."
              : "Pacotes organizados por objetivo, com preços atualizados em tempo real e desconto automático para assinantes."
          }
          action={
            <Link to="/catalogo" className="btn btn-ghost btn-sm shrink-0">
              Ver todos os pacotes <Icon name="arrowUpRight" className="h-3.5 w-3.5" />
            </Link>
          }
        />

        <div className="grid gap-4 md:grid-cols-3">
          {categories.map((c) => {
            const categoryPackages = c.products.flatMap((p) => p.packages);
            const cheapestInCategory = categoryPackages.reduce(
              (min, pkg) => (pkg.priceCents < min.priceCents ? pkg : min),
              categoryPackages[0],
            );
            const count = c.products.reduce((acc, p) => acc + p.packages.length, 0);
            return (
              <Link key={c.id} to={`/catalogo?cat=${c.slug}`} className="card card-hover group overflow-hidden p-6">
                <div className="flex items-start justify-between">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-gradient-to-br from-violet/30 to-pink/20 text-white">
                    <Icon name={c.icon} className="h-5 w-5" />
                  </div>
                  <span className="chip chip-muted">{count} pacotes</span>
                </div>
                <h3 className="mt-5 font-display text-xl font-bold">{c.name}</h3>
                <p className="mt-2 min-h-10 text-sm leading-relaxed text-mist">{c.description}</p>
                <div className="mt-5 flex items-end justify-between border-t border-white/8 pt-4">
                  <div>
                    <p className="text-[0.62rem] uppercase tracking-wider text-mist">a partir de</p>
                    <p className="font-display text-lg font-bold">{cheapestInCategory?.price ?? "—"}</p>
                  </div>
                  <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 transition group-hover:border-pink/40 group-hover:bg-pink/15">
                    <Icon name="arrowUpRight" className="h-4 w-4" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* ------------------------------- advantages ------------------------------- */}
      <section className="container-x pb-16 sm:pb-24">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: "shield", title: "Preço calculado no servidor", text: "Cupons, descontos e totais são recalculados na confirmação. Nada depende do navegador." },
            {
              icon: "at",
              title: isTiktok ? "TikTok obrigatório" : "Instagram obrigatório",
              text: "Todo pedido exige um @ válido, com regras contra alterações abusivas.",
            },
            { icon: "box", title: "Pedido rastreável", text: "Cada pedido recebe um código único, data e histórico de status." },
            { icon: "clock", title: "Atendimento humano", text: "Você é levado ao WhatsApp comercial com todos os dados do pedido preenchidos." },
          ].map((item, i) => (
            <div key={item.title} className="card p-5" style={{ animation: `floatIn .6s ${i * 0.06}s both` }}>
              <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-[#d9c2ff]">
                <Icon name={item.icon} className="h-4.5 w-4.5" />
              </div>
              <h3 className="font-display text-[0.95rem] font-semibold leading-snug">{item.title}</h3>
              <p className="mt-2 text-[0.8rem] leading-relaxed text-mist">{item.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ---------------------------------- plans -------------------------------- */}
      <section className="container-x pb-16 sm:pb-24" id="planos">
        <SectionHead
          align="center"
          eyebrow="Assinaturas"
          title={
            <>
              Desconto todo mês, <span className="grad-text">sem complicação</span>
            </>
          }
          description="Assine e o catálogo passa a mostrar seus preços automaticamente, sempre validados no servidor."
        />

        <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-2">
          {boot.plans.map((plan) => (
            <div
              key={plan.id}
              className={`relative overflow-hidden rounded-3xl border p-6 sm:p-7 ${
                plan.highlight
                  ? "border-pink/40 bg-gradient-to-br from-violet/20 via-plum/60 to-ink shadow-[0_40px_100px_-40px_rgba(241,47,155,.7)]"
                  : "border-white/10 bg-white/[0.03]"
              }`}
            >
              {plan.highlight && <div className="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-pink/25 blur-3xl" />}
              <div className="relative">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-lg font-bold">{plan.name}</h3>
                  {plan.badge && <span className="chip chip-pink">{plan.badge}</span>}
                </div>
                <p className="mt-1 min-h-9 text-xs text-mist">{plan.tagline}</p>
                <div className="mt-4 flex items-end gap-1.5">
                  <span className="font-display text-4xl font-extrabold">{plan.price}</span>
                  <span className="pb-1.5 text-xs text-mist">/mês</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-2">
                  <div className="chip chip-violet">{plan.discountPercent}% off no catálogo elegível</div>
                  <div className="chip chip-green">Seguro de reposição {plan.insurancePercent}% incluso</div>
                </div>
                <ul className="mt-5 space-y-2.5">
                  {plan.benefits.map((b) => (
                    <li key={b} className="flex items-start gap-2.5 text-[0.82rem] text-white/75">
                      <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5ee7b0]" strokeWidth={2.5} />
                      {b}
                    </li>
                  ))}
                </ul>
                <Link
                  to={`/planos?plano=${plan.slug}`}
                  className={`btn btn-block mt-6 ${plan.highlight ? "btn-primary" : "btn-ghost"}`}
                >
                  {boot.subscription?.planId === plan.id ? "Seu plano atual" : "Assinar " + plan.name}
                </Link>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-4 text-center text-[0.7rem] text-mist">
          A assinatura é ativada somente após confirmação de pagamento pela equipe. Nenhuma cobrança automática é
          feita pela plataforma.
        </p>
      </section>

      {/* --------------------------------- offers -------------------------------- */}
      <section className="container-x pb-16 sm:pb-24">
        <SectionHead
          eyebrow="Ofertas"
          title={
            <>
              Ofertas em <span className="grad-text">destaque</span>
            </>
          }
          description={
            isTiktok
              ? "Ofertas e campanhas ativas da aba TikTok."
              : "Campanhas ativas no momento, criadas pela administração da plataforma."
          }
        />

        {boot.promotions.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
            <div className="rounded-2xl border border-white/10 bg-white/5 p-3 text-white/50">
              <Icon name="tag" className="h-6 w-6" />
            </div>
            <p className="text-sm text-mist">
              Nenhuma campanha de oferta está ativa agora. Confira o catálogo para ver os preços atuais.
            </p>
            <Link to="/catalogo" className="btn btn-ghost btn-sm mt-1">
              Ver catálogo
            </Link>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {boot.promotions.map((promo) => (
              <Link key={promo.id} to={`/catalogo${promo.categoryId ? `?cat=${promo.categoryId}` : ""}`} className="card card-hover p-5">
                <div className="flex items-center justify-between">
                  <span className="chip chip-flame">
                    <Icon name="zap" className="h-3 w-3" /> {promo.discountPercent}% OFF
                  </span>
                  {promo.endsAt && <span className="text-[0.66rem] text-mist">até {promo.endsAt.slice(0, 10)}</span>}
                </div>
                <h3 className="mt-4 font-display text-lg font-bold">{promo.name}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-mist">{promo.description || promo.bannerText}</p>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* ----------------------------------- faq --------------------------------- */}
      <section className="container-x pb-16 sm:pb-24">
        <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr]">
          <div>
            <p className="eyebrow mb-3">Dúvidas</p>
            <h2 className="display text-3xl sm:text-4xl">
              Perguntas <span className="grad-text">frequentes</span>
            </h2>
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-mist">
              Tudo o que você precisa saber antes de fazer seu pedido. Precisa de algo específico? Fale com o
              atendimento.
            </p>
            <a href={`mailto:${settings.supportEmail}`} className="btn btn-ghost btn-sm mt-5">
              <Icon name="mail" className="h-4 w-4" /> Falar por e-mail
            </a>
          </div>

          <div className="space-y-3">
            {boot.faq.map((item, i) => (
              <details key={item.q} className="group rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4" open={i === 0}>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4">
                  <span className="text-[0.9rem] font-medium">{item.q}</span>
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/15 text-white/60 transition group-open:rotate-180">
                    <Icon name="chevronDown" className="h-3.5 w-3.5" />
                  </span>
                </summary>
                <p className="mt-3 text-[0.85rem] leading-relaxed text-mist">{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* ----------------------------------- cta --------------------------------- */}
      <section className="container-x pb-8">
        <div className="relative overflow-hidden rounded-[2rem] border border-white/10 bg-gradient-to-br from-violet/25 via-plum/70 to-ink px-6 py-12 text-center sm:px-12 sm:py-16">
          <div className="absolute -left-16 top-0 h-52 w-52 rounded-full bg-violet/30 blur-3xl" />
          <div className="absolute -right-10 bottom-0 h-52 w-52 rounded-full bg-pink/25 blur-3xl" />
          <div className="relative mx-auto max-w-xl">
            <p className="eyebrow mb-3">Comece agora</p>
            <h2 className="display text-3xl sm:text-4xl">Sua próxima campanha começa aqui.</h2>
            <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-white/70">
              Escolha um pacote, confirme seu @ e receba o atendimento com o pedido já registrado.
            </p>
            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              <Link to="/catalogo" className="btn btn-primary btn-lg">
                Explorar catálogo
              </Link>
              <Link to="/criar-conta" className="btn btn-ghost btn-lg">
                Criar conta gratuita
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="container-x py-16">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="mt-6 h-16 w-full max-w-2xl" />
      <Skeleton className="mt-3 h-16 w-full max-w-xl" />
      <Skeleton className="mt-4 h-5 w-80" />
      <div className="mt-10 flex gap-3">
        <Skeleton className="h-12 w-48 rounded-full" />
        <Skeleton className="h-12 w-40 rounded-full" />
      </div>
      <div className="mt-14 grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-56 rounded-3xl" />
        ))}
      </div>
    </div>
  );
}
