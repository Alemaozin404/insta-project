/**
 * Análise de causa raiz.
 *
 * Regras só afirmam o que a evidência sustenta. O erro em si é tratado como
 * confirmado; a causa é classificada como `confirmed`, `probable`, `hypothesis`
 * ou `unknown`. Nunca promovemos uma suspeita a causa confirmada por padrão.
 */

import { firstFrame } from "./fingerprint";
import type { Confidence, IncidentCategory, Severity } from "./types";

export type AnalyzeInput = {
  category: IncidentCategory;
  message: string;
  stack?: string | null;
  status?: number;
  url?: string;
  method?: string;
  component?: string | null;
  page?: string;
};

export type Analysis = {
  severity: Severity;
  expected: string;
  observed: string;
  rootCause: { statement: string; confidence: Confidence; alternatives: string[]; unknowns: string[] };
  dependencies: string[];
  impact: string;
};

type Rule = {
  id: string;
  when: (input: AnalyzeInput) => boolean;
  analysis: (input: AnalyzeInput) => Omit<Analysis, "dependencies"> & { dependencies?: string[] };
};

const SEVERITY_BY_CATEGORY: Record<IncidentCategory, Severity> = {
  javascript: "high",
  promise: "high",
  resource: "medium",
  component: "high",
  http: "medium",
  "api-shape": "medium",
  navigation: "medium",
  interaction: "medium",
  performance: "low",
  responsive: "low",
  state: "high",
  render: "medium",
};

const message = (input: AnalyzeInput) => input.message || "";

const RULES: Rule[] = [
  {
    id: "http-5xx",
    when: (input) => input.category === "http" && (input.status ?? 0) >= 500,
    analysis: (input) => ({
      severity: (input.status ?? 0) >= 502 ? "critical" : "high",
      expected: "O endpoint responde com sucesso e devolve o recurso esperado.",
      observed: `${input.method ?? "GET"} ${input.url ?? "?"} retornou status ${input.status}.`,
      rootCause: {
        statement: `O servidor respondeu ${input.status}; a falha ocorre no processamento do endpoint, não no cliente.`,
        confidence: "confirmed",
        alternatives: [
          "Exceção não tratada no handler do endpoint.",
          "Dependência interna (banco, fila ou serviço externo) indisponível.",
          "Timeout ou limite de recursos no processo do servidor.",
        ],
        unknowns: [
          "Stack trace do servidor para este request.",
          "Se o erro é intermitente ou constante.",
        ],
      },
      impact: "A funcionalidade que depende deste endpoint fica indisponível ou entrega dados incompletos.",
      dependencies: ["servidor/API", `endpoint ${input.url ?? "desconhecido"}`],
    }),
  },
  {
    id: "http-401",
    when: (input) => input.category === "http" && input.status === 401,
    analysis: (input) => ({
      severity: "medium",
      expected: "A requisição é autenticada e o endpoint devolve os dados do usuário.",
      observed: `${input.method ?? "GET"} ${input.url ?? "?"} retornou 401.`,
      rootCause: {
        statement: "A requisição chegou sem credencial válida (sessão ausente, expirada ou não enviada).",
        confidence: "probable",
        alternatives: [
          "Cookie/token expirado ou removido no cliente.",
          "Cookie com SameSite/domínio incorreto para a origem atual.",
          "Rota protegida acessada antes de concluir o login.",
        ],
        unknowns: ["Se o usuário tinha sessão ativa no momento.", "Cabeçalhos enviados na requisição."],
      },
      impact: "O usuário pode ser tratado como visitante e perder acesso a dados privados.",
      dependencies: ["autenticação", "sessão/cookie", "API"],
    }),
  },
  {
    id: "http-403",
    when: (input) => input.category === "http" && input.status === 403,
    analysis: (input) => ({
      severity: "high",
      expected: "A origem e o usuário têm permissão para a operação.",
      observed: `${input.method ?? "GET"} ${input.url ?? "?"} retornou 403.`,
      rootCause: {
        statement: "O servidor recusou a operação por permissão, papel insuficiente ou origem não autorizada.",
        confidence: "probable",
        alternatives: ["CORS sem a origem atual na allowlist.", "Usuário sem o papel exigido.", "Regra de negócio bloqueando o recurso."],
        unknowns: ["Resposta de erro do servidor com o motivo exato.", "Allowlist de origens configurada no deploy."],
      },
      impact: "Uma operação legítima é bloqueada, ou uma origem válida deixa de acessar a API.",
      dependencies: ["autorização", "CORS", "API"],
    }),
  },
  {
    id: "http-404",
    when: (input) => input.category === "http" && input.status === 404,
    analysis: (input) => ({
      severity: "medium",
      expected: "O endpoint existe e responde com o recurso solicitado.",
      observed: `${input.method ?? "GET"} ${input.url ?? "?"} retornou 404.`,
      rootCause: {
        statement: "O caminho solicitado não existe na versão do servidor em execução (rota ausente, renomeada ou base URL divergente).",
        confidence: "probable",
        alternatives: ["Backend em versão anterior sem a rota nova.", "Prefixo/base URL incorreto no cliente.", "Proxy/rewrite ausente no host."],
        unknowns: ["Lista de rotas publicadas no ambiente atual.", "Se o deploy do servidor concluiu."],
      },
      impact: "A tela não obtém os dados e pode exibir estado vazio ou mensagem genérica de erro.",
      dependencies: ["roteamento", "API", "deploy"],
    }),
  },
  {
    id: "cors",
    when: (input) => /blocked by CORS policy|Access-Control-Allow-Origin|CORS/i.test(message(input)),
    analysis: (input) => ({
      severity: "high",
      expected: "O navegador recebe a resposta com os cabeçalhos CORS corretos para a origem atual.",
      observed: `O navegador bloqueou a resposta: ${message(input).slice(0, 240)}`,
      rootCause: {
        statement: "A resposta do servidor não autoriza a origem atual (Access-Control-Allow-Origin ausente ou diferente).",
        confidence: "confirmed",
        alternatives: ["Preflight OPTIONS não implementado.", "Origem do deploy novo ainda não incluída na allowlist."],
        unknowns: ["Cabeçalhos exatos devolvidos pelo servidor.", "Se o erro ocorre só em produção ou também localmente."],
      },
      impact: "Todas as chamadas cross-origin para esse host falham no navegador, mesmo com o servidor no ar.",
      dependencies: ["CORS", "servidor/API", "origem do site"],
    }),
  },
  {
    id: "network",
    when: (input) => /Failed to fetch|NetworkError|Load failed|ERR_NETWORK|ERR_CONNECTION|ERR_NAME_NOT_RESOLVED/i.test(message(input)),
    analysis: () => ({
      severity: "high",
      expected: "A requisição alcança o servidor e recebe uma resposta HTTP.",
      observed: "A requisição não produziu resposta: o navegador reportou falha de rede.",
      rootCause: {
        statement: "A requisição não chegou a um servidor que respondesse (host inacessível, offline ou bloqueio de rede).",
        confidence: "probable",
        alternatives: [
          "Servidor suspenso, dormindo ou com cold start acima do tempo limite.",
          "Bloqueio por CORS/mixed content sem mensagem detalhada.",
          "DNS, proxy ou conexão do usuário indisponível.",
        ],
        unknowns: ["Se o host responde fora do navegador.", "Status HTTP real, se houve algum."],
      },
      impact: "Dados não carregam e ações que dependem da API falham sem resposta.",
      dependencies: ["rede", "servidor/API", "DNS"],
    }),
  },
  {
    id: "chunk",
    when: (input) => /ChunkLoadError|dynamically imported module|Importing a module script failed/i.test(message(input)),
    analysis: () => ({
      severity: "medium",
      expected: "O bundle referenciado pelo HTML atual é carregado e executado.",
      observed: "Um chunk/script dinâmico não pôde ser carregado.",
      rootCause: {
        statement: "O cliente está usando um HTML/versão antiga que aponta para um arquivo removido no deploy mais recente.",
        confidence: "probable",
        alternatives: ["Cache/CDN servindo HTML e assets de versões diferentes.", "Falha momentânea de rede ao baixar o chunk.", "Service worker com cache antigo."],
        unknowns: ["Se o hash do chunk solicitado ainda existe no host.", "Cabeçalhos de cache do HTML."],
      },
      impact: "Parte da aplicação não monta; a navegação pode falhar até um recarregamento completo.",
      dependencies: ["build/assets", "cache/CDN", "deploy"],
    }),
  },
  {
    id: "null-access",
    when: (input) => /Cannot read propert|Cannot set propert|undefined is not an object|null is not an object/i.test(message(input)),
    analysis: (input) => {
      const frame = firstFrame(input.stack ?? null);
      return {
        severity: "high",
        expected: "O componente acessa um valor definido, compatível com o contrato esperado.",
        observed: message(input).slice(0, 240),
        rootCause: {
          statement: frame?.file
            ? `Acesso a propriedade de um valor nulo/indefinido em ${frame.file}${frame.line ? `:${frame.line}` : ""}.`
            : "Acesso a propriedade de um valor nulo/indefinido; o frame exato não está disponível no stack.",
          confidence: frame?.file ? "probable" : "hypothesis",
          alternatives: [
            "Dados da API chegaram em formato diferente do esperado.",
            "Estado inicial ainda não hidratado no primeiro render.",
            "Item removido da lista enquanto a tela ainda o referenciava.",
          ],
          unknowns: ["Qual variável estava nula.", "Payload real recebido pela API."],
        },
        impact: "A árvore React pode ser desmontada, deixando a seção em branco.",
        dependencies: [frame?.file ?? "componente não identificado", "contrato de dados"],
      };
    },
  },
  {
    id: "not-a-function",
    when: (input) => /is not a function/i.test(message(input)),
    analysis: () => ({
      severity: "high",
      expected: "A função importada/exposta existe na versão em execução.",
      observed: "Uma chamada tentou executar um valor que não é função.",
      rootCause: {
        statement: "Divergência de contrato: o valor chamado não é função na versão atual do módulo (import, API ou versão desencontrada).",
        confidence: "hypothesis",
        alternatives: ["Export renomeado/removido.", "Backend devolveu outro formato.", "Polyfill ausente em navegador antigo."],
        unknowns: ["Qual símbolo foi chamado.", "Versões de cliente e servidor em execução."],
      },
      impact: "A ação falha imediatamente e pode interromper o fluxo do usuário.",
      dependencies: ["módulo importado", "contrato de API"],
    }),
  },
  {
    id: "hydration",
    when: (input) => /Hydration|hydrated|did not match/i.test(message(input)),
    analysis: () => ({
      severity: "medium",
      expected: "O HTML inicial e o primeiro render do cliente são equivalentes.",
      observed: "O React detectou divergência entre servidor e cliente.",
      rootCause: {
        statement: "O conteúdo renderizado no servidor difere do primeiro render no cliente (dados, data/hora ou ambiente).",
        confidence: "probable",
        alternatives: ["Uso de Date/random no render.", "Dados do servidor diferentes no cliente.", "HTML estático servido com estado antigo."],
        unknowns: ["Nó exato que divergiu.", "Se há SSR ativo neste ambiente."],
      },
      impact: "A interface pode piscar ou descartar o HTML inicial, afetando desempenho e estabilidade.",
      dependencies: ["renderização", "SSR/hidratação"],
    }),
  },
  {
    id: "render-loop",
    when: (input) => /Maximum update depth|Too many re-renders/i.test(message(input)),
    analysis: () => ({
      severity: "high",
      expected: "Atualizações de estado convergem e o render termina.",
      observed: "O React interrompeu um ciclo de atualizações repetidas.",
      rootCause: {
        statement: "Um efeito/estado atualiza a si mesmo sem condição de parada.",
        confidence: "probable",
        alternatives: ["Dependência instável em useEffect.", "setState durante o render.", "Contexto recriado a cada render."],
        unknowns: ["Componente que iniciou o ciclo.", "Dependência que muda a cada render."],
      },
      impact: "A aba pode travar ou consumir CPU até o React abortar a atualização.",
      dependencies: ["estado", "efeitos React"],
    }),
  },
  {
    id: "json-parse",
    when: (input) => /Unexpected token|JSON\.parse|is not valid JSON/i.test(message(input)),
    analysis: () => ({
      severity: "medium",
      expected: "A resposta é JSON válido no contrato documentado.",
      observed: "O cliente tentou interpretar como JSON um conteúdo que não é JSON.",
      rootCause: {
        statement: "A resposta não é JSON válido (HTML de erro, página de proxy ou corpo vazio).",
        confidence: "probable",
        alternatives: ["Proxy/host devolveu HTML 404/502.", "Endpoint retornou vazio com content-type incorreto."],
        unknowns: ["Corpo bruto e content-type da resposta.", "Status HTTP recebido."],
      },
      impact: "A tela não consegue ler os dados e mostra erro de carregamento.",
      dependencies: ["API", "proxy/host"],
    }),
  },
  {
    id: "storage-quota",
    when: (input) => /QuotaExceeded|storage quota|NS_ERROR_DOM_QUOTA/i.test(message(input)),
    analysis: () => ({
      severity: "low",
      expected: "A gravação local cabe na cota disponível.",
      observed: "O navegador recusou a gravação por limite de armazenamento.",
      rootCause: {
        statement: "A cota de localStorage/sessionStorage/IndexedDB do navegador foi excedida.",
        confidence: "probable",
        alternatives: ["Dados antigos acumulados.", "Modo privado com cota reduzida.", "Objeto grande salvo por engano."],
        unknowns: ["Chave e volume que causaram o excesso."],
      },
      impact: "Preferências/carrinho podem não persistir entre recarregamentos.",
      dependencies: ["armazenamento local"],
    }),
  },
  {
    id: "abort",
    when: (input) => /AbortError|operation was aborted/i.test(message(input)),
    analysis: () => ({
      severity: "low",
      expected: "A requisição conclui ou é cancelada de forma intencional e tratada.",
      observed: "Uma requisição foi abortada.",
      rootCause: {
        statement: "A requisição foi cancelada (navegação, desmontagem ou timeout configurado).",
        confidence: "probable",
        alternatives: ["AbortController disparado na desmontagem.", "Timeout do cliente."],
        unknowns: ["Se o cancelamento era esperado no fluxo."],
      },
      impact: "Geralmente nenhum; só é problema se a tela esperava a resposta.",
      dependencies: ["requisições do cliente"],
    }),
  },
  {
    id: "resize-observer",
    when: (input) => /ResizeObserver loop/i.test(message(input)),
    analysis: () => ({
      severity: "info",
      expected: "Observadores de layout não disparam em loop.",
      observed: "O navegador reportou loop do ResizeObserver.",
      rootCause: {
        statement: "Um observador altera o layout que ele mesmo observa; o navegador interrompe o ciclo.",
        confidence: "probable",
        alternatives: ["Medição que altera dimensões observadas.", "Biblioteca de layout sem debounce."],
        unknowns: ["Elemento observado e alteração aplicada."],
      },
      impact: "Normalmente cosmético (aviso), mas pode indicar layout instável.",
      dependencies: ["layout/observadores"],
    }),
  },
  {
    id: "permission",
    when: (input) => /NotAllowedError|SecurityError|Permission denied|permissions policy/i.test(message(input)),
    analysis: () => ({
      severity: "medium",
      expected: "A permissão necessária está concedida e a API é permitida no contexto.",
      observed: "O navegador negou a operação por permissão/política.",
      rootCause: {
        statement: "A operação exigiu uma permissão que o contexto não possui (clipboard, câmera, iframe ou origem).",
        confidence: "probable",
        alternatives: ["Permissão negada pelo usuário.", "API bloqueada em iframe/origem insegura.", "Permissões Policy do host."],
        unknowns: ["Permissão específica solicitada.", "Contexto (iframe, HTTPS, origem)."],
      },
      impact: "Uma ação específica fica indisponível, mantendo o restante da tela funcional.",
      dependencies: ["APIs do navegador", "permissões"],
    }),
  },
  {
    id: "resource",
    when: (input) => input.category === "resource",
    analysis: (input) => ({
      severity: "medium",
      expected: "O recurso referenciado é servido com sucesso.",
      observed: `Falha ao carregar recurso: ${input.url ?? message(input)}`,
      rootCause: {
        statement: "O arquivo de mídia/script referenciado não foi servido (caminho, deploy ou rede).",
        confidence: "probable",
        alternatives: ["Caminho/hash inexistente após deploy.", "Bloqueio por CSP.", "Falha de rede/CDN."],
        unknowns: ["Status HTTP do recurso.", "Se o arquivo existe no host."],
      },
      impact: "Imagem/script ausente; a interface pode ficar incompleta sem necessariamente quebrar.",
      dependencies: ["assets", "CDN/host"],
    }),
  },
  {
    id: "performance",
    when: (input) => input.category === "performance",
    analysis: (input) => ({
      severity: "low",
      expected: "Tarefas longas ficam abaixo do limite configurado.",
      observed: message(input).slice(0, 240),
      rootCause: {
        statement: "A thread principal ficou ocupada além do orçamento, atrasando resposta a interações.",
        confidence: "hypothesis",
        alternatives: ["Render grande sem memoização.", "Processamento síncrono de dados.", "Extensão/ambiente do usuário."],
        unknowns: ["Função que ocupou a thread.", "Se o problema se repete em aparelho mais lento."],
      },
      impact: "Interações parecem travadas e a pontuação de desempenho cai.",
      dependencies: ["render", "processamento no cliente"],
    }),
  },
  {
    id: "responsive",
    when: (input) => input.category === "responsive",
    analysis: (input) => ({
      severity: "low",
      expected: "O conteúdo cabe na largura do viewport sem rolagem horizontal.",
      observed: message(input).slice(0, 240),
      rootCause: {
        statement: "Algum elemento excede a largura disponível no viewport atual.",
        confidence: "hypothesis",
        alternatives: ["Largura fixa/min-width maior que o container.", "Grid/flex sem quebra.", "Elemento absoluto fora do fluxo."],
        unknowns: ["Elemento exato que causa o overflow.", "Se ocorre só em um breakpoint."],
      },
      impact: "Rolagem horizontal e conteúdo cortado em telas menores.",
      dependencies: ["layout/CSS", "componentes da página"],
    }),
  },
  {
    id: "component",
    when: (input) => input.category === "component",
    analysis: (input) => ({
      severity: "high",
      expected: "O componente renderiza com o estado e as props recebidas.",
      observed: message(input).slice(0, 240),
      rootCause: {
        statement: "Uma exceção durante o render/efeito do componente interrompeu sua subárvore.",
        confidence: "hypothesis",
        alternatives: ["Prop/estado inesperado.", "Dependência externa falhou durante o render.", "Erro em efeito assíncrono não tratado."],
        unknowns: ["Stack do componente.", "Props/estado no momento da falha."],
      },
      impact: "A seção afetada pode desaparecer até um recarregamento.",
      dependencies: [input.component ?? "componente não identificado"],
    }),
  },
];

const FALLBACK: Omit<Analysis, "dependencies"> = {
  severity: "medium",
  expected: "A operação conclui sem erro e a interface reflete o estado real.",
  observed: "Comportamento inesperado registrado pelo monitor.",
  rootCause: {
    statement: "A causa raiz não pode ser determinada apenas com as evidências coletadas até agora.",
    confidence: "unknown",
    alternatives: ["Exceção não tratada em código do cliente.", "Resposta inesperada de dependência externa.", "Condição de corrida/estado inconsistente."],
    unknowns: ["Stack trace completo.", "Passos reproduzíveis.", "Dados/estado no momento da falha."],
  },
  impact: "A funcionalidade envolvida pode falhar de forma intermitente até a causa ser isolada.",
};

export function analyzeIncident(input: AnalyzeInput): Analysis {
  const rule = RULES.find((candidate) => {
    try {
      return candidate.when(input);
    } catch {
      return false;
    }
  });

  if (!rule) {
    return { ...FALLBACK, severity: SEVERITY_BY_CATEGORY[input.category] ?? "medium", dependencies: [] };
  }

  const result = rule.analysis(input);
  const dependencies = Array.from(
    new Set([
      ...(result.dependencies ?? []),
      ...(input.component ? [`componente ${input.component}`] : []),
    ]),
  );

  return { ...result, dependencies };
}
