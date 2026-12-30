import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError, dateBR } from "@/lib/api";
import { useApp, useToast } from "@/lib/store";
import type { PlanView } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Alert, Button, Modal, SectionHead, Skeleton } from "@/components/ui";
import PersonalPlanWizard from "@/components/PersonalPlanWizard";

type Quote = {
  currentPlan: string;
  targetPlan: string;
  targetPrice: string;
  currentPrice: string;
  diff: string;
  discountPercent: number;
  discount: string;
  upgradePrice: string;
  upfront: string;
  balance: string;
  nextCycle: string | null;
  direction: "upgrade" | "downgrade";
  payable: number;
};

export default function Plans() {
  const { boot, loading, refresh } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [selected, setSelected] = useState<PlanView | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [personalOpen, setPersonalOpen] = useState(false);

  useEffect(() => {
    if (boot) document.title = `Planos · ${boot.settings.platformName}`;
  }, [boot]);

  useEffect(() => {
    if (params.get("pessoal") === "1") setPersonalOpen(true);
  }, [params]);

  useEffect(() => {
    const slug = params.get("plano");
    if (!slug || !boot) return;
    const plan = boot.plans.find((p) => p.slug === slug);
    if (plan && plan.id !== boot.subscription?.planId) void open(plan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, boot?.plans.length]);

  const open = async (plan: PlanView) => {
    setSelected(plan);
    setQuote(null);
    setError(null);
    if (!boot?.user) return;
    if (boot.subscription) {
      try {
        const data = await api<Quote>("/subscriptions/quote", { method: "POST", body: { planId: plan.id } });
        setQuote(data);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Não foi possível calcular o upgrade.");
      }
    }
  };

  const confirm = async () => {
    if (!selected) return;
    if (!boot?.user) {
      navigate(`/entrar?next=${encodeURIComponent(`/planos?plano=${selected.slug}`)}`);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const isChange = !!boot.subscription;
      const res = await api<{ message: string }>(
        isChange ? "/subscriptions/upgrade" : "/subscriptions",
        { method: "POST", body: { planId: selected.id } },
      );
      toast(res.message, "success");
      await refresh();
      setSelected(null);
      navigate("/conta");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível concluir a solicitação.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="container-x py-14">
        <Skeleton className="h-12 w-80" />
        <div className="mt-10 grid gap-5 md:grid-cols-2">
          <Skeleton className="h-96 rounded-3xl" />
          <Skeleton className="h-96 rounded-3xl" />
        </div>
      </div>
    );
  }
  if (!boot) {
    return (
      <div className="container-x py-20">
        <div className="mx-auto max-w-md text-center">
          <h1 className="display text-3xl">Planos indisponíveis</h1>
          <p className="mt-4 text-bark/70">
            A API do postsallay não está acessível neste momento. Tente novamente em instantes.
          </p>
          <Link to="/" className="btn btn-primary mt-6">Voltar ao início</Link>
        </div>
      </div>
    );
  }

  const current = boot.subscription;

  return (
    <div className="container-x py-12 sm:py-16">
      <SectionHead
        align="center"
        eyebrow="Assinaturas"
        title={
          <>
            Escolha seu <span className="grad-text">plano</span>
          </>
        }
        description="Assinantes têm desconto automático em todo o catálogo elegível. O benefício é ativado após a confirmação do pagamento pela equipe."
      />

      {current && (
        <div className="mx-auto mb-8 max-w-2xl">
          <Alert tone="success">
            Você é assinante <strong>{current.planName}</strong> com {current.discountPercent}% de desconto. Renovação
            prevista para {dateBR(current.periodEnd)}.
          </Alert>
        </div>
      )}
      {!boot.settings.whatsappConfigured && (
        <div className="mx-auto mb-8 max-w-2xl">
          <Alert tone="warning">
            Configure o WhatsApp comercial no painel administrativo para que os pedidos possam ser enviados ao
            atendimento.
          </Alert>
        </div>
      )}

      <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-2">
        {boot.plans.map((plan) => {
          const isCurrent = current?.planId === plan.id;
          return (
            <div
              key={plan.id}
              className={`relative flex flex-col overflow-hidden rounded-3xl border p-6 sm:p-7 ${
                plan.highlight
                  ? "border-pink/40 bg-gradient-to-br from-violet/20 via-plum/60 to-ink shadow-[0_40px_100px_-40px_rgba(71,87,62,.7)]"
                  : "border-vetiver/10 bg-vetiver/[0.03]"
              }`}
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl font-bold">{plan.name}</h2>
                {isCurrent ? (
                  <span className="chip chip-green">
                    <Icon name="check" className="h-3 w-3" /> Plano atual
                  </span>
                ) : (
                  plan.badge && <span className="chip chip-pink">{plan.badge}</span>
                )}
              </div>
              <p className="mt-1.5 text-xs text-mist">{plan.tagline}</p>

              <div className="mt-5 flex items-end gap-1.5">
                <span className="font-display text-4xl font-extrabold">{plan.price}</span>
                <span className="pb-1.5 text-xs text-mist">/mês</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <div className="w-fit chip chip-violet">{plan.discountPercent}% off no catálogo</div>
                <div className="w-fit chip chip-green">Seguro de reposição {plan.insurancePercent}% incluso</div>
              </div>

              <ul className="mt-6 flex-1 space-y-2.5">
                {plan.benefits.map((b) => (
                  <li key={b} className="flex items-start gap-2.5 text-[0.83rem] text-bark/75">
                    <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#2f6b4f]" strokeWidth={2.5} />
                    {b}
                  </li>
                ))}
              </ul>

              <Button
                className="mt-7"
                block
                variant={isCurrent ? "ghost" : plan.highlight ? "primary" : "soft"}
                disabled={isCurrent}
                onClick={() => void open(plan)}
              >
                {isCurrent ? "Plano ativo" : current ? `Mudar para ${plan.name}` : `Assinar ${plan.name}`}
              </Button>
            </div>
          );
        })}
      </div>

      <div className="mx-auto mt-6 max-w-4xl">
        <div className="relative overflow-hidden rounded-3xl border border-pink/30 bg-gradient-to-br from-violet/20 via-plum/50 to-ink p-6 text-center sm:p-8">
          <span className="chip chip-pink mx-auto">Exclusivo</span>
          <h2 className="mt-3 font-display text-2xl font-bold">
            Plano <span className="grad-text">Pessoal</span>
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-[0.8rem] leading-relaxed text-mist">
            Escolha Instagram ou TikTok, selecione um dos 3 pacotes ou personalize do seu jeito e adicione opções
            extras. Cada opção adicional soma +10% no valor final.
          </p>
          <Button className="mt-5" icon="spark" onClick={() => setPersonalOpen(true)}>
            Plano pessoal
          </Button>
        </div>
      </div>

      <PersonalPlanWizard
        open={personalOpen}
        onClose={() => setPersonalOpen(false)}
        onDone={() => {
          setPersonalOpen(false);
          navigate("/conta");
        }}
      />

      <div className="mx-auto mt-8 max-w-4xl space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            {
              icon: "shield",
              title: "Sem cobrança automática",
              text: "A assinatura é registrada e ativada após confirmação. Nada é debitado pela plataforma.",
            },
            {
              icon: "trending",
              title: "Upgrade com desconto",
              text: `Upgrade do Essencial para o Premium com ${boot.pricing.upgradeDiscount}% de desconto sobre a diferença.`,
            },
            {
              icon: "clock",
              title: "Cancele quando quiser",
              text: "O cancelamento vale até o fim do período já contratado, sem multa.",
            },
          ].map((item) => (
            <div key={item.title} className="card p-4">
              <Icon name={item.icon} className="h-4 w-4 text-[#3f4d39]" />
              <p className="mt-3 font-display text-[0.85rem] font-semibold">{item.title}</p>
              <p className="mt-1 text-[0.72rem] leading-relaxed text-mist">{item.text}</p>
            </div>
          ))}
        </div>

        <p className="text-center text-[0.7rem] text-mist">
          Dúvidas sobre cobrança? Fale com {boot.settings.supportEmail}. Veja também os{" "}
          <Link to="/termos" className="underline hover:text-bark">
            termos de uso
          </Link>
          .
        </p>
      </div>

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected ? `${current ? "Mudar" : "Assinar"} ${selected.name}` : ""}
        description={
          selected
            ? `${selected.price}/mês · ${selected.discountPercent}% de desconto no catálogo elegível`
            : undefined
        }
        footer={
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="ghost" block onClick={() => setSelected(null)}>
              Cancelar
            </Button>
            <Button block loading={submitting} onClick={() => void confirm()} iconRight="arrowRight">
              {current ? "Solicitar mudança" : "Solicitar assinatura"}
            </Button>
          </div>
        }
      >
        {!boot.user ? (
          <div className="space-y-4">
            <Alert tone="info">Você precisa estar logado para assinar um plano.</Alert>
            <Link
              to={`/entrar?next=${encodeURIComponent(`/planos?plano=${selected?.slug ?? ""}`)}`}
              className="btn btn-primary btn-block"
            >
              Entrar ou criar conta
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {error && <Alert tone="danger">{error}</Alert>}

            {quote && quote.direction === "upgrade" ? (
              <div className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4">
                <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-mist">Condições do upgrade</p>
                <dl className="space-y-2 text-sm">
                  <Row label="Plano atual" value={`${quote.currentPlan} · ${quote.currentPrice}`} />
                  <Row label="Novo plano" value={`${quote.targetPlan} · ${quote.targetPrice}`} />
                  <Row label="Diferença mensal" value={quote.diff} />
                  <Row label={`Desconto de upgrade (${quote.discountPercent}%)`} value={`−${quote.discount}`} />
                  <Row label="Valor do upgrade" value={quote.upgradePrice} strong />
                  <Row label={`Entrada (${boot.pricing.upgradeUpfrontSplit}% agora)`} value={quote.upfront} />
                  <Row label="Restante na próxima mensalidade" value={quote.balance} />
                  <Row label="Próximo ciclo" value={dateBR(quote.nextCycle)} />
                </dl>
              </div>
            ) : quote && quote.direction === "downgrade" ? (
              <Alert tone="warning">
                Esta é uma redução de plano. A mudança passa a valer na próxima renovação em{" "}
                {dateBR(quote.nextCycle)} e não gera cobrança imediata.
              </Alert>
            ) : (
              <div className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4">
                <dl className="space-y-2 text-sm">
                  <Row label="Plano" value={selected?.name ?? ""} />
                  <Row label="Mensalidade" value={selected?.price ?? ""} strong />
                  <Row label="Desconto no catálogo" value={`${selected?.discountPercent ?? 0}%`} />
                  <Row label="Seguro de reposição" value={`Incluso (${selected?.insurancePercent ?? 15}%)`} />
                </dl>
              </div>
            )}

            <Alert tone="info">
              A assinatura fica com status <strong>aguardando pagamento</strong> até a confirmação da equipe. Os
              preços com desconto passam a valer imediatamente após a confirmação. O pagamento é combinado pelo
              atendimento.
            </Alert>
          </div>
        )}
      </Modal>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-mist">{label}</dt>
      <dd className={strong ? "font-display font-bold text-bark" : "text-bark/85"}>{value}</dd>
    </div>
  );
}
