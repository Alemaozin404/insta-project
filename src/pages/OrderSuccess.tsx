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

  useEffect(() => {
    if (opened.current || !whatsappUrl) return;
    opened.current = true;
    const timer = window.setTimeout(() => {
      window.open(whatsappUrl, "_blank", "noopener");
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [whatsappUrl]);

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

  return (
    <div className="container-x py-10 sm:py-14">
      <div className="mx-auto max-w-3xl">
        <div className="card overflow-hidden">
          <div className="relative border-b border-vetiver/8 bg-gradient-to-br from-violet/20 via-plum/50 to-transparent p-6 sm:p-8">
            <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-pink/20 blur-3xl" />
            <div className="relative flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet to-pink text-bark shadow-[0_15px_40px_-15px_rgba(71,87,62,.9)]">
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
              <Alert tone="warning">
                Este pedido <strong>não está pago nem confirmado</strong>. Ele aguarda atendimento no WhatsApp para
                combinar o pagamento. O prazo de entrega é de até {order.deliveryHours ?? 24} horas depois da
                confirmação.
              </Alert>
            </div>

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
            {!boot?.settings.whatsappConfigured && (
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
                  <div className="flex justify-between text-[#2f6b4f]">
                    <dt>
                      {order.offerName || "Oferta automática"} ({order.offerPercent ?? 0}%)
                    </dt>
                    <dd>−{order.offerDiscount} incluído</dd>
                  </div>
                )}
                {order.planDiscountCents > 0 && (
                  <div className="flex justify-between text-[#2f6b4f]">
                    <dt>
                      Plano {order.planName} ({order.subscriptionDiscountPercent}%)
                    </dt>
                    <dd>−{money(order.planDiscountCents)}</dd>
                  </div>
                )}
                {order.couponCode && (
                  <div className="flex justify-between text-[#2f6b4f]">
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
                        ? "border-transparent bg-gradient-to-br from-violet to-pink text-bark"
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

