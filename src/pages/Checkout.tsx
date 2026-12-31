import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError, includedTax, money } from "@/lib/api";
import { useApp, useCart, useToast } from "@/lib/store";
import { Icon, WhatsAppIcon } from "@/components/icons";
import { Alert, Button, EmptyState, Field, Input, Modal, Skeleton } from "@/components/ui";
import { clearReferral, readReferral, readReferralAffiliate } from "@/lib/referral";
import { useChannel } from "@/lib/channel";
import { track } from "@/lib/track";

type Preview = {
  ok: boolean;
  error?: string;
  subtotal?: string;
  planDiscount?: string;
  planDiscountPercent?: number;
  couponDiscount?: string;
  couponCode?: string | null;
  couponHint?: string | null;
  offerName?: string | null;
  offerPercent?: number;
  offerDiscount?: string;
  offerDiscountCents?: number;
  total?: string;
  totalCents?: number;
  insuranceCents?: number;
  insurancePercent?: number;
  planName?: string | null;
  items?: {
    packageId: string;
    categoryName: string;
    productName: string;
    quantity: number;
    unitBase: string;
    unitFinal: string;
    lineTotal: string;
  }[];
};

export default function Checkout() {
  const { boot, loading, refresh } = useApp();
  const { lines, clear } = useCart();
  const toast = useToast();
  const navigate = useNavigate();
  const { isTiktok } = useChannel();
  const network = isTiktok ? "TikTok" : "Instagram";

  const [searchParams] = useSearchParams();
  const urlCoupon = (searchParams.get("cupom") ?? "").trim().toUpperCase();
  const referralCoupon = readReferral();
  const referralAffiliate = readReferralAffiliate();
  // O cupom do link do colaborador entra sozinho; o código digitado na URL manda.
  const presetCoupon = urlCoupon || referralCoupon;
  const fromReferral = !urlCoupon && !!referralCoupon;

  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [coupon, setCoupon] = useState(presetCoupon);
  const [appliedCoupon, setAppliedCoupon] = useState(presetCoupon);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gateOpen, setGateOpen] = useState(false);
  const [instagram, setInstagram] = useState("");
  const [savingIg, setSavingIg] = useState(false);
  const [insurance, setInsurance] = useState(false);

  const itemsKey = useMemo(
    () => lines.map((l) => `${l.pkg.id}:${l.qty}`).join(","),
    [lines],
  );
  const items = useMemo(
    () => lines.map((l) => ({ packageId: l.pkg.id, quantity: l.qty })),
    [lines],
  );

  const requestRef = useRef(0);
  // Chave estável por tentativa de checkout: o servidor reaproveita o pedido
  // já criado em vez de registrar duplicatas em cliques repetidos.
  const orderKeyRef = useRef<string>("");

  const runPreview = async (couponCode: string) => {
    if (!boot?.user || items.length === 0) return;
    const ticket = ++requestRef.current;
    setPreviewing(true);
    try {
      const data = await api<Preview>("/orders/preview", {
        method: "POST",
        body: { items, couponCode, insurance },
      });
      if (ticket !== requestRef.current) return;
      setPreview(data);
      if (data.ok) setError(null);
      else if (couponCode) setError(data.error ?? null);
    } catch (err) {
      if (ticket !== requestRef.current) return;
      setError(err instanceof ApiError ? err.message : "Falha ao calcular o resumo.");
    } finally {
      if (ticket === requestRef.current) setPreviewing(false);
    }
  };

  useEffect(() => {
    if (!boot?.user || items.length === 0) return;
    const timer = window.setTimeout(() => void runPreview(appliedCoupon), 220);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, appliedCoupon, boot?.user?.id, insurance]);

  // Registra a chegada ao checkout: se o pedido não for criado, o admin pode
  // retomar o cliente com um lembrete.
  const userId = boot?.user?.id ?? null;
  useEffect(() => {
    if (!userId || items.length === 0) return;
    const timer = window.setTimeout(() => {
      void api("/checkout/touch", {
        method: "POST",
        body: { items, channel: isTiktok ? "tiktok" : "instagram" },
      }).catch(() => {});
    }, 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, itemsKey, isTiktok]);

  useEffect(() => {
    track("checkout_view", { path: "/checkout" });
  }, []);

  const confirm = async () => {
    if (!boot?.user) {
      navigate(`/entrar?next=${encodeURIComponent("/checkout")}`);
      return;
    }
    if (!boot.user.instagram) {
      setGateOpen(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    if (!orderKeyRef.current) orderKeyRef.current = crypto.randomUUID();
    try {
      const res = await api<{ order: { code: string }; whatsappUrl: string | null; whatsappConfigured: boolean }>(
        "/orders",
        {
          method: "POST",
          body: {
            items,
            couponCode: appliedCoupon,
            idempotencyKey: orderKeyRef.current,
            insurance,
            affiliateCode: referralAffiliate || undefined,
          },
        },
      );
      clear();
      clearReferral();
      void refresh();
      navigate(`/pedido/${res.order.code}`, {
        replace: true,
        state: { whatsappUrl: res.whatsappUrl },
      });
    } catch (err) {
      if (err instanceof ApiError && err.details?.code === "instagram_required") {
        setGateOpen(true);
      } else {
        setError(err instanceof ApiError ? err.message : "Não foi possível registrar o pedido.");
        toast(err instanceof ApiError ? err.message : "Erro ao registrar pedido.", "error");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const saveInstagram = async () => {
    setSavingIg(true);
    try {
      await api("/auth/instagram", { method: "PATCH", body: { instagram } });
      await refresh();
      setGateOpen(false);
      toast("Instagram salvo. Você já pode confirmar o pedido.", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível salvar.", "error");
    } finally {
      setSavingIg(false);
    }
  };

  if (loading || !boot) {
    return (
      <div className="container-x py-14">
        <Skeleton className="h-10 w-56" />
        <div className="mt-8 grid gap-6 lg:grid-cols-[1.3fr_0.7fr]">
          <Skeleton className="h-80 rounded-3xl" />
          <Skeleton className="h-80 rounded-3xl" />
        </div>
      </div>
    );
  }

  if (!boot.user) {
    return (
      <div className="container-x py-16">
        <div className="mx-auto max-w-md">
          <EmptyState
            icon="lock"
            title="Entre para finalizar seu pedido"
            description="Seu carrinho fica salvo. Faça login ou crie uma conta para confirmar o pedido e registrar seu @."
            action={
              <div className="flex flex-col gap-2 sm:flex-row">
                <Link to="/entrar?next=/checkout" className="btn btn-primary">
                  Entrar
                </Link>
                <Link to="/criar-conta?next=/checkout" className="btn btn-ghost">
                  Criar conta
                </Link>
              </div>
            }
          />
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="container-x py-14">
        <Skeleton className="h-12 w-80" />
        <Skeleton className="mt-6 h-96 w-full rounded-3xl" />
      </div>
    );
  }
  if (!boot) {
    return (
      <div className="container-x py-20">
        <div className="mx-auto max-w-md text-center">
          <h1 className="display text-3xl">Checkout indisponível</h1>
          <p className="mt-4 text-bark/70">
            A API do postsallay não está acessível neste momento. Tente novamente em instantes.
          </p>
          <Link to="/" className="btn btn-primary mt-6">Voltar ao início</Link>
        </div>
      </div>
    );
  }

  if (lines.length === 0) {
    return (
      <div className="container-x py-16">
        <div className="mx-auto max-w-md">
          <EmptyState
            icon="cart"
            title="Seu carrinho está vazio"
            description="Escolha um pacote no catálogo para montar seu pedido."
            action={
              <Link to="/catalogo" className="btn btn-primary">
                Explorar catálogo
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const pixEnabled = !!boot.settings.pixEnabled;
  const planSlug = boot.subscription?.planSlug ?? null;
  const deliveryCfg = boot.pricing?.deliveryHours;
  const deliveryHours =
    (planSlug ? deliveryCfg?.byPlanSlug?.[planSlug] : undefined) ?? deliveryCfg?.withoutPlan ?? 24;

  return (
    <div className="container-x py-10 sm:py-14">
      <div className="mb-8">
        <Link to="/catalogo" className="mb-4 inline-flex items-center gap-1.5 text-xs text-mist hover:text-bark">
          <Icon name="chevronRight" className="h-3.5 w-3.5 rotate-180" /> Continuar comprando
        </Link>
        <h1 className="display text-3xl sm:text-4xl">
          Finalizar <span className="grad-text">pedido</span>
        </h1>
        <p className="mt-2 text-sm text-mist">Confira os itens, aplique o cupom e confirme seus dados.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
        <div className="space-y-4">
          {/* items */}
          <div className="card p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold">Itens do pedido</h2>
              <span className="chip chip-muted">{lines.length} item(ns)</span>
            </div>
            <ul className="divide-y divide-white/8">
              {lines.map((line) => (
                <li key={line.pkg.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-vetiver/10 bg-vetiver/5 text-[0.7rem] font-bold">
                      {line.qty}×
                    </div>
                    <div>
                      <p className="text-[0.85rem] font-semibold">
                        {line.pkg.quantity.toLocaleString("pt-BR")} {line.categoryName.toLowerCase()}
                      </p>
                      <p className="text-[0.7rem] text-mist">{line.productName}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    {Math.max(line.pkg.originalPriceCents ?? 0, line.pkg.basePriceCents) > line.pkg.priceCents && (
                      <p className="text-[0.68rem] text-mist line-through">
                        {money(Math.max(line.pkg.originalPriceCents ?? 0, line.pkg.basePriceCents) * line.qty)}
                      </p>
                    )}
                    <p className="font-display text-sm font-bold">
                      {money(line.pkg.priceCents * line.qty)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {/* perfil de entrega */}
          <div className="card p-5">
            <h2 className="mb-1 font-display text-sm font-semibold">Perfil de entrega</h2>
            <p className="mb-4 text-[0.72rem] text-mist">
              O serviço é aplicado neste identificador. Confira antes de confirmar.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <Field label={`@ do ${network}`} htmlFor="checkout-instagram">
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mist">@</span>
                    <Input
                      id="checkout-instagram"
                      defaultValue={boot.user.instagram ?? ""}
                      onChange={(e) => setInstagram(e.target.value.replace(/^@/, ""))}
                      className="pl-8"
                      placeholder="seu.perfil"
                    />
                  </div>
                </Field>
              </div>
              <Button
                variant="ghost"
                onClick={() => {
                  if (!instagram.trim()) {
                    toast(`Digite seu @ do ${network}.`, "error");
                    return;
                  }
                  void saveInstagram();
                }}
                loading={savingIg}
              >
                Atualizar @
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-[0.7rem] text-mist">
              <span className="chip chip-green">
                <Icon name="checkCircle" className="h-3 w-3" /> Conta: {boot.user.email}
              </span>
              {boot.user.instagram && <span className="chip">@{boot.user.instagram}</span>}
            </div>
          </div>

          {/* insurance */}
          <div className="card p-5">
            <h2 className="mb-1 font-display text-sm font-semibold">Seguro de reposição</h2>
            <p className="mb-4 text-[0.72rem] text-mist">
              Sem plano ativo, podem ocorrer quedas em uma porcentagem dos pedidos. O seguro de reposição cobre a
                             reposição caso ocorra queda, custando {preview?.insurancePercent ?? 15}% do valor do pedido.
            </p>
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-vetiver/10 bg-vetiver/5 p-3">
              <div className="flex items-center gap-3">
                <Icon name="shield" className="h-4 w-4 text-[#8FC7A4]" />
                <div>
                  <p className="text-[0.8rem] font-semibold">
                    Adicionar seguro de reposição{" "}
                    {preview?.totalCents ? `— ${money(Math.round(preview.totalCents * (preview?.insurancePercent ?? 15) / 100))}` : ""}
                  </p>
                  <p className="text-[0.68rem] text-mist">Reposição garantida em caso de queda do serviço.</p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={insurance}
                onChange={(e) => setInsurance(e.target.checked)}
                className="h-4 w-4 accent-[#8FC7A4]"
                aria-label="Adicionar seguro de reposição"
              />
            </label>
          </div>

          {/* coupon */}
          <div className="card p-5">
            <h2 className="mb-1 font-display text-sm font-semibold">Cupom de desconto</h2>
            <p className="mb-4 text-[0.72rem] text-mist">
              O cupom é validado no servidor, com limites de uso e regras de elegibilidade.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={coupon}
                onChange={(e) => setCoupon(e.target.value.toUpperCase())}
                placeholder="CÓDIGO DO CUPOM"
                className="flex-1 uppercase tracking-wider"
                aria-label="Código do cupom"
              />
              <Button
                variant="ghost"
                onClick={() => {
                  setAppliedCoupon(coupon.trim());
                  setError(null);
                }}
              >
                Aplicar
              </Button>
              {appliedCoupon && (
                <Button
                  variant="link"
                  onClick={() => {
                    setAppliedCoupon("");
                    setCoupon("");
                  }}
                >
                  Remover
                </Button>
              )}
            </div>
            {preview?.couponCode && (
              <p className="mt-3 flex items-center gap-1.5 text-[0.72rem] text-[#8FC7A4]">
                <Icon name="checkCircle" className="h-3.5 w-3.5" /> Cupom {preview.couponCode} aplicado:
                {" "}
                {preview.couponDiscount} de desconto
              </p>
            )}
            {fromReferral && appliedCoupon && (
              <p className="mt-2 text-[0.7rem] text-mist">
                {referralAffiliate
                  ? "Cupom e link do afiliado ativados automaticamente."
                  : "Cupom do link do colaborador ativado automaticamente."}
              </p>
            )}
            {preview?.couponHint && <p className="mt-3 text-[0.72rem] text-flame">{preview.couponHint}</p>}
            {error && (
              <div className="mt-3">
                <Alert tone="danger">{error}</Alert>
              </div>
            )}
          </div>
        </div>

        {/* summary */}
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="card p-5">
            <h2 className="mb-4 font-display text-sm font-semibold">Resumo</h2>

            {previewing && !preview ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : (
              <dl className="space-y-2.5 text-sm">
                <div className="flex justify-between">
                  <dt className="text-mist">Subtotal</dt>
                  <dd>{preview?.subtotal ?? "—"}</dd>
                </div>
                {(preview?.offerDiscountCents ?? 0) > 0 && (
                  <div className="flex justify-between text-[#8FC7A4]">
                    <dt>
                      {preview?.offerName || "Oferta automática"} ({preview?.offerPercent ?? 0}%)
                    </dt>
                    <dd>−{preview?.offerDiscount} incluído</dd>
                  </div>
                )}
                {(preview?.planDiscountPercent ?? 0) > 0 && (
                  <div className="flex justify-between text-[#8FC7A4]">
                    <dt>Plano {preview?.planName} ({preview?.planDiscountPercent}%)</dt>
                    <dd>−{preview?.planDiscount}</dd>
                  </div>
                )}
                {preview?.couponCode && (
                  <div className="flex justify-between text-[#8FC7A4]">
                    <dt>Cupom {preview.couponCode}</dt>
                    <dd>−{preview?.couponDiscount}</dd>
                  </div>
                )}
                {(preview?.insuranceCents ?? 0) > 0 && (
                  <div className="flex justify-between text-mist">
                    <dt>Seguro de reposição ({preview?.insurancePercent ?? 15}%)</dt>
                    <dd>+{money(preview!.insuranceCents!)}</dd>
                  </div>
                )}
                {!boot.subscription && (
                  <div className="flex justify-between text-mist">
                    <dt>Assinatura</dt>
                    <dd>Sem plano ativo</dd>
                  </div>
                )}
                <div className="mt-3 flex items-end justify-between border-t border-vetiver/8 pt-3">
                  <dt className="text-sm text-mist">Total</dt>
                  <dd className="font-display text-2xl font-bold">{preview?.total ?? "—"}</dd>
                </div>
                {(boot.pricing?.taxesPercent ?? 0) > 0 && (preview?.totalCents ?? 0) > 0 && (
                  <div className="text-right text-[0.58rem] leading-tight text-mist">
                    Impostos incluídos: {money(includedTax(preview?.totalCents, boot.pricing.taxesPercent))} (
                    {boot.pricing.taxesPercent}%)
                  </div>
                )}
              </dl>
            )}

            <div className="mt-3 rounded-xl border border-vetiver/8 bg-vetiver/5 p-2.5 text-[0.66rem] leading-relaxed text-mist">
              <p className="font-semibold text-bark/85">Prazo de entrega: até {deliveryHours} horas</p>
              <p className="mt-0.5">
                {planSlug
                  ? "Prazo do seu plano, contado depois da confirmação do pagamento."
                  : "Sem plano, o prazo é de até 24 horas. O Essencial entrega em 12 horas e o Premium em 6 horas."}
              </p>
            </div>

            <div className="mt-4">
              <Button block size="lg" loading={submitting} onClick={() => void confirm()} iconRight="arrowRight">
                Confirmar pedido
              </Button>
            </div>

            <div className="mt-4 rounded-xl border border-flame/25 bg-flame/8 p-3">
              <p className="text-[0.7rem] leading-relaxed text-[#E3A03A]">
                {pixEnabled
                  ? "Ao confirmar, você recebe o QR Code PIX para pagar. O pedido é confirmado automaticamente assim que o pagamento for identificado e a entrega começa em seguida."
                  : boot.settings.checkoutNotice}
              </p>
            </div>

            <div className="mt-4 space-y-2 text-[0.68rem] text-mist">
              {pixEnabled ? (
                <p className="flex items-start gap-2">
                  <Icon name="shield" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  Depois de confirmar, você recebe o QR Code PIX nesta tela. O pedido é confirmado automaticamente.
                </p>
              ) : (
                <p className="flex items-start gap-2">
                  <WhatsAppIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  Você será direcionado ao WhatsApp comercial com a mensagem completa do pedido.
                </p>
              )}
              <p className="flex items-start gap-2">
                <Icon name="shield" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Valores recalculados no servidor no momento da confirmação.
              </p>
            </div>
          </div>

          {!pixEnabled && !boot.settings.whatsappConfigured && (
            <div className="mt-3">
              <Alert tone="warning">
                O WhatsApp ainda não está configurado no painel. O pedido será registrado e a equipe entrará em
                contato por e-mail.
              </Alert>
            </div>
          )}
        </aside>
      </div>

      <Modal
        open={gateOpen}
        onClose={() => setGateOpen(false)}
        title={`Informe seu @ do ${network}`}
        description="Todo pedido precisa de um identificador válido para entrega do serviço."
        footer={
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="ghost" block onClick={() => setGateOpen(false)}>
              Agora não
            </Button>
            <Button block loading={savingIg} onClick={() => void saveInstagram()} iconRight="arrowRight">
              Salvar e continuar
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Alert tone="info">
            O @ fica salvo na sua conta e é usado nos próximos pedidos. Você pode alterá-lo depois na sua conta,
            respeitando o limite de alterações.
          </Alert>
          <Field label={`@ do ${network}`} htmlFor="gate-instagram" hint="Ex.: seu.perfil">
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mist">@</span>
              <Input
                id="gate-instagram"
                value={instagram}
                onChange={(e) => setInstagram(e.target.value.replace(/^@/, ""))}
                className="pl-8"
                placeholder="seu.perfil"
                autoFocus
              />
            </div>
          </Field>
        </div>
      </Modal>

      <p className="mt-8 flex items-center justify-center gap-2 text-center text-[0.68rem] text-mist">
        {pixEnabled ? (
          <>
            <Icon name="shield" className="h-3.5 w-3.5" /> Pagamento via PIX com confirmação automática do pedido.
          </>
        ) : (
          <>
            <WhatsAppIcon className="h-3.5 w-3.5" /> Atendimento e pagamento são concluídos no WhatsApp comercial.
          </>
        )}
      </p>
    </div>
  );
}
