/**
 * Contexto de interação: página, seção e aba.
 *
 * Tudo vem de resolvedores injetáveis. Sem eles, usa apenas `location.pathname`
 * (e a seção igual à página). Nenhum nome de rota, componente ou tecnologia é
 * assumido: a aplicação informa como identificar suas seções e abas.
 */

import type { Resolvers } from "./config";

export type InteractionContext = { page: string; section: string; tab: string };

export type ContextChange = {
  context: InteractionContext;
  changed: boolean;
  kind: "none" | "tab" | "navigation";
};

const currentPath = (): string => {
  if (typeof window === "undefined") return "app";
  return window.location?.pathname || "app";
};

export class ContextManager {
  private resolve: Resolvers;
  private previous: InteractionContext;

  constructor(resolve: Resolvers = {}) {
    this.resolve = resolve;
    this.previous = this.read();
  }

  /** Troca os resolvedores (configuração em runtime) e rebaseia o contexto. */
  setResolvers(resolve: Resolvers): void {
    this.resolve = resolve;
    this.previous = this.read();
  }

  /** Lê o contexto sem alterar o estado interno. */
  read(): InteractionContext {
    const page = this.resolve.page?.() || currentPath();
    const section = this.resolve.section?.() || page;
    const tab = this.resolve.tab?.() || section;
    return { page, section, tab };
  }

  current(): InteractionContext {
    return this.read();
  }

  /** Lê e informa o que mudou desde a última chamada. */
  changed(): ContextChange {
    const next = this.read();
    const pageChanged = next.page !== this.previous.page || next.section !== this.previous.section;
    const tabChanged = next.tab !== this.previous.tab;
    this.previous = next;
    return {
      context: next,
      changed: pageChanged || tabChanged,
      kind: pageChanged ? "navigation" : tabChanged ? "tab" : "none",
    };
  }

  /** Marca o contexto atual como referência (ex.: ao retomar a página). */
  rebase(): void {
    this.previous = this.read();
  }
}
