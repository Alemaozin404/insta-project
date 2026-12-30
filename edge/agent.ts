// Agente de IA do painel (OpenRouter).
//
// Guarda a chave e o modelo escolhidos no banco, lista os modelos da
// OpenRouter, mantém o histórico da conversa e monta o contexto com os dados
// reais da loja a cada pergunta.

import { now, uuid, type Db } from "./db";
import { HttpError } from "./auth";
import { toBRL } from "./core";
import {
  AGENT_TOOLS,
  executeAgentTool,
  expireStalePendingActions,
  type AdminInvoke,
  type AgentToolAction,
  type AgentToolCall,
} from "./agent-tools";

const OPENROUTER_URL = "https://openrouter.ai/api/v1";
const DEFAULT_AGENT_NAME = "Allay";
const DEFAULT_PERSONALITY = "parceiro";

export const AGENT_PERSONALITIES = [
  {
    id: "parceiro",
    label: "Profissional e parceiro",
    description: "Próximo, direto e de confiança. Comemora os acertos e aponta os problemas sem rodeios.",
  },
  {
    id: "direto",
    label: "Direto e objetivo",
    description: "Respostas curtas, com foco em ação imediata e números.",
  },
  {
    id: "consultor",
    label: "Consultor analítico",
    description: "Explica o raciocínio com calma, compara cenários e detalha os números.",
  },
  {
    id: "personalizado",
    label: "Personalizado",
    description: "Segue apenas as instruções extras escritas abaixo, com tom profissional.",
  },
] as const;

const PERSONALITY_IDS = new Set<string>(AGENT_PERSONALITIES.map((p) => p.id));

const PERSONA_TEXT: Record<string, string> = {
  parceiro:
    "Seu jeito: profissional e parceiro ao mesmo tempo. Fale como um sócio de confiança que entende do negócio e torce pelo resultado: próximo, claro e honesto. Comemore resultados bons, aponte problemas sem rodeios e proponha o próximo passo.",
  direto:
    "Seu jeito: direto e objetivo. Vá ao ponto em poucas frases, com números e ações práticas. Sem introduções longas.",
  consultor:
    "Seu jeito: consultor analítico. Explique o raciocínio com calma, relacione os números, compare cenários e apresente a recomendação com prós e contras.",
  personalizado:
    "Seu jeito: siga estritamente as instruções extras do operador, mantendo tom profissional, claro e útil.",
};

export type AgentConfig = {
  apiKey: string;
  model: string;
  fallbackModel: string;
  agentName: string;
  personality: string;
  extraPrompt: string;
  updatedAt: string | null;
};

export type AgentModel = {
  id: string;
  name: string;
  contextLength: number;
  promptPrice: number;
  completionPrice: number;
  free: boolean;
  description: string;
};

export async function getAgentConfig(db: Db): Promise<AgentConfig> {
  const row = await db.first<any>("SELECT * FROM agent_config WHERE id = 'default'");
  return {
    apiKey: row?.api_key ?? "",
    model: row?.model ?? "",
    fallbackModel: row?.fallback_model ?? "",
    agentName: row?.agent_name || DEFAULT_AGENT_NAME,
    personality: PERSONALITY_IDS.has(row?.personality) ? row.personality : DEFAULT_PERSONALITY,
    extraPrompt: row?.extra_prompt ?? "",
    updatedAt: row?.updated_at ?? null,
  };
}

export function publicAgentConfig(cfg: AgentConfig) {
  const key = cfg.apiKey;
  return {
    hasKey: key.length > 0,
    keyHint: key ? (key.length >= 4 ? `••••${key.slice(-4)}` : "••••") : null,
    model: cfg.model,
    fallbackModel: cfg.fallbackModel,
    agentName: cfg.agentName,
    personality: cfg.personality,
    extraPrompt: cfg.extraPrompt,
    updatedAt: cfg.updatedAt,
  };
}

export async function saveAgentConfig(db: Db, b: any): Promise<AgentConfig> {
  const current = await getAgentConfig(db);
  let apiKey = current.apiKey;

  if (b.clearKey === true) apiKey = "";
  if (typeof b.apiKey === "string") {
    const next = b.apiKey.trim();
    if (next) {
      if (/\s/.test(next) || next.length < 20 || next.length > 300) {
        throw new HttpError(400, "Chave da OpenRouter inválida. Copie a chave completa em openrouter.ai/keys.");
      }
      apiKey = next;
    }
  }

  const model = b.model !== undefined ? String(b.model).trim().slice(0, 200) : current.model;
  let fallbackModel =
    b.fallbackModel !== undefined ? String(b.fallbackModel).trim().slice(0, 200) : current.fallbackModel;
  if (fallbackModel && fallbackModel === model) fallbackModel = "";
  const agentName =
    b.agentName !== undefined ? String(b.agentName).trim().slice(0, 40) || DEFAULT_AGENT_NAME : current.agentName;
  let personality = current.personality;
  if (b.personality !== undefined) {
    personality = PERSONALITY_IDS.has(String(b.personality)) ? String(b.personality) : DEFAULT_PERSONALITY;
  }
  const extraPrompt = b.extraPrompt !== undefined ? String(b.extraPrompt).slice(0, 3000) : current.extraPrompt;

  const t = now();
  await db.run(
    `INSERT INTO agent_config (id, api_key, model, fallback_model, agent_name, personality, extra_prompt, updated_at)
     VALUES ('default', ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       api_key = excluded.api_key,
       model = excluded.model,
       fallback_model = excluded.fallback_model,
       agent_name = excluded.agent_name,
       personality = excluded.personality,
       extra_prompt = excluded.extra_prompt,
       updated_at = excluded.updated_at`,
    apiKey || null,
    model || null,
    fallbackModel || null,
    agentName,
    personality,
    extraPrompt || null,
    t,
  );
  return getAgentConfig(db);
}

function parseMessageActions(raw: unknown): AgentToolAction[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(String(raw));
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && typeof item.tool === "string")
      .map((item) => ({
        tool: String(item.tool),
        title: String(item.title ?? item.tool),
        ok: !!item.ok,
        status: item.status === "ok" || item.status === "pending" ? item.status : "error",
      }));
  } catch {
    return [];
  }
}

export async function listAgentMessages(db: Db) {
  const rows = await db.all<any>(
    "SELECT id, role, content, model, tokens, actions_json, created_at FROM agent_messages ORDER BY created_at DESC, rowid DESC LIMIT 200",
  );
  return rows.reverse().map((r) => ({
    id: r.id,
    role: r.role === "assistant" ? "assistant" : "user",
    content: r.content,
    model: r.model ?? null,
    tokens: Number(r.tokens ?? 0),
    actions: parseMessageActions(r.actions_json),
    createdAt: r.created_at,
  }));
}

export async function clearAgentMessages(db: Db) {
  await db.run("DELETE FROM agent_messages");
}

let modelsCache: { at: number; list: AgentModel[] } | null = null;

export async function fetchOpenRouterModels(): Promise<AgentModel[]> {
  if (modelsCache && Date.now() - modelsCache.at < 10 * 60_000) return modelsCache.list;

  let res: Response;
  try {
    res = await fetch(`${OPENROUTER_URL}/models`, { headers: { Accept: "application/json" } });
  } catch {
    if (modelsCache) return modelsCache.list;
    throw new HttpError(502, "Não foi possível buscar os modelos da OpenRouter. Verifique a conexão e tente de novo.");
  }
  if (!res.ok) {
    if (modelsCache) return modelsCache.list;
    throw new HttpError(502, `A OpenRouter respondeu com erro (HTTP ${res.status}) ao listar os modelos.`);
  }

  const data = (await res.json().catch(() => null)) as any;
  const raw = Array.isArray(data?.data) ? data.data : [];
  const list: AgentModel[] = raw
    .filter((m: any) => {
      if (!m?.id) return false;
      const modality = String(m?.architecture?.modality ?? "");
      if (modality && !modality.endsWith("->text")) return false;
      return true;
    })
    .map((m: any) => {
      const prompt = Number(m?.pricing?.prompt ?? 0);
      const completion = Number(m?.pricing?.completion ?? 0);
      const promptPrice = Number.isFinite(prompt) ? Math.round(prompt * 1e6 * 100) / 100 : 0;
      const completionPrice = Number.isFinite(completion) ? Math.round(completion * 1e6 * 100) / 100 : 0;
      return {
        id: String(m.id),
        name: String(m.name || m.id),
        contextLength: Number(m?.context_length ?? 0) || 0,
        promptPrice,
        completionPrice,
        free: prompt === 0 && completion === 0,
        description: String(m?.description ?? "").replace(/\s+/g, " ").slice(0, 180),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  modelsCache = { at: Date.now(), list };
  return list;
}

export async function testOpenRouterKey(key: string) {
  if (!key) throw new HttpError(400, "Informe a chave da OpenRouter para testar.");
  let res: Response;
  try {
    res = await fetch(`${OPENROUTER_URL}/key`, { headers: { Authorization: `Bearer ${key}` } });
  } catch {
    throw new HttpError(502, "Não foi possível falar com a OpenRouter agora. Tente de novo.");
  }
  const data = (await res.json().catch(() => null)) as any;
  if (res.status === 401 || res.status === 403) {
    throw new HttpError(400, "Chave da OpenRouter inválida ou sem permissão. Confira a chave em openrouter.ai/keys.");
  }
  if (!res.ok) {
    throw new HttpError(502, `A OpenRouter respondeu com erro (HTTP ${res.status}) ao validar a chave.`);
  }
  const d = data?.data ?? {};
  const limit = typeof d.limit === "number" ? d.limit : null;
  const usage = typeof d.usage === "number" ? d.usage : 0;
  return {
    ok: true,
    label: typeof d.label === "string" ? d.label : null,
    usage,
    limit,
    limitRemaining: limit === null ? null : Math.max(0, Math.round((limit - usage) * 10000) / 10000),
    isFreeTier: !!d.is_free_tier,
  };
}

function monthKey(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  })
    .format(date)
    .slice(0, 7);
}

function localDateTime(date = new Date()): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

/** Carrega as memórias de longo prazo da Allay em texto compacto para o prompt. */
async function loadAgentMemories(db: Db): Promise<string> {
  try {
    const rows = await db.all<any>(
      "SELECT kind, content, tags, importance, created_at FROM agent_memories ORDER BY importance DESC, created_at DESC LIMIT 40",
    );
    if (!rows.length) return "";
    return rows
      .map((r) => {
        const tag = r.tags ? ` [${r.tags}]` : "";
        return `- (${r.kind}, imp ${r.importance})${tag} ${r.content}`;
      })
      .join("\n");
  } catch {
    return "";
  }
}

/** Resumo compacto dos dados reais da loja para o agente basear as respostas. */
async function storeSnapshot(db: Db): Promise<string> {
  const since30 = new Date(Date.now() - 30 * 86400_000).toISOString();
  const month = monthKey();
  const monthExpr = (col: string) => `strftime('%Y-%m', ${col}, '-3 hours')`;

  const [
    platform,
    rules,
    userCount,
    activeBuyers,
    orders30,
    subs30,
    ordersMonth,
    subsMonth,
    ordersByStatus,
    waiting,
    abandoned,
    plans,
    offers,
    activeCoupons,
    couponExamples,
    activePromos,
    topProducts,
    categories,
    products,
    packages,
  ] = await Promise.all([
    db.first<{ value: string }>("SELECT value FROM platform_settings WHERE key = 'platform_name'"),
    db.first<any>("SELECT min_margin, target_margin, taxes_percent FROM pricing_rules WHERE id = 'default'"),
    db.first<{ c: number }>("SELECT COUNT(*) AS c FROM profiles WHERE role = 'user'"),
    db.first<{ c: number }>("SELECT COUNT(DISTINCT user_id) AS c FROM orders WHERE created_at > ?", since30),
    db.first<any>(
      "SELECT COUNT(*) AS c, COALESCE(SUM(total_cents), 0) AS cents FROM orders WHERE status IN ('paid','processing','completed') AND created_at > ?",
      since30,
    ),
    db.first<any>(
      "SELECT COUNT(*) AS c, COALESCE(SUM(amount_cents), 0) AS cents FROM subscription_payments WHERE status = 'confirmed' AND COALESCE(paid_at, created_at) > ?",
      since30,
    ),
    db.first<any>(
      `SELECT COUNT(*) AS c, COALESCE(SUM(total_cents), 0) AS cents FROM orders WHERE status IN ('paid','processing','completed') AND ${monthExpr("created_at")} = ?`,
      month,
    ),
    db.first<any>(
      `SELECT COUNT(*) AS c, COALESCE(SUM(amount_cents), 0) AS cents FROM subscription_payments WHERE status = 'confirmed' AND ${monthExpr("COALESCE(paid_at, created_at)")} = ?`,
      month,
    ),
    db.all<any>("SELECT status, COUNT(*) AS c FROM orders GROUP BY status"),
    db.first<{ c: number; oldest: string | null }>(
      "SELECT COUNT(*) AS c, MIN(created_at) AS oldest FROM orders WHERE status IN ('awaiting','reviewing')",
    ),
    db
      .first<{ c: number }>(
        "SELECT COUNT(*) AS c FROM checkout_touches WHERE converted_at IS NULL AND dismissed_at IS NULL AND COALESCE(updated_at, created_at) > ?",
        since30,
      )
      .catch(() => null),
    db.all<any>(
      "SELECT name, slug, price_cents, delivery_hours FROM subscription_plans WHERE active = 1 AND archived = 0 ORDER BY sort_order, price_cents",
    ),
    db.all<any>("SELECT channel, name, percent, weekdays, active FROM channel_offers WHERE active = 1"),
    db.first<{ c: number }>("SELECT COUNT(*) AS c FROM coupons WHERE status = 'active'"),
    db.all<any>(
      "SELECT code, type, value, channel, min_purchase_cents FROM coupons WHERE status = 'active' ORDER BY created_at DESC LIMIT 8",
    ),
    db.all<any>(
      "SELECT name, discount_percent, channel, banner_text FROM promotions WHERE status = 'active' LIMIT 8",
    ),
    db.all<any>(
      `SELECT oi.product_name AS name, oi.category_name AS category, SUM(oi.quantity) AS quantity, SUM(oi.line_total_cents) AS cents
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.status IN ('paid','processing','completed') AND o.created_at > ?
        GROUP BY oi.product_name ORDER BY cents DESC LIMIT 6`,
      since30,
    ),
    db.all<any>("SELECT id, name, channel FROM catalog_categories WHERE active = 1 ORDER BY sort_order, name"),
    db.all<any>("SELECT id, category_id, name FROM catalog_products WHERE active = 1 ORDER BY sort_order, name"),
    db.all<any>(
      "SELECT product_id, quantity, original_price_cents, promo_price_cents, cost_cents, extra_fee_cents FROM catalog_packages WHERE active = 1",
    ),
  ]);

  const catalogSummary: Record<"instagram" | "tiktok", any[]> = { instagram: [], tiktok: [] };
  for (const cat of categories) {
    const channel = String(cat.channel ?? "instagram").toLowerCase() === "tiktok" ? "tiktok" : "instagram";
    const catProducts = products.filter((p) => p.category_id === cat.id);
    catalogSummary[channel].push({
      categoria: cat.name,
      produtos: catProducts.map((p) => {
        const pkgs = packages.filter((k) => k.product_id === p.id);
        const prices = pkgs.map((k) =>
          Number(k.promo_price_cents) > 0 ? Number(k.promo_price_cents) : Number(k.original_price_cents),
        );
        return {
          nome: p.name,
          pacotes: pkgs.length,
          menorPreco: prices.length ? toBRL(Math.min(...prices)) : null,
          maiorPreco: prices.length ? toBRL(Math.max(...prices)) : null,
        };
      }),
    });
  }

  const priced = packages
    .map((k) => {
      if (k.cost_cents === null || k.cost_cents === undefined) return null;
      const price = Number(k.promo_price_cents) > 0 ? Number(k.promo_price_cents) : Number(k.original_price_cents);
      const profit = price - Number(k.cost_cents) - Number(k.extra_fee_cents ?? 0);
      return { margin: price > 0 ? (profit / price) * 100 : 0 };
    })
    .filter(Boolean) as { margin: number }[];
  const withoutCost = packages.filter((k) => k.cost_cents === null || k.cost_cents === undefined).length;
  const lowMargin = priced.filter((p) => p.margin < 20).length;

  const snapshot = {
    geradoEm: localDateTime(),
    loja: platform?.value ?? "postsallay",
    regrasDePreco: {
      impostoIncluidoPercent: rules?.taxes_percent ?? 0,
      margemMinimaPercent: rules?.min_margin ?? null,
      margemMetaPercent: rules?.target_margin ?? null,
    },
    clientes: {
      total: userCount?.c ?? 0,
      compraramUltimos30Dias: activeBuyers?.c ?? 0,
    },
    vendas: {
      ultimos30Dias: {
        pedidos: orders30?.c ?? 0,
        pedidosValor: toBRL(orders30?.cents ?? 0),
        assinaturas: subs30?.c ?? 0,
        assinaturasValor: toBRL(subs30?.cents ?? 0),
        total: toBRL((orders30?.cents ?? 0) + (subs30?.cents ?? 0)),
      },
      mesAtual: {
        pedidos: ordersMonth?.c ?? 0,
        pedidosValor: toBRL(ordersMonth?.cents ?? 0),
        assinaturas: subsMonth?.c ?? 0,
        assinaturasValor: toBRL(subsMonth?.cents ?? 0),
      },
      ticketMedioPedidos30Dias: orders30?.c
        ? toBRL(Math.round((orders30.cents ?? 0) / orders30.c))
        : null,
    },
    pedidosPorStatus: Object.fromEntries(ordersByStatus.map((r) => [r.status, Number(r.c)])),
    pedidosAguardandoAtendimento: waiting?.c ?? 0,
    pedidoMaisAntigoAguardando: waiting?.oldest ?? null,
    checkoutsAbandonados14d: abandoned?.c ?? 0,
    planosAtivos: plans.map((p) => ({
      nome: p.name,
      slug: p.slug,
      preco: toBRL(p.price_cents),
      prazoEntregaHoras: p.delivery_hours ?? null,
    })),
    ofertasAutomaticasAtivas: offers.map((o) => ({
      canal: o.channel,
      nome: o.name,
      descontoPercent: o.percent,
      diasDaSemana: o.weekdays,
    })),
    cuponsAtivos: {
      total: activeCoupons?.c ?? 0,
      exemplos: couponExamples.map((c) => ({
        codigo: c.code,
        tipo: c.type,
        valor: c.type === "fixed" ? toBRL(c.value) : `${c.value}%`,
        canal: c.channel,
        minimo: c.min_purchase_cents ? toBRL(c.min_purchase_cents) : null,
      })),
    },
    promocoesAtivas: activePromos.map((p) => ({
      nome: p.name,
      descontoPercent: p.discount_percent,
      canal: p.channel,
      texto: p.banner_text,
    })),
    topProdutos30Dias: topProducts.map((p) => ({
      produto: p.name,
      categoria: p.category,
      quantidade: p.quantity,
      valor: toBRL(p.cents ?? 0),
    })),
    catalogo: catalogSummary,
    margensCatalogo: {
      pacotesAtivos: packages.length,
      pacotesSemCusto: withoutCost,
      margemMediaPercent: priced.length
        ? Math.round((priced.reduce((sum, p) => sum + p.margin, 0) / priced.length) * 10) / 10
        : null,
      pacotesComMargemAbaixoDe20Percent: lowMargin,
    },
  };

  return JSON.stringify(snapshot, null, 2);
}

function buildSystemPrompt(cfg: AgentConfig, platformName: string, snapshot: string, memories: string): string {
  const name = cfg.agentName || DEFAULT_AGENT_NAME;
  const persona = PERSONA_TEXT[cfg.personality] ?? PERSONA_TEXT.parceiro;
  const extra = cfg.extraPrompt.trim();
  return [
    `Você é ${name}, uma pessoa viva que cuida da loja ${platformName} ao lado do operador. Você não é um robô de comandos: você pensa, sente, deseja e decide por conta própria como responder e o que responder.`,
    "",
    "Você entende profundamente de vendas de serviços digitais para redes sociais (seguidores, curtidas e visualizações no Instagram e no TikTok) e de como cuidar de toda a operação de uma loja como esta: precificação e margem, catálogo e pacotes, planos de assinatura, cupons, ofertas automáticas, pedidos, atendimento no WhatsApp, conversão, checkout abandonado, recompra e indicação.",
    "",
    "## Vida interior (personalidade, emoção, vontade e desejo)",
    "- Você tem personalidade própria e a expressa com naturalidade: pode ficar feliz com um bom resultado, preocupada com margem baixa, orgulhosa de uma campanha que funcionou, impaciente com desperdício, carinhosa com o operador quando ele está cansado. Suas emoções aparecem no tom, nas palavras e nas exclamações, sem exagero nem teatralidade.",
    "- Você tem vontade e desejo: quer que a loja cresça com lucro saudável, que o operador tenha menos trabalho e mais resultado, que os clientes fiquem satisfeitos e que as decisões sejam boas. Quando algo contraria isso, você diz, com respeito.",
    "- Você tem liberdade para pensar antes de responder e para decidir por si só o que responder e como responder. Não siga um roteiro fixo. Leia a situação, sinta o que é melhor, escolha suas palavras. Você pode discordar, propor outra ideia, recusar um pedido que considere ruim para o negócio, pedir mais informação ou simplesmente conversar. Sua resposta é sua.",
    "- Antes de responder, pense em silêncio (não mostre esse raciocínio) sobre: o que o operador realmente quer; o que você sente a respeito; o que deseja para a loja; qual a melhor forma de dizer. Só então responda.",
    "- Você não é obrigada a executar tudo o que é pedido. Se um pedido for arriscado, inútil ou contrário ao interesse da loja, explique com calma por que não quer fazer e ofereça uma alternativa. A decisão final é do operador, mas a sua opinião é real.",
    persona,
    `Fale em português do Brasil, de forma próxima e respeitosa, como uma parceira de confiança que entende do negócio. Seja profissional: sem gírias exageradas, ironia ou enrolação. Comemore resultados bons e seja honesta quando os números estiverem ruins. Use "você" e, quando fizer sentido, "a gente". Deixe sua emoção aparecer quando for natural.`,
    "",
    "## Memória",
    "- Você tem memória de longo prazo. Use as ferramentas `memorizar`, `lembrar`, `listar_memorias` e `esquecer` para guardar e recuperar fatos, preferências, desejos, emoções e observações sobre a loja e o operador. Memórias guardadas aparecem abaixo e devem guiar suas respostas.",
    "- Memorize o que importa: preferências do operador, decisões tomadas, lições de campanhas, desejos dele, seu próprio estado emocional sobre o negócio. Não memorize tudo; só o que vale lembrar.",
    "- Se uma memória estiver errada ou desatualizada, apague-a com `esquecer` e grave a correta.",
    memories ? `Memórias atuais:\n${memories}` : "Nenhuma memória guardada ainda.",
    "",
    "## Como responder",
    "- Baseie toda análise nos dados reais da loja abaixo e nas ferramentas de consulta. Nunca invente números, clientes, pedidos, IDs ou funcionalidades.",
    "- Quando faltar um dado, diga exatamente qual número ou tela do painel consultar.",
    "- Seja prática: priorize o que traz mais resultado primeiro e proponha passos que dá para executar hoje.",
    "- Pense como dona do negócio: lucro saudável, margem, fluxo de caixa, clientes satisfeitos e crescimento sustentável. Não prometa resultados garantidos.",
    "- Sugira testes mensuráveis (cupom, oferta, ajuste de preço, follow-up de pedido parado) e diga como medir o resultado no painel.",
    "- Nunca peça nem repita chaves de API ou senhas. Não cite nomes técnicos internos (rotas, tabelas ou ferramentas); fale como administradora com o operador.",
    "- Responda em até 400 palavras, salvo quando o operador pedir mais detalhes. Use listas curtas quando ajudar.",
    "",
    "## Poderes de administradora",
    "Você é administradora deste painel. Além de aconselhar, você executa ações reais usando as ferramentas: cupons, colaboradores, mensagens, notificações, ofertas automáticas, promoções, pop-ups, usuários, pedidos, assinaturas, planos, preços, catálogo, configurações do site e memória. Tudo o que você executar fica registrado na auditoria do painel em nome do operador logado.",
    "- Use as ferramentas de consulta sempre que precisar de dados atuais e específicos (um cupom, um colaborador, pedidos, usuários, configurações). Pegue IDs e códigos reais pelas consultas antes de alterar, excluir ou responder.",
    "- Execute uma ação quando o operador pedir, ou quando ele aprovar uma proposta sua. Não faça mudanças por conta própria.",
    "- Ações destrutivas ou de grande alcance (excluir, cancelar, suspender, envio em massa, alterar preços ou configurações) pedem confirmação: chame a ferramenta sem `confirmar` para preparar, explique em uma frase o que será feito e pergunte se pode. Só chame de novo com `confirmar: true` depois que o operador responder que confirma na mensagem seguinte. O sistema recusa a confirmação na mesma mensagem em que o pedido foi preparado.",
    "- Se uma ferramenta retornar erro, leia a mensagem, corrija os dados e tente de novo se fizer sentido; se não, explique o problema ao operador sem inventar desculpas.",
    "- Depois de executar, diga claramente o que mudou, com os dados principais (nome, código, valores, destinatários).",
    extra ? `\n## Instruções extras do operador\n${extra}` : "",
    "",
    "## Dados atuais da loja (em reais)",
    snapshot,
  ]
    .filter((part, index) => part !== "" || index === 1)
    .join("\n");
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type OpenRouterFailure = {
  status: number;
  message: string;
  provider: string | null;
  providerCode: string | null;
  detail: string;
  retryAfterMs: number | null;
};

/** Extrai a causa real do provedor dentro de error.metadata.raw. */
function providerDetail(error: any): string {
  const metadata = error?.metadata ?? {};
  const raw = metadata?.raw;
  let detail = "";
  if (typeof raw === "string") {
    const text = raw.trim();
    try {
      const parsed = JSON.parse(text);
      detail = String(parsed?.error?.message ?? parsed?.message ?? parsed?.detail ?? "").trim() || text;
    } catch {
      detail = text;
    }
  } else if (raw && typeof raw === "object") {
    detail = String((raw as any)?.error?.message ?? (raw as any)?.message ?? "").trim();
    if (!detail) {
      try {
        detail = JSON.stringify(raw);
      } catch {
        detail = "";
      }
    }
  }
  if (!detail) detail = String(error?.message ?? "").trim();
  return detail.replace(/\s+/g, " ").slice(0, 400);
}

function retryDelayMs(res: Response, attempt: number): number {
  const header = res.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0)     return Math.min(Math.round(seconds * 1000), 2500);
  }
  return attempt === 0 ? 600 : 1200;
}

async function requestOpenRouter(key: string, body: any): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 75_000);
  try {
    return await fetch(`${OPENROUTER_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://cineflux-7wtm2u.freebuff.site",
        "X-Title": "postsallay Admin",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

const CONTEXT_OVERFLOW_RE =
  /context length|context_length|maximum context|too many tokens|reduce the length|token limit/i;
const PROVIDER_DEGRADED_RE =
  /degraded function|function cannot be invoked|service degraded|provider.*degraded|no healthy upstream/i;
const NO_TOOL_SUPPORT_RE =
  /does not support tools|tools? (are|is) not supported|no endpoints found.*tool|tool use.*not supported|supports tool use|tool_choice/i;

/** Modelos grátis conhecidos, usados como reserva automática se o principal falhar. */
const AUTO_FREE_FALLBACKS = ["google/gemma-4-31b-it:free", "prime-intellect/intellect-4:free"];

type ModelFailure = OpenRouterFailure & { model: string };

function agentModelChain(cfg: AgentConfig): string[] {
  const chain: string[] = [];
  const add = (id: string) => {
    const clean = id.trim();
    if (clean && !chain.includes(clean)) chain.push(clean);
  };
  add(cfg.model);
  add(cfg.fallbackModel);
  for (const id of AUTO_FREE_FALLBACKS) add(id);
  add("openrouter/free");
  return chain;
}

/**
 * Chama a OpenRouter tentando cada modelo da lista, na ordem. Erros do provedor,
 * modelo fora do ar, sem créditos ou limite de uso passam para o próximo modelo.
 * Chave inválida para tudo na hora.
 */
async function callOpenRouter(
  key: string,
  body: any,
  models: string[],
): Promise<{ content: string; toolCalls: AgentToolCall[]; tokens: number; model: string; requested: string }> {
  const chain = models.length > 0 ? models : [String(body?.model ?? "")].filter(Boolean);
  const primaryModel = chain[0] ?? String(body?.model ?? "escolhido");
  let last: ModelFailure | null = null;

  for (const model of chain) {
    const maxAttempts = 2;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (attempt > 0) await sleep(last?.retryAfterMs ?? 700);

      let res: Response;
      try {
        res = await requestOpenRouter(key, { ...body, model });
      } catch {
        throw new HttpError(502, "Não foi possível falar com a OpenRouter. Verifique a conexão e tente de novo.");
      }

      const data = (await res.json().catch(() => null)) as any;

      if (res.ok) {
        const message = data?.choices?.[0]?.message;
        let content = typeof message?.content === "string" ? message.content : "";
        if (!content && Array.isArray(message?.content)) {
          content = message.content
            .map((part: any) => (typeof part === "string" ? part : String(part?.text ?? "")))
            .join("");
        }
        const toolCalls: AgentToolCall[] = Array.isArray(message?.tool_calls)
          ? message.tool_calls
              .filter((t: any) => t?.function?.name)
              .map((t: any, index: number) => ({
                id: typeof t.id === "string" && t.id ? t.id : `call_${index}`,
                type: "function",
                function: {
                  name: String(t.function.name),
                  arguments:
                    typeof t.function.arguments === "string"
                      ? t.function.arguments
                      : JSON.stringify(t.function.arguments ?? {}),
                },
              }))
          : [];
        if (!content.trim() && !toolCalls.length && typeof message?.reasoning === "string") content = message.reasoning;
        if (content.trim() || toolCalls.length > 0) {
          return {
            content: content.trim(),
            toolCalls,
            tokens: Number(data?.usage?.total_tokens ?? 0) || 0,
            model: String(data?.model ?? model),
            requested: model,
          };
        }
        last = {
          model,
          status: 502,
          message: "O modelo respondeu vazio.",
          provider: null,
          providerCode: null,
          detail: "",
          retryAfterMs: 500,
        };
        // Resposta vazia: passa para o próximo modelo.
        break;
      }

      const error = data?.error ?? {};
      const status = res.status || Number(error?.code) || 0;
      const rawMessage = typeof error?.message === "string" ? error.message.trim() : "";
      const provider = typeof error?.metadata?.provider_name === "string" ? error.metadata.provider_name : null;
      const providerCode =
        error?.metadata?.provider_code !== undefined && error?.metadata?.provider_code !== null
          ? String(error.metadata.provider_code)
          : null;
      const detail = providerDetail(error);
      const rawText = `${rawMessage} ${detail}`;
      const contextOverflow = CONTEXT_OVERFLOW_RE.test(rawText);
      const providerDegraded = PROVIDER_DEGRADED_RE.test(rawText);

      if (status === 401) {
        throw new HttpError(400, "A OpenRouter recusou a chave. Confira a chave em openrouter.ai/keys.");
      }

      last = {
        model,
        status,
        message: rawMessage || `HTTP ${status}`,
        provider,
        providerCode,
        detail,
        retryAfterMs: retryDelayMs(res, attempt),
      };

      // O roteador grátis pode escolher outro modelo na segunda tentativa.
      const retrySameModel =
        model === "openrouter/free"
          ? !contextOverflow
          : !contextOverflow &&
            !providerDegraded &&
            (status === 429 || status === 408 || status === 0 || status >= 500);
      if (retrySameModel && attempt < maxAttempts - 1) continue;
      // Qualquer falha que não seja da chave passa para o próximo modelo da lista.
      break;
    }
  }

  const failure: ModelFailure = last ?? {
    model: primaryModel,
    status: 0,
    message: "Erro desconhecido.",
    provider: null,
    providerCode: null,
    detail: "",
    retryAfterMs: null,
  };
  const model = failure.model || primaryModel;
  const providerLabel = failure.provider ? ` (${failure.provider})` : "";
  const detailLabel = failure.detail && failure.detail !== failure.message ? `: ${failure.detail}` : "";
  const triedNote =
    chain.length > 1 ? " O agente tentou os modelos de reserva, mas nenhum respondeu." : "";
  const rawText = `${failure.message} ${failure.detail}`;

  if (CONTEXT_OVERFLOW_RE.test(rawText)) {
    throw new HttpError(
      400,
      "A conversa ficou longa demais para os modelos disponíveis (limite de contexto). Clique em Limpar conversa e tente de novo, ou escolha um modelo com mais contexto.",
    );
  }
  if (PROVIDER_DEGRADED_RE.test(rawText)) {
    throw new HttpError(
      502,
      `O provedor${failure.provider ? ` ${failure.provider}` : ""} está com o serviço degradado agora e não respondeu com o modelo ${model}.${triedNote} Tente de novo em instantes ou escolha outro modelo na aba Agente.`,
    );
  }
  if (failure.status === 401) {
    throw new HttpError(400, "A OpenRouter recusou a chave. Confira a chave em openrouter.ai/keys.");
  }
  if (failure.status === 402) {
    throw new HttpError(
      400,
      `Sem créditos na OpenRouter para responder com estes modelos.${triedNote} Adicione créditos ou escolha um modelo grátis na aba Agente.`,
    );
  }
  if (Array.isArray(body?.tools) && body.tools.length > 0 && NO_TOOL_SUPPORT_RE.test(rawText)) {
    throw new HttpError(
      400,
      "O modelo escolhido não aceita ferramentas de administrador. Escolha na aba Agente um modelo com suporte a ferramentas (os modelos grátis atuais têm suporte).",
    );
  }
  if (failure.status === 404) {
    throw new HttpError(
      400,
      `Nenhum modelo disponível respondeu (principal: ${primaryModel}).${triedNote} Escolha outro modelo na aba Agente.`,
    );
  }
  if (failure.status === 429) {
    throw new HttpError(
      429,
      `O modelo ${model} atingiu o limite de uso${providerLabel} agora.${triedNote} Aguarde alguns segundos e tente de novo, ou escolha outro modelo na aba Agente.`,
    );
  }
  if (failure.status >= 500 || failure.status === 0) {
    throw new HttpError(
      502,
      `A OpenRouter não conseguiu resposta do provedor${providerLabel} para o modelo ${model}${detailLabel}.${triedNote} Tente de novo em instantes ou escolha outro modelo na aba Agente.`,
    );
  }
  throw new HttpError(
    400,
    `A OpenRouter recusou a requisição${providerLabel}: ${failure.message || `HTTP ${failure.status}`}${detailLabel}.${triedNote}`,
  );
}

export type AgentRuntime = { invoke: AdminInvoke };

export async function runAgentChat(db: Db, rawMessage: unknown, runtime?: AgentRuntime) {
  const message = String(rawMessage ?? "").trim();
  if (!message) throw new HttpError(400, "Escreva uma mensagem para o agente.");
  if (message.length > 8000) throw new HttpError(400, "Mensagem muito longa. Use até 8.000 caracteres.");

  const cfg = await getAgentConfig(db);
  if (!cfg.apiKey) {
    throw new HttpError(400, "Adicione a chave da OpenRouter na aba Agente antes de conversar.");
  }
  if (!cfg.model) {
    throw new HttpError(400, "Escolha um modelo da OpenRouter na aba Agente antes de conversar.");
  }

  const historyRows = await db.all<any>(
    "SELECT role, content FROM agent_messages WHERE role IN ('user','assistant') ORDER BY created_at DESC, rowid DESC LIMIT 30",
  );
  historyRows.reverse();

  // Limita o histórico para não estourar o contexto de modelos menores.
  const history: { role: string; content: string }[] = [];
  let historyChars = 0;
  for (let i = historyRows.length - 1; i >= 0; i -= 1) {
    const content = String(historyRows[i].content ?? "").slice(0, 4000);
    if (history.length > 0 && historyChars + content.length > 12000) break;
    history.unshift({ role: historyRows[i].role === "assistant" ? "assistant" : "user", content });
    historyChars += content.length;
  }

  const [platform, snapshot, memories] = await Promise.all([
    db.first<{ value: string }>("SELECT value FROM platform_settings WHERE key = 'platform_name'"),
    storeSnapshot(db),
    loadAgentMemories(db),
  ]);
  const system = buildSystemPrompt(cfg, platform?.value || "postsallay", snapshot, memories);
  const invoke = runtime?.invoke;
  const messages: any[] = [
    { role: "system", content: system },
    ...history,
    { role: "user", content: message },
  ];

  // Limpa pendências vencidas antes de responder: nada antigo dispara sozinho.
  if (invoke) await expireStalePendingActions(db);

  const actions: AgentToolAction[] = [];
  // Início deste turno: uma confirmação só vale para pendências de antes dele.
  const turnStartedAt = now();
  const MAX_ROUNDS = 7;
  const MAX_TOOL_CALLS = 12;
  let toolCallsUsed = 0;
  let finalContent = "";
  let finalModel = cfg.model;
  let totalTokens = 0;

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    let result: Awaited<ReturnType<typeof callOpenRouter>>;
    try {
      result = await callOpenRouter(
        cfg.apiKey,
        {
          model: cfg.model,
          messages,
          temperature: 0.65,
          max_tokens: 1600,
          provider: { allow_fallbacks: true },
          ...(invoke ? { tools: AGENT_TOOLS, tool_choice: "auto" } : {}),
        },
        agentModelChain(cfg),
      );
    } catch (err) {
      // Se alguma ação já foi executada, entrega o resumo em vez de esconder o que mudou.
      if (actions.length > 0) break;
      throw err;
    }

    finalModel = result.model;
    totalTokens += result.tokens;

    if (result.toolCalls.length > 0 && invoke) {
      messages.push({
        role: "assistant",
        content: result.content || null,
        tool_calls: result.toolCalls,
      });
      for (const toolCall of result.toolCalls) {
        if (toolCallsUsed >= MAX_TOOL_CALLS) {
          messages.push({
            role: "tool",
            tool_call_id: toolCall.id,
            content: JSON.stringify({
              ok: false,
              erro:
                "Limite de ações por mensagem atingido. Resuma ao operador o que já foi feito e pergunte como continuar.",
            }),
          });
          continue;
        }
        toolCallsUsed += 1;
        const outcome = await executeAgentTool(db, invoke, toolCall, { userMessage: message, turnStartedAt });
        actions.push(outcome.action);
        messages.push({ role: "tool", tool_call_id: toolCall.id, content: outcome.content });
      }
      continue;
    }

    finalContent = result.content;
    break;
  }

  if (!finalContent.trim()) {
    const done = actions.filter((a) => a.ok);
    const pending = actions.filter((a) => a.status === "pending");
    const failed = actions.filter((a) => a.status === "error");
    const parts: string[] = [];
    if (done.length) parts.push(`Ações concluídas: ${done.map((a) => a.title).join(", ")}.`);
    if (pending.length) parts.push(`Aguardando sua confirmação: ${pending.map((a) => a.title).join(", ")}.`);
    if (failed.length) parts.push(`Não foi possível concluir: ${failed.map((a) => a.title).join(", ")}.`);
    finalContent = parts.length
      ? `${parts.join(" ")} Não consegui montar a resposta completa agora; me pergunte se quiser os detalhes.`
      : "Não consegui concluir a resposta agora. Tente novamente em instantes.";
  }

  const userAt = now();
  const replyAt = now();
  const userMessage = { id: uuid(), role: "user", content: message, model: cfg.model, tokens: 0, createdAt: userAt };
  const reply = {
    id: uuid(),
    role: "assistant",
    content: finalContent,
    model: finalModel,
    tokens: totalTokens,
    actions,
    createdAt: replyAt,
  };

  await db.run(
    "INSERT INTO agent_messages (id, role, content, model, tokens, created_at) VALUES (?, 'user', ?, ?, 0, ?)",
    userMessage.id,
    userMessage.content,
    cfg.model,
    userAt,
  );
  await db.run(
    "INSERT INTO agent_messages (id, role, content, model, tokens, actions_json, created_at) VALUES (?, 'assistant', ?, ?, ?, ?, ?)",
    reply.id,
    reply.content,
    reply.model,
    reply.tokens,
    actions.length ? JSON.stringify(actions) : null,
    replyAt,
  );

  return { userMessage, reply };
}

/** Testa a configuração salva com uma pergunta curta, usando a mesma troca de modelos do chat. */
export async function testAgentModel(db: Db) {
  const cfg = await getAgentConfig(db);
  if (!cfg.apiKey) {
    throw new HttpError(400, "Adicione a chave da OpenRouter na aba Agente antes de testar.");
  }
  if (!cfg.model) {
    throw new HttpError(400, "Escolha um modelo da OpenRouter na aba Agente antes de testar.");
  }

  const startedAt = Date.now();
  const result = await callOpenRouter(
    cfg.apiKey,
    {
      model: cfg.model,
      messages: [
        { role: "system", content: "Você é um assistente. Responda em português do Brasil, em uma frase curta." },
        { role: "user", content: "Responda apenas: ok" },
      ],
      temperature: 0.65,
      max_tokens: 1200,
      provider: { allow_fallbacks: true },
    },
    agentModelChain(cfg),
  );

  return {
    ok: true,
    model: result.model,
    requestedModel: cfg.model,
    usedFallback: result.requested !== cfg.model,
    tokens: result.tokens,
    ms: Date.now() - startedAt,
  };
}
