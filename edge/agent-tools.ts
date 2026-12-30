// Ferramentas de administração do agente de IA (function calling).
//
// Cada ferramenta chama uma rota real do painel (/api/admin/*) usando a sessão
// do operador logado. Assim as validações, notificações e a auditoria do painel
// continuam valendo para tudo o que a Allay fizer.
//
// Ações destrutivas ou de grande alcance exigem confirmação: a primeira chamada
// sem `confirmar` apenas registra o pedido pendente e volta para o modelo pedir
// a confirmação ao operador. A segunda chamada, com `confirmar: true`, só executa
// se o pedido pendente veio de um turno ANTERIOR (cada turno tem um id) e se a
// mensagem atual do operador for afirmativa. Assim a Allay não confirma sozinha
// aquilo que ela mesma acabou de pedir na mesma mensagem.

import { now, uuid, type Db } from "./db";

export type AgentToolCall = {
  id: string;
  type?: string;
  function: { name: string; arguments: string };
};

export type AdminInvokeResult = { ok: boolean; status: number; data: any };
export type AdminInvoke = (method: string, path: string, body?: unknown) => Promise<AdminInvokeResult>;

export type AgentToolAction = {
  tool: string;
  title: string;
  ok: boolean;
  status: "ok" | "pending" | "error";
};

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type JsonType = "string" | "number" | "boolean" | "integer" | "array";

type Field = {
  type: JsonType;
  description: string;
  enum?: string[];
  items?: { type: string };
};

type ToolDef = {
  name: string;
  title: string;
  description: string;
  method: Method;
  path: string;
  params: Record<string, Field>;
  required?: string[];
  confirmIf?: (args: Record<string, any>) => boolean;
};

export type AgentToolSpec = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, any>;
      required?: string[];
      additionalProperties: boolean;
    };
  };
};

const s = (description: string, extra: Partial<Field> = {}): Field => ({ type: "string", description, ...extra });
const n = (description: string): Field => ({ type: "number", description });
const b = (description: string): Field => ({ type: "boolean", description });
const arr = (description: string, itemType: JsonType = "string"): Field => ({
  type: "array",
  description,
  items: { type: itemType },
});

const COUPON_FIELDS: Record<string, Field> = {
  code: s("Código do cupom (sem espaços), ex.: PROMO10"),
  type: s("Tipo de desconto: percent (percentual) ou fixed (valor em reais).", { enum: ["percent", "fixed"] }),
  value: s('Valor do desconto: para percent, número de 1 a 100; para fixed, valor em reais como texto, ex.: "15,00"'),
  startsAt: s("Data de início no formato AAAA-MM-DD (opcional)"),
  endsAt: s("Data de término no formato AAAA-MM-DD (opcional)"),
  maxUses: n("Máximo total de usos (opcional)"),
  maxUsesPerUser: n("Máximo de usos por cliente (opcional)"),
  minPurchase: s('Valor mínimo de compra em reais, ex.: "50,00" (opcional)'),
  eligible: s("Quem pode usar: all, subscribers (assinantes) ou non_subscribers.", {
    enum: ["all", "subscribers", "non_subscribers"],
  }),
  status: s("Status: active, draft, awaiting, inactive ou available.", {
    enum: ["active", "draft", "awaiting", "inactive", "available"],
  }),
  description: s("Descrição interna do cupom (opcional)"),
  campaignName: s("Nome da campanha (opcional)"),
  channel: s("Canal: instagram, tiktok ou all.", { enum: ["instagram", "tiktok", "all"] }),
  firstPurchaseOnly: b("Só vale na primeira compra do cliente"),
  requiresApproval: b("Exige aprovação manual para usar"),
  benefitType: s("Tipo de benefício: percent, fixed ou special.", { enum: ["percent", "fixed", "special"] }),
  specialBenefit: s("Descrição do benefício especial, ex.: brinde (opcional)"),
};

const OFFER_FIELDS: Record<string, Field> = {
  name: s("Nome da oferta automática"),
  percent: n("Percentual de desconto, de 1 a 90"),
  channel: s("Canal da oferta: instagram ou tiktok.", { enum: ["instagram", "tiktok"] }),
  description: s("Texto que aparece para o cliente (opcional)"),
  active: b("Se a oferta fica ativa"),
  startsAt: s("Início (AAAA-MM-DD ou data ISO, opcional)"),
  endsAt: s("Fim (AAAA-MM-DD ou data ISO, opcional)"),
  weekdays: arr("Dias da semana em que vale: 0=domingo, 1=segunda, ..., 6=sábado (opcional)", "integer"),
};

const PROMO_FIELDS: Record<string, Field> = {
  name: s("Nome da promoção"),
  description: s("Descrição da promoção (opcional)"),
  bannerText: s("Texto do banner (opcional)"),
  categoryId: s("ID da categoria do catálogo (opcional)"),
  discountPercent: n("Percentual de desconto"),
  startsAt: s("Início (opcional)"),
  endsAt: s("Fim (opcional)"),
  maxUses: n("Máximo de usos (opcional)"),
  audience: s("Público: all, subscribers, non_subscribers, essential ou premium.", {
    enum: ["all", "subscribers", "non_subscribers", "essential", "premium"],
  }),
  status: s("Status: active ou inactive.", { enum: ["active", "inactive"] }),
  channel: s("Canal: instagram, tiktok ou all.", { enum: ["instagram", "tiktok", "all"] }),
};

const POPUP_FIELDS: Record<string, Field> = {
  title: s("Título do pop-up"),
  type: s("Tipo: modal, banner, toast, card ou new_package.", {
    enum: ["modal", "banner", "toast", "card", "new_package"],
  }),
  description: s("Descrição do pop-up (opcional)"),
  imageUrl: s("URL da imagem (opcional)"),
  ctaLabel: s("Texto do botão (opcional)"),
  ctaUrl: s("Link do botão (opcional)"),
  audience: s("Público: all, subscribers, non_subscribers, essential ou premium.", {
    enum: ["all", "subscribers", "non_subscribers", "essential", "premium"],
  }),
  categoryId: s("ID da categoria (opcional)"),
  priority: n("Prioridade (opcional)"),
  startsAt: s("Início (opcional)"),
  endsAt: s("Fim (opcional)"),
  frequency: s("Frequência: once_per_session, once_per_day, once_per_week ou always.", {
    enum: ["once_per_session", "once_per_day", "once_per_week", "always"],
  }),
  status: s("Status: active ou inactive.", { enum: ["active", "inactive"] }),
  channel: s("Canal: instagram, tiktok ou all.", { enum: ["instagram", "tiktok", "all"] }),
};

const PLAN_FIELDS: Record<string, Field> = {
  name: s("Nome do plano"),
  slug: s("Identificador do plano, ex.: premium (opcional)"),
  tagline: s("Frase curta do plano (opcional)"),
  price: s('Preço mensal em reais como texto, ex.: "99,90"'),
  period: s("Período: monthly (padrão)"),
  discountPercent: n("Desconto do plano em % (opcional)"),
  insurancePercent: n("Percentual de seguro (opcional)"),
  deliveryHours: n("Prazo de entrega em horas (opcional)"),
  benefits: arr("Lista de benefícios do plano (opcional)"),
  badge: s("Selo do plano (opcional)"),
  highlight: b("Destacar o plano na vitrine"),
  active: b("Se o plano fica ativo"),
  sortOrder: n("Ordem de exibição (opcional)"),
};

const PACKAGE_FIELDS: Record<string, Field> = {
  productId: s("ID do serviço (produto do catálogo)"),
  quantity: n("Quantidade do pacote, ex.: 100"),
  originalPrice: s('Preço normal em reais como texto, ex.: "19,90"'),
  promoPrice: s('Preço promocional em reais como texto, ex.: "14,90" (opcional)'),
  cost: s('Custo em reais como texto, ex.: "5,00" (opcional)'),
  extraFee: s('Taxa extra em reais como texto, ex.: "0,50" (opcional)'),
  essentialDiscount: n("Desconto para assinantes Essencial em % (opcional)"),
  premiumDiscount: n("Desconto para assinantes Premium em % (opcional)"),
  active: b("Se o pacote fica ativo"),
  isNew: b("Marcar como novidade"),
  isOffer: b("Marcar como oferta"),
  offerEndsAt: s("Fim da oferta (opcional)"),
  popularity: n("Popularidade (opcional)"),
  sortOrder: n("Ordem de exibição (opcional)"),
  override: b("Autorizar desconto/margem fora dos limites (use só se o operador pedir)"),
  reason: s("Motivo da exceção de preço (opcional)"),
};

const SETTINGS_FIELDS: Record<string, Field> = {
  platform_name: s("Nome da loja"),
  logo_url: s("URL do logo"),
  favicon_url: s("URL do favicon"),
  color_primary: s("Cor principal"),
  color_accent: s("Cor de destaque"),
  color_highlight: s("Cor de realce"),
  whatsapp_number: s("WhatsApp de atendimento (DDI + DDD + número)"),
  support_email: s("E-mail de suporte"),
  instagram_url: s("URL do Instagram"),
  tiktok_url: s("URL do TikTok"),
  hero_eyebrow: s("Texto pequeno acima do título principal"),
  hero_title: s("Título principal da página inicial"),
  hero_subtitle: s("Subtítulo da página inicial"),
  hero_primary_label: s("Texto do botão principal"),
  hero_secondary_label: s("Texto do botão secundário"),
  hero_badge: s("Selo do topo da página inicial"),
  hero_image_url: s("URL da imagem principal"),
  notice_bar: s("Aviso no topo do site"),
  seo_title: s("Título para busca (SEO)"),
  seo_description: s("Descrição para busca (SEO)"),
  terms_text: s("Texto dos termos de uso"),
  privacy_text: s("Texto da política de privacidade"),
  rules_title: s("Título da página de regras e restrições"),
  rules_text: s("Texto das regras e restrições"),
  checkout_notice: s("Aviso no checkout"),
  show_reset_link: s("Mostrar link de redefinição (opcional)"),
};

const always = () => true;

const TOOLS: ToolDef[] = [
  /* --------------------------------- cupons -------------------------------- */
  {
    name: "listar_cupons",
    title: "Listar cupons",
    description:
      "Lista todos os cupons com estado, usos, concessões, colaborador vinculado e auditoria recente. Use para descobrir IDs e códigos antes de editar.",
    method: "GET",
    path: "/coupons/center",
    params: {},
  },
  {
    name: "criar_cupom",
    title: "Criar cupom",
    description: "Cria um cupom de desconto no painel.",
    method: "POST",
    path: "/coupons",
    params: { ...COUPON_FIELDS },
    required: ["code", "type", "value"],
  },
  {
    name: "editar_cupom",
    title: "Editar cupom",
    description: "Edita um cupom existente. Informe o ID e só os campos que devem mudar.",
    method: "PATCH",
    path: "/coupons/:id",
    params: { id: s("ID do cupom (pegue em listar_cupons)"), ...COUPON_FIELDS },
    required: ["id"],
  },
  {
    name: "excluir_cupom",
    title: "Excluir cupom",
    description: "Exclui (ou desativa, se estiver ligado a um colaborador) um cupom pelo ID.",
    method: "DELETE",
    path: "/coupons/:id",
    params: { id: s("ID do cupom") },
    required: ["id"],
    confirmIf: always,
  },
  {
    name: "liberar_cupom",
    title: "Liberar cupom",
    description:
      "Publica um cupom para distribuição: geral (qualquer cliente desbloqueia por nível), individual (userId) ou grupo (userIds).",
    method: "POST",
    path: "/coupons/:id/release",
    params: {
      id: s("ID do cupom"),
      mode: s("Modo de liberação: general (padrão), individual ou group.", { enum: ["general", "individual", "group"] }),
      userId: s("ID do cliente (quando mode=individual)"),
      userIds: arr("IDs dos clientes (quando mode=group)"),
      minLevel: n("Nível mínimo para desbloquear (modo geral, opcional)"),
      minXp: n("XP mínimo para desbloquear (modo geral, opcional)"),
      requiresProfile: b("Exigir que o cliente tenha o @ preenchido (opcional)"),
    },
    required: ["id"],
    confirmIf: (args) => args.mode === "group",
  },
  {
    name: "suspender_cupom",
    title: "Suspender cupom",
    description: "Suspende um cupom pelo ID. O cupom para de funcionar até ser reativado.",
    method: "POST",
    path: "/coupons/:id/suspend",
    params: { id: s("ID do cupom") },
    required: ["id"],
    confirmIf: always,
  },
  {
    name: "cancelar_cupom",
    title: "Cancelar cupom",
    description: "Cancela um cupom pelo ID e revoga os cupons ainda não usados dos clientes.",
    method: "POST",
    path: "/coupons/:id/cancel",
    params: { id: s("ID do cupom") },
    required: ["id"],
    confirmIf: always,
  },

  /* ----------------------------- colaboradores ----------------------------- */
  {
    name: "listar_colaboradores",
    title: "Listar colaboradores",
    description:
      "Lista colaboradores com cupom, comissão, vendas confirmadas/pendentes, mensagens e prêmios mensais. Use para descobrir IDs.",
    method: "GET",
    path: "/collaborators",
    params: {},
  },
  {
    name: "criar_colaborador",
    title: "Criar colaborador",
    description: "Cria um colaborador com cupom próprio, comissão e desconto para os clientes.",
    method: "POST",
    path: "/collaborators",
    params: {
      name: s("Nome do colaborador"),
      code: s("Código do cupom do colaborador (letras e números, mínimo 3)"),
      commissionPercent: n("Comissão em % (0 a 100)"),
      discountPercent: n("Desconto do cupom para o cliente em % (1 a 100)"),
      email: s("E-mail da conta do colaborador (opcional)"),
      notes: s("Observações (opcional)"),
    },
    required: ["name", "code", "commissionPercent", "discountPercent"],
  },
  {
    name: "editar_colaborador",
    title: "Editar colaborador",
    description: "Edita nome, comissão, observações, e-mail, status (active/inactive) de um colaborador.",
    method: "PATCH",
    path: "/collaborators/:id",
    params: {
      id: s("ID do colaborador"),
      name: s("Novo nome"),
      commissionPercent: n("Nova comissão em % (0 a 100)"),
      notes: s("Observações"),
      email: s("E-mail da conta do colaborador"),
      status: s("Status: active ou inactive.", { enum: ["active", "inactive"] }),
    },
    required: ["id"],
  },
  {
    name: "excluir_colaborador",
    title: "Excluir colaborador",
    description: "Exclui (ou desativa, se já tiver comissões) um colaborador pelo ID.",
    method: "DELETE",
    path: "/collaborators/:id",
    params: { id: s("ID do colaborador") },
    required: ["id"],
    confirmIf: always,
  },
  {
    name: "fechar_premios_colaboradores",
    title: "Fechar prêmios dos colaboradores",
    description: "Fecha os meses encerrados e concede o prêmio mensal ao colaborador que mais vendeu.",
    method: "POST",
    path: "/collaborator-awards/close",
    params: {},
    confirmIf: always,
  },

  /* ------------------------------- mensagens ------------------------------- */
  {
    name: "listar_mensagens_colaboradores",
    title: "Listar mensagens dos colaboradores",
    description: "Lista as mensagens enviadas aos colaboradores, com autor e se já foram lidas.",
    method: "GET",
    path: "/collaborator-messages",
    params: {},
  },
  {
    name: "enviar_mensagem_colaboradores",
    title: "Enviar mensagem aos colaboradores",
    description:
      "Envia uma mensagem (assunto e texto) para colaboradores específicos (collaboratorIds) ou para todos os colaboradores ativos.",
    method: "POST",
    path: "/collaborator-messages",
    params: {
      title: s("Assunto da mensagem"),
      body: s("Texto da mensagem"),
      collaboratorIds: arr("IDs dos colaboradores que devem receber (vazio = todos os ativos)"),
    },
    required: ["title", "body"],
    confirmIf: (args) => !(Array.isArray(args.collaboratorIds) && args.collaboratorIds.length > 0),
  },
  {
    name: "excluir_mensagem_colaborador",
    title: "Excluir mensagem de colaborador",
    description: "Exclui uma mensagem enviada a um colaborador pelo ID da mensagem.",
    method: "DELETE",
    path: "/collaborator-messages/:id",
    params: { id: s("ID da mensagem (pegue em listar_mensagens_colaboradores)") },
    required: ["id"],
    confirmIf: always,
  },

  /* ----------------------------- notificações ------------------------------ */
  {
    name: "enviar_notificacao_clientes",
    title: "Enviar notificação aos clientes",
    description:
      "Envia uma notificação para o sino e o push dos clientes ativos (ou só para userIds específicos). Use com moderação.",
    method: "POST",
    path: "/notifications/broadcast",
    params: {
      title: s("Título da notificação"),
      body: s("Texto da notificação (opcional)"),
      type: s("Tipo: news, offer, order ou info (opcional)"),
      channel: s("Canal relacionado: instagram, tiktok ou all (opcional)"),
      link: s("Link interno, ex.: /catalogo (opcional)"),
      userIds: arr("IDs dos clientes que devem receber (vazio = todos os ativos)"),
    },
    required: ["title"],
    confirmIf: always,
  },

  /* -------------------------- ofertas automáticas --------------------------- */
  {
    name: "listar_ofertas_automaticas",
    title: "Listar ofertas automáticas",
    description: "Lista as ofertas automáticas por canal (desconto percentual com dias e datas).",
    method: "GET",
    path: "/offers",
    params: {},
  },
  {
    name: "criar_oferta_automatica",
    title: "Criar oferta automática",
    description: "Cria uma oferta automática (ex.: 15% de desconto no TikTok no fim de semana).",
    method: "POST",
    path: "/offers",
    params: { ...OFFER_FIELDS },
    required: ["name", "percent", "channel"],
  },
  {
    name: "editar_oferta_automatica",
    title: "Editar oferta automática",
    description: "Edita uma oferta automática existente. Informe o ID e só os campos que mudam (ex.: active=false para pausar).",
    method: "PATCH",
    path: "/offers/:id",
    params: { id: s("ID da oferta (pegue em listar_ofertas_automaticas)"), ...OFFER_FIELDS },
    required: ["id"],
  },
  {
    name: "excluir_oferta_automatica",
    title: "Excluir oferta automática",
    description: "Exclui uma oferta automática pelo ID.",
    method: "DELETE",
    path: "/offers/:id",
    params: { id: s("ID da oferta") },
    required: ["id"],
    confirmIf: always,
  },

  /* ------------------------------- promoções ------------------------------- */
  {
    name: "listar_promocoes",
    title: "Listar promoções",
    description: "Lista as promoções cadastradas no painel.",
    method: "GET",
    path: "/promotions",
    params: {},
  },
  {
    name: "criar_promocao",
    title: "Criar promoção",
    description: "Cria uma promoção com desconto percentual, banner e público.",
    method: "POST",
    path: "/promotions",
    params: { ...PROMO_FIELDS },
    required: ["name", "discountPercent"],
  },
  {
    name: "editar_promocao",
    title: "Editar promoção",
    description: "Edita uma promoção existente pelo ID.",
    method: "PATCH",
    path: "/promotions/:id",
    params: { id: s("ID da promoção (pegue em listar_promocoes)"), ...PROMO_FIELDS },
    required: ["id"],
  },
  {
    name: "excluir_promocao",
    title: "Excluir promoção",
    description: "Exclui uma promoção pelo ID.",
    method: "DELETE",
    path: "/promotions/:id",
    params: { id: s("ID da promoção") },
    required: ["id"],
    confirmIf: always,
  },

  /* --------------------------------- popups -------------------------------- */
  {
    name: "listar_popups",
    title: "Listar pop-ups",
    description: "Lista os pop-ups cadastrados no painel.",
    method: "GET",
    path: "/popups",
    params: {},
  },
  {
    name: "criar_popup",
    title: "Criar pop-up",
    description: "Cria um pop-up, banner, toast ou card no site.",
    method: "POST",
    path: "/popups",
    params: { ...POPUP_FIELDS },
    required: ["title"],
  },
  {
    name: "editar_popup",
    title: "Editar pop-up",
    description: "Edita um pop-up existente pelo ID.",
    method: "PATCH",
    path: "/popups/:id",
    params: { id: s("ID do pop-up (pegue em listar_popups)"), ...POPUP_FIELDS },
    required: ["id"],
  },
  {
    name: "excluir_popup",
    title: "Excluir pop-up",
    description: "Exclui um pop-up pelo ID.",
    method: "DELETE",
    path: "/popups/:id",
    params: { id: s("ID do pop-up") },
    required: ["id"],
    confirmIf: always,
  },

  /* -------------------------------- usuários -------------------------------- */
  {
    name: "listar_usuarios",
    title: "Listar usuários",
    description: "Lista usuários/clientes, com plano ativo, número de pedidos e total gasto. Use o filtro q para buscar por nome, e-mail ou @.",
    method: "GET",
    path: "/users",
    params: { q: s("Busca por nome, e-mail ou Instagram (opcional)") },
  },
  {
    name: "ver_usuario",
    title: "Ver usuário",
    description: "Mostra os detalhes de um usuário pelo ID: pedidos, assinaturas, cupons usados e registros.",
    method: "GET",
    path: "/users/:id",
    params: { id: s("ID do usuário (pegue em listar_usuarios)") },
    required: ["id"],
  },
  {
    name: "editar_usuario",
    title: "Editar usuário",
    description: "Altera o status (active/blocked), a permissão (user/admin) ou as notas de um usuário. Só superadministradores mudam permissão.",
    method: "PATCH",
    path: "/users/:id",
    params: {
      id: s("ID do usuário"),
      status: s("Status: active ou blocked.", { enum: ["active", "blocked"] }),
      role: s("Permissão: user ou admin.", { enum: ["user", "admin"] }),
      notes: s("Notas internas sobre o usuário"),
    },
    required: ["id"],
    confirmIf: (args) => args.status === "blocked" || args.role !== undefined,
  },
  {
    name: "gerar_link_redefinicao_senha",
    title: "Gerar link de redefinição de senha",
    description: "Gera um link de redefinição de senha para o usuário (vale 1 hora e só pode ser usado uma vez).",
    method: "POST",
    path: "/users/:id/password-reset",
    params: { id: s("ID do usuário") },
    required: ["id"],
  },
  {
    name: "excluir_usuario",
    title: "Excluir usuário",
    description: "Exclui a conta de um usuário e os dados ligados a ela. Só superadministradores podem excluir.",
    method: "DELETE",
    path: "/users/:id",
    params: { id: s("ID do usuário") },
    required: ["id"],
    confirmIf: always,
  },

  /* --------------------------------- pedidos -------------------------------- */
  {
    name: "listar_pedidos",
    title: "Listar pedidos",
    description: "Lista os pedidos, com filtro opcional por status e busca por código, cliente, e-mail ou Instagram.",
    method: "GET",
    path: "/orders",
    params: {
      status: s("Status do pedido (opcional): awaiting, reviewing, awaiting_payment, paid, processing, completed, cancelled ou refunded."),
      q: s("Busca por código, cliente, e-mail ou Instagram (opcional)"),
    },
  },
  {
    name: "ver_pedido",
    title: "Ver pedido",
    description: "Mostra os detalhes de um pedido pelo código.",
    method: "GET",
    path: "/orders/:code",
    params: { code: s("Código do pedido") },
    required: ["code"],
  },
  {
    name: "atualizar_pedido",
    title: "Atualizar pedido",
    description: "Atualiza o status ou as notas internas de um pedido. O cliente é notificado e recebe e-mail quando o status muda.",
    method: "PATCH",
    path: "/orders/:code",
    params: {
      code: s("Código do pedido"),
      status: s("Novo status: awaiting, reviewing, awaiting_payment, paid, processing, completed, cancelled ou refunded."),
      notes: s("Notas internas do pedido"),
    },
    required: ["code"],
  },
  {
    name: "excluir_pedido",
    title: "Excluir pedido",
    description: "Exclui um pedido pelo código.",
    method: "DELETE",
    path: "/orders/:code",
    params: { code: s("Código do pedido") },
    required: ["code"],
    confirmIf: always,
  },

  /* ------------------------------- assinaturas ------------------------------ */
  {
    name: "listar_assinaturas",
    title: "Listar assinaturas",
    description: "Lista as assinaturas com plano, cliente, status, preço, período e pagamentos.",
    method: "GET",
    path: "/subscriptions",
    params: {},
  },
  {
    name: "confirmar_assinatura",
    title: "Confirmar assinatura",
    description: "Confirma o pagamento e ativa uma assinatura pendente pelo ID.",
    method: "POST",
    path: "/subscriptions/:id/confirm",
    params: { id: s("ID da assinatura (pegue em listar_assinaturas)") },
    required: ["id"],
    confirmIf: always,
  },
  {
    name: "cancelar_assinatura",
    title: "Cancelar assinatura",
    description: "Cancela uma assinatura pelo ID.",
    method: "POST",
    path: "/subscriptions/:id/cancel",
    params: { id: s("ID da assinatura") },
    required: ["id"],
    confirmIf: always,
  },
  {
    name: "excluir_assinatura",
    title: "Excluir assinatura",
    description: "Exclui uma assinatura e os pagamentos dela pelo ID.",
    method: "DELETE",
    path: "/subscriptions/:id",
    params: { id: s("ID da assinatura") },
    required: ["id"],
    confirmIf: always,
  },
  {
    name: "atualizar_pagamento",
    title: "Atualizar pagamento",
    description: "Altera o status de um pagamento de assinatura pelo ID.",
    method: "PATCH",
    path: "/payments/:id",
    params: {
      id: s("ID do pagamento (pegue em listar_assinaturas)"),
      status: s("Status: pending, confirmed, failed, refunded ou cancelled.", {
        enum: ["pending", "confirmed", "failed", "refunded", "cancelled"],
      }),
    },
    required: ["id", "status"],
    confirmIf: (args) => args.status !== "pending",
  },

  /* ---------------------------------- planos -------------------------------- */
  {
    name: "listar_planos",
    title: "Listar planos",
    description: "Lista os planos de assinatura (com preço, benefícios, prazo de entrega e assinantes ativos).",
    method: "GET",
    path: "/plans",
    params: {},
  },
  {
    name: "criar_plano",
    title: "Criar plano",
    description: "Cria um plano de assinatura.",
    method: "POST",
    path: "/plans",
    params: { ...PLAN_FIELDS },
    required: ["name", "price"],
  },
  {
    name: "editar_plano",
    title: "Editar plano",
    description: "Edita um plano de assinatura existente pelo ID.",
    method: "PATCH",
    path: "/plans/:id",
    params: { id: s("ID do plano (pegue em listar_planos)"), ...PLAN_FIELDS },
    required: ["id"],
  },
  {
    name: "excluir_plano",
    title: "Excluir plano",
    description: "Exclui (ou arquiva, se houver assinantes) um plano pelo ID.",
    method: "DELETE",
    path: "/plans/:id",
    params: { id: s("ID do plano") },
    required: ["id"],
    confirmIf: always,
  },

  /* -------------------------- catálogo e preços ----------------------------- */
  {
    name: "listar_catalogo",
    title: "Listar catálogo",
    description: "Lista categorias, serviços (produtos), pacotes com preços e custos, e as regras de preço.",
    method: "GET",
    path: "/catalog",
    params: {},
  },
  {
    name: "ver_precos",
    title: "Ver preços e margens",
    description: "Lista os pacotes com preço, custo, margem, preço premium calculado e alertas de margem.",
    method: "GET",
    path: "/pricing",
    params: {},
  },
  {
    name: "editar_regras_preco",
    title: "Editar regras de preço",
    description: "Altera as regras financeiras: margem mínima, margem meta, descontos dos planos, desconto máximo, upgrade, impostos.",
    method: "PUT",
    path: "/pricing/rules",
    params: {
      minMargin: n("Margem mínima em %"),
      targetMargin: n("Margem meta em %"),
      essentialDiscount: n("Desconto do plano Essencial em %"),
      premiumDiscount: n("Desconto do plano Premium em %"),
      maxDiscount: n("Desconto máximo em %"),
      upgradeDiscount: n("Desconto de upgrade em %"),
      upgradeUpfrontSplit: n("Entrada do upgrade em %"),
      taxesPercent: n("Impostos inclusos no preço em %"),
      allowStacking: b("Permitir empilhar descontos"),
      allowBelowMargin: b("Permitir vender abaixo da margem"),
    },
    confirmIf: always,
  },
  {
    name: "criar_pacote",
    title: "Criar pacote",
    description: "Cria um pacote de um serviço do catálogo com quantidade, preço, custo e descontos.",
    method: "POST",
    path: "/packages",
    params: { ...PACKAGE_FIELDS },
    required: ["productId", "quantity", "originalPrice"],
  },
  {
    name: "editar_pacote",
    title: "Editar pacote",
    description: "Edita um pacote do catálogo pelo ID. Informe só os campos que mudam.",
    method: "PATCH",
    path: "/packages/:id",
    params: { id: s("ID do pacote (pegue em listar_catalogo)"), ...PACKAGE_FIELDS },
    required: ["id"],
  },
  {
    name: "excluir_pacote",
    title: "Excluir pacote",
    description: "Exclui um pacote do catálogo pelo ID.",
    method: "DELETE",
    path: "/packages/:id",
    params: { id: s("ID do pacote") },
    required: ["id"],
    confirmIf: always,
  },

  /* -------------------------------- operação -------------------------------- */
  {
    name: "ver_estatisticas",
    title: "Ver estatísticas",
    description: "Mostra os cartões do painel: usuários, assinaturas, pedidos, faturamento, comissões e gráficos.",
    method: "GET",
    path: "/stats",
    params: {},
  },
  {
    name: "ver_lucro",
    title: "Ver lucro do mês",
    description: "Mostra o lucro do mês (receitas, custos, impostos, reserva e resultado).",
    method: "GET",
    path: "/profit",
    params: { month: s("Mês no formato AAAA-MM (opcional; padrão: mês atual)") },
  },
  {
    name: "ver_analytics",
    title: "Ver analytics",
    description: "Mostra o resumo de analytics dos últimos dias (visitas, conversão, vendas).",
    method: "GET",
    path: "/analytics",
    params: { days: n("Quantidade de dias (opcional)") },
  },
  {
    name: "listar_checkouts_parados",
    title: "Listar checkouts parados",
    description: "Lista clientes com checkout ou carrinho parado para possível lembrete.",
    method: "GET",
    path: "/checkout-abandonments",
    params: {},
  },
  {
    name: "lembrar_checkout",
    title: "Lembrar checkout parado",
    description: "Envia um lembrete para um cliente com checkout parado.",
    method: "POST",
    path: "/checkout-abandonments/:userId/remind",
    params: { userId: s("ID do cliente (pegue em listar_checkouts_parados)") },
    required: ["userId"],
  },
  {
    name: "ver_configuracoes",
    title: "Ver configurações do site",
    description: "Mostra as configurações atuais do site (nome, cores, WhatsApp, textos, SEO, regras).",
    method: "GET",
    path: "/settings",
    params: {},
  },
  {
    name: "atualizar_configuracoes",
    title: "Atualizar configurações do site",
    description: "Altera configurações do site (nome, WhatsApp, textos, cores, SEO). Informe só as chaves que mudam.",
    method: "PUT",
    path: "/settings",
    params: { ...SETTINGS_FIELDS },
    confirmIf: always,
  },
  {
    name: "listar_logs",
    title: "Listar registros de auditoria",
    description: "Lista os últimos registros de auditoria do painel (quem fez o quê e quando).",
    method: "GET",
    path: "/logs",
    params: {},
  },
];

const MEMORY_TOOLS: ToolDef[] = [
  {
    name: "memorizar",
    title: "Memorizar",
    description:
      "Guarda uma memória de longo prazo da Allay (fato, preferência, desejo, emoção ou observação) sobre a loja ou o operador. Use quando algo merecer ser lembrado em conversas futuras.",
    method: "GET",
    path: "/__memory__",
    params: {
      kind: s("Tipo da memória: fact, preference, desire, emotion ou note.", {
        enum: ["fact", "preference", "desire", "emotion", "note"],
      }),
      content: s("O que deve ser lembrado, em uma ou duas frases claras."),
      tags: s("Palavras-chave separadas por vírgula (opcional)"),
      importance: n("Importância de 1 a 10 (opcional, padrão 5)"),
    },
    required: ["content"],
  },
  {
    name: "lembrar",
    title: "Lembrar",
    description: "Recupera as memórias da Allay, opcionalmente filtrando por palavra-chave. Use antes de responder sobre preferências, histórico ou decisões passadas.",
    method: "GET",
    path: "/__memory__",
    params: { query: s("Palavra-chave para filtrar (opcional)") },
  },
  {
    name: "esquecer",
    title: "Esquecer memória",
    description: "Apaga uma memória pelo ID (pegue em lembrar). Use quando uma memória estiver errada ou desatualizada.",
    method: "DELETE",
    path: "/__memory__/:id",
    params: { id: s("ID da memória") },
    required: ["id"],
    confirmIf: always,
  },
  {
    name: "listar_memorias",
    title: "Listar memórias",
    description: "Lista todas as memórias guardadas pela Allay, com tipo, importância e data.",
    method: "GET",
    path: "/__memory__",
    params: {},
  },
];

const ALL_TOOLS: ToolDef[] = [...TOOLS, ...MEMORY_TOOLS];
const TOOL_MAP: Map<string, ToolDef> = new Map(ALL_TOOLS.map((tool) => [tool.name, tool]));

export const AGENT_TOOLS: AgentToolSpec[] = ALL_TOOLS.map((tool) => {
  const properties: Record<string, any> = {};
  for (const [key, field] of Object.entries(tool.params)) {
    properties[key] =
      field.type === "array"
        ? { type: "array", items: field.items ?? { type: "string" }, description: field.description }
        : { type: field.type, description: field.description, ...(field.enum ? { enum: field.enum } : {}) };
  }
  if (tool.confirmIf) {
    properties.confirmar = {
      type: "boolean",
      description: "Use true somente depois que o operador confirmar esta ação.",
    };
  }
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: {
        type: "object",
        properties,
        ...(tool.required && tool.required.length ? { required: tool.required } : {}),
        additionalProperties: false,
      },
    },
  };
});

const MAX_RESULT_CHARS = 7000;
const PENDING_MAX_AGE_MS = 30 * 60_000;
const CONFIRM_FIELDS = new Set(["confirmar"]);

function stableKey(value: any): string {
  if (Array.isArray(value)) return `[${value.map(stableKey).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableKey(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function coerce(field: Field | undefined, value: any): any {
  if (!field || value === null || value === undefined) return value;
  if (field.type === "number" || field.type === "integer") {
    if (typeof value === "number") return field.type === "integer" ? Math.trunc(value) : value;
    const text = String(value).trim().replace(",", ".");
    if (!text) return value;
    const num = Number(text);
    if (!Number.isFinite(num)) return value;
    return field.type === "integer" ? Math.trunc(num) : num;
  }
  if (field.type === "boolean") {
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value !== 0;
    const text = String(value).trim().toLowerCase();
    return ["true", "1", "sim", "yes", "on"].includes(text);
  }
  if (field.type === "array") return Array.isArray(value) ? value : [value];
  return value;
}

function compactResult(data: any): string {
  let text: string;
  try {
    text = JSON.stringify({ ok: true, resultado: data ?? null });
  } catch {
    text = JSON.stringify({ ok: true, resultado: String(data) });
  }
  if (text.length > MAX_RESULT_CHARS) return `${text.slice(0, MAX_RESULT_CHARS)}…(resultado cortado)`;
  return text;
}

function errorText(message: string): string {
  return JSON.stringify({ ok: false, erro: message });
}

/** A resposta do operador confirma a ação pedida? */
export function isAffirmativeReply(text: string): boolean {
  const clean = String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (/\bnao\b/.test(clean)) return false;
  return /\b(sim|pode|confirmo|confirma|confirmado|manda|mande|vai|ok|okay|claro|beleza|bora|executa|execute|faz|faca|apaga|apague|exclui|exclua|cancela|cancele|envia|envie|libera|libere|suspende|suspenda|lembra|lembre|atualiza|atualize|altera|altere|salva|salve)\b/.test(
    clean,
  );
}

async function recordAction(
  db: Db,
  input: {
    id?: string;
    tool: string;
    argsJson: string;
    status: "pending" | "done" | "failed";
    resultText?: string | null;
      },
): Promise<void> {
  const t = now();
  try {
    if (input.id) {
      await db.run(
        "UPDATE agent_actions SET status = ?, result_json = ?, updated_at = ? WHERE id = ?",
        input.status,
        input.resultText ? input.resultText.slice(0, 2000) : null,
        t,
        input.id,
      );
      return;
    }
    await db.run(
      "INSERT INTO agent_actions (id, tool, args_json, status, result_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      uuid(),
      input.tool,
      input.argsJson.slice(0, 4000),
      input.status,
      input.resultText ? input.resultText.slice(0, 2000) : null,
      t,
      t,
    );
  } catch {
    // O registro auxiliar nunca deve derrubar a ação.
  }
}

/**
 * Marca como expiradas as pendências que já não podem ser confirmadas (mais de
 * 30 minutos). Assim nenhuma mensagem em massa antiga dispara depois.
 */
export async function expireStalePendingActions(db: Db, maxAgeMs = PENDING_MAX_AGE_MS): Promise<void> {
  try {
    const limit = new Date(Date.now() - maxAgeMs).toISOString();
    await db.run(
      "UPDATE agent_actions SET status = 'expired', updated_at = ? WHERE status = 'pending' AND created_at < ?",
      now(),
      limit,
    );
  } catch {
    // A limpeza nunca deve derrubar a conversa.
  }
}

async function findPendingAction(
  db: Db,
  tool: ToolDef,
  args: Record<string, any>,
  turnStartedAt: string,
): Promise<{ row: any; args: Record<string, any> | null } | null> {
  try {
    const since = new Date(Date.now() - PENDING_MAX_AGE_MS).toISOString();
    // Só vale uma pendência criada antes deste turno começar: a do próprio
    // turno seria a Allay confirmando sozinha o que ela mesma acabou de pedir.
    const rows = await db.all<any>(
      "SELECT * FROM agent_actions WHERE tool = ? AND status = 'pending' AND created_at > ? AND created_at < ? ORDER BY created_at DESC LIMIT 12",
      tool.name,
      since,
      turnStartedAt,
    );
    const parse = (row: any): Record<string, any> | null => {
      try {
        const value = JSON.parse(row.args_json || "{}");
        return value && typeof value === "object" && !Array.isArray(value) ? value : null;
      } catch {
        return null;
      }
    };
    const exactKey = stableKey(args);
    const exact = rows.find((row) => {
      const prev = parse(row);
      return !!prev && stableKey(prev) === exactKey;
    });
    if (exact) return { row: exact, args: parse(exact) };
    const pathKeys = pathParamNames(tool.path);
    if (pathKeys.length) {
      const same = rows.find((row) => {
        const prev = parse(row);
        if (!prev) return false;
        return pathKeys.every((key) => String(prev[key] ?? "") === String(args[key] ?? ""));
      });
      if (same) return { row: same, args: parse(same) };
    }
    // O modelo pode repetir os dados com pequenas diferenças (texto, campos
    // extras). Vale a pendência mais recente da mesma ferramenta e executa-se
    // exatamente o que o operador confirmou.
    const newest = rows[0];
    return newest ? { row: newest, args: parse(newest) } : null;
  } catch {
    return null;
  }
}

function pathParamNames(path: string): string[] {
  return Array.from(path.matchAll(/:([a-zA-Z0-9_]+)/g)).map((m) => m[1]);
}

/** Executa as ferramentas de memória de longo prazo da Allay (direto no banco). */
async function executeMemoryTool(
  db: Db,
  name: string,
  call: AgentToolCall,
  ctx: { userMessage: string; turnStartedAt: string },
): Promise<{ content: string; action: AgentToolAction }> {
  const parseArgs = (): Record<string, any> => {
    const raw = call?.function?.arguments;
    if (typeof raw === "string" && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      } catch {
        /* ignore */
      }
    } else if (raw && typeof raw === "object") {
      return raw as Record<string, any>;
    }
    return {};
  };
  const args = parseArgs();
  const title =
    name === "memorizar"
      ? "Memorizar"
      : name === "lembrar"
        ? "Lembrar"
        : name === "esquecer"
          ? "Esquecer memória"
          : "Listar memórias";

  try {
    if (name === "memorizar") {
      const content = String(args.content ?? "").trim();
      if (!content) {
        return { content: errorText("Informe o conteúdo a memorizar."), action: { tool: name, title, ok: false, status: "error" } };
      }
      const kind = ["fact", "preference", "desire", "emotion", "note"].includes(String(args.kind))
        ? String(args.kind)
        : "note";
      const tags = args.tags ? String(args.tags).trim().slice(0, 200) : null;
      const importance = Math.max(1, Math.min(10, Number(args.importance) || 5));
      const id = uuid();
      const t = now();
      await db.run(
        "INSERT INTO agent_memories (id, kind, content, tags, importance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id,
        kind,
        content.slice(0, 1000),
        tags,
        importance,
        t,
        t,
      );
      return {
        content: JSON.stringify({ ok: true, resultado: { id, kind, content, tags, importance } }),
        action: { tool: name, title, ok: true, status: "ok" },
      };
    }

    if (name === "lembrar") {
      const query = String(args.query ?? "").trim().toLowerCase();
      const rows = await db.all<any>(
        "SELECT id, kind, content, tags, importance, created_at FROM agent_memories ORDER BY importance DESC, created_at DESC LIMIT 50",
      );
      const filtered = query
        ? rows.filter(
            (r) =>
              String(r.content ?? "").toLowerCase().includes(query) ||
              String(r.tags ?? "").toLowerCase().includes(query) ||
              String(r.kind ?? "").toLowerCase().includes(query),
          )
        : rows;
      return {
        content: JSON.stringify({ ok: true, resultado: filtered }),
        action: { tool: name, title, ok: true, status: "ok" },
      };
    }

    if (name === "listar_memorias") {
      const rows = await db.all<any>(
        "SELECT id, kind, content, tags, importance, created_at FROM agent_memories ORDER BY importance DESC, created_at DESC LIMIT 100",
      );
      return {
        content: JSON.stringify({ ok: true, resultado: rows }),
        action: { tool: name, title, ok: true, status: "ok" },
      };
    }

    if (name === "esquecer") {
      const id = String(args.id ?? "").trim();
      if (!id) {
        return { content: errorText("Informe o ID da memória."), action: { tool: name, title, ok: false, status: "error" } };
      }
      const tool = TOOL_MAP.get("esquecer")!;
      const cleanArgs = { id };
      const confirmed = args.confirmar === true;
      const affirmed = isAffirmativeReply(ctx.userMessage);
      const pending = affirmed ? await findPendingAction(db, tool, cleanArgs, ctx.turnStartedAt) : null;

      if (!pending && !confirmed) {
        const pendingId = uuid();
        const t = now();
        let registered = true;
        try {
          await db.run(
            "INSERT INTO agent_actions (id, tool, args_json, status, summary, result_json, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, NULL, ?, ?)",
            pendingId,
            tool.name,
            stableKey(cleanArgs).slice(0, 4000),
            tool.title,
            t,
            t,
          );
        } catch {
          registered = false;
        }
        if (!registered) {
          return {
            content: errorText("Não consegui registrar o pedido de confirmação agora, então a ação não foi feita."),
            action: { tool: name, title, ok: false, status: "error" },
          };
        }
        return {
          content: JSON.stringify({
            ok: false,
            aguardando_confirmacao: true,
            instrucao:
              "Antes de executar, explique ao operador qual memória será apagada e pergunte se ele confirma. Só depois que ele responder que sim, na mensagem seguinte, chame a ferramenta de novo com os mesmos dados.",
          }),
          action: { tool: name, title, ok: false, status: "pending" },
        };
      }

      if (!pending) {
        return {
          content: JSON.stringify({
            ok: false,
            aguardando_confirmacao: true,
            instrucao: affirmed
              ? 'Não há pedido pendente de uma mensagem anterior. Chame a ferramenta sem "confirmar" para preparar, explique e pergunte.'
              : "O operador ainda não confirmou nesta mensagem. Pergunte e aguarde a resposta.",
          }),
          action: { tool: name, title, ok: false, status: "pending" },
        };
      }

      const pendingId = pending.row.id;
      try {
        await db.run(
          "UPDATE agent_actions SET status = 'expired', updated_at = ? WHERE tool = ? AND status = 'pending' AND id <> ? AND created_at < ?",
          now(),
          tool.name,
          pendingId,
          ctx.turnStartedAt,
        );
      } catch {
        /* auxiliar */
      }
      let targetId = id;
      if (pending.args && pending.args.id) targetId = String(pending.args.id);
      await db.run("DELETE FROM agent_memories WHERE id = ?", targetId);
      await recordAction(db, {
        id: pendingId,
        tool: tool.name,
        argsJson: stableKey({ id: targetId }),
        status: "done",
        resultText: JSON.stringify({ removido: targetId }),
      });
      return {
        content: JSON.stringify({ ok: true, resultado: { removido: targetId } }),
        action: { tool: name, title, ok: true, status: "ok" },
      };
    }

    return { content: errorText("Ferramenta de memória desconhecida."), action: { tool: name, title, ok: false, status: "error" } };
  } catch (err: any) {
    return {
      content: errorText(`Falha na memória: ${String(err?.message ?? err)}`),
      action: { tool: name, title, ok: false, status: "error" },
    };
  }
}

/**
 * Executa uma chamada de ferramenta do modelo. Nunca lança: devolve o texto que
 * volta para o modelo e a ação resumida para a interface.
 */
export async function executeAgentTool(
  db: Db,
  invoke: AdminInvoke,
  call: AgentToolCall,
  ctx: { userMessage: string; turnStartedAt: string },
): Promise<{ content: string; action: AgentToolAction }> {
  const name = String(call?.function?.name ?? "").trim();

  // Ferramentas de memória de longo prazo: operam direto no banco, sem rota HTTP.
  if (name === "memorizar" || name === "lembrar" || name === "esquecer" || name === "listar_memorias") {
    return await executeMemoryTool(db, name, call, ctx);
  }

  const tool = TOOL_MAP.get(name);
  if (!tool) {
    return {
      content: errorText("Ferramenta desconhecida."),
      action: { tool: name || "desconhecida", title: name || "Desconhecida", ok: false, status: "error" },
    };
  }

  let args: Record<string, any> = {};
  const rawArgs = call?.function?.arguments;
  if (typeof rawArgs === "string" && rawArgs.trim()) {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
      else throw new Error("não é objeto");
    } catch {
      return {
        content: errorText("Os argumentos da ferramenta não são um JSON válido. Chame de novo com um objeto JSON."),
        action: { tool: tool.name, title: tool.title, ok: false, status: "error" },
      };
    }
  } else if (rawArgs && typeof rawArgs === "object") {
    args = rawArgs as Record<string, any>;
  }

  // Coerência básica de campos e obrigatórios.
  let cleanArgs: Record<string, any> = {};
  for (const [key, value] of Object.entries(args)) {
    if (CONFIRM_FIELDS.has(key) || value === undefined || value === null || value === "") continue;
    cleanArgs[key] = coerce(tool.params[key], value);
  }
  const missing = (tool.required ?? []).filter(
    (key) => cleanArgs[key] === undefined || cleanArgs[key] === "" || cleanArgs[key] === null,
  );
  if (missing.length) {
    return {
      content: errorText(`Faltou informar: ${missing.join(", ")}.`),
      action: { tool: tool.name, title: tool.title, ok: false, status: "error" },
    };
  }

  const wantsConfirm = tool.confirmIf ? !!tool.confirmIf(cleanArgs) : false;
  const confirmed = args.confirmar === true;
  let pendingId: string | undefined;

  if (wantsConfirm) {
    const affirmed = isAffirmativeReply(ctx.userMessage);
    // Com uma resposta afirmativa, uma pendência de mensagem anterior já basta:
    // o modelo pode confirmar com ou sem `confirmar: true`.
    const pending = affirmed ? await findPendingAction(db, tool, cleanArgs, ctx.turnStartedAt) : null;
    if (!pending && !confirmed) {
      pendingId = uuid();
      const t = now();
      let registered = true;
      try {
        await db.run(
          "INSERT INTO agent_actions (id, tool, args_json, status, summary, result_json, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, NULL, ?, ?)",
          pendingId,
          tool.name,
          stableKey(cleanArgs).slice(0, 4000),
          tool.title,
          t,
          t,
        );
      } catch {
        registered = false;
      }
      if (!registered) {
        return {
          content: errorText(
            "Não consegui registrar o pedido de confirmação agora, então a ação não foi feita. Avise o operador e tente de novo.",
          ),
          action: { tool: tool.name, title: tool.title, ok: false, status: "error" },
        };
      }
      return {
        content: JSON.stringify({
          ok: false,
          aguardando_confirmacao: true,
          instrucao:
            "Antes de executar esta ação, explique ao operador em uma frase o que será feito e pergunte se ele confirma. Só depois que ele responder que sim, na mensagem seguinte, chame a ferramenta de novo com os mesmos dados.",
        }),
        action: { tool: tool.name, title: tool.title, ok: false, status: "pending" },
      };
    }

    if (!pending) {
      return {
        content: JSON.stringify({
          ok: false,
          aguardando_confirmacao: true,
          instrucao:
            affirmed
              ? 'Não há pedido pendente de uma mensagem anterior para confirmar. Chame a ferramenta sem "confirmar" para preparar a ação, explique ao operador e pergunte se ele confirma.'
              : "O operador ainda não confirmou nesta mensagem. Pergunte a ele e aguarde a resposta antes de executar.",
        }),
        action: { tool: tool.name, title: tool.title, ok: false, status: "pending" },
      };
    }
    pendingId = pending.row.id;
    // Uma confirmação resolve só este pedido: os pendentes antigos da mesma
    // ferramenta expiram para não repetirem a ação depois.
    try {
      await db.run(
        "UPDATE agent_actions SET status = 'expired', updated_at = ? WHERE tool = ? AND status = 'pending' AND id <> ? AND created_at < ?",
        now(),
        tool.name,
        pendingId,
        ctx.turnStartedAt,
      );
    } catch {
      /* o registro auxiliar nunca derruba a ação */
    }
    // Executa o pedido guardado: é ele que o operador confirmou.
    if (pending.args) {
      const stored: Record<string, any> = {};
      for (const [key, value] of Object.entries(pending.args)) {
        if (CONFIRM_FIELDS.has(key) || value === undefined || value === null || value === "") continue;
        stored[key] = coerce(tool.params[key], value);
      }
      cleanArgs = stored;
    }
  }

  // Monta o caminho com os parâmetros de rota.
  const used = new Set<string>();
  let path = tool.path.replace(/:([a-zA-Z0-9_]+)/g, (_m, key: string) => {
    used.add(key);
    return encodeURIComponent(String(cleanArgs[key]));
  });

  const rest: Record<string, any> = {};
  for (const [key, value] of Object.entries(cleanArgs)) {
    if (used.has(key)) continue;
    rest[key] = value;
  }

  let body: unknown;
  if (tool.method === "GET") {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(rest)) {
      if (value === undefined || value === null || value === "") continue;
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
    if (parts.length) path += `?${parts.join("&")}`;
  } else if (Object.keys(rest).length > 0) {
    body = rest;
  }

  let result: AdminInvokeResult;
  try {
    result = await invoke(tool.method, path, body);
  } catch (err: any) {
    await recordAction(db, {
      id: pendingId,
      tool: tool.name,
      argsJson: stableKey(cleanArgs),
      status: "failed",
      resultText: String(err?.message ?? err),
    });
    return {
      content: errorText(`Não foi possível executar a ação agora: ${String(err?.message ?? err)}`),
      action: { tool: tool.name, title: tool.title, ok: false, status: "error" },
    };
  }

  if (!result.ok) {
    const message =
      (result.data && typeof result.data === "object" && (result.data as any).error) ||
      (typeof result.data === "string" && result.data.trim()) ||
      `A ação falhou (HTTP ${result.status}).`;
    await recordAction(db, {
      id: pendingId,
      tool: tool.name,
      argsJson: stableKey(cleanArgs),
      status: "failed",
      resultText: String(message),
    });
    return {
      content: errorText(String(message)),
      action: { tool: tool.name, title: tool.title, ok: false, status: "error" },
    };
  }

  const content = compactResult(result.data);
  await recordAction(db, {
    id: pendingId,
    tool: tool.name,
    argsJson: stableKey(cleanArgs),
    status: "done",
    resultText: content,
  });
  return {
    content,
    action: { tool: tool.name, title: tool.title, ok: true, status: "ok" },
  };
}
