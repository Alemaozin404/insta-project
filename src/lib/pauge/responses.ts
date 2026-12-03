/**
 * Biblioteca de respostas do PAUGE.
 *
 * A escolha é determinística (hash do contexto + histórico), não aleatória:
 * a mesma situação mantém coerência e situações diferentes variam.
 */

import type { AssistanceTopic, QuickReply } from "./types";

const MESSAGES: Record<AssistanceTopic, string[]> = {
  dwell: [
    "Quer que eu explique o que dá para fazer nesta seção?",
    "Posso te mostrar onde ficam as próximas opções desta página.",
    "Está procurando algo específico nesta seção?",
    "Se quiser, explico rapidamente como esta seção funciona.",
  ],
  idle: [
    "Precisa de ajuda para continuar?",
    "Posso mostrar o próximo passo, se quiser.",
    "Parou aqui por um instante — segue precisando de algo?",
    "Quer retomar de onde parou?",
  ],
  "repeated-click": [
    "Percebi que essa ação foi repetida. Posso explicar o que aconteceu?",
    "Quer ajuda com essa ação que não respondeu como esperado?",
    "Posso te orientar sobre o que fazer depois desse clique.",
  ],
  oscillation: [
    "Está procurando alguma funcionalidade específica?",
    "Posso te ajudar a encontrar o que precisa sem ficar alternando entre seções.",
    "Quer que eu indique onde fica essa opção?",
  ],
  "abandoned-form": [
    "Percebi que esse preenchimento não foi concluído. Posso ajudar?",
    "Quer continuar de onde parou neste formulário?",
    "Se algo travou no preenchimento, posso explicar o que é obrigatório.",
  ],
  error: [
    "Uma operação encontrou um erro. Quer que eu explique o que aconteceu?",
    "Percebi um erro nesta operação. Posso explicar a mensagem e o próximo passo?",
    "Quer entender esse erro antes de tentar de novo?",
  ],
  process: [
    "Essa etapa ficou incompleta. Posso mostrar o próximo passo?",
    "Quer retomar este processo de onde parou?",
    "Posso te orientar sobre as etapas que faltam.",
  ],
  "focus-loop": [
    "Está procurando um campo específico? Posso explicar o que cada um pede.",
    "Quer ajuda para saber onde preencher cada informação?",
    "Posso te indicar o que este formulário precisa.",
  ],
};

const QUICK_REPLIES: Record<AssistanceTopic, QuickReply[]> = {
  dwell: [
    { label: "Explicar esta seção", intent: "explain" },
    { label: "Mostrar próximo passo", intent: "next" },
    { label: "Agora não", intent: "dismiss" },
  ],
  idle: [
    { label: "Mostrar próximo passo", intent: "next" },
    { label: "Explicar esta seção", intent: "explain" },
    { label: "Agora não", intent: "dismiss" },
  ],
  "repeated-click": [
    { label: "Explicar essa ação", intent: "explain" },
    { label: "Mostrar próximo passo", intent: "next" },
    { label: "Agora não", intent: "dismiss" },
  ],
  oscillation: [
    { label: "Onde fica essa opção", intent: "next" },
    { label: "Agora não", intent: "dismiss" },
  ],
  "abandoned-form": [
    { label: "Continuar este formulário", intent: "next" },
    { label: "O que é obrigatório", intent: "explain" },
    { label: "Agora não", intent: "dismiss" },
  ],
  error: [
    { label: "Explicar o erro", intent: "explain" },
    { label: "Agora não", intent: "dismiss" },
  ],
  process: [
    { label: "Mostrar próximo passo", intent: "next" },
    { label: "Agora não", intent: "dismiss" },
  ],
  "focus-loop": [
    { label: "Explicar este formulário", intent: "explain" },
    { label: "Agora não", intent: "dismiss" },
  ],
};

function hash(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Escolhe uma variação coerente para `key` (contexto + histórico). */
export function pickMessage(topic: AssistanceTopic, key: string): string {
  const list = MESSAGES[topic] ?? MESSAGES.idle;
  return list[hash(`${topic}|${key}`) % list.length];
}

export function quickRepliesFor(topic: AssistanceTopic, canDisable = true): QuickReply[] {
  const base = QUICK_REPLIES[topic] ?? QUICK_REPLIES.idle;
  return canDisable ? [...base, { label: "Desativar ajuda automática", intent: "disable" }] : [...base];
}

export const MESSAGE_VARIANTS = Object.fromEntries(
  Object.entries(MESSAGES).map(([topic, list]) => [topic, list.length]),
) as Record<AssistanceTopic, number>;
