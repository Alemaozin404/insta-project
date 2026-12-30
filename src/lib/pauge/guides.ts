/**
 * Orientações reais do postsallay (conferidas nas páginas existentes).
 *
 * Só descrevem o que existe: catálogo, planos, checkout, conta e autenticação.
 * Nenhuma instrução cria funcionalidade ou promete operação que o app não faz.
 */

import type { Guide } from "./types";

export const postsallay_GUIDES: Record<string, Guide> = {
  "/": {
    title: "Início",
    explanation: "A página inicial leva ao catálogo de pacotes e aos planos de assinatura.",
    steps: [
      "Abra Catálogo no menu para ver os pacotes disponíveis.",
      "Abra Planos para comparar assinatura essencial e premium.",
      "O carrinho fica no topo; ele guarda os pacotes escolhidos até você finalizar.",
    ],
    actions: [
      { label: "Ver catálogo", href: "/catalogo" },
      { label: "Ver planos", href: "/planos" },
    ],
  },
  "/catalogo": {
    title: "Catálogo",
    explanation:
      "O catálogo lista pacotes por categoria. A busca filtra pelo nome, e a ordenação pode ser por recomendados, menor preço, maior preço ou mais populares.",
    steps: [
      "Use o campo de busca para filtrar pelo nome do produto; a lista acompanha o que você digitar.",
      "Escolha uma categoria no topo para ver só aquela seção.",
      "Use os filtros de ofertas e novidades para reduzir a lista.",
      "No pacote, confira a quantidade e adicione ao carrinho; depois abra o carrinho no topo.",
      "O preço de assinante aparece quando sua conta tem assinatura ativa.",
    ],
    actions: [{ label: "Ver planos", href: "/planos" }],
  },
  "/planos": {
    title: "Planos",
    explanation:
      "Os planos essencial e premium são assinaturas. O valor do upgrade é calculado pelo sistema quando sua conta já tem uma assinatura.",
    steps: [
      "Compare os planos na tela; o resumo mostra o valor de cada um.",
      "Se você já é assinante, abra o plano desejado para ver o cálculo de upgrade.",
      "Para assinar, é preciso estar conectado; o botão leva ao login quando necessário.",
      "Depois de confirmar, a assinatura aparece na sua conta.",
    ],
    actions: [
      { label: "Entrar", href: "/entrar" },
      { label: "Minha conta", href: "/conta" },
    ],
  },
  "/checkout": {
    title: "Checkout",
    explanation:
      "O checkout reúne os pacotes do carrinho. É necessário estar conectado e ter o Instagram informado no perfil; o cupom é opcional.",
    steps: [
      "Confira os itens e o resumo dos valores antes de finalizar.",
      "Se o perfil não tiver Instagram, o sistema pede para informar antes de concluir.",
      "Cupom é opcional: digite o código e aguarde a validação.",
      "Ao finalizar, o pedido é registrado e o código de acompanhamento é exibido.",
      "Se o WhatsApp comercial estiver configurado, o atendimento é aberto com o resumo do pedido.",
    ],
    actions: [
      { label: "Minha conta", href: "/conta" },
      { label: "Voltar ao catálogo", href: "/catalogo" },
    ],
  },
  "/conta": {
    title: "Minha conta",
    explanation:
      "A conta tem quatro abas: perfil, assinatura, pedidos e segurança. O perfil guarda nome e Instagram, a assinatura mostra o plano, os pedidos o histórico e a segurança a senha.",
    steps: [
      "Na aba Perfil, atualize nome e Instagram e salve.",
      "Na aba Assinatura, veja o plano atual e o vencimento.",
      "Na aba Pedidos, acompanhe o status de cada pedido.",
      "Na aba Segurança, troque a senha informando a senha atual.",
      "O cancelamento da assinatura fica na aba Assinatura e pede confirmação.",
    ],
    actions: [
      { label: "Planos", href: "/planos" },
      { label: "Catálogo", href: "/catalogo" },
    ],
  },
  "/entrar": {
    title: "Entrar",
    explanation: "Use o e-mail e a senha cadastrados. Se esqueceu a senha, existe a opção de recuperar.",
    steps: [
      "Informe e-mail e senha e confirme.",
      "Se a senha não for aceita, use Recuperar senha.",
      "Se ainda não tem conta, use Criar conta.",
    ],
    actions: [
      { label: "Criar conta", href: "/criar-conta" },
      { label: "Recuperar senha", href: "/recuperar-senha" },
    ],
  },
  "/criar-conta": {
    title: "Criar conta",
    explanation: "O cadastro pede nome, e-mail e senha. O Instagram pode ser informado depois, no perfil.",
    steps: [
      "Preencha nome, e-mail e senha e confirme.",
      "Depois do cadastro, complete o Instagram em Minha conta antes de finalizar um pedido.",
    ],
    actions: [{ label: "Entrar", href: "/entrar" }],
  },
  "/recuperar-senha": {
    title: "Recuperar senha",
    explanation: "Informe o e-mail da conta para receber as instruções de redefinição.",
    steps: [
      "Informe o e-mail cadastrado e confirme.",
      "Verifique a caixa de entrada e o spam; o link de redefinição abre a página de nova senha.",
    ],
    actions: [{ label: "Entrar", href: "/entrar" }],
  },
  "/redefinir-senha": {
    title: "Redefinir senha",
    explanation: "A nova senha é definida nesta página usando o link enviado por e-mail.",
    steps: [
      "Informe a nova senha e confirme.",
      "Se o link estiver expirado, solicite a recuperação novamente.",
    ],
    actions: [{ label: "Recuperar senha", href: "/recuperar-senha" }],
  },
  "/termos": {
    title: "Termos de uso",
    explanation: "O texto dos termos explica as condições de uso da plataforma e dos pedidos.",
    steps: ["Leia o texto completo nesta página."],
  },
  "/privacidade": {
    title: "Privacidade",
    explanation: "O texto de privacidade descreve quais dados são usados no cadastro, pedidos e atendimento.",
    steps: ["Leia o texto completo nesta página."],
  },
  "/regras": {
    title: "Regras e restrições",
    explanation: "As regras mostram o que é permitido e o que é proibido ao usar a plataforma.",
    steps: ["Leia as regras completas nesta página."],
  },
};
