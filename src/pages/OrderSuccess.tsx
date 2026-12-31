import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { api, ApiError, dateTimeBR, money } from "@/lib/api";
import { useApp } from "@/lib/store";
import type { OrderView } from "@/lib/types";
import { Icon, WhatsAppIcon } from "@/components/icons";
import { Alert, Button, Chip, CopyButton, Skeleton } from "@/components/ui";

const STEPS = [
  { key: "awaiting", label: "Pedido registrado" },
  { key: "reviewing", label: "Em análise" },
  { key: "awaiting_payment", label: "Aguardando pagamento" },
  { key: "paid", label: "Pago" },
  { key: "processing", label: "Em processamento" },
  { key: "completed", label: "Concluído" },
];

export default function OrderSuccess() {
  const { code = "" } = useParams();
  const location = useLocation();
  const { boot, loading } = useApp();
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [whatsappUrl, setWhatsappUrl] = useState<string | null>(
    (location.state as { whatsappUrl?: string | null } | null)?.whatsappUrl ?? null,
  );
  const opened = useRef(false);

  const loggedIn = !!boot?.user;
  const pixEnabled = !!boot?.settings.pixEnabled;
  const [pix, setPix] = useState<{ qrCode: string; qrCodeBase64: string; ticketUrl: string; expiresAt: string | null } | null>(null);
  const [pixError, setPixError] = useState<string | null>(null);
  const [pixLoading, setPixLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [pixAttempt, setPixAttempt] = useState(0);
  const pixRequested = useRef("");
  useEffect(() => {
    if (loading) return;
    let active = true;
    const handle = (data: { order: OrderView }) => {
      if (active) {
        setOrder(data.order);
        setError(null);
      }
    };
    const fail = (err: unknown) => {
      if (active) setError(err instanceof ApiError ? err.message : "Pedido não encontrado.");
    };
    // Sem login, o acompanhamento pelo código usa a rota pública (sem dados pessoais).
    if (loggedIn) {
      api<{ order: OrderView }>(`/orders/${code}`)
        .then(handle)
        .catch((err) => {
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            api<{ order: OrderView }>(`/orders/public/${code}`).then(handle).catch(fail);
          } else {
            fail(err);
          }
        });
    } else {
      api<{ order: OrderView }>(`/orders/public/${code}`).then(handle).catch(fail);
    }
    return () => {
      active = false;
    };
  }, [code, loading, loggedIn]);

  const refreshOrder = async () => {
    try {
      if (loggedIn) {
        try {
          const data = await api<{ order: OrderView }>(`/orders/${code}`);
          setOrder(data.order);
          setError(null);
          return;
        } catch (err) {
          if (!(err instanceof ApiError && (err.status === 401 || err.status === 403))) throw err;
        }
      }
      const data = await api<{ order: OrderView }>(`/orders/public/${code}`);
      setOrder(data.order);
      setError(null);
    } catch {
      /* mantém o pedido atual */
    }
  };

  // Gera o PIX do pedido (uma vez por código e tentativa) quando o pagamento automático está ligado.
  useEffect(() => {
    if (loading || !order || !pixEnabled || !loggedIn) return;
    if (!["awaiting", "awaiting_payment"].includes(order.status)) return;
    if (order.paymentStatus === "approved") return;
    const key = `${order.code}:${pixAttempt}`;
    if (pixRequested.current === key) return;
    pixRequested.current = key;
    let active = true;
    setPixLoading(true);
    setPixError(null);
    api<{
      ok: boolean;
      alreadyPaid?: boolean;
      pix?: { qrCode: string; qrCodeBase64: string; ticketUrl: string; expiresAt: string | null };
    }>(`/orders/${order.code}/payment`, { method: "POST" })
      .then((res) => {
        if (!active) return;
        if (res.alreadyPaid) {
          void refreshOrder();
          return;
        }
        if (res.pix) setPix(res.pix);
      })
      .catch((err) => {
        if (active) setPixError(err instanceof ApiError ? err.message : "Não foi possível gerar o PIX agora.");
      })
      .finally(() => {
        if (active) setPixLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.code, order?.status, pixEnabled, loggedIn, loading, pixAttempt]);

  // Enquanto o pedido aguarda pagamento, consulta o status para detectar a confirmação.
  useEffect(() => {
    if (loading || !order || !pixEnabled) return;
    if (!["awaiting", "awaiting_payment", "reviewing"].includes(order.status)) return;
    const timer = window.setInterval(() => {
      void refreshOrder();
    }, 5000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.code, order?.status, pixEnabled, loading, loggedIn]);

  useEffect(() => {
    if (opened.current || !whatsappUrl) return;
    // Com PIX automático, o pagamento é o foco; o WhatsApp fica como apoio manual.
    if (boot?.settings.pixEnabled) return;
    opened.current = true;
    const timer = window.setTimeout(() => {
      window.open(whatsappUrl, "_blank", "noopener");
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [whatsappUrl, boot?.settings.pixEnabled]);

  const reopenWhatsApp = async () => {
    if (whatsappUrl) {
      window.open(whatsappUrl, "_blank", "noopener");
      return;
    }
    try {
      const res = await api<{ whatsappUrl: string }>(`/orders/${code}/whatsapp`, { method: "POST" });
      setWhatsappUrl(res.whatsappUrl);
      window.open(res.whatsappUrl, "_blank", "noopener");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "WhatsApp indisponível.");
    }
  };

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
          <h1 className="display text-3xl">Pedido indisponível</h1>
          <p className="mt-4 text-bark/70">
            A API do postsallay não está acessível neste momento. Tente novamente em instantes.
          </p>
          <Link to="/" className="btn btn-primary mt-6">Voltar ao início</Link>
        </div>
      </div>
    );
  }

  if (error && !order) {
    return (
      <div className="container-x py-20">
        <div className="mx-auto max-w-md text-center">
          <Alert tone="danger">{error}</Alert>
          <Link to="/conta" className="btn btn-ghost mt-4">
            Ir para minha conta
          </Link>
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="container-x py-16">
        <Skeleton className="mx-auto h-12 w-64" />
        <Skeleton className="mx-auto mt-4 h-5 w-80" />
        <div className="mt-10 grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-72 rounded-3xl" />
          <Skeleton className="h-72 rounded-3xl" />
        </div>
      </div>
    );
  }

  const currentStep = STEPS.findIndex((s) => s.key === order.status);
  const paidNow = ["paid", "processing", "completed"].includes(order.status);
  const closedNow = ["cancelled", "refunded"].includes(order.status);
  const showPix = pixEnabled && !paidNow && !closedNow;

  return (
    <div className="container-x py-10 sm:py-14">
      <div className="mx-auto max-w-3xl">
        <div className="card overflow-hidden">
          <div className="relative border-b border-vetiver/8 bg-violet/20 p-6 sm:p-8">
            <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-pink/20 blur-3xl" />
            <div className="relative flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-violet text-bark shadow-[0_15px_40px_-15px_rgba(71,87,62,.9)]">
                  <Icon name="checkCircle" className="h-6 w-6" />
                </div>
                <div>
                  <p className="eyebrow mb-1">Pedido registrado</p>
                  <h1 className="font-display text-2xl font-bold sm:text-3xl">Pedido #{order.code}</h1>
                  <p className="mt-1 text-[0.78rem] text-mist">{dateTimeBR(order.createdAt)}</p>
                </div>
              </div>
              <Chip tone={order.status === "completed" ? "chip-green" : "chip-flame"}>{order.statusLabel}</Chip>
            </div>

            <div className="relative mt-6">
              {pixEnabled ? (
                paidNow ? (
                  <Alert tone="success">
                    <strong>Pagamento confirmado.</strong> O pedido entrou na fila de entrega e será concluído em até{" "}
                    {order.deliveryHours ?? 24} horas.
                  </Alert>
                ) : closedNow ? (
                  <Alert tone="danger">Este pedido está {order.statusLabel.toLowerCase()}.</Alert>
                ) : (
                  <Alert tone="info">
                    <strong>Aguardando pagamento via PIX.</strong> Pague com o QR Code ou com o código copia-e-cola. A
                    confirmação é automática e o prazo de entrega começa depois dela (até {order.deliveryHours ?? 24}{" "}
                    horas).
                  </Alert>
                )
              ) : (
                <Alert tone="warning">
                  Este pedido <strong>não está pago nem confirmado</strong>. Ele aguarda atendimento no WhatsApp para
                  combinar o pagamento. O prazo de entrega é de até {order.deliveryHours ?? 24} horas depois da
                  confirmação.
                </Alert>
              )}
            </div>

            {pixEnabled && showPix && (
              <div className="relative mt-5 rounded-2xl border border-vetiver/15 bg-vetiver/5 p-4">
                {pixLoading && !pix && (
                  <div className="flex items-center gap-2 text-sm text-mist">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-vetiver/30 border-t-vetiver" />
                    Gerando o PIX do pedido…
                  </div>
                )}
                {pixError && !pix && (
                  <Alert tone="warning">
                    {pixError} Se preferir, finalize o atendimento pelo WhatsApp.{" "}
                    <button
                      type="button"
                      className="underline"
                      onClick={() => {
                        setPixError(null);
                        setPixAttempt((n) => n + 1);
                      }}
                    >
                      Tentar gerar o PIX de novo
                    </button>
                  </Alert>
                )}
                {pix && (
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                    {pix.qrCodeBase64 && (
                      <img
                        src={`data:image/png;base64,${pix.qrCodeBase64}`}
                        alt="QR Code para pagamento PIX"
                        className="h-44 w-44 shrink-0 rounded-xl bg-white p-2"
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="font-display text-base font-bold">Pague com PIX para confirmar o pedido</p>
                      <p className="text-[0.75rem] leading-relaxed text-mist">
                        Abra o app do seu banco, escolha PIX e escaneie o QR Code. Ou copie o código abaixo e cole em
                        "PIX copia e cola".
                      </p>
                      {pix.qrCode && (
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                          <code className="block max-h-24 min-w-0 flex-1 overflow-auto break-all rounded-lg border border-vetiver/10 bg-vetiver/5 p-2 text-[0.66rem] leading-relaxed text-bark/85">
                            {pix.qrCode}
                          </code>
                          <CopyButton value={pix.qrCode} label="Copiar código" />
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          loading={checking}
                          onClick={() => {
                            setChecking(true);
                            void refreshOrder().finally(() => setChecking(false));
                          }}
                          icon="refresh"
                        >
                          Já paguei — verificar agora
                        </Button>
                        {pix.expiresAt && (
                          <span className="text-[0.68rem] text-mist">Código válido até {dateTimeBR(pix.expiresAt)}</span>
                        )}
                      </div>
                      <p className="text-[0.68rem] text-mist">
                        A confirmação é automática. Esta página atualiza sozinha assim que o pagamento chegar.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {(!pixEnabled || paidNow || closedNow) && (
              <div className="relative mt-5 flex flex-col gap-2 sm:flex-row">
                {order.whatsappMessage ? (
                  <>
                    <Button size="lg" onClick={() => void reopenWhatsApp()} className="btn-block sm:flex-1">
                      <WhatsAppIcon className="h-4 w-4" /> Finalizar atendimento pelo WhatsApp
                    </Button>
                    <CopyButton value={order.whatsappMessage} label="Copiar mensagem" />
                  </>
                ) : (
                  <Link to="/entrar" className="btn btn-ghost btn-block sm:flex-1">
                    Entre na sua conta para reenviar a mensagem do pedido
                  </Link>
                )}
              </div>
            )}
            {pixEnabled && showPix && order.whatsappMessage && (
              <p className="relative mt-3 text-[0.7rem] text-mist">
                Precisa de ajuda?{" "}
                <button type="button" onClick={() => void reopenWhatsApp()} className="underline">
                  Fale pelo WhatsApp
                </button>
                .
              </p>
            )}
            {!boot?.settings.whatsappConfigured && !pixEnabled && (
              <p className="relative mt-3 text-[0.7rem] text-flame">
                O WhatsApp comercial não está configurado no painel. Guarde o código do pedido e fale pelo e-mail de
                suporte.
              </p>
            )}
          </div>

          <div className="grid gap-0 sm:grid-cols-2">
            <div className="border-b border-vetiver/8 p-6 sm:border-b-0 sm:border-r">
              <h2 className="mb-3 text-[0.7rem] font-semibold uppercase tracking-wider text-mist">Itens</h2>
              <ul className="space-y-3">
                {order.items.map((item) => (
                  <li key={item.id} className="text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="font-medium">
                        {item.quantity.toLocaleString("pt-BR")} {item.categoryName.toLowerCase()}
                      </p>
                      <p className="shrink-0 font-display font-semibold">{item.lineTotal}</p>
                    </div>
                    <p className="text-[0.68rem] text-mist">{item.productName}</p>
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-6">
              <h2 className="mb-3 text-[0.7rem] font-semibold uppercase tracking-wider text-mist">Resumo</h2>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-mist">Subtotal</dt>
                  <dd>{order.subtotal}</dd>
                </div>
                {(order.offerDiscountCents ?? 0) > 0 && (
                  <div className="flex justify-between text-[#8FC7A4]">
                    <dt>
                      {order.offerName || "Oferta automática"} ({order.offerPercent ?? 0}%)
                    </dt>
                    <dd>−{order.offerDiscount} incluído</dd>
                  </div>
                )}
                {order.planDiscountCents > 0 && (
                  <div className="flex justify-between text-[#8FC7A4]">
                    <dt>
                      Plano {order.planName} ({order.subscriptionDiscountPercent}%)
                    </dt>
                    <dd>−{money(order.planDiscountCents)}</dd>
                  </div>
                )}
                {order.couponCode && (
                  <div className="flex justify-between text-[#8FC7A4]">
                    <dt>Cupom {order.couponCode}</dt>
                    <dd>−{money(order.couponDiscountCents)}</dd>
                  </div>
                )}
                <div className="flex items-end justify-between border-t border-vetiver/8 pt-2">
                  <dt className="text-mist">Total</dt>
                  <dd className="font-display text-xl font-bold">{order.total}</dd>
                </div>
                <div className="flex justify-between border-t border-vetiver/8 pt-2 text-[0.72rem] text-mist">
                  <dt>Prazo de entrega</dt>
                  <dd>até {order.deliveryHours ?? 24} horas</dd>
                </div>
                {order.deliveryDeadline && (
                  <p className="text-right text-[0.62rem] text-mist">
                    Previsão: até {dateTimeBR(order.deliveryDeadline)}
                  </p>
                )}
              </dl>
              <div className="mt-4 space-y-1 text-[0.7rem] text-mist">
                <p>Cliente: {order.customerName}</p>
                <p>{order.channel === "tiktok" ? "TikTok" : "Instagram"}: @{order.instagram}</p>
                {order.customerEmail && <p>E-mail: {order.customerEmail}</p>}
              </div>
            </div>
          </div>
        </div>

        {/* timeline */}
        <div className="card mt-4 p-5 sm:p-6">
          <h2 className="mb-5 text-[0.7rem] font-semibold uppercase tracking-wider text-mist">
            Acompanhamento
          </h2>
          <ol className="space-y-3">
            {STEPS.map((step, i) => {
              const done = currentStep >= 0 && i <= currentStep;
              const isCurrent = i === currentStep;
              return (
                <li key={step.key} className="flex items-center gap-3">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[0.6rem] ${
                      done
                        ? "border-transparent bg-violet text-bark"
                        : "border-vetiver/15 text-mist"
                    }`}
                  >
                    {done ? <Icon name="check" className="h-3 w-3" strokeWidth={3} /> : i + 1}
                  </span>
                  <span className={`text-sm ${isCurrent ? "font-semibold text-bark" : done ? "text-bark/70" : "text-mist"}`}>
                    {step.label}
                  </span>
                  {isCurrent && <span className="chip chip-flame ml-auto">etapa atual</span>}
                </li>
              );
            })}
          </ol>
          {["cancelled", "refunded"].includes(order.status) && (
            <div className="mt-4">
              <Alert tone="danger">Este pedido está {order.statusLabel.toLowerCase()}.</Alert>
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <Link to={loggedIn ? "/conta#pedidos" : "/entrar"} className="btn btn-ghost flex-1">
            {loggedIn ? "Ver meus pedidos" : "Entrar na minha conta"}
          </Link>
          <Link to="/catalogo" className="btn btn-primary flex-1">
            Fazer novo pedido
          </Link>
        </div>
      </div>
    </div>
  );
}

