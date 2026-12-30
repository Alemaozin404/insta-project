import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import { useApp, useToast } from "@/lib/store";
import { Icon, InstagramIcon, TikTokIcon } from "./icons";
import { Alert, Button, Modal, Spinner } from "./ui";

type Network = "instagram" | "tiktok";
type Mode = "packages" | "custom";
type ServiceKey = "followers" | "likes" | "views";
type Step = "network" | "mode" | "packages" | "custom" | "confirmPkg" | "addons" | "final";

type Options = {
  network: Network;
  networkLabel: string;
  packages: {
    id: string;
    name: string;
    items: { key: ServiceKey; label: string; quantity: number }[];
    baseCents: number;
    base: string;
  }[];
  custom: {
    feePercent: number;
    services: {
      key: ServiceKey;
      label: string;
      min: number;
      step: number;
      max: number;
      available: boolean;
      sampleCents: number | null;
      sample: string | null;
    }[];
  };
  addons: { key: string; label: string; description: string; percent: number }[];
};

type Quote = {
  network: Network;
  networkLabel: string;
  mode: Mode;
  packageId: string | null;
  packageName: string | null;
  items: { key: string; label: string; quantity: number; totalCents: number; total: string }[];
  baseCents: number;
  base: string;
  feePercent: number;
  feeCents: number;
  fee: string;
  addons: { key: string; label: string; description: string; percent: number; amountCents: number; amount: string }[];
  totalPercent: number;
  totalCents: number;
  total: string;
  description: string;
};

const SERVICE_ICON: Record<string, string> = { followers: "users", likes: "heart", views: "play" };
const fmtQty = (n: number) => n.toLocaleString("pt-BR");

export default function PersonalPlanWizard({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { boot, refresh } = useApp();
  const toast = useToast();
  const navigate = useNavigate();

  const [step, setStep] = useState<Step>("network");
  const [network, setNetwork] = useState<Network | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [options, setOptions] = useState<Options | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [pkgId, setPkgId] = useState<string | null>(null);
  const [services, setServices] = useState<Record<ServiceKey, number>>({ followers: 0, likes: 0, views: 0 });
  const [addons, setAddons] = useState<string[]>([]);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep("network");
    setNetwork(null);
    setMode(null);
    setOptions(null);
    setPkgId(null);
    setServices({ followers: 0, likes: 0, views: 0 });
    setAddons([]);
    setQuote(null);
    setError(null);
    setBusy(false);
  }, [open]);

  const pickNetwork = async (next: Network) => {
    setNetwork(next);
    setMode(null);
    setOptions(null);
    setPkgId(null);
    setQuote(null);
    setError(null);
    setStep("mode");
    setLoadingOptions(true);
    try {
      const data = await api<Options>(`/subscriptions/personal/options?network=${next}`);
      setOptions(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível carregar as opções do plano.");
    } finally {
      setLoadingOptions(false);
    }
  };

  const getQuote = async (extra: { addons?: string[]; pkg?: string | null; svc?: Record<ServiceKey, number> } = {}) => {
    if (!network || !mode) throw new Error("missing network");
    const body =
      mode === "packages"
        ? { network, mode, packageId: extra.pkg ?? pkgId, addons: extra.addons ?? addons }
        : { network, mode, services: extra.svc ?? services, addons: extra.addons ?? addons };
    const res = await api<{ quote: Quote }>("/subscriptions/personal/quote", { method: "POST", body });
    return res.quote;
  };

  const confirmPackage = async () => {
    if (!pkgId) return;
    setBusy(true);
    setError(null);
    try {
      const q = await getQuote({ pkg: pkgId, addons: [] });
      setAddons([]);
      setQuote(q);
      setStep("addons");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível calcular o valor do pacote.");
    } finally {
      setBusy(false);
    }
  };

  const continueCustom = async () => {
    setBusy(true);
    setError(null);
    try {
      const q = await getQuote({ svc: services, addons: [] });
      setAddons([]);
      setQuote(q);
      setStep("addons");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível calcular o valor do plano.");
    } finally {
      setBusy(false);
    }
  };

  const goFinal = async () => {
    setBusy(true);
    setError(null);
    try {
      const q = await getQuote({ addons });
      setQuote(q);
      setStep("final");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível calcular o valor final.");
    } finally {
      setBusy(false);
    }
  };

  const confirmSubscription = async () => {
    if (!network || !mode) return;
    if (!boot?.user) {
      onClose();
      navigate(`/entrar?next=${encodeURIComponent("/planos?pessoal=1")}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body =
        mode === "packages"
          ? { network, mode, packageId: pkgId, addons }
          : { network, mode, services, addons };
      const res = await api<{ message: string }>("/subscriptions/personal", { method: "POST", body });
      toast(res.message || "Plano pessoal solicitado.", "success");
      await refresh();
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível concluir a solicitação.");
    } finally {
      setBusy(false);
    }
  };

  const toggleAddon = (key: string) => {
    setError(null);
    setAddons((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const addonEachCents = quote ? Math.round((quote.baseCents * 10) / 100) : 0;
  const previewTotalCents = quote
    ? quote.baseCents + quote.feeCents + addonEachCents * addons.filter((k) => options?.addons.some((a) => a.key === k)).length
    : 0;
  const previewTotal = (previewTotalCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  const changeQty = (key: ServiceKey, next: number) => {
    const meta = options?.custom.services.find((s) => s.key === key);
    if (!meta) return;
    const clamped = Math.max(0, Math.min(meta.max, Math.round(next / meta.step) * meta.step));
    setServices((prev) => ({ ...prev, [key]: clamped }));
    setError(null);
  };

  const resetToMode = () => {
    setPkgId(null);
    setQuote(null);
    setAddons([]);
    setError(null);
    setStep(options ? "packages" : "mode");
  };

  const networkLabel = options?.networkLabel ?? (network === "tiktok" ? "TikTok" : "Instagram");
  const selectedPackage = options?.packages.find((p) => p.id === pkgId) ?? null;

  const titleByStep: Record<Step, string> = {
    network: "Plano Pessoal · escolha a rede",
    mode: `Plano Pessoal · ${networkLabel}`,
    packages: `Planos em pacotes · ${networkLabel}`,
    custom: `Monte seu plano · ${networkLabel}`,
    confirmPkg: "Confirmar pacote",
    addons: "Opções adicionais",
    final: "Resumo final do Plano Pessoal",
  };

  const descByStep: Record<Step, string> = {
    network: "O Plano Pessoal é montado para uma rede. Escolha Instagram ou TikTok.",
    mode: "Escolha um dos pacotes prontos ou personalize o seu plano.",
    packages: "Escolha um dos 3 pacotes abaixo.",
    custom: "Adicione os serviços que você quer receber. O plano calcula o total e adiciona +10% no valor final.",
    confirmPkg: "Confira o que está incluído no pacote antes de continuar.",
    addons: "Cada opção adicional custa +10% do valor base. Todas são opcionais.",
    final: "Confira o valor final e confirme sua assinatura.",
  };

  return (
    <Modal open={open} onClose={onClose} size="lg" title={titleByStep[step]} description={descByStep[step]}>
      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      {step === "network" && (
        <div className="grid gap-3 sm:grid-cols-2">
          {(["instagram", "tiktok"] as Network[]).map((n) => {
            const meta = n === "instagram" ? { label: "Instagram", Icon: InstagramIcon } : { label: "TikTok", Icon: TikTokIcon };
            return (
              <button
                key={n}
                type="button"
                onClick={() => void pickNetwork(n)}
                className="group flex flex-col items-start rounded-2xl border border-vetiver/10 bg-vetiver/[0.03] p-5 text-left transition hover:border-pink/50 hover:bg-vetiver/[0.06]"
              >
                <span
                  className={`flex h-11 w-11 items-center justify-center rounded-xl ${
                    n === "tiktok"
                      ? "bg-gradient-to-br from-[#5a6b4f]/25 to-[#47573e]/25 text-bark"
                      : "bg-gradient-to-br from-violet/40 to-pink/30 text-bark"
                  }`}
                >
                  <meta.Icon className="h-5 w-5" />
                </span>
                <span className="mt-4 font-display text-lg font-bold">{meta.label}</span>
                <span className="mt-1 text-[0.72rem] text-mist">
                  Seguidores, curtidas e visualizações para {meta.label}.
                </span>
                <span className="mt-4 inline-flex items-center gap-1.5 text-[0.72rem] font-semibold text-bark/80 group-hover:text-bark">
                  Escolher {meta.label} <Icon name="arrowRight" className="h-3.5 w-3.5" />
                </span>
              </button>
            );
          })}
        </div>
      )}

      {step === "mode" && (
        <div className="space-y-3">
          {loadingOptions ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-mist">
              <Spinner className="h-4 w-4" /> Carregando opções de {networkLabel}…
            </div>
          ) : options ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setMode("packages");
                  setError(null);
                  setStep("packages");
                }}
                className="group flex flex-col items-start rounded-2xl border border-vetiver/10 bg-vetiver/[0.03] p-5 text-left transition hover:border-pink/50 hover:bg-vetiver/[0.06]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vetiver/8 text-bark/85">
                  <Icon name="spark" className="h-4 w-4" />
                </span>
                <span className="mt-4 font-display text-base font-bold">Pacotes</span>
                <span className="mt-1 text-[0.72rem] text-mist">
                  3 pacotes prontos com seguidores, curtidas e visualizações.
                </span>
                <span className="mt-3 text-[0.72rem] font-semibold text-bark/80 group-hover:text-bark">
                  Ver pacotes <Icon name="arrowRight" className="ml-1 inline h-3.5 w-3.5" />
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("custom");
                  setError(null);
                  setStep("custom");
                }}
                className="group flex flex-col items-start rounded-2xl border border-vetiver/10 bg-vetiver/[0.03] p-5 text-left transition hover:border-pink/50 hover:bg-vetiver/[0.06]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vetiver/8 text-bark/85">
                  <Icon name="edit" className="h-4 w-4" />
                </span>
                <span className="mt-4 font-display text-base font-bold">Personalizado</span>
                <span className="mt-1 text-[0.72rem] text-mist">
                  Monte o plano do seu jeito. Valor final com +{options.custom.feePercent}%.
                </span>
                <span className="mt-3 text-[0.72rem] font-semibold text-bark/80 group-hover:text-bark">
                  Personalizar plano <Icon name="arrowRight" className="ml-1 inline h-3.5 w-3.5" />
                </span>
              </button>
            </div>
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => setStep("network")}>
            Voltar
          </Button>
        </div>
      )}

      {step === "packages" && options && (
        <div className="space-y-3">
          {options.packages.map((pkg) => (
            <button
              key={pkg.id}
              type="button"
              onClick={() => {
                setPkgId(pkg.id);
                setError(null);
                setStep("confirmPkg");
              }}
              className={`flex w-full flex-col gap-3 rounded-2xl border p-4 text-left transition sm:flex-row sm:items-center sm:justify-between ${
                pkgId === pkg.id
                  ? "border-pink/50 bg-gradient-to-br from-violet/20 to-transparent"
                  : "border-vetiver/10 bg-vetiver/[0.03] hover:border-vetiver/25 hover:bg-vetiver/[0.06]"
              }`}
            >
              <div>
                <p className="font-display text-base font-bold">{pkg.name}</p>
                <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                  {pkg.items.map((item) => (
                    <li key={item.key} className="flex items-center gap-1.5 text-[0.76rem] text-bark/80">
                      <Icon name={SERVICE_ICON[item.key] ?? "spark"} className="h-3.5 w-3.5 text-[#3f4d39]" />
                      {fmtQty(item.quantity)} {item.label.toLowerCase()}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="shrink-0 text-right">
                <p className="font-display text-xl font-extrabold">{pkg.base}</p>
                <p className="text-[0.62rem] text-mist">+ opções adicionais depois</p>
              </div>
            </button>
          ))}
          <Button variant="ghost" size="sm" onClick={() => setStep("mode")}>
            Voltar
          </Button>
        </div>
      )}

      {step === "custom" && options && (
        <div className="space-y-4">
          <div className="space-y-3">
            {options.custom.services.map((svc) => {
              const qty = services[svc.key];
              const lineCents = qty > 0 && svc.available ? Math.round((qty / svc.step) * (svc.sampleCents ?? 0)) : 0;
              return (
                <div key={svc.key} className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-vetiver/8 text-bark/85">
                        <Icon name={SERVICE_ICON[svc.key]} className="h-4 w-4" />
                      </span>
                      <div>
                        <p className="text-sm font-semibold">{svc.label}</p>
                        <p className="text-[0.66rem] text-mist">
                          {svc.available
                            ? `${svc.sample} a cada ${fmtQty(svc.step)} · até ${fmtQty(svc.max)}`
                            : "Indisponível para esta rede"}
                        </p>
                      </div>
                    </div>
                    <p className="text-sm font-semibold text-bark/90">
                      {lineCents > 0 ? (lineCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—"}
                    </p>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={`Diminuir ${svc.label}`}
                      disabled={!svc.available || qty <= 0}
                      onClick={() => changeQty(svc.key, Math.max(0, qty - svc.step))}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-vetiver/10 bg-vetiver/5 text-bark/85 transition hover:bg-vetiver/10 disabled:opacity-40"
                    >
                      <Icon name="minus" className="h-4 w-4" />
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={svc.max}
                      step={svc.step}
                      disabled={!svc.available}
                      value={qty === 0 ? "" : qty}
                      placeholder="0"
                      onChange={(e) => changeQty(svc.key, Number(e.target.value || 0))}
                      className="field w-32 text-center"
                    />
                    <button
                      type="button"
                      aria-label={`Aumentar ${svc.label}`}
                      disabled={!svc.available || qty >= svc.max}
                      onClick={() => changeQty(svc.key, Math.min(svc.max, qty + svc.step))}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-vetiver/10 bg-vetiver/5 text-bark/85 transition hover:bg-vetiver/10 disabled:opacity-40"
                    >
                      <Icon name="plus" className="h-4 w-4" />
                    </button>
                    <span className="ml-auto text-[0.66rem] text-mist">passos de {fmtQty(svc.step)}</span>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-[0.7rem] text-mist">
            O total dos serviços escolhidos recebe +{options.custom.feePercent}% do plano personalizado na próxima
            etapa.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="ghost" block onClick={() => setStep("mode")} disabled={busy}>
              Voltar
            </Button>
            <Button block loading={busy} onClick={() => void continueCustom()} iconRight="arrowRight">
              Continuar para opções adicionais
            </Button>
          </div>
        </div>
      )}

      {step === "confirmPkg" && selectedPackage && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4">
            <p className="text-[0.68rem] font-semibold uppercase tracking-wider text-mist">
              {networkLabel} · {selectedPackage.name}
            </p>
            <ul className="mt-3 space-y-2">
              {selectedPackage.items.map((item) => (
                <li key={item.key} className="flex items-center justify-between gap-3 text-sm">
                  <span className="flex items-center gap-2 text-bark/85">
                    <Icon name={SERVICE_ICON[item.key] ?? "spark"} className="h-4 w-4 text-[#3f4d39]" />
                    {fmtQty(item.quantity)} {item.label}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-center justify-between border-t border-vetiver/10 pt-3">
              <span className="text-sm text-mist">Valor base do pacote</span>
              <span className="font-display text-lg font-bold">{selectedPackage.base}</span>
            </div>
          </div>
          <Alert tone="info">As opções adicionais são escolhidas na próxima aba.</Alert>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="ghost" block onClick={() => setStep("packages")} disabled={busy}>
              Voltar
            </Button>
            <Button block loading={busy} onClick={() => void confirmPackage()} icon="check">
              Confirmar pacote
            </Button>
          </div>
        </div>
      )}

      {step === "addons" && quote && options && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4">
            <p className="text-[0.68rem] font-semibold uppercase tracking-wider text-mist">Seu plano</p>
            <ul className="mt-2 space-y-1.5">
              {quote.items.map((item) => (
                <li key={item.key} className="flex items-center justify-between gap-3 text-[0.78rem]">
                  <span className="text-bark/80">
                    {fmtQty(item.quantity)} {item.label}
                  </span>
                  <span className="text-bark/70">{item.total}</span>
                </li>
              ))}
            </ul>
            {quote.feeCents > 0 && (
              <div className="mt-2 flex items-center justify-between gap-3 border-t border-vetiver/10 pt-2 text-[0.78rem]">
                <span className="text-mist">Taxa do plano personalizado (+{quote.feePercent}%)</span>
                <span className="text-bark/70">{quote.fee}</span>
              </div>
            )}
            <div className="mt-2 flex items-center justify-between gap-3 border-t border-vetiver/10 pt-2 text-sm">
              <span className="text-mist">Subtotal</span>
              <span className="font-semibold">
                {((quote.baseCents + quote.feeCents) / 100).toLocaleString("pt-BR", {
                  style: "currency",
                  currency: "BRL",
                })}
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            {options.addons.map((addon) => {
              const active = addons.includes(addon.key);
              return (
                <button
                  key={addon.key}
                  type="button"
                  onClick={() => toggleAddon(addon.key)}
                  className={`flex w-full items-start gap-3 rounded-2xl border p-4 text-left transition ${
                    active
                      ? "border-pink/50 bg-gradient-to-br from-violet/20 to-transparent"
                      : "border-vetiver/10 bg-vetiver/[0.03] hover:border-vetiver/25"
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                      active ? "border-pink bg-pink text-bark" : "border-vetiver/25 bg-transparent text-transparent"
                    }`}
                  >
                    <Icon name="check" className="h-3 w-3" strokeWidth={3} />
                  </span>
                  <span className="flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{addon.label}</span>
                      <span className="chip chip-violet">+{addon.percent}%</span>
                    </span>
                    <span className="mt-1 block text-[0.72rem] text-mist">{addon.description}</span>
                    <span className="mt-1 block text-[0.68rem] text-bark/60">
                      +{(addonEachCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} no total
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between rounded-2xl border border-pink/25 bg-pink/10 px-4 py-3">
            <div>
              <p className="text-[0.68rem] uppercase tracking-wider text-mist">Total parcial</p>
              <p className="text-[0.66rem] text-mist">
                {addons.length} opç{addons.length === 1 ? "ão" : "ões"} adicional{addons.length === 1 ? "" : "is"}{" "}
                selecionada{addons.length === 1 ? "" : "s"}
              </p>
            </div>
            <p className="font-display text-2xl font-extrabold">{previewTotal}</p>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              variant="ghost"
              block
              disabled={busy}
              onClick={() => (quote.mode === "packages" ? setStep("confirmPkg") : setStep("custom"))}
            >
              Voltar
            </Button>
            <Button block loading={busy} onClick={() => void goFinal()} iconRight="arrowRight">
              Ver resumo final
            </Button>
          </div>
        </div>
      )}

      {step === "final" && quote && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4">
            <p className="mb-3 text-[0.68rem] font-semibold uppercase tracking-wider text-mist">
              {quote.networkLabel} · Plano Pessoal ·{" "}
              {quote.mode === "packages" ? quote.packageName : "Personalizado"}
            </p>
            <dl className="space-y-2 text-sm">
              {quote.items.map((item) => (
                <Row
                  key={item.key}
                  label={`${fmtQty(item.quantity)} ${item.label}`}
                  value={item.total}
                />
              ))}
              {quote.feeCents > 0 && (
                <Row label={`Plano personalizado (+${quote.feePercent}%)`} value={quote.fee} />
              )}
              {quote.addons.map((a) => (
                <Row key={a.key} label={`${a.label} (+${a.percent}%)`} value={a.amount} />
              ))}
              <div className="border-t border-vetiver/10 pt-2">
                <Row label="Valor final" value={quote.total} strong />
              </div>
            </dl>
            {quote.totalPercent > 0 && (
              <p className="mt-2 text-[0.66rem] text-mist">
                Percentual adicional total: +{quote.totalPercent}%
              </p>
            )}
          </div>

          <Alert tone="info">
            A assinatura fica com status <strong>aguardando pagamento</strong> até a confirmação da equipe. O
            pagamento é combinado pelo atendimento. Seus serviços são para <strong>{quote.networkLabel}</strong>.
          </Alert>

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="ghost" block disabled={busy} onClick={() => setStep("addons")}>
              Voltar
            </Button>
            <Button block loading={busy} onClick={() => void confirmSubscription()} icon="check">
              {boot?.user ? "Confirmar assinatura" : "Entrar para assinar"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-mist">{label}</dt>
      <dd className={strong ? "font-display text-lg font-bold text-bark" : "text-bark/85"}>{value}</dd>
    </div>
  );
}
