import { useEffect, useMemo, useState } from "react";
import { getADRE, type ADRESnapshot } from "@/lib/adre";
import type { Incident, Severity } from "@/lib/adre";
import { Icon } from "@/components/icons";

const SEVERITY_STYLE: Record<Severity, string> = {
  critical: "border-pink/40 bg-pink/10 text-pink",
  high: "border-flame/40 bg-flame/10 text-flame",
  medium: "border-[#59431c]/40 bg-[#59431c]/10 text-[#59431c]",
  low: "border-vetiver/15 bg-vetiver/5 text-mist",
  info: "border-vetiver/15 bg-vetiver/5 text-mist",
};

const STATUS_LABEL: Record<Incident["status"], string> = {
  open: "Aberto",
  investigating: "Em investigação",
  validating: "Em validação",
  fixed: "Corrigido",
  regressed: "Reincidente",
  ignored: "Ignorado",
};

function dt(value: number): string {
  return new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export default function Diagnostico() {
  const adre = getADRE();
  const [snapshot, setSnapshot] = useState<ADRESnapshot | null>(() => adre?.snapshot() ?? null);
  const [openPrompt, setOpenPrompt] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [tick, setTick] = useState(Date.now());

  useEffect(() => {
    if (!adre) return;
    const sync = () => setSnapshot(adre.snapshot());
    sync();
    return adre.subscribe(sync);
  }, [adre]);

  useEffect(() => {
    const timer = window.setInterval(() => setTick(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const active = useMemo(
    () => (snapshot?.incidents ?? []).filter((incident) => ["open", "regressed", "validating", "investigating"].includes(incident.status)),
    [snapshot],
  );
  const history = useMemo(
    () => (snapshot?.incidents ?? []).filter((incident) => !["open", "regressed", "validating", "investigating"].includes(incident.status)),
    [snapshot],
  );

  const flash = (text: string) => {
    setMessage(text);
    window.setTimeout(() => setMessage((current) => (current === text ? null : current)), 2_500);
  };

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flash(`${label} copiado para a área de transferência.`);
    } catch {
      flash("O navegador bloqueou o clipboard; use a seleção manual do texto.");
    }
  };

  const exportJson = () => {
    if (!adre) return;
    const blob = new Blob([adre.exportJSON()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `adre-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    flash("Relatório JSON exportado.");
  };

  if (!adre || !snapshot) {
    return (
      <div className="card p-6">
        <h1 className="font-display text-xl font-bold">Diagnóstico indisponível</h1>
        <p className="mt-2 text-sm text-mist">
          O monitor ADRE não foi iniciado nesta sessão. Ele é iniciado junto com a aplicação; recarregue a página e volte.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Engenharia</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Diagnóstico (ADRE)</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-mist">
            Monitoramento local de erros, rede, desempenho e responsividade. Diagnósticos são baseados em evidências;
            nenhuma alteração de código é aplicada automaticamente.
          </p>
        </div>
        <div className="flex gap-2">
          <button className="btn btn-ghost btn-sm" onClick={() => setSnapshot(adre.snapshot())}>
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
          <button className="btn btn-primary btn-sm" onClick={exportJson}>
            <Icon name="external" className="h-3.5 w-3.5" /> Exportar JSON
          </button>
        </div>
      </div>

      {message && (
        <div className="rounded-xl border border-vetiver/12 bg-vetiver/5 px-4 py-2.5 text-xs text-bark/85">{message}</div>
      )}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-4 sm:col-span-2">
          <p className="eyebrow mb-2">Saúde da aplicação</p>
          <div className="flex items-center gap-4">
            <div
              className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border text-xl font-extrabold ${
                snapshot.health.level === "healthy"
                  ? "border-green/40 bg-green/10 text-green"
                  : snapshot.health.level === "critical"
                    ? "border-pink/40 bg-pink/10 text-pink"
                    : "border-[#59431c]/40 bg-[#59431c]/10 text-[#59431c]"
              }`}
            >
              {snapshot.health.score}
            </div>
            <div>
              <p className="font-display text-lg font-bold">{snapshot.health.label}</p>
              <p className="text-xs text-mist">
                {snapshot.health.open} incidente(s) ativo(s) · {snapshot.health.total} no histórico
              </p>
              <p className="mt-1 text-[0.68rem] text-mist">
                {snapshot.started ? "Monitor ativo" : "Monitor parado"} · atualizado em {dt(snapshot.generatedAt)}
              </p>
            </div>
          </div>
        </div>
        {(["critical", "high", "medium"] as const).map((severity) => (
          <div key={severity} className="card p-4">
            <p className="eyebrow mb-2">{severity === "critical" ? "Críticos" : severity === "high" ? "Altos" : "Médios"}</p>
            <p className="font-display text-2xl font-bold">{snapshot.health.counts[severity]}</p>
            <p className="mt-1 text-[0.68rem] text-mist">incidentes ativos</p>
          </div>
        ))}
      </section>

      <section className="card p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold">Incidentes ativos</h2>
            <p className="text-[0.7rem] text-mist">Cada item agrupa ocorrências repetidas da mesma falha.</p>
          </div>
          {active.length > 1 && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() =>
                copy(
                  active.map((incident) => adre.promptFor(incident.id) ?? "").join("\n\n---\n\n"),
                  `${active.length} prompts`,
                )
              }
            >
              Copiar todos os prompts
            </button>
          )}
        </div>

        {active.length === 0 ? (
          <p className="rounded-xl border border-vetiver/10 bg-vetiver/[0.03] px-4 py-6 text-center text-sm text-mist">
            Nenhum incidente ativo. Erros de JavaScript, promises, rede, recursos, desempenho e overflow aparecem aqui
            automaticamente.
          </p>
        ) : (
          <ul className="space-y-3">
            {active.map((incident) => {
              const prompt = adre.promptFor(incident.id) ?? "";
              const promptOpen = openPrompt === incident.id;
              const validating = incident.status === "validating";
              const latest = incident.validations[incident.validations.length - 1];
              const wait = Math.max(0, Math.ceil((cooldownUntil - tick) / 1000));
              return (
                <li key={incident.id} className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`chip border ${SEVERITY_STYLE[incident.severity]}`}>{incident.severity}</span>
                    <span className="chip">{STATUS_LABEL[incident.status]}</span>
                    <span className="text-[0.66rem] uppercase tracking-wider text-mist">{incident.category}</span>
                    <span className="ml-auto text-[0.66rem] text-mist">
                      {incident.count}× · {dt(incident.lastSeenAt)}
                    </span>
                  </div>

                  <h3 className="mt-2 text-sm font-semibold leading-snug">{incident.title}</h3>
                  <p className="mt-1 text-[0.72rem] text-mist">
                    {incident.page}
                    {incident.component ? ` · ${incident.component}` : ""}
                    {incident.file ? ` · ${incident.file}${incident.line ? `:${incident.line}` : ""}` : ""}
                  </p>

                  <div className="mt-3 rounded-xl border border-vetiver/8 bg-vetiver/[0.02] p-3">
                    <p className="text-[0.68rem] uppercase tracking-wider text-mist">
                      Causa · confiança {incident.rootCause.confidence}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-bark/85">{incident.rootCause.statement}</p>
                    <p className="mt-2 text-[0.7rem] leading-relaxed text-mist">
                      Esperado: {incident.expected}
                      <br />
                      Observado: {incident.observed}
                    </p>
                  </div>

                  <details className="mt-3 text-xs text-mist">
                    <summary className="cursor-pointer select-none text-bark/70">Evidências ({incident.evidence.length})</summary>
                    <ul className="mt-2 space-y-1.5">
                      {incident.evidence.map((evidence, index) => (
                        <li key={`${evidence.kind}-${index}`} className="rounded-lg bg-vetiver/5 px-2.5 py-1.5">
                          <span className="mr-1 text-[0.62rem] uppercase tracking-wider text-bark/40">{evidence.kind}</span>
                          <span className="whitespace-pre-wrap break-words text-[0.7rem]">{evidence.detail}</span>
                        </li>
                      ))}
                    </ul>
                    {incident.dependencies.length > 0 && (
                      <p className="mt-2 text-[0.7rem]">Dependências: {incident.dependencies.join(", ")}</p>
                    )}
                    {latest && (
                      <div className="mt-2 rounded-lg border border-vetiver/10 px-2.5 py-2">
                        <p className="text-[0.68rem] text-bark/70">
                          Última validação: {latest.verdict} · {latest.checks.filter((check) => check.ok).length}/
                          {latest.checks.length} verificações OK
                        </p>
                        <ul className="mt-1 list-inside list-disc">
                          {latest.notes.map((note) => (
                            <li key={note}>{note}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </details>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button className="btn btn-ghost btn-sm" onClick={() => setOpenPrompt(promptOpen ? null : incident.id)}>
                      {promptOpen ? "Ocultar prompt" : "Ver prompt técnico"}
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => void copy(prompt, "Prompt técnico")}>
                      Copiar prompt
                    </button>
                    {!validating ? (
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          adre.startValidation(incident.id);
                          setCooldownUntil(Date.now() + 5_000);
                          flash("Validação iniciada. Aguarde ao menos 5 segundos antes de concluir.");
                        }}
                      >
                        Iniciar validação
                      </button>
                    ) : (
                      <button
                        className="btn btn-primary btn-sm disabled:opacity-50"
                        disabled={wait > 0}
                        onClick={() => {
                          void adre.finishValidation(incident.id).then((result) => {
                            flash(result?.verdict === "passed" ? "Validação aprovada: incidente marcado como corrigido." : "Validação não aprovada; veja as notas da validação.");
                          });
                        }}
                      >
                        {wait > 0 ? `Concluir em ${wait}s` : "Concluir validação"}
                      </button>
                    )}
                    <button
                      className="btn btn-ghost btn-sm ml-auto text-mist"
                      onClick={() => {
                        adre.setStatus(incident.id, "ignored");
                        flash("Incidente ignorado; ele permanece no histórico.");
                      }}
                    >
                      Ignorar
                    </button>
                  </div>

                  {promptOpen && (
                    <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-vetiver/10 bg-vetiver/8 p-3 text-[0.68rem] leading-relaxed text-bark/80">
                      {prompt}
                    </pre>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card p-4">
        <h2 className="font-display text-base font-bold">Histórico</h2>
        <p className="text-[0.7rem] text-mist">
          Correções e descartes ficam limitados a {adre.config.maxIncidents} incidentes e expiram em{" "}
          {Math.round(adre.config.retentionMs / 86_400_000)} dias.
        </p>
        {history.length === 0 ? (
          <p className="mt-3 text-xs text-mist">Nenhum incidente encerrado ainda.</p>
        ) : (
          <div className="tbl-plain mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[0.72rem]">
              <thead className="text-[0.62rem] uppercase tracking-wider text-mist">
                <tr>
                  <th className="pb-2">Incidente</th>
                  <th className="pb-2">Categoria</th>
                  <th className="pb-2">Status</th>
                  <th className="pb-2">Última ocorrência</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {history.map((incident) => (
                  <tr key={incident.id}>
                    <td data-label="Incidente" className="max-w-[280px] truncate py-2 pr-3">{incident.title}</td>
                    <td data-label="Categoria" className="py-2 pr-3 text-mist">{incident.category}</td>
                    <td data-label="Status" className="py-2 pr-3">{STATUS_LABEL[incident.status]}</td>
                    <td data-label="Última ocorrência" className="py-2 text-mist">{dt(incident.lastSeenAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card p-4 text-[0.7rem] leading-relaxed text-mist">
        <h2 className="font-display text-sm font-bold text-bark">Limites e autonomia</h2>
        <p className="mt-1">
          O ADRE detecta, investiga e gera o prompt — mas não altera arquivos. A correção exige autorização explícita e
          deve ser aplicada fora da aplicação, com diffs revisáveis. Validações exigem janela mínima de 5 s, verificações
          explícitas e ausência de recorrência; o simples desaparecimento momentâneo do erro não marca nada como
          corrigido.
        </p>
        <p className="mt-1">
          Dados são higienizados (e-mails, tokens e valores de query removidos) e ficam no navegador deste operador.
          Verificações registradas: {snapshot.checks.join(", ") || "nenhuma"}.
        </p>
      </section>
    </div>
  );
}
