import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useApp, useToast } from "@/lib/store";
import { Icon, InstagramIcon, TikTokIcon } from "./icons";
import { Alert, Button, Modal } from "./ui";

type Network = "instagram" | "tiktok";

const SERVICES = [
  {
    key: "followers",
    icon: "users",
    title: "Seguidores",
    text: "Mais audiência com pacotes de 100 a 1.000 seguidores.",
  },
  { key: "likes", icon: "heart", title: "Curtidas", text: "Mais engajamento nos seus posts e vídeos." },
  { key: "views", icon: "play", title: "Visualizações", text: "Mais alcance para seus vídeos." },
] as const;

const NETWORK: Record<Network, { label: string; Icon: (p: { className?: string }) => any }> = {
  instagram: { label: "Instagram", Icon: InstagramIcon },
  tiktok: { label: "TikTok", Icon: TikTokIcon },
};

/** Pop-up obrigatório para o assinante ativo escolher a rede (Instagram ou
    TikTok). Na renovação, pergunta se mantém a opção anterior ou troca. */
export default function SubscriptionPreferenceModal() {
  const { boot, refresh } = useApp();
  const toast = useToast();
  const sub = boot?.user ? boot.subscription : null;
  const prompt = sub?.preferencePrompt ?? null;
  const previous = (sub?.channelPreference ?? null) as Network | null;
  const [step, setStep] = useState<"ask" | "choose">("ask");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setStep(prompt === "renewal" ? "ask" : "choose");
    setError(null);
    setBusy(null);
  }, [prompt, sub?.planId, sub?.preferenceUpdatedAt]);

  if (!prompt || !sub) return null;

  const isRenewal = prompt === "renewal";
  const prevLabel = previous ? NETWORK[previous].label : null;

  const save = async (key: string, body: { mode: "keep" } | { mode: "choose"; channel: Network }) => {
    setBusy(key);
    setError(null);
    try {
      const res = await api<{ message?: string }>("/subscriptions/preference", { method: "POST", body });
      toast(res.message || "Opção salva.", "success");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar a opção.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open
      hideClose
      onClose={() => {}}
      size="lg"
      title={isRenewal && step === "ask" ? "Sua assinatura foi renovada" : "Escolha sua rede de recebimento"}
      description={
        isRenewal && step === "ask"
          ? `Você já recebia seus serviços no ${prevLabel}. Quer manter essa opção ou escolher outra?`
          : "Seus serviços e benefícios do plano valem para uma rede. Escolha onde prefere receber."
      }
    >
      {error && (
        <div className="mb-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      {isRenewal && step === "ask" ? (
        <div className="space-y-3">
          <div className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4">
            <p className="text-[0.68rem] font-semibold uppercase tracking-wider text-mist">Opção escolhida anteriormente</p>
            <p className="mt-2 flex items-center gap-2 font-display text-lg font-bold">
              {previous && (
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-vetiver/8">
                  {previous === "tiktok" ? <TikTokIcon className="h-4 w-4" /> : <InstagramIcon className="h-4 w-4" />}
                </span>
              )}
              {prevLabel}
            </p>
            <p className="mt-1 text-[0.72rem] text-mist">Plano {sub.planName} · benefícios ativos</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              block
              loading={busy === "keep"}
              disabled={!!busy}
              onClick={() => void save("keep", { mode: "keep" })}
            >
              Manter {prevLabel}
            </Button>
            <Button
              variant="ghost"
              block
              disabled={!!busy}
              onClick={() => {
                setError(null);
                setStep("choose");
              }}
            >
              Escolher outra opção
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {isRenewal && previous && (
            <p className="text-[0.72rem] text-mist">
              Opção anterior: <strong className="text-bark/85">{prevLabel}</strong>. Toque na rede que quer passar a usar.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {(["instagram", "tiktok"] as Network[]).map((network) => {
              const meta = NETWORK[network];
              const current = previous === network;
              return (
                <button
                  key={network}
                  type="button"
                  disabled={!!busy}
                  onClick={() => void save(`choose-${network}`, { mode: "choose", channel: network })}
                  className={`group relative flex flex-col rounded-2xl border p-4 text-left transition disabled:opacity-60 ${
                    current
                      ? "border-pink/45 bg-gradient-to-br from-violet/20 via-plum/50 to-transparent hover:border-pink/70"
                      : "border-vetiver/10 bg-vetiver/[0.03] hover:border-vetiver/25 hover:bg-vetiver/[0.06]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-display text-base font-bold">
                      <span
                        className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                          network === "tiktok"
                            ? "bg-gradient-to-br from-[#5a6b4f]/25 to-[#47573e]/25 text-bark"
                            : "bg-gradient-to-br from-violet/40 to-pink/30 text-bark"
                        }`}
                      >
                        <meta.Icon className="h-4 w-4" />
                      </span>
                      {meta.label}
                    </span>
                    {isRenewal && current && <span className="chip chip-green">Opção atual</span>}
                  </div>
                  <ul className="mt-4 space-y-2.5">
                    {SERVICES.map((service) => (
                      <li key={service.key} className="flex items-start gap-2.5">
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-vetiver/8 text-bark/80">
                          <Icon name={service.icon} className="h-3.5 w-3.5" />
                        </span>
                        <span>
                          <span className="block text-[0.8rem] font-semibold">{service.title}</span>
                          <span className="block text-[0.66rem] leading-snug text-mist">{service.text}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <span className="mt-4 flex items-center justify-center gap-1.5 rounded-xl border border-vetiver/10 bg-vetiver/5 px-3 py-2 text-[0.72rem] font-semibold text-bark/85 transition group-hover:bg-vetiver/10">
                    {busy === `choose-${network}` ? "Salvando…" : `Escolher ${meta.label}`}
                  </span>
                </button>
              );
            })}
          </div>
          {isRenewal && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!!busy}
              onClick={() => setStep("ask")}
            >
              Voltar
            </button>
          )}
          <p className="text-[0.66rem] leading-relaxed text-mist">
            A escolha fica registrada na sua assinatura e aparece para a equipe no painel. Você pode falar com o
            atendimento se precisar mudar depois.
          </p>
        </div>
      )}
    </Modal>
  );
}
