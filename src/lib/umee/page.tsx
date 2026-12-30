import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useApp } from "@/lib/store";
import { dateTimeBR } from "@/lib/api";
import { EmptyState, Skeleton } from "@/components/ui";
import { Icon } from "@/components/icons";
import { getUMEE, type UmeeSnapshot } from "./engine";
import { UmeeCoupons } from "./coupons";
import type { UmeeAchievement, UmeeChallenge } from "./types";

const KIND_LABEL: Record<string, string> = {
  daily: "Diário",
  weekly: "Semanal",
  custom: "Personalizado",
  thematic: "Temático",
  progressive: "Progressivo",
  special: "Especial",
};

const METRIC_LABEL: Record<string, string> = {
  explore: "seções descobertas",
  orders: "pedidos confirmados",
  subscriptions: "assinatura ativa",
  challenges: "desafios concluídos",
  profile: "perfil completo",
  events: "atividades",
  level: "nível",
};

const CATEGORY_LABEL: Record<string, string> = {
  explore: "Exploração",
  order: "Pedidos",
  subscription: "Assinatura",
  profile: "Perfil",
};

function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-vetiver/10 bg-vetiver/[0.03] px-3.5 py-3">
      <div>
        <p className="text-xs font-medium text-bark/90">{label}</p>
        <p className="mt-0.5 text-[0.68rem] leading-relaxed text-mist">{hint}</p>
      </div>
      <button
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition ${
          checked ? "border-violet/60 bg-violet/70" : "border-vetiver/15 bg-vetiver/10"
        }`}
      >
        <span
          className={`absolute top-0.5 h-4.5 w-4.5 rounded-full bg-vetiver transition-all ${checked ? "left-[1.35rem]" : "left-0.5"}`}
          style={{ height: 18, width: 18 }}
        />
      </button>
    </div>
  );
}

function AchievementCard({ achievement }: { achievement: UmeeAchievement }) {
  const secret = achievement.hidden && !achievement.unlocked;
  return (
    <div
      className={`group relative overflow-hidden rounded-2xl border p-3.5 transition ${
        achievement.unlocked
          ? "border-violet/40 bg-gradient-to-br from-violet/20 via-plum/40 to-transparent shadow-[0_20px_50px_-30px_rgba(90,107,79,.95)]"
          : "border-vetiver/10 bg-vetiver/[0.02] hover:border-vetiver/20 hover:bg-vetiver/[0.04]"
      }`}
    >
      {achievement.unlocked && (
        <span className="pointer-events-none absolute -right-10 -top-12 h-28 w-28 rounded-full bg-pink/20 blur-2xl" />
      )}
      <div className="relative flex items-start gap-2.5">
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 transition ${
            achievement.unlocked
              ? "bg-gradient-to-br from-violet to-pink text-bark ring-vetiver/25 shadow-[0_10px_24px_-14px_rgba(71,87,62,.95)]"
              : "bg-vetiver/6 text-bark/35 ring-vetiver/5 group-hover:text-bark/55"
          }`}
        >
          <Icon name={achievement.unlocked ? "crown" : "lock"} className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold">{secret ? "Conquista secreta" : achievement.title}</p>
            {achievement.unlocked && achievement.xp > 0 && (
              <span className="chip chip-violet shrink-0 !px-1.5 !py-0 !text-[0.55rem]">+{achievement.xp} XP</span>
            )}
          </div>
          <p className="mt-0.5 text-[0.7rem] leading-relaxed text-mist">
            {secret ? "Continue explorando para descobrir." : achievement.description}
          </p>
          {!secret && (
            <p className={`mt-1 text-[0.62rem] uppercase tracking-wider ${achievement.unlocked ? "text-[#3f4d39]" : "text-bark/35"}`}>
              {achievement.unlocked
                ? `Desbloqueada em ${dateTimeBR(achievement.unlockedAt)}`
                : `${achievement.target} ${METRIC_LABEL[achievement.metric] ?? achievement.metric}`}
              {!achievement.unlocked && achievement.xp > 0 ? ` · +${achievement.xp} XP` : ""}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function ChallengeRow({ challenge }: { challenge: UmeeChallenge }) {
  const pct = Math.min(100, Math.round((challenge.progress / Math.max(1, challenge.target)) * 100));
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border p-3.5 transition ${
        challenge.completed
          ? "border-[#2f6b4f]/30 bg-gradient-to-br from-[#2f6b4f]/10 via-transparent to-transparent"
          : "border-vetiver/10 bg-vetiver/[0.02] hover:border-vetiver/20"
      }`}
    >
      {challenge.completed && <span className="absolute inset-y-0 left-0 w-[2px] bg-gradient-to-b from-[#2f6b4f] to-violet" />}
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip">{KIND_LABEL[challenge.kind] ?? challenge.kind}</span>
        {challenge.completed && <span className="chip chip-green">Concluído</span>}
        <span className="ml-auto text-[0.65rem] text-mist">
          {challenge.completed ? dateTimeBR(challenge.completedAt) : challenge.endsAt ? `até ${dateTimeBR(challenge.endsAt)}` : "sem prazo"}
        </span>
      </div>
      <p className="mt-1.5 text-sm font-semibold">{challenge.title}</p>
      {challenge.description && <p className="mt-0.5 text-[0.7rem] leading-relaxed text-mist">{challenge.description}</p>}
      <div className="mt-2.5 flex items-center gap-3">
        <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-vetiver/8 ring-1 ring-inset ring-vetiver/5">
          <div
            className={`h-full rounded-full transition-all ${
              challenge.completed
                ? "bg-gradient-to-r from-[#2f6b4f] to-[#2f6b4f]"
                : "bg-gradient-to-r from-violet via-[#5a6b4f] to-pink shadow-[0_0_14px_rgba(71,87,62,.5)]"
            }`}
            style={{ width: `${challenge.completed ? 100 : pct}%` }}
          />
        </div>
        <span className="text-[0.65rem] tabular-nums text-mist">
          {challenge.completed ? challenge.target : challenge.progress}/{challenge.target}
        </span>
        {challenge.xp > 0 && <span className="chip chip-violet">+{challenge.xp} XP</span>}
      </div>
    </div>
  );
}

export default function ProgressPage() {
  const { boot, loading } = useApp();
  const engine = getUMEE();
  const [snapshot, setSnapshot] = useState<UmeeSnapshot | null>(() => engine?.snapshot() ?? null);

  useEffect(() => {
    if (!engine) return;
    const sync = () => setSnapshot(engine.snapshot());
    sync();
    void engine.refresh(true);
    return engine.subscribe(sync);
  }, [engine]);

  if (loading) {
    return (
      <div className="container-x py-14">
        <Skeleton className="h-28 w-full rounded-3xl" />
        <Skeleton className="mt-5 h-72 w-full rounded-3xl" />
      </div>
    );
  }

  if (!boot?.user) {
    return (
      <div className="container-x py-20">
        <div className="mx-auto max-w-md">
          <EmptyState
            icon="lock"
            title="Seu progresso"
            description="Entre na sua conta para ver nível, conquistas, desafios e histórico."
            action={
              <Link to="/entrar?next=/progresso" className="btn btn-primary">
                Entrar
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const state = snapshot?.state;

  if (!state) {
    return (
      <div className="container-x py-14">
        <div className="card p-6">
          <h1 className="font-display text-xl font-bold">Progresso</h1>
          <p className="mt-2 text-sm text-mist">
            {snapshot?.error ?? "Carregando seu progresso…"}
          </p>
          {snapshot?.error && (
            <button className="btn btn-ghost btn-sm mt-4" onClick={() => void engine?.refresh(true)}>
              Tentar novamente
            </button>
          )}
        </div>
      </div>
    );
  }

  const unlocked = state.achievements.filter((achievement) => achievement.unlocked).length;
  const completedChallenges = state.challenges.filter((challenge) => challenge.completed).length;

  return (
    <div className="container-x py-10">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Sua jornada</p>
          <h1 className="display text-3xl">Progresso</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-mist">
            Reconhecimento por atividades reais na plataforma. Participar é opcional e não há penalidade por ficar ausente.
          </p>
        </div>
        <Link to="/catalogo" className="btn btn-ghost btn-sm self-start sm:self-auto">
          <Icon name="box" className="h-3.5 w-3.5" /> Ir ao catálogo
        </Link>
      </div>

      <section className="mt-6 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="card relative overflow-hidden p-5">
          <span className="pointer-events-none absolute -right-16 -top-24 h-52 w-52 rounded-full bg-violet/25 blur-3xl" />
          <span className="pointer-events-none absolute -left-12 bottom-0 h-36 w-36 rounded-full bg-pink/15 blur-3xl" />
          <div className="relative flex items-center gap-4">
            <div className="relative flex h-[4.5rem] w-[4.5rem] shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet via-[#5a6b4f] to-pink p-[2px] shadow-[0_20px_46px_-20px_rgba(71,87,62,.85)]">
              <div className="flex h-full w-full flex-col items-center justify-center rounded-[0.95rem] bg-paper-2">
                <span className="text-[0.48rem] font-semibold uppercase tracking-[0.2em] text-bark/40">Nível</span>
                <span className="font-display text-2xl font-extrabold leading-none text-bark">{state.progress.level}</span>
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[0.62rem] uppercase tracking-wider text-bark/45">Progresso do nível</p>
              <p className="font-display text-lg font-bold leading-tight">
                {state.progress.level >= 100 ? "Nível máximo alcançado" : `Faltam ${state.progress.nextLevelXp - state.progress.xp} XP para o nível ${state.progress.level + 1}`}
              </p>
              <div className="relative mt-2.5 h-2.5 overflow-hidden rounded-full bg-vetiver/8 ring-1 ring-inset ring-vetiver/5">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet via-[#5a6b4f] to-pink shadow-[0_0_18px_rgba(71,87,62,.6)] transition-all"
                  style={{ width: `${state.progress.progressPct}%` }}
                />
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[0.68rem]">
                <span className="text-mist">
                  <strong className="font-semibold text-bark/85 tabular-nums">{state.progress.xpIntoTier}</strong>
                  <span className="tabular-nums"> / {state.progress.xpTier} XP neste nível</span>
                </span>
                <span className="chip chip-violet !px-2 !py-0 !text-[0.6rem] tabular-nums">{state.progress.progressPct}%</span>
              </div>
              <p className="mt-1 text-[0.64rem] text-mist">
                Total acumulado: <strong className="font-semibold text-bark/80 tabular-nums">{state.progress.xp} XP</strong>
              </p>
            </div>
          </div>

          <div className="relative mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {state.categories.map((category) => (
              <div
                key={category.id}
                className="rounded-xl border border-vetiver/10 bg-vetiver/[0.03] px-3 py-2.5 transition hover:border-violet/35 hover:bg-violet/[0.08]"
              >
                <p className="text-[0.58rem] uppercase tracking-[0.14em] text-bark/40">
                  {CATEGORY_LABEL[category.id] ?? category.id}
                </p>
                <p className="mt-1 flex items-baseline gap-1">
                  <span className="font-display text-lg font-bold leading-none tabular-nums">{category.points}</span>
                  <span className="text-[0.58rem] font-medium text-mist">XP</span>
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="card space-y-2 p-5">
          <p className="text-[0.62rem] uppercase tracking-wider text-bark/45">Preferências</p>
          <Toggle
            checked={state.preferences.enabled}
            label="Gamificação"
            hint="Desligar interrompe novas recompensas e reconhecimentos; seu histórico continua visível."
            onChange={(value) => void engine?.setPreferences({ enabled: value })}
          />
          <Toggle
            checked={state.preferences.notifications}
            label="Reconhecimentos"
            hint="Avisos discretos ao desbloquear conquistas ou concluir desafios."
            onChange={(value) => void engine?.setPreferences({ notifications: value })}
          />
          <p className="rounded-xl border border-vetiver/8 bg-vetiver/5 px-3.5 py-2.5 text-[0.68rem] leading-relaxed text-mist">
            {state.enabled
              ? `Limite diário de ${state.dailyCap} XP para descobertas · ${state.dailyExplorePoints} XP usados hoje.`
              : "A gamificação está desativada para sua conta. Nenhuma nova recompensa será concedida."}
          </p>
        </div>
      </section>

      <section className="mt-4 card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet/30 to-pink/20 text-[#3f4d39] ring-1 ring-vetiver/10">
              <Icon name="spark" className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-bold">Economia de XP</h2>
              <p className="text-[0.68rem] text-mist">
                Limites calculados no fuso {state.economy.timezone}. O XP já conquistado nunca é reduzido.
              </p>
            </div>
          </div>
          {state.economy.suspended && (
            <span className="chip chip-flame">
              ganhos suspensos até {dateTimeBR(state.economy.suspendedUntil)}
            </span>
          )}
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-[0.62rem] uppercase tracking-wider text-bark/45">Hoje</p>
              <p className="text-[0.68rem] text-mist">
                {state.economy.dailyUsed}/{state.economy.dailyCap} XP · restam {state.economy.dailyRemaining}
              </p>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-vetiver/8">
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet to-pink"
                style={{ width: `${state.economy.dailyCap > 0 ? Math.min(100, Math.round((state.economy.dailyUsed / state.economy.dailyCap) * 100)) : 0}%` }}
              />
            </div>
            <p className="mt-1 text-[0.62rem] text-bark/35">renova em {dateTimeBR(state.economy.dailyResetsAt)}</p>
          </div>
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-[0.62rem] uppercase tracking-wider text-bark/45">Semana</p>
              <p className="text-[0.68rem] text-mist">
                {state.economy.weeklyUsed}/{state.economy.weeklyCap} XP · restam {state.economy.weeklyRemaining}
              </p>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-vetiver/8">
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet to-pink"
                style={{ width: `${state.economy.weeklyCap > 0 ? Math.min(100, Math.round((state.economy.weeklyUsed / state.economy.weeklyCap) * 100)) : 0}%` }}
              />
            </div>
            <p className="mt-1 text-[0.62rem] text-bark/35">renova em {dateTimeBR(state.economy.weeklyResetsAt)}</p>
          </div>
        </div>

        {state.economy.categories.some((category) => category.cap > 0) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {state.economy.categories
              .filter((category) => category.cap > 0)
              .map((category) => (
                <span key={category.id} className="chip">
                  {CATEGORY_LABEL[category.id] ?? category.id}: {category.used}/{category.cap}
                </span>
              ))}
          </div>
        )}

        {state.economy.dailyRemaining === 0 || state.economy.weeklyRemaining === 0 ? (
          <p className="mt-2 text-[0.68rem] text-flame">
            {state.economy.dailyRemaining === 0
              ? "Limite diário atingido. Novos ganhos voltam na renovação."
              : "Limite semanal atingido. Novos ganhos voltam na próxima semana."}
          </p>
        ) : null}
      </section>

      <UmeeCoupons />

      <section className="mt-6">
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold">Conquistas</h2>
            <p className="text-[0.7rem] text-mist">
              {unlocked} de {state.achievements.length} desbloqueadas
            </p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {state.achievements.map((achievement) => (
            <AchievementCard key={achievement.id} achievement={achievement} />
          ))}
        </div>
      </section>

      <section className="mt-6">
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold">Desafios ativos</h2>
            <p className="text-[0.7rem] text-mist">
              {completedChallenges} concluído(s) · apenas desafios ligados a atividades reais
            </p>
          </div>
        </div>
        {state.challenges.length === 0 ? (
          <p className="card px-4 py-6 text-center text-xs text-mist">Nenhum desafio ativo neste momento.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {state.challenges.map((challenge) => (
              <ChallengeRow key={challenge.id} challenge={challenge} />
            ))}
          </div>
        )}
      </section>

      <section className="mt-6">
        <h2 className="font-display text-lg font-bold">Histórico</h2>
        <p className="text-[0.7rem] text-mist">Registros calculados pelo servidor, sem pontos enviados pelo navegador.</p>
        {state.history.length === 0 ? (
          <p className="card mt-3 px-4 py-6 text-center text-xs text-mist">Nada registrado ainda.</p>
        ) : (
          <ul className="mt-3 divide-y divide-white/8 rounded-2xl border border-vetiver/10 bg-vetiver/[0.02]">
            {state.history.map((entry, index) => (
              <li key={`${entry.at}-${index}`} className="flex items-center gap-3 px-4 py-2.5 transition hover:bg-vetiver/[0.03]">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset ${
                    entry.kind === "achievement"
                      ? "bg-violet/20 text-[#3f4d39] ring-violet/25"
                      : entry.kind === "challenge"
                        ? "bg-[#2f6b4f]/12 text-[#2f6b4f] ring-[#2f6b4f]/20"
                        : "bg-vetiver/6 text-bark/55 ring-vetiver/5"
                  }`}
                >
                  <Icon name={entry.kind === "achievement" ? "crown" : entry.kind === "challenge" ? "checkCircle" : "spark"} className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs">{entry.title}</p>
                  <p className="text-[0.62rem] text-mist">{dateTimeBR(entry.at)}</p>
                </div>
                {entry.points > 0 && <span className="chip chip-violet">+{entry.points} XP</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="mt-6 text-[0.68rem] leading-relaxed text-mist">
        Recompensas são apenas de progresso interno (XP, medalhas e desafios). Nenhum cupom, desconto ou benefício
        financeiro é concedido por esta camada.
      </p>
    </div>
  );
}
