import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError, dateTimeBR } from "@/lib/api";
import { useApp, useToast } from "@/lib/store";
import { Icon } from "@/components/icons";
import { Alert, Button, Modal, SectionHead, Skeleton } from "@/components/ui";

type PrizeKind = "seguidores" | "curtidas" | "visualizacoes" | "perdeu" | "jogar-de-novo" | "secreto";

type WheelPrize = { key: string; kind: PrizeKind; short: string; label: string };

type Pack = { credits: number; totalCents: number; total: string; offer?: boolean };

type SpinRow = { id: string; prizeKey: string; kind: PrizeKind; label: string; sector: number; createdAt: string };

type Purchase = {
  id: string;
  credits: number;
  totalCents: number;
  total: string;
  paid: boolean;
  orderCode: string;
  orderStatus: string;
  createdAt: string;
};

type SubOffer = {
  credits: number;
  discountPercent: number;
  originalCents: number;
  totalCents: number;
  original: string;
  total: string;
  expiresAt?: string;
};

type SortePayload = {
  balance: number;
  subscriber?: boolean;
  totalSpins?: number;
  goals?: GoalRow[];
  dailyCredit?: { amount: number; claimedToday: boolean };
  creditCents: number;
  packs: Pack[];
  odds: { secreto: string; social: string; jogarDeNovo: string; perdeu: string };
  wheel: WheelPrize[];
  prizes: { seguidores: string[]; curtidas: string[]; visualizacoes: string[] };
  whatsappConfigured: boolean;
  planCredits?: { perMonth: number; planName: string } | null;
  counts?: {
    total: number;
    seguidores: number;
    curtidas: number;
    visualizacoes: number;
    secreto: number;
    jogarDeNovo: number;
    perdeu: number;
  };
  history: SpinRow[];
  purchases: Purchase[];
};

type SpinResult = {
  key: string;
  kind: PrizeKind;
  label: string;
  description: string | null;
  sector: number;
  replay: boolean;
};

type GoalRow = {
  spins: number;
  amount: number;
  kind: PrizeKind;
  rewardLabel: string;
  achieved: boolean;
  progress: number;
};

type UnlockedGoal = { spins: number; amount: number; label: string };

const FALLBACK_GOALS: GoalRow[] = [
  { spins: 10, amount: 1000, kind: "visualizacoes", rewardLabel: "1.000 visualizações", achieved: false, progress: 0 },
  { spins: 20, amount: 5000, kind: "visualizacoes", rewardLabel: "5.000 visualizações", achieved: false, progress: 0 },
];

const KIND_STYLE: Record<string, { fill: string; text: string; label: string }> = {
  perdeu: { fill: "#2a3134", text: "#98a4a8", label: "Perdeu a vez" },
  "jogar-de-novo": { fill: "#315443", text: "#c3ddcd", label: "Jogue de novo" },
  seguidores: { fill: "#6f6040", text: "#ecd9ae", label: "Seguidores" },
  curtidas: { fill: "#59404a", text: "#e8ced6", label: "Curtidas" },
  visualizacoes: { fill: "#38505a", text: "#cbe0e6", label: "Visualizações" },
  secreto: { fill: "#4a4058", text: "#ddd3e6", label: "Prêmio secreto" },
};

const CENTER = 200;
const RADIUS = 196;
const TICK = 360 / 100;
/** Anel único onde ficam os rótulos das fatias (mesma distância para todos). */
const LABEL_RADIUS = 150;
/** Velocidade do giro enquanto a roleta espera a resposta do servidor. */
const CRUISE_DEG_PER_SEC = 300;
/** Tempo da desaceleração final até parar na fatia sorteada. */
const LANDING_MS = 3600;

function polar(angleDeg: number, radius: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: CENTER + Math.sin(rad) * radius, y: CENTER - Math.cos(rad) * radius };
}

function sectorPath(index: number, angle: number) {
  const start = index * angle - angle / 2;
  const end = start + angle;
  const p1 = polar(start, RADIUS);
  const p2 = polar(end, RADIUS);
  return `M ${CENTER} ${CENTER} L ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${RADIUS} ${RADIUS} 0 0 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} Z`;
}

export default function Sorte() {
  const { boot } = useApp();
  const toast = useToast();
  const user = boot?.user;

  const [payload, setPayload] = useState<SortePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rotation, setRotation] = useState(0);
  const [phase, setPhase] = useState<"idle" | "waiting" | "landing">("idle");
  const spinning = phase !== "idle";
  const [result, setResult] = useState<SpinResult | null>(null);
  const [goalUnlocked, setGoalUnlocked] = useState<string[]>([]);
  const [lastWin, setLastWin] = useState<number | null>(null);
  const [buying, setBuying] = useState<Pack | null>(null);
  const [buyLoading, setBuyLoading] = useState(false);
  const [order, setOrder] = useState<{ code: string; total: string; url: string | null; credits: number } | null>(null);
  const [offer, setOffer] = useState<SubOffer | null>(null);
  const rotorRef = useRef<SVGGElement | null>(null);
  const rotationRef = useRef(0);
  const phaseRef = useRef<"idle" | "waiting" | "landing">("idle");
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    document.title = `Sorte · ${boot?.settings.platformName ?? "postsallay"}`;
  }, [boot?.settings.platformName]);

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      phaseRef.current = "idle";
    },
    [],
  );

  // Mantém o transform da roda em sincronia com o estado (inclusive depois da animação).
  useEffect(() => {
    if (rotorRef.current) rotorRef.current.style.transform = `rotate(${rotation}deg)`;
  }, [rotation]);

  const load = useCallback(async () => {
    if (!user) {
      setLoading(false);
      setPayload(null);
      return;
    }
    setLoading(true);
    try {
      const data = await api<SortePayload>("/sorte/me");
      setPayload(data);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível carregar a aba Sorte.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const segments = useMemo(() => payload?.wheel ?? [], [payload]);
  const segmentCount = segments.length;
  const sectorAngle = 360 / Math.max(1, segmentCount);

  const setSpinPhase = (next: "idle" | "waiting" | "landing") => {
    phaseRef.current = next;
    setPhase(next);
  };

  // Aplica a rotação direto no SVG para animar a 60 fps sem re-renderizar a roda inteira.
  const applyRotation = (deg: number) => {
    rotationRef.current = deg;
    if (rotorRef.current) rotorRef.current.style.transform = `rotate(${deg}deg)`;
  };

  const spin = async () => {
    if (!user) return;
    if (!payload || payload.balance < 1) {
      toast("Você não tem créditos. Compre créditos para girar.", "info");
      return;
    }
    if (phaseRef.current !== "idle") return;
    setSpinPhase("waiting");
    setResult(null);
    setGoalUnlocked([]);
    setLastWin(null);
    setOffer(null);

    // 1) A roleta começa a girar no clique, enquanto o servidor ainda decide o prêmio.
    const cruiseStart = rotationRef.current;
    const cruiseAt = performance.now();
    const cruise = (now: number) => {
      if (phaseRef.current !== "waiting") return;
      applyRotation(cruiseStart + ((now - cruiseAt) / 1000) * CRUISE_DEG_PER_SEC);
      rafRef.current = requestAnimationFrame(cruise);
    };
    rafRef.current = requestAnimationFrame(cruise);

    // Parada curta e suave quando o giro falha (sem prêmio).
    const coastToStop = () => {
      const from = rotationRef.current;
      const startedAt = performance.now();
      const coast = (now: number) => {
        const t = Math.min(1, (now - startedAt) / 700);
        applyRotation(from + 120 * (1 - Math.pow(1 - t, 3)));
        if (t < 1) {
          rafRef.current = requestAnimationFrame(coast);
          return;
        }
        setSpinPhase("idle");
      };
      rafRef.current = requestAnimationFrame(coast);
    };

    try {
      const data = await api<{
        prize: SpinResult;
        balance: number;
        payload: SortePayload;
        unlockedGoals?: UnlockedGoal[];
        offer?: SubOffer | null;
      }>("/sorte/spin", {
        method: "POST",
      });

      // 2) O servidor respondeu: desacelera e para na fatia sorteada.
      const wheelCount = data.payload?.wheel?.length || segmentCount || 100;
      const angle = 360 / Math.max(1, wheelCount);
      const target = (360 - ((data.prize.sector * angle) % 360)) % 360;
      const from = rotationRef.current;
      const base = (((target - (from % 360)) % 360) + 360) % 360;
      const end = from + 360 * 3 + base;
      const landingAt = performance.now();
      setSpinPhase("landing");
      const land = (now: number) => {
        if (phaseRef.current !== "landing") return;
        const t = Math.min(1, (now - landingAt) / LANDING_MS);
        const eased = 1 - Math.pow(1 - t, 4);
        applyRotation(from + (end - from) * eased);
        if (t < 1) {
          rafRef.current = requestAnimationFrame(land);
          return;
        }
        setRotation(end);
        setSpinPhase("idle");
        setLastWin(data.prize.sector);
        setResult(data.prize);
        setGoalUnlocked((data.unlockedGoals ?? []).map((goal) => goal.label));
        setOffer(data.offer ?? null);
        setPayload(data.payload);
      };
      rafRef.current = requestAnimationFrame(land);
    } catch (err) {
      coastToStop();
      toast(err instanceof ApiError ? err.message : "O giro falhou. Tente de novo.", "error");
      void load();
    }
  };

  const buy = async () => {
    if (!buying || buyLoading) return;
    const useOffer = buying.offer === true;
    setBuyLoading(true);
    try {
      const data = await api<{
        orderCode: string;
        credits: number;
        total: string;
        whatsappUrl: string | null;
        payload: SortePayload;
      }>("/sorte/credits", {
        method: "POST",
        body: useOffer ? { credits: buying.credits, offer: true } : { credits: buying.credits },
      });
      setPayload(data.payload);
      setOrder({ code: data.orderCode, total: data.total, url: data.whatsappUrl, credits: data.credits });
      setBuying(null);
      if (useOffer) {
        setOffer(null);
        setResult(null);
        setGoalUnlocked([]);
      }
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível registrar o pedido.", "error");
    } finally {
      setBuyLoading(false);
    }
  };

  const balance = payload?.balance ?? 0;
  const goals = payload?.goals ?? FALLBACK_GOALS;
  const winSector = result?.sector ?? lastWin;
  const lastSpin = payload?.history[0] ?? null;
  const creditCents = payload?.creditCents ?? 188;
  const creditPriceText = `R$ ${(creditCents / 100).toFixed(2).replace(".", ",")}`;

  return (
    <div className="sorte-page">
      <div className="sorte-glow" aria-hidden="true" />
      <div className="container-x relative py-10 sm:py-14">
        <div className="sorte-hero">
          <p className="sorte-eyebrow">Sorte</p>
          <h1 className="sorte-title">
            Gire a roleta e concorra a <span>seguidores, curtidas e views</span>
          </h1>
          <p className="sorte-lead">
            {payload?.counts?.total ?? segmentCount ?? 100} prêmios na roda. Cada giro custa 1 crédito. Cada crédito vale{" "}
            {creditPriceText}. Prêmios raros aparecem, mas são muito difíceis: veja as chances abaixo antes de comprar. As
            regras completas estão no{" "}
            <Link to="/sorte/regulamento">regulamento da Sorte</Link>.
          </p>
        </div>

        {!user ? (
          <div className="sorte-login">
            <Alert tone="info">
              Entre na sua conta para comprar créditos, girar a roleta e ver seus prêmios. Os créditos ficam guardados
              na sua conta.
            </Alert>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link to="/entrar" className="btn btn-primary">
                Entrar para jogar
              </Link>
              <Link to="/criar-conta" className="btn btn-ghost">
                Criar conta
              </Link>
            </div>
          </div>
        ) : null}

        <div className="sorte-grid">
          <section className="sorte-wheel-card" aria-label="Roleta da sorte">
            <div className="sorte-wheel-head">
              <div>
                <p className="sorte-card-eyebrow">Roleta</p>
                <h2 className="sorte-card-title">Sua chance da vez</h2>
              </div>
              <div className="sorte-balance">
                <span>Seus créditos</span>
                <strong>{loading ? "…" : balance}</strong>
              </div>
            </div>

            {payload?.planCredits && (
              <p className="sorte-last mb-3">
                Seu plano <strong>{payload.planCredits.planName}</strong> dá{" "}
                <strong>
                  {payload.planCredits.perMonth} {payload.planCredits.perMonth === 1 ? "giro grátis" : "giros grátis"}
                </strong>{" "}
                na Sorte todo mês. Os créditos entram automaticamente no início de cada mês.
              </p>
            )}

            <div className={`sorte-wheel-wrap ${spinning ? "is-spinning" : ""}`}>
              <div className="sorte-pointer" aria-hidden="true" />
              <svg
                viewBox="0 0 400 400"
                className="sorte-wheel-svg"
                role="img"
                aria-label={`Roleta com ${segmentCount} prêmios`}
              >
                <defs>
                  <radialGradient id="sorte-disc" cx="50%" cy="42%" r="62%">
                    <stop offset="0%" stopColor="#1a2427" />
                    <stop offset="100%" stopColor="#0f1618" />
                  </radialGradient>
                  <radialGradient id="sorte-hub" cx="50%" cy="34%" r="70%">
                    <stop offset="0%" stopColor="#1e2a2d" />
                    <stop offset="100%" stopColor="#121b1e" />
                  </radialGradient>
                  <filter id="sorte-glow" x="-40%" y="-40%" width="180%" height="180%">
                    <feGaussianBlur stdDeviation="3" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>

                <circle cx={CENTER} cy={CENTER} r={RADIUS + 3} fill="#0a1113" />
                <circle cx={CENTER} cy={CENTER} r={RADIUS} fill="url(#sorte-disc)" />

                {/* Anel externo com marcações: anima devagar e não muda o resultado. */}
                <g className="sorte-ticks" aria-hidden="true">
                  {Array.from({ length: 100 }, (_, index) => {
                    const long = index % 5 === 0;
                    const a = polar(index * TICK, RADIUS + 1);
                    const b = polar(index * TICK, RADIUS - (long ? 9 : 5));
                    return (
                      <line
                        key={`tick-${index}`}
                        x1={a.x.toFixed(2)}
                        y1={a.y.toFixed(2)}
                        x2={b.x.toFixed(2)}
                        y2={b.y.toFixed(2)}
                        stroke={long ? "#cbb07a" : "#5f6d72"}
                        strokeWidth={long ? 1.4 : 0.7}
                        strokeLinecap="round"
                      />
                    );
                  })}
                </g>
                <circle cx={CENTER} cy={CENTER} r={RADIUS} fill="none" stroke="#cbb07a" strokeOpacity="0.65" strokeWidth="1.6" />

                <g ref={rotorRef} className="sorte-wheel-rotor">
                  {segments.map((prize, index) => {
                    const style = KIND_STYLE[prize.kind] ?? KIND_STYLE.perdeu;
                    const mid = index * sectorAngle;
                    const labelPoint = polar(mid, LABEL_RADIUS);
                    const rimPoint = polar(mid, 188);
                    const amount = prize.short.replace(/\D/g, "");
                    const glyph =
                      prize.kind === "seguidores"
                        ? `+${amount}`
                        : prize.kind === "curtidas"
                          ? `♥${amount}`
                          : prize.kind === "visualizacoes"
                            ? `▶${amount}`
                            : prize.kind === "jogar-de-novo"
                              ? "↻"
                              : prize.kind === "secreto"
                                ? "?"
                                : "";
                    const isLose = prize.kind === "perdeu";
                    return (
                      <g key={`${prize.key}-${index}`}>
                        <path
                          d={sectorPath(index, sectorAngle)}
                          fill={isLose ? "#242b2e" : style.fill}
                          stroke="#0c1315"
                          strokeWidth={isLose ? "0.35" : "0.5"}
                        />
                        {!isLose && <circle cx={rimPoint.x.toFixed(2)} cy={rimPoint.y.toFixed(2)} r="1.6" fill={style.text} opacity="0.85" />}
                        {glyph ? (
                          <g
                            transform={`translate(${labelPoint.x.toFixed(2)} ${labelPoint.y.toFixed(2)}) rotate(${(
                              mid - 90 + (mid > 180 ? 180 : 0)
                            ).toFixed(2)})`}
                          >
                            <text
                              x="0"
                              y="0"
                              fontSize={prize.kind === "secreto" ? "9.5" : prize.kind === "jogar-de-novo" ? "9" : "7.2"}
                              fill={style.text}
                              textAnchor="middle"
                              dominantBaseline="central"
                              style={{ fontWeight: 700, letterSpacing: 0 }}
                            >
                              {glyph}
                            </text>
                          </g>
                        ) : null}
                      </g>
                    );
                  })}
                </g>

                {/* Destaque da fatia sorteada: acompanha o giro final da roleta. */}
                {winSector !== null && (
                  <g style={{ transform: `rotate(${rotation}deg)`, transformOrigin: "200px 200px" }}>
                    <path
                      d={sectorPath(winSector, sectorAngle)}
                      className="sorte-win-slice"
                      fill="#f4dfa6"
                      fillOpacity="0.3"
                      stroke="#f4dfa6"
                      strokeWidth="2"
                      filter="url(#sorte-glow)"
                    />
                  </g>
                )}

                {/* Miolo da roleta: o botão gira no centro, sobre este aro. */}
                <circle cx={CENTER} cy={CENTER} r="78" fill="#0d1416" stroke="#2a3539" strokeWidth="1" />
                <circle cx={CENTER} cy={CENTER} r="70" fill="url(#sorte-hub)" stroke="#cbb07a" strokeOpacity="0.35" strokeWidth="1" />
              </svg>

              <span className="sorte-spin-halo" aria-hidden="true" />
              <button
                type="button"
                className="sorte-spin"
                onClick={spin}
                disabled={!user || spinning || balance < 1}
                aria-label="Girar a roleta"
              >
                {spinning ? "Girando" : "Girar"}
                <span>1 crédito</span>
              </button>
            </div>

            <div className="sorte-legend" aria-hidden="true">
              <span><i data-kind="seguidores" />Seguidores</span>
              <span><i data-kind="curtidas" />Curtidas</span>
              <span><i data-kind="visualizacoes" />Views</span>
              <span><i data-kind="secreto" />Secreto</span>
              <span><i data-kind="jogar-de-novo" />Jogue de novo</span>
              <span><i data-kind="perdeu" />Perdeu</span>
            </div>

            {lastSpin && !spinning && (
              <p className="sorte-last">
                Último giro: <strong>{lastSpin.label}</strong>
              </p>
            )}
            {spinning && (
              <p className="sorte-wheel-note">
                {phase === "waiting" ? "A roleta está girando…" : "A roleta está desacelerando…"}
              </p>
            )}
            {!spinning && user && balance < 1 && (
              <p className="sorte-wheel-note">Sem créditos. Escolha um pacote para girar.</p>
            )}
            {error && (
              <div className="mt-4">
                <Alert tone="danger">{error}</Alert>
              </div>
            )}
          </section>

          <aside className="sorte-side">
            <div className="sorte-panel">
              <p className="sorte-card-eyebrow">Metas</p>
              <h2 className="sorte-card-title">Ganhe visualizações girando</h2>
              <p className="sorte-panel-text">
                Bata as metas de giros e ganhe visualizações para o seu TikTok. O prêmio entra como pendente e o
                atendimento combina a entrega com você.
              </p>
              <ul className="sorte-goals">
                {goals.map((goal) => {
                  const percent = goal.spins > 0 ? Math.min(100, Math.round((goal.progress / goal.spins) * 100)) : 0;
                  return (
                    <li key={goal.spins} className="sorte-goal" data-achieved={goal.achieved ? "true" : "false"}>
                      <div className="sorte-goal-head">
                        <strong>{goal.spins} giros</strong>
                        <span>{goal.rewardLabel}</span>
                      </div>
                      <div className="sorte-goal-bar" aria-hidden="true">
                        <i style={{ width: `${percent}%` }} />
                      </div>
                      <p className="sorte-goal-note">
                        {goal.achieved
                          ? "Meta batida. Prêmio registrado para entrega."
                          : user
                            ? `${goal.progress}/${goal.spins} giros · faltam ${Math.max(0, goal.spins - goal.progress)}`
                            : "Entre na conta para acompanhar seu progresso."}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="sorte-panel">
              <p className="sorte-card-eyebrow">Créditos</p>
              <h2 className="sorte-card-title">Comprar créditos</h2>
              <p className="sorte-panel-text">
                1 crédito vale {creditPriceText} e dá 1 giro. Se cair “Jogue de novo”, o giro é devolvido.
              </p>
              <p className="sorte-daily" data-claimed={payload?.dailyCredit?.claimedToday ? "true" : "false"}>
                <strong>Giro grátis diário:</strong>{" "}
                {user && payload?.dailyCredit?.claimedToday
                  ? "o crédito de hoje já está na sua conta."
                  : "você ganha 1 giro grátis por dia (2 se o perfil estiver completo). O crédito entra automaticamente ao abrir a aba."}
              </p>
              {payload?.subscriber && (
                <p className="sorte-offer-note">
                  <strong>Assinante:</strong> quando o giro cair em “Perdeu a vez”, você recebe uma oferta de créditos
                  com desconto, uma vez por dia.
                </p>
              )}
              <div className="sorte-packs">
                {(payload?.packs ?? [1, 3, 5, 10, 25].map((credits) => ({ credits, totalCents: credits * creditCents, total: "" }))).map(
                  (pack) => (
                    <button
                      key={pack.credits}
                      type="button"
                      className="sorte-pack"
                      disabled={!user || spinning || buyLoading}
                      onClick={() => setBuying(pack)}
                    >
                      <strong>{pack.credits}</strong>
                      <span>{pack.credits === 1 ? "crédito" : "créditos"}</span>
                      <em>{pack.total || `R$ ${((pack.credits * creditCents) / 100).toFixed(2).replace(".", ",")}`}</em>
                    </button>
                  ),
                )}
              </div>
              <p className="sorte-fine">
                A compra gera um pedido. O pagamento é combinado no atendimento; os créditos entram na conta depois da
                confirmação.
              </p>
            </div>

            {user && (
              <div className="sorte-panel">
                <p className="sorte-card-eyebrow">Indicação</p>
                <h2 className="sorte-card-title">Indique amigos e ganhe giros</h2>
                <p className="sorte-panel-text">
                  Compartilhe seu link. Quando um amigo que você indicou comprar créditos, você ganha 1 giro grátis.
                </p>
                <div className="mt-3 flex gap-2">
                  <input
                    readOnly
                    value={`${window.location.origin}/?ref=${user.id}`}
                    className="sorte-input flex-1"
                    onFocus={(e) => e.target.select()}
                  />
                  <Button
                    size="sm"
                    onClick={() => {
                      navigator.clipboard?.writeText(`${window.location.origin}/?ref=${user.id}`).catch(() => {});
                    }}
                  >
                    Copiar
                  </Button>
                </div>
              </div>
            )}

            <div className="sorte-panel">
              <p className="sorte-card-eyebrow">Chances</p>
              <h2 className="sorte-card-title">Raridade dos prêmios</h2>
              <ul className="sorte-odds">
                <li>
                  <span className="dot" data-kind="secreto" /> Prêmios secretos
                  <strong>{payload?.odds.secreto ?? "1 em 1 trilhão"}</strong>
                </li>
                <li>
                  <span className="dot" data-kind="seguidores" /> Seguidores, curtidas e views
                  <strong>{payload?.odds.social ?? "1 em 100 milhões"}</strong>
                </li>
                <li>
                  <span className="dot" data-kind="jogar-de-novo" /> Jogue de novo
                  <strong>{payload?.odds.jogarDeNovo ?? "1 em 5"}</strong>
                </li>
                <li>
                  <span className="dot" data-kind="perdeu" /> Perdeu a vez
                  <strong>{payload?.odds.perdeu ?? "o restante"}</strong>
                </li>
              </ul>
              <p className="sorte-fine">
                As chances são por giro. Na maioria dos giros o resultado é “Perdeu a vez”. Jogue com responsabilidade.
                Proibido para menores de 18 anos.
              </p>
            </div>
          </aside>
        </div>

        <section className="sorte-section">
          <SectionHead
            eyebrow="O que está na roda"
            title="Todos os prêmios"
            description={`São ${segmentCount} fatias. As raras aparecem em ouro, verde, rosa, azul e lilás. As comuns ficam em cinza.`}
          />
          <div className="sorte-prize-groups">
            <div className="sorte-prize-card" data-kind="secreto">
              <h3>Prêmios secretos</h3>
              <p>
                {payload?.counts?.secreto ?? 3} {(payload?.counts?.secreto ?? 3) === 1 ? "fatia" : "fatias"}. Só o
                atendimento revela o prêmio.
              </p>
            </div>
            <div className="sorte-prize-card" data-kind="seguidores">
              <h3>Seguidores</h3>
              <p>{payload?.prizes.seguidores?.join(" · ") ?? "10 a 500"}</p>
            </div>
            <div className="sorte-prize-card" data-kind="visualizacoes">
              <h3>Visualizações</h3>
              <p>{payload?.prizes.visualizacoes?.join(" · ") ?? "100 a 5.000"}</p>
            </div>
            <div className="sorte-prize-card" data-kind="curtidas">
              <h3>Curtidas</h3>
              <p>{payload?.prizes.curtidas?.join(" · ") ?? "100 a 5.000"}</p>
            </div>
            <div className="sorte-prize-card" data-kind="jogar-de-novo">
              <h3>Jogue de novo</h3>
              <p>
                {payload?.counts?.jogarDeNovo ?? 10} {(payload?.counts?.jogarDeNovo ?? 10) === 1 ? "fatia" : "fatias"}.
                O crédito do giro retorna para você.
              </p>
            </div>
            <div className="sorte-prize-card" data-kind="perdeu">
              <h3>Perdeu a vez</h3>
              <p>
                {payload?.counts?.perdeu ?? 50} {(payload?.counts?.perdeu ?? 50) === 1 ? "fatia" : "fatias"}. O giro
                termina sem prêmio.
              </p>
            </div>
          </div>
        </section>

        {user && (
          <section className="sorte-section">
            <SectionHead eyebrow="Sua conta" title="Seus giros e compras" />
            <div className="sorte-history">
              <div className="sorte-panel">
                <h3 className="sorte-card-title">Últimos giros</h3>
                {loading ? (
                  <Skeleton className="mt-4 h-20 w-full" />
                ) : !payload?.history.length ? (
                  <p className="sorte-empty">Nenhum giro ainda.</p>
                ) : (
                  <ul className="sorte-list">
                    {payload.history.map((row) => (
                      <li key={row.id}>
                        <span className="dot" data-kind={row.kind} />
                        <span className="label">{row.label}</span>
                        <span className="when">{dateTimeBR(row.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="sorte-panel">
                <h3 className="sorte-card-title">Compras de crédito</h3>
                {loading ? (
                  <Skeleton className="mt-4 h-20 w-full" />
                ) : !payload?.purchases.length ? (
                  <p className="sorte-empty">Nenhuma compra ainda.</p>
                ) : (
                  <ul className="sorte-list">
                    {payload.purchases.map((row) => (
                      <li key={row.id}>
                        <span className="dot" data-kind={row.paid ? "jogar-de-novo" : "perdeu"} />
                        <span className="label">
                          {row.credits} {row.credits === 1 ? "crédito" : "créditos"} · {row.total}
                        </span>
                        <span className="when">{row.paid ? "Créditos liberados" : `Pedido ${row.orderCode}`}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        )}

        <p className="sorte-legal">
          Prêmios de seguidores, curtidas e visualizações são entregues após a confirmação do resultado pelo atendimento.
          Créditos comprados não são reembolsáveis depois de usados em um giro.{" "}
          <Link to="/sorte/regulamento">Ver o regulamento da Sorte</Link>.
        </p>
      </div>

      <Modal
        open={!!result}
        onClose={() => {
          setResult(null);
          setGoalUnlocked([]);
        }}
        title={result ? result.label : ""}
        size="sm"
      >
        {result && (
          <div className="sorte-result">
            <div className="sorte-result-badge" data-kind={result.kind}>
              <Icon name={result.kind === "perdeu" ? "close" : result.kind === "jogar-de-novo" ? "refresh" : "gift"} className="h-6 w-6" />
            </div>
            <p className="sorte-panel-text">
              {result.kind === "perdeu"
                ? "Dessa vez não foi. Escolha mais créditos para girar de novo."
                : result.replay
                  ? "Seu crédito voltou. Você pode girar outra vez sem pagar."
                  : result.kind === "secreto"
                    ? "Você ganhou um prêmio secreto. O atendimento combina a entrega com você."
                    : "Prêmio garantido. O atendimento combina a entrega com você pelo WhatsApp."}
            </p>
            {result.description && <p className="sorte-result-extra">{result.description}</p>}
            {result.kind === "perdeu" && offer && (
              <div className="sorte-offer">
                <p className="sorte-offer-tag">Oferta exclusiva de assinante</p>
                <p className="sorte-offer-title">
                  {offer.credits} {offer.credits === 1 ? "crédito" : "créditos"} com {offer.discountPercent}% de
                  desconto
                </p>
                <p className="sorte-offer-price">
                  <s>{offer.original}</s> <strong>{offer.total}</strong>
                </p>
                <p className="sorte-offer-fine">
                  Válida até{" "}
                  {offer.expiresAt ? new Date(offer.expiresAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "30 min"}
                  . Uma compra por dia.
                </p>
                <Button
                  block
                  icon="cart"
                  onClick={() =>
                    setBuying({ credits: offer.credits, totalCents: offer.totalCents, total: offer.total, offer: true })
                  }
                >
                  Aproveitar oferta
                </Button>
              </div>
            )}
            {goalUnlocked.length > 0 && (
              <div className="sorte-result-extra">
                {goalUnlocked.map((label) => (
                  <p key={label}>
                    <strong>Meta batida:</strong> {label}. O prêmio foi registrado para entrega.
                  </p>
                ))}
              </div>
            )}
            <div className="mt-5 flex flex-col gap-2">
              <Button
                onClick={() => {
                  const replay = result.replay;
                  setResult(null);
                  setGoalUnlocked([]);
                  if (replay) window.setTimeout(() => void spin(), 150);
                }}
                icon={result.replay ? "refresh" : undefined}
              >
                {result.replay ? "Girar de novo (grátis)" : "Fechar"}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!buying}
        onClose={() => {
          if (buyLoading) return;
          setBuying(null);
        }}
        title={
          buying
            ? `${buying.credits} ${buying.credits === 1 ? "crédito" : "créditos"}${
                buying.offer ? " · oferta de assinante" : ""
              }`
            : ""
        }
        description={
          buying?.offer
            ? `Oferta exclusiva de assinante com ${offer?.discountPercent ?? 0}% de desconto. Válida só hoje.`
            : `Cada crédito vale ${creditPriceText} e dá 1 giro na roleta.`
        }
        size="sm"
      >
        {buying && (
          <div>
            {buying.offer && offer && (
              <p className="sorte-panel-text mb-3">
                De <s>{offer.original}</s> por <strong>{offer.total}</strong>.
              </p>
            )}
            <div className="sorte-buy-total">
              <span>Total</span>
              <strong>{buying.total || `R$ ${((buying.credits * creditCents) / 100).toFixed(2).replace(".", ",")}`}</strong>
            </div>
            <p className="sorte-panel-text mt-3">
              O pedido é registrado agora. O pagamento é combinado no WhatsApp. Os créditos entram na conta depois da
              confirmação do atendimento.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <Button block loading={buyLoading} onClick={buy} icon="cart">
                Registrar pedido
              </Button>
              <Button
                block
                variant="ghost"
                onClick={() => setBuying(null)}
                disabled={buyLoading}
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!order} onClose={() => setOrder(null)} title="Pedido registrado" size="sm">
        {order && (
          <div>
            <p className="sorte-panel-text">
              Pedido <strong className="sorte-code">{order.code}</strong> · {order.credits}{" "}
              {order.credits === 1 ? "crédito" : "créditos"} · {order.total}
            </p>
            <p className="sorte-panel-text mt-2">
              Envie o pedido para o atendimento no WhatsApp. Os créditos entram depois da confirmação do pagamento.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              {order.url ? (
                <a href={order.url} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-block">
                  Abrir WhatsApp
                </a>
              ) : (
                <Alert tone="warning">O WhatsApp comercial ainda não está configurado. A equipe entra em contato.</Alert>
              )}
              <Button variant="ghost" block onClick={() => setOrder(null)}>
                Voltar para a roleta
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
