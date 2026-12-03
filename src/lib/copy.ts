/**
 * Sistema de textos do CINEFLUX.
 *
 * Cada ação tem um repertório com várias frases e palavras diferentes. A escolha
 * avança a cada chamada e começa num ponto diferente por seção aberta
 * (`window.location.pathname` por padrão), então duas seções não repetem o mesmo
 * texto de imediato e a mesma seção nunca repete duas vezes seguidas.
 *
 * - `copy(acao, variaveis?)`: textos fixos de seção/estado (títulos, botões…).
 * - `vary(mensagem)`: varia os toasts conhecidos sem tocar em textos dinâmicos
 *   (mensagens vindas do servidor passam intactas).
 * - `useCopyPack([...])`: escolhe uma frase por ação uma única vez por montagem,
 *   para textos de interface que não podem mudar a cada render.
 *
 * As variáveis aparecem entre chaves nos modelos (`{qty}`, `{category}`) e são
 * preenchidas por `vars` em `copy()` ou pelos grupos nomeados da regra em
 * `vary()`. Variável ausente é mantida no texto (fica visível para ser corrigida).
 */

import { useState } from "react";

type Vars = Record<string, string | number>;

/* ------------------------------- frases fixas ------------------------------- */

export const PHRASES = {
  "catalog.offline.title": [
    "Catálogo indisponível",
    "Não foi possível abrir o catálogo",
    "Catálogo fora do ar",
    "O catálogo não carregou",
  ],
  "catalog.offline.text": [
    "A API do CINEFLUX não está acessível neste momento. Vamos tentar de novo automaticamente a cada 20 segundos — você também pode tentar agora.",
    "Sem conexão com a API neste instante. A página tenta se reconectar sozinha a cada 20 segundos.",
    "A API não respondeu. Deixe esta página aberta: a nova tentativa é automática a cada 20 segundos.",
    "O catálogo depende da API do CINEFLUX, que está fora do ar. Vamos tentar de novo sozinhos a cada 20 segundos.",
  ],
  "catalog.offline.retry": [
    "Tentar novamente",
    "Tentar de novo",
    "Recarregar catálogo",
    "Buscar de novo",
  ],
  "catalog.offline.home": ["Voltar ao início", "Ir para o início", "Voltar para a home"],
  "catalog.empty.title": [
    "Nenhum pacote encontrado",
    "Nada por aqui com esses filtros",
    "Sem resultados para essa busca",
    "Nenhum pacote combina com os filtros",
  ],
  "catalog.empty.text": [
    "Tente outra pesquisa ou remova os filtros para ver o catálogo completo.",
    "Ajuste a busca ou limpe os filtros para ver todos os pacotes.",
    "Remova os filtros ou pesquise por outro serviço.",
    "Experimente outro termo ou toque em limpar filtros.",
  ],
  "catalog.filters.clear": ["Limpar filtros", "Remover filtros", "Limpar tudo"],
  "catalog.whatsapp.missing": [
    "O WhatsApp comercial ainda não foi configurado. Seus pedidos serão registrados normalmente, mas o redirecionamento automático ficará indisponível até a configuração no painel.",
    "Sem WhatsApp comercial configurado: os pedidos são registrados, mas o envio automático fica indisponível até a configuração no painel.",
    "O WhatsApp comercial está pendente de configuração no painel; os pedidos são registrados normalmente, mas o redirecionamento automático aguarda essa configuração.",
  ],
  "network.error": [
    "Não foi possível conectar à API. Verifique a conexão e tente novamente.",
    "A conexão com a API falhou. Confira sua internet e tente de novo.",
    "Sem resposta da API. Verifique a conexão e repita a ação.",
  ],
} as const;

export type CopyAction = keyof typeof PHRASES;

/* ------------------------------ funcionamento ------------------------------ */

const counters = new Map<string, number>();

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function fill(template: string, vars: Vars): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = vars[key];
    return value === undefined ? whole : String(value);
  });
}

function pick(lines: readonly string[], key: string): string {
  const start = hash(key) % lines.length;
  const used = counters.get(key) ?? 0;
  counters.set(key, used + 1);
  return lines[(start + used) % lines.length];
}

function scopeNow(scope?: string): string {
  if (scope) return scope;
  return typeof window === "undefined" ? "servidor" : window.location.pathname;
}

export function copy(action: CopyAction, vars: Vars = {}, scope?: string): string {
  return fill(pick(PHRASES[action], `${scopeNow(scope)}|${action}`), vars);
}

export function useCopy(action: CopyAction, vars: Vars = {}): string {
  const [text] = useState(() => copy(action, vars));
  return text;
}

export function useCopyPack<Keys extends CopyAction>(
  actions: readonly Keys[],
): Record<Keys, string> {
  const [pack] = useState(() => {
    const result = {} as Record<Keys, string>;
    for (const action of actions) result[action] = copy(action);
    return result;
  });
  return pack;
}

/* --------------------------- toasts conhecidos --------------------------- */

type Rule = { pattern: RegExp; lines: readonly string[] };

const RULES: readonly Rule[] = [
  {
    pattern: /^(?<qty>[\d.]+) (?<category>[^.!?]+) no carrinho\.$/,
    lines: [
      "{qty} {category} no carrinho.",
      "Adicionado: {qty} {category}. Confira no carrinho.",
      "{qty} {category} entrou no carrinho.",
      "Pronto! {qty} {category} guardados no carrinho.",
    ],
  },
  {
    pattern: /^(?<qty>[\d.]+) adicionado ao carrinho\.$/,
    lines: [
      "{qty} adicionado ao carrinho.",
      "{qty} no carrinho. Boa escolha!",
      "Carrinho atualizado: {qty}.",
      "{qty} guardado no carrinho.",
    ],
  },
  {
    pattern: /^Sessão encerrada\.$/,
    lines: [
      "Sessão encerrada.",
      "Você saiu da conta.",
      "Sessão finalizada. Até logo!",
      "Logout concluído.",
    ],
  },
  {
    pattern: /^Plano salvo\.$/,
    lines: [
      "Plano salvo.",
      "Plano atualizado com sucesso.",
      "Alterações do plano gravadas.",
      "Tudo certo: plano salvo.",
    ],
  },
  {
    pattern: /^Link gerado\. Expira em 1 hora\.$/,
    lines: [
      "Link gerado. Expira em 1 hora.",
      "Link criado — válido por 1 hora.",
      "Link pronto: expira em 60 minutos.",
      "Link de acesso gerado, válido por 1 hora.",
    ],
  },
  {
    pattern: /^Pedido atualizado\.$/,
    lines: [
      "Pedido atualizado.",
      "Pedido salvo com sucesso.",
      "Alterações do pedido gravadas.",
      "Pedido sincronizado.",
    ],
  },
  {
    pattern: /^Registro excluído\.$/,
    lines: ["Registro excluído.", "Registro removido.", "Excluído com sucesso.", "Item apagado."],
  },
  {
    pattern: /^App autenticador ativado\.$/,
    lines: ["App autenticador ativado.", "Autenticador vinculado.", "2FA com app ativado."],
  },
  {
    pattern: /^Novos códigos de recuperação gerados\.$/,
    lines: [
      "Novos códigos de recuperação gerados.",
      "Códigos de recuperação renovados.",
      "Novos códigos gerados — guarde-os.",
    ],
  },
  {
    pattern: /^Verificação em duas etapas desativada\.$/,
    lines: ["Verificação em duas etapas desativada.", "2FA desativado.", "Segundo fator desligado."],
  },
  {
    pattern: /^Conta criada com sucesso\.$/,
    lines: [
      "Conta criada com sucesso.",
      "Sua conta está pronta.",
      "Cadastro concluído.",
      "Bem-vindo! Conta criada.",
    ],
  },
  {
    pattern: /^Senha redefinida\. Faça login novamente\.$/,
    lines: [
      "Senha redefinida. Faça login novamente.",
      "Senha nova salva. Entre com ela.",
      "Senha alterada pela redefinição. Faça login.",
    ],
  },
  {
    pattern: /^Perfil atualizado\.$/,
    lines: ["Perfil atualizado.", "Dados do perfil salvos.", "Perfil salvo com sucesso."],
  },
  {
    pattern: /^Instagram atualizado\.$/,
    lines: ["Instagram atualizado.", "@ do Instagram salvo.", "Instagram do perfil alterado."],
  },
  {
    pattern: /^As senhas não conferem\.$/,
    lines: [
      "As senhas não conferem.",
      "As senhas digitadas são diferentes.",
      "Confirmação não bate com a senha.",
    ],
  },
  {
    pattern: /^Senha alterada\.$/,
    lines: ["Senha alterada.", "Senha nova registrada.", "Sua senha foi atualizada."],
  },
  {
    pattern: /^Instagram salvo\. Você já pode confirmar o pedido\.$/,
    lines: [
      "Instagram salvo. Você já pode confirmar o pedido.",
      "@ salvo: agora confirme o pedido.",
      "Instagram registrado — siga para confirmar.",
    ],
  },
  {
    pattern: /^Digite seu @ do Instagram\.$/,
    lines: ["Digite seu @ do Instagram.", "Informe seu @ do Instagram.", "Precisamos do seu @ para continuar."],
  },
  {
    pattern: /^Não foi possível salvar\.$/,
    lines: ["Não foi possível salvar.", "A gravação não foi concluída.", "Salvar falhou — tente de novo."],
  },
  {
    pattern: /^Não foi possível gerar o link\.$/,
    lines: ["Não foi possível gerar o link.", "A geração do link falhou.", "O link não foi criado."],
  },
  {
    pattern: /^Não foi possível alterar a senha\.$/,
    lines: [
      "Não foi possível alterar a senha.",
      "A troca de senha não foi concluída.",
      "A senha não foi alterada.",
    ],
  },
  {
    pattern: /^Não foi possível cancelar\.$/,
    lines: ["Não foi possível cancelar.", "O cancelamento não foi concluído.", "Cancelar falhou — tente de novo."],
  },
  {
    pattern: /^Erro ao registrar pedido\.$/,
    lines: ["Erro ao registrar pedido.", "O pedido não foi registrado.", "Não conseguimos registrar o pedido."],
  },
];

export function vary(message: string, scope?: string): string {
  const key = scopeNow(scope);
  for (const [index, rule] of RULES.entries()) {
    const match = rule.pattern.exec(message);
    if (!match) continue;
    const vars: Vars = {};
    for (const [name, value] of Object.entries(match.groups ?? {})) {
      if (value !== undefined) vars[name] = value;
    }
    return fill(pick(rule.lines, `${key}|toast:${index}`), vars);
  }
  return message;
}
