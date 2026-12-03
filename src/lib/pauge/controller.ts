/**
 * Controle de interrupções.
 *
 * Decide se o assistente pode falar agora. Prioriza ajuda quando existe uma
 * dificuldade real, mas nunca interrompe autenticação, pagamento, formulário em
 * preenchimento ativo ou quando o usuário desativou a ajuda automática.
 */

import type { PaugeConfig } from "./config";
import type { AssistanceMemory } from "./memory";
import type { Assessment } from "./types";

export type PageContext = {
  route: string;
  visible: boolean;
  formActive: boolean;
  formDirty: boolean;
  criticalZone: boolean;
};

export type Decision = { allow: boolean; reason: string };

export function canOffer(
  assessment: Assessment,
  context: PageContext,
  config: PaugeConfig,
  memory: AssistanceMemory,
  now = Date.now(),
): Decision {
  if (!config.enabled || !config.autoAssist) return { allow: false, reason: "ajuda automática desligada" };
  if (memory.isDisabled) return { allow: false, reason: "ajuda automática desativada pelo usuário" };
  if (!assessment.topic) return { allow: false, reason: "sem sinal suficiente" };
  if (!context.visible) return { allow: false, reason: "aba em segundo plano" };
  if (assessment.confidence < config.minConfidence) {
    return { allow: false, reason: `confiança ${assessment.confidence} abaixo do mínimo` };
  }

  const route = context.route || "/";
  if (config.criticalRoutes.some((pattern) => pattern.test(route))) {
    return { allow: false, reason: "operação crítica (login/pagamento) em andamento" };
  }
  if (context.criticalZone) return { allow: false, reason: "elemento crítico em uso" };
  if (config.quietRoutes.some((pattern) => pattern.test(route)) && assessment.topic !== "error") {
    return { allow: false, reason: "rota sensível em andamento" };
  }
  if (context.formActive && context.formDirty && assessment.topic !== "abandoned-form") {
    return { allow: false, reason: "formulário em preenchimento ativo" };
  }

  const check = memory.canOffer(assessment.topic, context.route, now);
  if (!check.ok) return { allow: false, reason: check.reason };

  return {
    allow: true,
    reason:
      assessment.topic === "error"
        ? "erro real recente tem prioridade"
        : `sinal de dificuldade com confiança ${assessment.confidence}`,
  };
}

/** Detecta zona crítica sem depender de frameworks: marcação explícita ou autenticação. */
export function criticalZone(): boolean {
  if (typeof document === "undefined") return false;
  try {
    if (document.querySelector("[data-pauge-critical],[aria-busy=\"true\"]")) return true;
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      if (active.closest("[autocomplete=\"cc-number\"],[autocomplete=\"current-password\"]")) return true;
      if (active.closest("form [data-pauge-critical]")) return true;
    }
  } catch {
    return false;
  }
  return false;
}
