/** Tipos públicos do motor universal de respostas. */

export type Outcome = "success" | "error" | "info" | "warning" | "neutral";

export type Vars = Record<string, string | number>;

/** Pedido de resposta: seção, aba e ação identificam o espaço lógico. */
export type RespondRequest = {
  /** Identificador da seção (ex.: "catalogo", "conta", "pedidos"). */
  section: string;
  /** Identificador da aba; sem ele, a própria seção é usada. */
  tab?: string;
  /** Ação semântica registrada (ex.: "cart.add", "error.save"). */
  action: string;
  /** Facto real do resultado; em erros, nunca é inventado. */
  detail?: string;
  /** Variáveis factuais interpoladas nos modelos ({qty}, {category}…). */
  vars?: Vars;
};

/** Definição de uma ação: núcleos obrigatórios + aberturas/fechos opcionais. */
export type ActionSpec = {
  outcome: Outcome;
  cores: readonly string[];
  openers?: readonly string[];
  closers?: readonly string[];
};

export type RespondOptions = {
  /** Aleatoriedade injetável (testes/previsibilidade). */
  random?: () => number;
  /** Não registra o uso no histórico (pré-visualização). */
  ephemeral?: boolean;
};
