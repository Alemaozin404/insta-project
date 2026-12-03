/**
 * Orientação contextual.
 *
 * Só explica o que está cadastrado pelo app (`guides`) ou o que existe de
 * verdade na página/DOM e nas evidências do ADRE. Se não houver informação,
 * devolve `null` e a interface diz honestamente que não há orientação
 * específica — nunca inventa uma funcionalidade.
 */

import { redact } from "@/lib/adre";
import type { Guide, Guidance, Signals } from "./types";

export type GuidanceOptions = {
  guides: Record<string, Guide>;
  signals: Signals;
  actions: { label: string; href?: string }[];
};

const CONFIDENCE_TEXT: Record<string, string> = {
  confirmed: "A causa está confirmada pela evidência coletada.",
  probable: "A causa é provável, mas ainda precisa de confirmação.",
  hypothesis: "A causa é uma hipótese; as evidências ainda são insuficientes.",
  unknown: "A causa ainda não pôde ser determinada.",
};

function errorGuidance(signals: Signals): Guidance | null {
  const errors = signals.errors;
  if (!errors) return null;
  const confidence = CONFIDENCE_TEXT[errors.confidence] ?? CONFIDENCE_TEXT.unknown;
  return {
    topic: "error",
    source: "evidência real",
    title: "Sobre o erro desta operação",
    explanation: `${errors.message}\n\n${confidence}`,
    steps: [
      "Leia a mensagem exibida na tela antes de repetir a ação.",
      "Se o erro aconteceu ao enviar ou salvar, confirme se algum campo obrigatório ficou vazio.",
      "Se a mensagem continuar igual ao tentar de novo, registre o horário e o que estava fazendo.",
      "O diagnóstico técnico completo fica em Diagnóstico (ADRE), na área administrativa, com o prompt de correção.",
    ],
    honest: "Não há correção automática: esta orientação apenas explica o que foi observado.",
  };
}

function requiredFields(formLabels: string[]): string[] {
  if (!formLabels.length) return [];
  return [
    `Campos obrigatórios identificados nesta tela: ${formLabels.join(", ")}.`,
    "Preencha os que estiverem vazios e envie novamente.",
  ];
}

/** Procura as opções reais visíveis na tela (nada é inventado). */
export function discoverActions(limit = 3): { label: string; href?: string }[] {
  if (typeof document === "undefined") return [];
  const out: { label: string; href?: string }[] = [];
  try {
    const nodes = document.querySelectorAll<HTMLElement>(
      'main a[href], main button, [role="main"] a[href], [role="main"] button',
    );
    for (const node of nodes) {
      if (out.length >= limit) break;
      if (node.closest("[data-pauge-ignore],[data-pauge-quiet]")) continue;
      if (node.hasAttribute("disabled") || node.getAttribute("aria-disabled") === "true") continue;
      const label = (node.getAttribute("aria-label") || node.textContent || "").replace(/\s+/g, " ").trim();
      if (!label || label.length > 60) continue;
      const href = node instanceof HTMLAnchorElement ? node.getAttribute("href") ?? undefined : undefined;
      if (out.some((action) => action.label === label && action.href === href)) continue;
      out.push({ label, href });
    }
  } catch {
    return [];
  }
  return out;
}

export function guidanceFor(topic: Guidance["topic"], options: GuidanceOptions): Guidance | null {
  const { guides, signals, actions } = options;
  const keys = [signals.page, signals.section, signals.tab].filter(Boolean);
  const guide = keys.map((key) => guides[key]).find(Boolean);

  if (topic === "error") return errorGuidance(signals);

  const extra: string[] = [];
  if (topic === "abandoned-form") {
    extra.push(...requiredFields(signals.form.requiredLabels ?? []));
  }

  if (guide) {
    const steps = [...guide.steps, ...extra];
    if (actions.length && topic !== "dwell") {
      steps.push(`Opções visíveis nesta tela: ${actions.map((action) => action.label).join(", ")}.`);
    }
    return {
      topic,
      source: "cadastrado",
      title: guide.title,
      explanation: guide.explanation,
      steps,
      actions: guide.actions,
    };
  }

  if (actions.length) {
    return {
      topic,
      source: "evidência real",
      title: "Opções disponíveis nesta tela",
      explanation:
        "Não há uma explicação cadastrada para esta seção. Encontrei apenas as opções que estão visíveis agora.",
      steps: [
        ...extra,
        ...actions.map((action) => `${action.label}${action.href ? ` (${redact(action.href)})` : ""}`),
        "Se nenhuma dessas opções for o que você procura, descreva em uma frase o que precisa.",
      ],
    };
  }

  if (extra.length) {
    return {
      topic,
      source: "evidência real",
      title: "Sobre este formulário",
      explanation: "Esta orientação vem dos campos obrigatórios que existem nesta tela.",
      steps: extra,
    };
  }

  return null;
}
