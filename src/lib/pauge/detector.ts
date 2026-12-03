/**
 * Detecção de possíveis dificuldades.
 *
 * Nunca afirma que o usuário está confuso: produz uma hipótese com motivos,
 * peso e nível de confiança. Inatividade comum (curta, sem outros sinais)
 * não gera hipótese alguma.
 */

import type { PaugeConfig } from "./config";
import type { AssistanceTopic, Assessment, Reason, Signals } from "./types";

const TOPIC_PRIORITY: AssistanceTopic[] = [
  "error",
  "process",
  "abandoned-form",
  "repeated-click",
  "oscillation",
  "focus-loop",
  "idle",
  "dwell",
];

export function assess(signals: Signals, config: PaugeConfig): Assessment {
  const reasons: Reason[] = [];

  if (signals.errors && (signals.errors.severity === "critical" || signals.errors.severity === "high")) {
    reasons.push({ id: "error", label: "erro recente de operação", weight: 0.85 });
  } else if (signals.errors) {
    reasons.push({ id: "error-minor", label: "erro recente de severidade menor", weight: 0.5 });
  }

  if (signals.process?.interrupted) {
    reasons.push({ id: "process", label: `etapa "${signals.process.step ?? signals.process.label}" não concluída`, weight: 0.62 });
  }

  if (signals.form.abandoned) {
    reasons.push({ id: "abandoned-form", label: "preenchimento iniciado e não concluído", weight: 0.62 });
  }

  if (signals.repeatedClicks.count >= config.rapidClickCount) {
    reasons.push({
      id: "repeated-click",
      label: `${signals.repeatedClicks.count}× o mesmo alvo (${signals.repeatedClicks.target})`,
      weight: 0.64,
    });
  }

  if (signals.sectionSwitches >= config.oscillationCount) {
    reasons.push({ id: "oscillation", label: "alternância frequente entre seções", weight: 0.5 });
  }

  if (signals.focusLoops >= config.focusLoopCount) {
    reasons.push({ id: "focus-loop", label: "procura repetida por campos", weight: 0.34 });
  }

  const longDwell = signals.dwellMs >= config.dwellMs;
  const longIdle = signals.idleMs >= config.idleMs;
  if (longDwell) {
    reasons.push({
      id: "dwell",
      label: `permanência de ${Math.round(signals.dwellMs / 1000)}s nesta seção`,
      weight: 0.32,
    });
  }
  if (longIdle) {
    const veryLongIdle = signals.idleMs >= config.idleMs * 3;
    reasons.push({
      id: "idle",
      label: veryLongIdle ? "inatividade longa nesta seção" : "pausa nesta seção",
      weight: veryLongIdle && longDwell ? 0.3 : veryLongIdle ? 0.18 : 0.1,
    });
  }

  const present = TOPIC_PRIORITY.filter((topic) => {
    if (topic === "error") return reasons.some((reason) => reason.id.startsWith("error"));
    if (topic === "abandoned-form") return signals.form.abandoned;
    if (topic === "repeated-click") return signals.repeatedClicks.count >= config.rapidClickCount;
    if (topic === "oscillation") return signals.sectionSwitches >= config.oscillationCount;
    if (topic === "focus-loop") return signals.focusLoops >= config.focusLoopCount;
    if (topic === "dwell") return longDwell;
    if (topic === "idle") return longIdle && longDwell;
    if (topic === "process") return !!signals.process?.interrupted;
    return false;
  });

  const confidence = Math.min(0.97, Math.round(reasons.reduce((sum, reason) => sum + reason.weight, 0) * 100) / 100);
  const topic = present[0] ?? null;

  return {
    topic,
    confidence,
    reasons,
    summary: reasons.length
      ? reasons.map((reason) => reason.label).join("; ")
      : "Nenhum sinal de dificuldade identificado.",
  };
}
