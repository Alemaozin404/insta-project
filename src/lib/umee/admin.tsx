import { useEffect, useState } from "react";
import { api, dateTimeBR } from "@/lib/api";
import { useToast } from "@/lib/store";
import { Icon } from "@/components/icons";
import { Button, Field, Input, Select } from "@/components/ui";
import { AdminError, AdminLoading, AdminSection, StatCard, useAdminData } from "@/admin/shared";

type Points = { explore: number; order: number; subscription: number; profile: number };

type Challenge = {
  id: string;
  title: string;
  description: string | null;
  kind: string;
  metric: string;
  target: number;
  xp_reward: number;
  starts_at: string;
  ends_at: string | null;
  active: number;
};

type Achievement = {
  id: string;
  title: string;
  description: string;
  metric: string;
  target: number;
  hidden: boolean;
  xp: number;
  unlockedBy: number;
};

type Overview = {
  metrics: {
    totalUsers: number;
    xpTotal: number;
    achievementsUnlocked: number;
    challengesCompleted: number;
    eventsToday: number;
    activeChallenges: number;
    xpToday: number;
    xpWeek: number;
    usersAtDailyLimit: number;
    usersAtWeeklyLimit: number;
    couponsIssued: number;
    couponsReleased: number;
    couponsRedeemed: number;
    couponsExpired: number;
  };
  limits: {
    dailyCap: number;
    weeklyCap: number;
    timezone: string;
    weekStartsOn: number;
    dailyResetsAt: string;
    weeklyResetsAt: string;
    suspended: boolean;
    suspendedUntil: string | null;
  };
  settings: {
    enabled: boolean;
    points: Points;
    dailyCap: number;
    weeklyCap: number;
    timezone: string;
    weekStartsOn: number;
    categoryCaps: Record<string, number>;
    activities: Record<string, boolean>;
    suspendedUntil: string | null;
    customAchievements: unknown[];
  };
  challenges: Challenge[];
  achievements: Achievement[];
  recent: { kind: string; points: number; detail: string; createdAt: string; user: string; email: string }[];
  audit: { actor: string | null; action: string; entity: string | null; entityId: string | null; details: string | null; createdAt: string }[];
};

const METRICS = [
  ["explore", "Seções descobertas"],
  ["orders", "Pedidos confirmados"],
  ["subscriptions", "Assinatura ativa"],
  ["challenges", "Desafios concluídos"],
  ["profile", "Perfil completo"],
  ["events", "Atividades"],
  ["level", "Nível"],
];

const KINDS = ["daily", "weekly", "custom", "thematic", "progressive", "special"];

export default function GamificationAdmin() {
  const { data, loading, error, reload } = useAdminData<Overview>("/admin/gamification");
  const toast = useToast();
  const [points, setPoints] = useState<Points>({ explore: 8, order: 40, subscription: 60, profile: 20 });
  const [dailyCap, setDailyCap] = useState(120);
  const [weeklyCap, setWeeklyCap] = useState(500);
  const [timezone, setTimezone] = useState("America/Sao_Paulo");
  const [weekStartsOn, setWeekStartsOn] = useState(1);
  const [suspendedUntil, setSuspendedUntil] = useState("");
  const [categoryCaps, setCategoryCaps] = useState<Record<string, number>>({});
  const [activities, setActivities] = useState<Record<string, boolean>>({ explore: true, order: true, subscription: true, profile: true });
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [challenge, setChallenge] = useState({
    title: "",
    description: "",
    kind: "custom",
    metric: "explore",
    target: 3,
    xp: 20,
    days: 7,
  });
  const [achievement, setAchievement] = useState({
    id: "",
    title: "",
    description: "",
    metric: "explore",
    target: 3,
    xp: 20,
    hidden: false,
  });

  useEffect(() => {
    if (!data) return;
    setPoints(data.settings.points);
    setDailyCap(data.settings.dailyCap);
    setWeeklyCap(data.settings.weeklyCap);
    setTimezone(data.settings.timezone);
    setWeekStartsOn(data.settings.weekStartsOn);
    setSuspendedUntil(data.settings.suspendedUntil ? data.settings.suspendedUntil.slice(0, 16) : "");
    setCategoryCaps(data.settings.categoryCaps ?? {});
    setActivities({ explore: true, order: true, subscription: true, profile: true, ...(data.settings.activities ?? {}) });
    setEnabled(data.settings.enabled);
  }, [data]);

  const run = async (key: string, action: () => Promise<unknown>, success: string) => {
    setBusy(key);
    try {
      await action();
      toast(success, "success");
      await reload();
    } catch (err: any) {
      toast(err?.message ?? "Não foi possível concluir a ação.", "error");
    } finally {
      setBusy(null);
    }
  };

  if (loading || !data) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-2xl font-bold">Gamificação</h1>
        {error ? <AdminError message={error} onRetry={() => void reload()} /> : <AdminLoading rows={5} />}
      </div>
    );
  }

  const number = (value: number) => value.toLocaleString("pt-BR");

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Engajamento</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Gamificação</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-mist">
            XP, níveis, conquistas e desafios calculados no servidor. Desative a campanha a qualquer momento — nada é
            aplicado a pedidos, preços ou autenticação.
          </p>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => void reload()}>
          <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Usuários com progresso" value={number(data.metrics.totalUsers)} icon="users" tone="violet" />
        <StatCard label="XP distribuído" value={number(data.metrics.xpTotal)} icon="spark" tone="pink" />
        <StatCard label="Conquistas" value={number(data.metrics.achievementsUnlocked)} hint={`${data.achievements.length} definidas`} icon="crown" tone="flame" />
        <StatCard
          label="Desafios"
          value={number(data.metrics.challengesCompleted)}
          hint={`${data.metrics.activeChallenges} ativo(s) agora`}
          icon="checkCircle"
          tone="green"
        />
        <StatCard label="XP hoje" value={number(data.metrics.xpToday)} hint={`limite diário ${data.limits.dailyCap}`} icon="spark" tone="violet" />
        <StatCard label="XP na semana" value={number(data.metrics.xpWeek)} hint={`limite semanal ${data.limits.weeklyCap}`} icon="spark" tone="pink" />
        <StatCard
          label="Usuários no limite"
          value={`${number(data.metrics.usersAtDailyLimit)}/${number(data.metrics.usersAtWeeklyLimit)}`}
          hint="diário / semanal"
          icon="users"
          tone="flame"
        />
        <StatCard
          label="Cupons"
          value={number(data.metrics.couponsIssued)}
          hint={`${data.metrics.couponsReleased} liberados · ${data.metrics.couponsRedeemed} resgatados · ${data.metrics.couponsExpired} expirados`}
          icon="tag"
          tone="green"
        />
      </div>

      <AdminSection
        title="Pontuação e limites"
        description="Os pontos valem apenas para eventos verificados no servidor. Descobertas têm limite diário."
        action={
          <Button
            size="sm"
            disabled={busy === "settings"}
            onClick={() =>
              void run(
                "settings",
                () =>
                  api("/admin/gamification/settings", {
                    method: "PUT",
                    body: {
                      enabled,
                      points,
                      dailyCap,
                      weeklyCap,
                      timezone,
                      weekStartsOn,
                      categoryCaps,
                      activities,
                      suspendedUntil: suspendedUntil || null,
                    },
                  }),
                "Configuração salva.",
              )
            }
          >
            Salvar
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(["explore", "order", "subscription", "profile"] as const).map((key) => (
            <Field
              key={key}
              label={
                key === "explore"
                  ? "XP por seção descoberta"
                  : key === "order"
                    ? "XP por pedido confirmado"
                    : key === "subscription"
                      ? "XP por assinatura ativa"
                      : "XP por perfil completo"
              }
              htmlFor={`umee-${key}`}
            >
              <Input
                id={`umee-${key}`}
                type="number"
                min={0}
                max={300}
                value={points[key]}
                onChange={(event) => setPoints({ ...points, [key]: Number(event.target.value) || 0 })}
              />
            </Field>
          ))}
          <Field label="Limite diário de XP" htmlFor="umee-cap">
            <Input
              id="umee-cap"
              type="number"
              min={0}
              max={2000}
              value={dailyCap}
              onChange={(event) => setDailyCap(Number(event.target.value) || 0)}
            />
          </Field>
          <Field label="Limite semanal de XP" htmlFor="umee-week">
            <Input
              id="umee-week"
              type="number"
              min={0}
              max={20000}
              value={weeklyCap}
              onChange={(event) => setWeeklyCap(Number(event.target.value) || 0)}
            />
          </Field>
          <Field label="Fuso horário (IANA)" htmlFor="umee-tz" hint="Calendário e renovação dos limites">
            <Input id="umee-tz" value={timezone} onChange={(event) => setTimezone(event.target.value)} />
          </Field>
          <Field label="Semana começa em" htmlFor="umee-weekday">
            <Select id="umee-weekday" value={String(weekStartsOn)} onChange={(event) => setWeekStartsOn(Number(event.target.value))}>
              <option value="1">Segunda-feira</option>
              <option value="0">Domingo</option>
              <option value="6">Sábado</option>
            </Select>
          </Field>
          <Field label="Suspender ganhos até" htmlFor="umee-suspend" hint="Vazio = sem suspensão">
            <Input
              id="umee-suspend"
              type="datetime-local"
              value={suspendedUntil}
              onChange={(event) => setSuspendedUntil(event.target.value)}
            />
          </Field>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(["explore", "order", "subscription", "profile"] as const).map((key) => (
            <Field key={key} label={`Limite diário · ${key}`} htmlFor={`umee-cat-${key}`} hint="0 = sem limite">
              <Input
                id={`umee-cat-${key}`}
                type="number"
                min={0}
                max={10000}
                value={categoryCaps[key] ?? 0}
                onChange={(event) => setCategoryCaps({ ...categoryCaps, [key]: Number(event.target.value) || 0 })}
              />
            </Field>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-3">
          {(["explore", "order", "subscription", "profile"] as const).map((key) => (
            <label key={key} className="flex items-center gap-2 text-xs text-bark/80">
              <input
                type="checkbox"
                checked={activities[key] !== false}
                onChange={(event) => setActivities({ ...activities, [key]: event.target.checked })}
              />
              {key === "explore" ? "Seções" : key === "order" ? "Pedidos" : key === "subscription" ? "Assinatura" : "Perfil"}
            </label>
          ))}
        </div>
        <label className="mt-3 flex items-center gap-2 text-xs text-bark/80">
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          Gamificação ativa para todos os usuários
        </label>
        <p className="mt-3 text-[0.68rem] leading-relaxed text-mist">
          Eventos verificados: pedidos com status pago/processando/concluído, assinatura ativa e perfil com nome e
          Instagram. O navegador só informa qual seção foi descoberta; pontos nunca são aceitos do cliente. Limites
          diário e semanal são aplicados juntos: XP concedido = menor valor entre atividade, restante do dia e da semana.
          Renovação diária em {dateTimeBR(data.limits.dailyResetsAt)} · semanal em {dateTimeBR(data.limits.weeklyResetsAt)}.
        </p>
      </AdminSection>

      <AdminSection
        title="Central de cupons"
        description="Criação, liberação e distribuição só existem na administração. XP não gera cupons automaticamente."
        action={
          <a href="/admin/cupons" className="btn btn-ghost btn-sm">
            Abrir central
          </a>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Emitidos" value={number(data.metrics.couponsIssued)} icon="tag" tone="violet" />
          <StatCard label="Liberados" value={number(data.metrics.couponsReleased)} icon="tag" tone="green" />
          <StatCard label="Resgatados" value={number(data.metrics.couponsRedeemed)} icon="checkCircle" tone="pink" />
          <StatCard label="Expirados" value={number(data.metrics.couponsExpired)} icon="clock" tone="flame" />
        </div>
        <p className="mt-3 text-[0.68rem] leading-relaxed text-mist">
          A distribuição individual, por grupo ou geral é uma ação administrativa auditada. Acumular XP não libera
          cupons comerciais; conquistas e desafios apenas podem indicar elegibilidade.
        </p>
      </AdminSection>

      <AdminSection title="Alterações administrativas" description="Histórico auditável de XP e cupons.">
        {data.audit.length === 0 ? (
          <p className="text-xs text-mist">Nenhuma alteração administrativa registrada.</p>
        ) : (
          <div className="space-y-2">
            {data.audit.map((row, index) => (
              <div key={`${row.createdAt}-${index}`} className="flex flex-col gap-1 rounded-xl border border-vetiver/10 bg-vetiver/[0.02] p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium">{row.action}</p>
                  <p className="truncate text-[0.66rem] text-mist">{row.actor ?? "—"} · {row.entityId ?? "—"}</p>
                </div>
                <p className="text-[0.64rem] text-mist">{dateTimeBR(row.createdAt)}</p>
              </div>
            ))}
          </div>
        )}
      </AdminSection>

      <AdminSection title="Desafios" description="Expiração e renovação controladas pelo servidor; metas ligadas a atividades reais.">
        <div className="space-y-2">
          {data.challenges.map((item) => (
            <div key={item.id} className="flex flex-col gap-2 rounded-xl border border-vetiver/10 bg-vetiver/[0.02] p-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">
                  {item.title} <span className="ml-1 text-[0.62rem] uppercase tracking-wider text-mist">{item.kind}</span>
                </p>
                <p className="text-[0.66rem] text-mist">
                  {item.target} × {item.metric} · +{item.xp_reward} XP ·{" "}
                  {item.active ? "ativo" : "desativado"} · até {item.ends_at ? new Date(item.ends_at).toLocaleDateString("pt-BR") : "sem prazo"}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={busy === item.id}
                  onClick={() =>
                    void run(
                      item.id,
                      () => api(`/admin/gamification/challenges/${item.id}`, { method: "PATCH", body: { active: !item.active } }),
                      item.active ? "Desafio desativado." : "Desafio reativado.",
                    )
                  }
                >
                  {item.active ? "Desativar" : "Ativar"}
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={busy === `renew-${item.id}`}
                  onClick={() =>
                    void run(
                      `renew-${item.id}`,
                      () => api(`/admin/gamification/challenges/${item.id}/renew`, { method: "POST", body: { days: 7 } }),
                      "Desafio renovado por 7 dias.",
                    )
                  }
                >
                  Renovar 7 dias
                </button>
              </div>
            </div>
          ))}
          {data.challenges.length === 0 && <p className="text-xs text-mist">Nenhum desafio criado.</p>}
        </div>

        <div className="mt-4 rounded-xl border border-vetiver/10 bg-vetiver/5 p-3">
          <p className="mb-2 text-[0.68rem] font-semibold uppercase tracking-wider text-bark/60">Novo desafio</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Título" htmlFor="umee-ch-title">
              <Input id="umee-ch-title" value={challenge.title} onChange={(e) => setChallenge({ ...challenge, title: e.target.value })} maxLength={80} />
            </Field>
            <Field label="Descrição" htmlFor="umee-ch-desc">
              <Input id="umee-ch-desc" value={challenge.description} onChange={(e) => setChallenge({ ...challenge, description: e.target.value })} maxLength={240} />
            </Field>
            <Field label="Tipo" htmlFor="umee-ch-kind">
              <Select
                id="umee-ch-kind"
                value={challenge.kind}
                onChange={(e) => setChallenge({ ...challenge, kind: e.target.value })}
              >
                {KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {kind}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Métrica" htmlFor="umee-ch-metric">
              <Select
                id="umee-ch-metric"
                value={challenge.metric}
                onChange={(e) => setChallenge({ ...challenge, metric: e.target.value })}
              >
                {METRICS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Meta" htmlFor="umee-ch-target">
              <Input id="umee-ch-target" type="number" min={1} value={challenge.target} onChange={(e) => setChallenge({ ...challenge, target: Number(e.target.value) || 1 })} />
            </Field>
            <Field label="XP de recompensa" htmlFor="umee-ch-xp">
              <Input id="umee-ch-xp" type="number" min={0} max={500} value={challenge.xp} onChange={(e) => setChallenge({ ...challenge, xp: Number(e.target.value) || 0 })} />
            </Field>
            <Field label="Duração em dias" htmlFor="umee-ch-days">
              <Input id="umee-ch-days" type="number" min={1} max={90} value={challenge.days} onChange={(e) => setChallenge({ ...challenge, days: Number(e.target.value) || 1 })} />
            </Field>
          </div>
          <div className="mt-3">
            <Button
              size="sm"
              disabled={busy === "create-challenge" || challenge.title.trim().length < 3}
              onClick={() =>
                void run(
                  "create-challenge",
                  () =>
                    api("/admin/gamification/challenges", {
                      method: "POST",
                      body: {
                        ...challenge,
                        startsAt: new Date().toISOString(),
                        endsAt: new Date(Date.now() + challenge.days * 86400_000).toISOString(),
                      },
                    }),
                  "Desafio criado.",
                ).then(() => setChallenge({ ...challenge, title: "", description: "" }))
              }
            >
              Criar desafio
            </Button>
          </div>
        </div>
      </AdminSection>

      <AdminSection title="Conquistas" description="Definições embutidas e conquistas personalizadas adicionadas pela administração.">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {data.achievements.map((item) => (
            <div key={item.id} className="rounded-xl border border-vetiver/10 bg-vetiver/[0.02] p-3">
              <p className="text-xs font-semibold">
                {item.title} {item.hidden ? <span className="ml-1 text-[0.6rem] text-mist">oculta</span> : null}
              </p>
              <p className="mt-0.5 text-[0.66rem] leading-relaxed text-mist">{item.description}</p>
              <p className="mt-1 text-[0.62rem] uppercase tracking-wider text-bark/35">
                {item.target} × {item.metric} · +{item.xp} XP · {item.unlockedBy} usuário(s)
              </p>
            </div>
          ))}
        </div>

        <div className="mt-4 rounded-xl border border-vetiver/10 bg-vetiver/5 p-3">
          <p className="mb-2 text-[0.68rem] font-semibold uppercase tracking-wider text-bark/60">Nova conquista personalizada</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Identificador" htmlFor="umee-ac-id" hint="letras, números e hífen">
              <Input id="umee-ac-id" value={achievement.id} onChange={(e) => setAchievement({ ...achievement, id: e.target.value })} maxLength={40} />
            </Field>
            <Field label="Título" htmlFor="umee-ac-title">
              <Input id="umee-ac-title" value={achievement.title} onChange={(e) => setAchievement({ ...achievement, title: e.target.value })} maxLength={60} />
            </Field>
            <Field label="Descrição" htmlFor="umee-ac-desc">
              <Input id="umee-ac-desc" value={achievement.description} onChange={(e) => setAchievement({ ...achievement, description: e.target.value })} maxLength={160} />
            </Field>
            <Field label="Métrica" htmlFor="umee-ac-metric">
              <Select
                id="umee-ac-metric"
                value={achievement.metric}
                onChange={(e) => setAchievement({ ...achievement, metric: e.target.value })}
              >
                {METRICS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Meta" htmlFor="umee-ac-target">
              <Input id="umee-ac-target" type="number" min={1} value={achievement.target} onChange={(e) => setAchievement({ ...achievement, target: Number(e.target.value) || 1 })} />
            </Field>
            <Field label="XP" htmlFor="umee-ac-xp">
              <Input id="umee-ac-xp" type="number" min={0} max={200} value={achievement.xp} onChange={(e) => setAchievement({ ...achievement, xp: Number(e.target.value) || 0 })} />
            </Field>
          </div>
          <label className="mt-2 flex items-center gap-2 text-[0.7rem] text-bark/75">
            <input type="checkbox" checked={achievement.hidden} onChange={(e) => setAchievement({ ...achievement, hidden: e.target.checked })} />
            Conquista oculta até desbloquear
          </label>
          <div className="mt-3">
            <Button
              size="sm"
              disabled={busy === "create-achievement" || !achievement.id || achievement.title.length < 3}
              onClick={() =>
                void run(
                  "create-achievement",
                  () => api("/admin/gamification/achievements", { method: "POST", body: achievement }),
                  "Conquista criada.",
                ).then(() => setAchievement({ ...achievement, id: "", title: "", description: "" }))
              }
            >
              Criar conquista
            </Button>
          </div>
        </div>
      </AdminSection>

      <AdminSection title="Eventos recentes" description={`${data.metrics.eventsToday} evento(s) hoje. Registro auditável por usuário.`}>
        {data.recent.length === 0 ? (
          <p className="text-xs text-mist">Nenhum evento registrado ainda.</p>
        ) : (
          <div className="tbl-plain overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[0.72rem]">
              <thead className="text-[0.6rem] uppercase tracking-wider text-mist">
                <tr>
                  <th className="pb-2">Usuário</th>
                  <th className="pb-2">Evento</th>
                  <th className="pb-2">XP</th>
                  <th className="pb-2">Quando</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {data.recent.map((event, index) => (
                  <tr key={`${event.createdAt}-${index}`}>
                    <td data-label="Usuário" className="py-2 pr-3">
                      <span className="block truncate">{event.user}</span>
                      <span className="block truncate text-[0.62rem] text-mist">{event.email}</span>
                    </td>
                    <td data-label="Evento" className="py-2 pr-3 text-mist">{event.detail}</td>
                    <td data-label="XP" className="py-2 pr-3">+{event.points}</td>
                    <td data-label="Quando" className="py-2 text-mist">{new Date(event.createdAt).toLocaleString("pt-BR")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminSection>
    </div>
  );
}
