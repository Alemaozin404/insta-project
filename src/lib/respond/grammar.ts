/**
 * Gramática do motor universal de respostas.
 *
 * Cada ação tem núcleos obrigatórios (o facto da resposta) e pode ter aberturas
 * e fechos por tom. A combinação núcleo × abertura × fecho gera milhares de
 * redações sem mudar o significado; o que falta em dados fica em variáveis
 * ({qty}, {category}, {detail}).
 *
 * Para criar ações novas em runtime, use `registerActions`/`extendAction` em
 * `./engine` — não é necessário alterar este arquivo.
 */

import type { ActionSpec, Outcome } from "./types";

/** Aberturas por tom: nunca afirmam factos, só emolduram a frase. */
export const OPENERS: Record<Outcome, readonly string[]> = {
  success: ["", "Feito! ", "Pronto! ", "Ok, ", "Tudo certo: "],
  error: ["", "Atenção: ", "Ops: ", "Falhou: "],
  warning: ["", "Atenção: "],
  info: ["", "Aviso: "],
  neutral: [""],
};

/** Fechos por tom: não prometem nada que o sistema não tenha feito. */
export const CLOSERS: Record<Outcome, readonly string[]> = {
  success: ["", " Tudo certo.", " Boa escolha!", " Registrado no sistema."],
  error: ["", " Tente novamente.", " Confira os dados e repita.", " Se persistir, avise o suporte."],
  warning: ["", " Confira no painel.", " Avisaremos quando mudar."],
  info: ["", " Você pode continuar.", " Sem ação necessária."],
  neutral: [""],
};

/** Rótulos e parágrafos não recebem abertura/fecho para não virar frase torta. */
const label = (outcome: Outcome, cores: readonly string[]): ActionSpec => ({
  outcome,
  cores,
  openers: [""],
  closers: [""],
});

export const ACTIONS: Record<string, ActionSpec> = {
  /* ----------------------- catálogo: estados e rótulos ----------------------- */
  "catalog.offline.title": label("warning", [
    "Catálogo indisponível",
    "Não foi possível abrir o catálogo",
    "Catálogo fora do ar",
    "O catálogo não carregou",
  ]),
  "catalog.offline.text": label("warning", [
    "A API não está acessível neste momento. Vamos tentar de novo automaticamente a cada 20 segundos — você também pode tentar agora.",
    "Sem conexão com a API neste instante. A página tenta se reconectar sozinha a cada 20 segundos.",
    "A API não respondeu. Deixe esta página aberta: a nova tentativa é automática a cada 20 segundos.",
    "Esta seção depende da API, que está fora do ar. Vamos tentar de novo sozinhos a cada 20 segundos.",
  ]),
  "catalog.offline.retry": label("neutral", [
    "Tentar novamente",
    "Tentar de novo",
    "Recarregar catálogo",
    "Buscar de novo",
  ]),
  "catalog.offline.home": label("neutral", [
    "Voltar ao início",
    "Ir para o início",
    "Voltar para a home",
  ]),
  "catalog.empty.title": label("neutral", [
    "Nenhum pacote encontrado",
    "Nada por aqui com esses filtros",
    "Sem resultados para essa busca",
    "Nenhum pacote combina com os filtros",
  ]),
  "catalog.empty.text": label("neutral", [
    "Tente outra pesquisa ou remova os filtros para ver o catálogo completo.",
    "Ajuste a busca ou limpe os filtros para ver todos os pacotes.",
    "Remova os filtros ou pesquise por outro serviço.",
    "Experimente outro termo ou toque em limpar filtros.",
  ]),
  "catalog.filters.clear": label("neutral", [
    "Limpar filtros",
    "Remover filtros",
    "Limpar tudo",
  ]),
  "catalog.whatsapp.missing": label("warning", [
    "O WhatsApp comercial ainda não foi configurado. Seus pedidos serão registrados normalmente, mas o redirecionamento automático ficará indisponível até a configuração no painel.",
    "Sem WhatsApp comercial configurado: os pedidos são registrados, mas o envio automático fica indisponível até a configuração no painel.",
    "O WhatsApp comercial está pendente de configuração no painel; os pedidos são registrados normalmente, mas o redirecionamento automático aguarda essa configuração.",
  ]),

  /* ------------------------------ carrinho ------------------------------ */
  "cart.add": {
    outcome: "success",
    cores: [
      "{qty} {category} no carrinho.",
      "Adicionado: {qty} {category}.",
      "{qty} {category} entrou no carrinho.",
      "Carrinho atualizado com {qty} {category}.",
      "{qty} {category} reservados no carrinho.",
    ],
  },
  "cart.add.quantity": {
    outcome: "success",
    cores: [
      "{qty} adicionado ao carrinho.",
      "{qty} no carrinho.",
      "Carrinho atualizado: {qty}.",
      "{qty} guardado no carrinho.",
    ],
  },

  /* ------------------------------ contas ------------------------------ */
  "auth.logout": {
    outcome: "success",
    cores: [
      "Sessão encerrada.",
      "Você saiu da conta.",
      "Sessão finalizada. Até logo!",
      "Logout concluído.",
    ],
  },
  "auth.signup": {
    outcome: "success",
    cores: [
      "Conta criada com sucesso.",
      "Sua conta está pronta.",
      "Cadastro concluído.",
      "Bem-vindo! Conta criada.",
    ],
  },
  "auth.password.reset": {
    outcome: "success",
    cores: [
      "Senha redefinida. Faça login novamente.",
      "Senha nova salva. Entre com ela.",
      "Senha alterada pela redefinição. Faça login.",
    ],
  },
  "auth.password.changed": {
    outcome: "success",
    cores: ["Senha alterada.", "Senha nova registrada.", "Sua senha foi atualizada."],
  },
  "auth.password.mismatch": label("error", [
    "As senhas não conferem.",
    "As senhas digitadas são diferentes.",
    "Confirmação não bate com a senha.",
  ]),
  "account.profile": {
    outcome: "success",
    cores: ["Perfil atualizado.", "Dados do perfil salvos.", "Perfil salvo com sucesso."],
  },
  "account.instagram": {
    outcome: "success",
    cores: ["Instagram atualizado.", "@ do Instagram salvo.", "Instagram do perfil alterado."],
  },

  /* ------------------------------ planos/admin ------------------------------ */
  "plans.save": {
    outcome: "success",
    cores: [
      "Plano salvo.",
      "Plano atualizado.",
      "Alterações do plano gravadas.",
      "Plano registrado com sucesso.",
    ],
  },
  "admin.invite": {
    outcome: "success",
    cores: [
      "Link gerado. Expira em 1 hora.",
      "Link criado — válido por 1 hora.",
      "Link de acesso gerado, válido por 1 hora.",
      "Link pronto: expira em 60 minutos.",
    ],
  },
  "orders.update": {
    outcome: "success",
    cores: ["Pedido atualizado.", "Pedido salvo.", "Alterações do pedido gravadas.", "Pedido sincronizado."],
  },
  "catalog.admin.delete": {
    outcome: "success",
    cores: ["Registro excluído.", "Registro removido.", "Excluído com sucesso.", "Item apagado."],
  },
  "security.2fa.on": {
    outcome: "success",
    cores: [
      "App autenticador ativado.",
      "Autenticador vinculado.",
      "2FA com app ativado.",
      "Segundo fator com app ativo.",
    ],
  },
  "security.codes": {
    outcome: "success",
    cores: [
      "Novos códigos de recuperação gerados.",
      "Códigos de recuperação renovados.",
      "Novos códigos gerados — guarde-os.",
    ],
  },
  "security.2fa.off": {
    outcome: "success",
    cores: ["Verificação em duas etapas desativada.", "2FA desativado.", "Segundo fator desligado."],
  },

  /* ------------------------------ checkout ------------------------------ */
  "checkout.instagram": {
    outcome: "success",
    cores: [
      "Instagram salvo. Você já pode confirmar o pedido.",
      "@ salvo: agora confirme o pedido.",
      "Instagram registrado — siga para confirmar.",
    ],
  },
  "checkout.instagram.missing": label("error", [
    "Digite seu @ do Instagram.",
    "Informe seu @ do Instagram.",
    "Precisamos do seu @ para continuar.",
  ]),

  /* ---------------- erros: o detalhe real é sempre incluído ---------------- */
  "error.save": {
    outcome: "error",
    cores: [
      "Não foi possível salvar: {detail}.",
      "Salvar falhou: {detail}.",
      "A gravação não foi concluída: {detail}.",
      "Não deu para salvar: {detail}.",
    ],
  },
  "error.invite": {
    outcome: "error",
    cores: [
      "Não foi possível gerar o link: {detail}.",
      "A geração do link falhou: {detail}.",
      "O link não foi criado: {detail}.",
    ],
  },
  "error.password": {
    outcome: "error",
    cores: [
      "Não foi possível alterar a senha: {detail}.",
      "A troca de senha falhou: {detail}.",
      "A senha não foi alterada: {detail}.",
    ],
  },
  "error.cancel": {
    outcome: "error",
    cores: [
      "Não foi possível cancelar: {detail}.",
      "O cancelamento falhou: {detail}.",
      "Cancelar não foi concluído: {detail}.",
    ],
  },
  "error.order": {
    outcome: "error",
    cores: [
      "Erro ao registrar pedido: {detail}.",
      "O pedido não foi registrado: {detail}.",
      "Não conseguimos registrar o pedido: {detail}.",
    ],
  },
  "network.error": {
    outcome: "error",
    cores: [
      "Não foi possível conectar à API ({detail}).",
      "A conexão com a API falhou ({detail}).",
      "Sem resposta da API ({detail}).",
      "Falha de rede ao falar com a API ({detail}).",
    ],
    closers: ["", " Verifique a conexão e tente novamente.", " Confira sua internet e repita a ação."],
  },
};
