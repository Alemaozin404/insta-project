import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { getPAUGE, type PaugeSnapshot } from "./engine";
import type { Guidance } from "./types";

const EMPTY: PaugeSnapshot | null = null;

export function PaugeAssistant() {
  const engine = getPAUGE();
  const [snapshot, setSnapshot] = useState<PaugeSnapshot | null>(() => engine?.snapshot() ?? EMPTY);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualGuide, setManualGuide] = useState<Guidance | null>(null);
  const [manualNote, setManualNote] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    if (!engine) return;
    const sync = () => setSnapshot(engine.snapshot());
    sync();
    return engine.subscribe(sync);
  }, [engine]);

  useEffect(() => {
    if (snapshot?.current) {
      setManualOpen(false);
      setManualGuide(null);
      setManualNote(null);
    }
  }, [snapshot?.current?.id]);

  if (!engine || !snapshot) return null;

  const guide = snapshot.guidance ?? manualGuide;
  const visible = Boolean(snapshot.current) || manualOpen || Boolean(guide);

  const openHelp = () => {
    const result = engine.askForHelp();
    setManualGuide(result);
    setManualNote(result ? null : "Não há uma orientação específica cadastrada para esta seção, e não vou inventar uma.");
    setManualOpen(true);
    setHistoryOpen(false);
  };

  const closeAll = () => {
    if (snapshot.current) engine.dismiss();
    setManualOpen(false);
    setManualGuide(null);
    setManualNote(null);
  };

  const choose = (intent: "explain" | "next" | "dismiss" | "disable") => {
    const result = engine.choose(intent);
    if (result) {
      setManualGuide(result);
      setManualOpen(true);
    }
  };

  const ask = (text: string) => {
    const result = engine.ask(text);
    setManualGuide(result);
    setManualNote(result ? null : "Não encontrei uma orientação real para essa dúvida nesta seção.");
    setManualOpen(true);
  };

  return (
    <>
      {!visible && (
        <button
          onClick={openHelp}
          className="pauge-fab fixed bottom-4 right-4 z-80 flex h-11 items-center gap-2 rounded-full border border-vetiver/12 bg-paper-2/90 px-3.5 text-xs font-semibold text-bark/85 shadow-[0_18px_50px_-18px_rgba(0,0,0,.9)] backdrop-blur-xl transition hover:border-vetiver/25 hover:text-bark"
          aria-label="Abrir ajuda desta seção"
        >
          <Icon name="info" className="h-4 w-4" />
          <span className="hidden sm:inline">Ajuda</span>
        </button>
      )}

      {visible && (
        <section
          className="pauge-panel fixed inset-x-3 bottom-3 z-80 sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[23rem]"
          aria-label="Assistente de ajuda"
        >
          <div
            className="overflow-hidden rounded-3xl border border-vetiver/12 bg-paper-2/95 shadow-[0_30px_80px_-25px_rgba(0,0,0,.95)] backdrop-blur-xl"
            style={{ animation: "floatIn .25s cubic-bezier(.22,.61,.36,1) both" }}
          >
            <div className="flex items-center gap-2 border-b border-vetiver/8 px-4 py-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-violet to-pink text-bark">
                <Icon name="info" className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">Assistente da seção</p>
                <p className="truncate text-[0.62rem] text-mist">
                  {snapshot.current ? "Ajuda proativa" : "Ajuda sob demanda"} ·{" "}
                  {snapshot.disabled ? "automática desativada" : "automática ativa"}
                </p>
              </div>
              <button
                onClick={closeAll}
                className="rounded-full p-1.5 text-bark/45 transition hover:bg-vetiver/8 hover:text-bark"
                aria-label="Fechar ajuda"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[65vh] space-y-3 overflow-y-auto px-4 py-4">
              {snapshot.current && (
                <div className="space-y-3">
                  <p className="text-sm leading-relaxed text-bark/90">{snapshot.current.message}</p>
                  <div className="flex flex-wrap gap-2">
                    {snapshot.current.quickReplies.map((reply) => (
                      <button
                        key={reply.label}
                        onClick={() => choose(reply.intent)}
                        className={`rounded-full border px-3 py-1.5 text-[0.7rem] font-medium transition ${
                          reply.intent === "dismiss" || reply.intent === "disable"
                            ? "border-vetiver/10 bg-vetiver/[0.03] text-mist hover:text-bark"
                            : "border-violet/40 bg-violet/15 text-bark hover:bg-violet/25"
                        }`}
                      >
                        {reply.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {!snapshot.current && manualOpen && (
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => ask("Quero entender esta seção")}
                    className="rounded-full border border-violet/40 bg-violet/15 px-3 py-1.5 text-[0.7rem] font-medium text-bark hover:bg-violet/25"
                  >
                    Explicar esta seção
                  </button>
                  <button
                    onClick={() => ask("Qual é o próximo passo?")}
                    className="rounded-full border border-vetiver/12 bg-vetiver/[0.04] px-3 py-1.5 text-[0.7rem] font-medium text-bark/85 hover:text-bark"
                  >
                    Próximo passo
                  </button>
                  {snapshot.disabled ? (
                    <button
                      onClick={() => engine.enable()}
                      className="rounded-full border border-vetiver/10 px-3 py-1.5 text-[0.7rem] text-mist hover:text-bark"
                    >
                      Reativar ajuda automática
                    </button>
                  ) : (
                    <button
                      onClick={() => engine.disable()}
                      className="rounded-full border border-vetiver/10 px-3 py-1.5 text-[0.7rem] text-mist hover:text-bark"
                    >
                      Desativar ajuda automática
                    </button>
                  )}
                </div>
              )}

              {guide && (
                <div className="rounded-2xl border border-vetiver/8 bg-vetiver/5 p-3">
                  <p className="text-[0.62rem] uppercase tracking-wider text-mist">
                    {guide.source === "cadastrado"
                      ? "Orientação da seção"
                      : guide.source === "evidência real"
                        ? "Encontrado nesta tela"
                        : "Sobre o erro"}
                  </p>
                  <p className="mt-1 text-sm font-semibold">{guide.title}</p>
                  <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-bark/80">{guide.explanation}</p>
                  {guide.steps.length > 0 && (
                    <ol className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-bark/75">
                      {guide.steps.map((step, index) => (
                        <li key={`${index}-${step.slice(0, 12)}`} className="flex gap-2">
                          <span className="text-[0.66rem] text-bark/40">{index + 1}.</span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                  {guide.actions?.length ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {guide.actions.map((action) => (
                        <a
                          key={action.href}
                          href={action.href}
                          className="rounded-full border border-violet/35 bg-violet/10 px-3 py-1.5 text-[0.7rem] font-medium text-bark hover:bg-violet/20"
                        >
                          {action.label}
                        </a>
                      ))}
                    </div>
                  ) : null}
                  {guide.honest && <p className="mt-2 text-[0.66rem] leading-relaxed text-mist">{guide.honest}</p>}
                </div>
              )}

              {manualNote && (
                <p className="rounded-xl border border-vetiver/10 bg-vetiver/[0.03] px-3 py-2 text-xs leading-relaxed text-mist">
                  {manualNote} Se precisar, fale com o atendimento pelo e-mail exibido no rodapé.
                </p>
              )}

              {snapshot.assessment && snapshot.assessment.reasons.length > 0 && (
                <p className="text-[0.64rem] leading-relaxed text-bark/35">
                  Sinais observados: {snapshot.assessment.reasons.map((reason) => reason.label).join("; ")}.
                </p>
              )}

              <div className="border-t border-vetiver/8 pt-2">
                <button
                  onClick={() => setHistoryOpen((value) => !value)}
                  className="flex w-full items-center justify-between text-[0.68rem] text-mist hover:text-bark"
                >
                  <span>Histórico de assistência ({snapshot.history.length})</span>
                  <span>{historyOpen ? "ocultar" : "ver"}</span>
                </button>
                {historyOpen && (
                  <ul className="mt-2 space-y-1.5">
                    {snapshot.history.length === 0 ? (
                      <li className="text-[0.66rem] text-mist">Nenhuma ajuda oferecida nesta sessão.</li>
                    ) : (
                      snapshot.history
                        .slice()
                        .reverse()
                        .slice(0, 8)
                        .map((entry, index) => (
                          <li key={`${entry.at}-${index}`} className="rounded-lg bg-vetiver/5 px-2.5 py-1.5 text-[0.66rem]">
                            <span className="mr-1 text-bark/35">{new Date(entry.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
                            <span className="text-bark/60">
                              {entry.outcome === "offered"
                                ? "ajuda oferecida"
                                : entry.outcome === "dismissed"
                                  ? "dispensada"
                                  : entry.outcome === "accepted"
                                    ? "aceita"
                                    : "ajuda solicitada"}
                            </span>
                            <span className="block truncate text-mist">{entry.section}</span>
                          </li>
                        ))
                    )}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
