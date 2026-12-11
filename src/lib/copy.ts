/**
 * Adaptador do sistema de textos do postsallay.
 *
 * Mantém a API que as telas já usam (`copy`, `useCopy`, `useCopyPack`, `vary`) e
 * delega tudo ao motor universal em `./respond`: seção/aba identificam o espaço,
 * o histórico evita repetições e cada ação tem milhares de redações possíveis.
 *
 * Textos dinâmicos vindos do servidor continuam intactos em `vary` — só os
 * toasts conhecidos do próprio sistema são variados.
 */

import { useState } from "react";
import { respond } from "./respond";

export type CopyAction =
  | "catalog.offline.title"
  | "catalog.offline.text"
  | "catalog.offline.retry"
  | "catalog.offline.home"
  | "catalog.empty.title"
  | "catalog.empty.text"
  | "catalog.filters.clear"
  | "catalog.whatsapp.missing"
  | "network.error";

type Vars = Record<string, string | number>;

function scopeNow(scope?: string): string {
  if (scope) return scope;
  return typeof window === "undefined" ? "servidor" : window.location.pathname;
}

export function copy(action: CopyAction, vars: Vars = {}, scope?: string): string {
  return respond({ section: scopeNow(scope), action, vars });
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

type ToastRule = { pattern: RegExp; action: string };

/** Mensagens fixas do sistema → ação semântica do motor (mensagens do servidor
 *  não estão aqui e passam intactas). */
const TOAST_RULES: readonly ToastRule[] = [
  {
    pattern: /^(?<qty>[\d.]+) (?<category>[^.!?]+) no carrinho\.$/,
    action: "cart.add",
  },
  { pattern: /^(?<qty>[\d.]+) adicionado ao carrinho\.$/, action: "cart.add.quantity" },
  { pattern: /^Sessão encerrada\.$/, action: "auth.logout" },
  { pattern: /^Plano salvo\.$/, action: "plans.save" },
  { pattern: /^Link gerado\. Expira em 1 hora\.$/, action: "admin.invite" },
  { pattern: /^Pedido atualizado\.$/, action: "orders.update" },
  { pattern: /^Registro excluído\.$/, action: "catalog.admin.delete" },
  { pattern: /^App autenticador ativado\.$/, action: "security.2fa.on" },
  { pattern: /^Novos códigos de recuperação gerados\.$/, action: "security.codes" },
  { pattern: /^Verificação em duas etapas desativada\.$/, action: "security.2fa.off" },
  { pattern: /^Conta criada com sucesso\.$/, action: "auth.signup" },
  { pattern: /^Senha redefinida\. Faça login novamente\.$/, action: "auth.password.reset" },
  { pattern: /^Perfil atualizado\.$/, action: "account.profile" },
  { pattern: /^Instagram atualizado\.$/, action: "account.instagram" },
  { pattern: /^As senhas não conferem\.$/, action: "auth.password.mismatch" },
  { pattern: /^Senha alterada\.$/, action: "auth.password.changed" },
  { pattern: /^Instagram salvo\. Você já pode confirmar o pedido\.$/, action: "checkout.instagram" },
  { pattern: /^Digite seu @ do Instagram\.$/, action: "checkout.instagram.missing" },
  { pattern: /^Não foi possível salvar\.$/, action: "error.save" },
  { pattern: /^Não foi possível gerar o link\.$/, action: "error.invite" },
  { pattern: /^Não foi possível alterar a senha\.$/, action: "error.password" },
  { pattern: /^Não foi possível cancelar\.$/, action: "error.cancel" },
  { pattern: /^Erro ao registrar pedido\.$/, action: "error.order" },
];

export function vary(message: string, scope?: string): string {
  const section = scopeNow(scope);
  for (const rule of TOAST_RULES) {
    const match = rule.pattern.exec(message);
    if (!match) continue;
    const vars: Vars = {};
    for (const [name, value] of Object.entries(match.groups ?? {})) {
      if (value !== undefined) vars[name] = value;
    }
    return respond({ section, action: rule.action, vars });
  }
  return message;
}
