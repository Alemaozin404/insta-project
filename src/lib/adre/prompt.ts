/**
 * Gerador de prompts técnicos.
 *
 * O prompt é o produto principal do ADRE: deve permitir que um desenvolvedor ou
 * agente corrija o incidente sem redesenhar a aplicação e sem mascarar o erro.
 */

import type { ADREConfig } from "./config";
import type { Incident, IncidentCategory } from "./types";

const CONFIDENCE_LABEL = {
  confirmed: "CONFIRMADA (evidência direta)",
  probable: "PROVÁVEL (evidência forte, ainda requer confirmação)",
  hypothesis: "HIPÓTESE (investigar antes de alterar código)",
  unknown: "DESCONHECIDA (evidências insuficientes)",
} as const;

const STRATEGY: Record<IncidentCategory, string[]> = {
  javascript: [
    "Abra o arquivo/linha indicado no stack e localize a função que lançou a exceção; não altere chamadores não envolvidos.",
    "Reproduza o caminho exato (mesma rota, mesmo estado inicial) antes de editar qualquer linha.",
    "Adicione a guarda ou o tratamento no ponto onde o valor inválido entra no fluxo, não no componente que apenas exibe o erro.",
    "Preserve o comportamento atual para o caso válido; a correção deve afetar somente o caminho que falha.",
    "Se o erro vier de dados externos, valide o contrato na fronteira (resposta da API) e mantenha um fallback explícito, sem esconder a falha.",
  ],
  promise: [
    "Identifique a promise rejeitada pelo stack e o ponto em que ela é criada.",
    "Garanta tratamento no `catch`/`await` do fluxo real, registrando o erro original.",
    "Não converta a rejeição em sucesso silencioso: propague o estado de erro para a interface.",
    "Verifique se a rejeição acontece em desmontagem/navegação; se for cancelamento esperado, trate `AbortError` de forma específica.",
  ],
  resource: [
    "Confirme no Network o status e o caminho exato do recurso que falhou (imagem, script, fonte ou chunk).",
    "Verifique se o arquivo existe no build/deploy atual e se o caminho não depende de hash antigo.",
    "Corrija o caminho/configuração na origem; não adicione `onerror` que esconda o problema.",
    "Se o recurso for opcional, mantenha um fallback visual acessível e registre a falha.",
  ],
  component: [
    "Localize o componente no stack e o limite de erro mais próximo.",
    "Reproduza com as mesmas props/estado; registre o estado no momento da exceção.",
    "Corrija a causa no componente ou na fonte dos dados; não envolva a aplicação inteira em try/catch.",
    "Se um limite de erro for adicionado, ele deve isolar apenas a subárvore afetada e oferecer recuperação sem recarregar tudo.",
  ],
  http: [
    "Reproduza a requisição exata (método, URL, headers e corpo) e confirme o status fora da interface.",
    "Compare a rota com a versão do servidor em execução; verifique se o deploy do backend concluiu.",
    "Corrija o lado responsável (cliente ou servidor) sem alterar contratos usados por outras telas.",
    "Se o erro for de autenticação/permissão, preserve o fluxo de login e redirecionamento existente; não desative a proteção.",
    "Não adicione retry infinito nem mascare o erro com dados fictícios; falhas devem chegar ao estado de erro da tela.",
  ],
  "api-shape": [
    "Capture o corpo real da resposta (sem dados sensíveis) e compare com o contrato esperado pelo cliente.",
    "Ajuste a validação na fronteira ou o consumidor, mantendo compatibilidade com respostas antigas quando necessário.",
    "Não invente campos ausentes; torne o estado incompleto explícito.",
    "Adicione um teste que falhe com o payload atual e passe com o corrigido.",
  ],
  navigation: [
    "Reproduza a sequência de navegação (origem → destino) e verifique erros no console e no histórico.",
    "Confirme se a rota existe, se o componente é carregado e se o estado é restaurado corretamente.",
    "Corrija o ponto de navegação/rota sem alterar o layout global.",
    "Garanta que voltar/avançar e recarregar direto na URL continuem funcionando.",
  ],
  interaction: [
    "Reproduza a interação com mouse, teclado e toque; registre qual evento chega ao handler.",
    "Verifique `disabled`, sobreposição de camadas, foco e se o handler está realmente conectado.",
    "Corrija o menor ponto possível (handler, condição ou camada), sem sequestrar eventos globais.",
    "Mantenha a acessibilidade: foco visível, ativação por Enter/Espaço e `aria-*` coerentes.",
  ],
  performance: [
    "Meça antes de alterar: identifique a tarefa longa e o componente/handler responsável.",
    "Reduza trabalho no caminho crítico (cálculo redundante, lista grande, render repetido) sem remover funcionalidade.",
    "Evite otimizações especulativas; cada mudança deve ter medição antes/depois.",
    "Verifique que a interface continua correta após a otimização.",
  ],
  responsive: [
    "Identifique o elemento que excede a largura no viewport reportado (inspecione largura mínima, grid e posicionamento).",
    "Corrija o CSS/container específico sem esconder overflow com `overflow: hidden` global.",
    "Teste pelo menos nos breakpoints vizinhos e em 320 px, 390 px e desktop.",
    "Confirme que nenhum conteúdo essencial foi cortado.",
  ],
  state: [
    "Compare o estado exibido com a fonte de verdade (resposta/registro persistido) e documente a divergência.",
    "Localize onde o estado é derivado/atualizado e corrija a sincronização na origem.",
    "Não force a tela a mostrar o valor “certo” apenas no render; o estado precisa ser consistente.",
    "Adicione verificação reproduzível para o caso que divergiu.",
  ],
  render: [
    "Identifique o componente/nó que não reflete o estado atual e por que o render não foi disparado.",
    "Verifique dependências de efeitos, memoização e chaves de lista antes de alterar a árvore.",
    "Corrija a causa da atualização ausente; não force re-render global periódico.",
    "Confirme visualmente e por teste que o conteúdo muda quando os dados mudam.",
  ],
};

const OBJECTIVE: Record<IncidentCategory, string> = {
  javascript: "Eliminar a exceção no caminho reproduzido, mantendo o comportamento correto para entradas válidas.",
  promise: "Tratar a rejeição no fluxo responsável e refletir o erro real na interface.",
  resource: "Restaurar o carregamento do recurso a partir da causa (caminho, build ou rede).",
  component: "Restaurar a renderização do componente afetado com isolamento de falha adequado.",
  http: "Restabelecer a requisição com o status e o contrato esperados, sem contornar autenticação/autorização.",
  "api-shape": "Alinhar o consumo ao contrato real da API, com validação explícita.",
  navigation: "Garantir navegação consistente, incluindo recarregamento direto e histórico.",
  interaction: "Fazer a interação responder de forma consistente em mouse, teclado e toque.",
  performance: "Reduzir o custo da tarefa identificada sem alterar funcionalidades.",
  responsive: "Eliminar overflow/recorte no viewport reportado preservando todo o conteúdo.",
  state: "Alinhar o estado exibido à fonte de verdade e impedir nova divergência.",
  render: "Garantir que a UI reflita o estado atual após cada atualização de dados.",
};

function describeEnvironment(): string {
  if (typeof window === "undefined") return "Ambiente de execução indisponível (fora do navegador).";
  const viewport = `${window.innerWidth}×${window.innerHeight}`;
  return [
    `- Origem: ${window.location.origin}`,
    `- Viewport: ${viewport}`,
    `- User agent: ${navigator.userAgent}`,
    `- Idioma: ${navigator.language}`,
    `- Online: ${navigator.onLine ? "sim" : "não"}`,
  ].join("\n");
}

function bullets(items: string[], fallback = "- (nenhum)"): string {
  return items.length ? items.map((item) => `- ${item}`).join("\n") : fallback;
}

export function buildPrompt(incident: Incident, config: ADREConfig): string {
  const timestamp = new Date(incident.createdAt).toISOString();
  const lastSeen = new Date(incident.lastSeenAt).toISOString();
  const location = `${incident.page}${incident.section && incident.section !== incident.page ? ` · seção ${incident.section}` : ""}${
    incident.tab && incident.tab !== incident.section ? ` · aba ${incident.tab}` : ""
  }`;
  const component = incident.component ?? "não identificado no stack";
  const file = incident.file ? `${incident.file}${incident.line ? `:${incident.line}` : ""}` : "não disponível";
  const evidence = incident.evidence
    .map((item) => `- [${item.kind}] ${item.detail.replace(/\n/g, "\n    ")}`)
    .join("\n");
  const confidence = CONFIDENCE_LABEL[incident.rootCause.confidence];
  const strategy = STRATEGY[incident.category] ?? STRATEGY.javascript;
  const observed =
    incident.category === "http"
      ? `${incident.observed} (${incident.count} ocorrência${incident.count > 1 ? "s" : ""})`
      : incident.observed;

  return `# CORREÇÃO TÉCNICA — ${incident.title}

## CONTEXT
Aplicação: ${config.appName}
Ambiente: ${config.environment}
Página/seção: ${location}
(Diagnóstico gerado pelo ADRE a partir do estado real do cliente; arquivo e linha vêm do stack trace e devem ser confirmados no código.)

${describeEnvironment()}

## INCIDENT
- Incident ID: ${incident.id}
- Primeira ocorrência: ${timestamp}
- Última ocorrência: ${lastSeen}
- Ocorrências agrupadas: ${incident.count}
- Categoria: ${incident.category}
- Severidade: ${incident.severity}
- Status: ${incident.status}
- Página: ${incident.page}
- Seção: ${incident.section}
- Aba: ${incident.tab}
- Componente: ${component}
- Arquivo/linha: ${file}
- Mensagem original: ${incident.message}

## TECHNICAL EVIDENCE
${evidence || "- (nenhuma evidência adicional coletada)"}

${incident.stack ? `### Stack trace\n\`\`\`\n${incident.stack}\n\`\`\`\n` : "### Stack trace\nNão disponível para este incidente.\n"}
### Comportamento esperado
${incident.expected}

### Comportamento observado
${observed}

## ROOT CAUSE
Diagnóstico: ${incident.rootCause.statement}
Confiança: ${confidence}

Causas alternativas que ainda precisam ser descartadas:
${bullets(incident.rootCause.alternatives)}

Informações desconhecidas (não inventar):
${bullets(incident.rootCause.unknowns)}

Regra: não trate uma hipótese como causa confirmada. Se a evidência disponível não permitir confirmar a causa, primeiro colete a evidência faltante listada acima.

## AFFECTED COMPONENTS
- Componente: ${component}
- Arquivo: ${file}
${bullets(incident.dependencies, "- Dependências não identificadas com as evidências atuais.")}

Confirme os nomes reais no repositório antes de editar. Não presuma estrutura de pastas, nomes de funções ou rotas.

## REPAIR OBJECTIVE
${OBJECTIVE[incident.category]}

Impacto potencial se não corrigido: ${incident.impact}

## IMPLEMENTATION STRATEGY
${strategy.map((step, index) => `${index + 1}. ${step}`).join("\n")}
${strategy.length + 1}. Aplique a menor mudança que resolva a causa confirmada; mostre o diff antes de executar e preserve os arquivos originais para reversão.

## RESTRICTIONS
- Não remover código existente.
- Não eliminar funcionalidades.
- Não substituir arquiteturas sem autorização.
- Não duplicar sistemas nem criar implementações paralelas.
- Não criar patches acumulativos (um patch por causa; nada de “por via das dúvidas”).
- Não alterar partes não relacionadas ao incidente.
- Não mascarar erros (sem catch vazio, sem fallback fictício, sem desativar logs).
- Não introduzir dependências desnecessárias.
- Não alterar preços, autenticação, banco, contratos de API ou regras de negócio sem autorização explícita.
- Preserve acessibilidade, responsividade e comportamento existente.

## VALIDATION
1. Reproduza o incidente original antes da correção e registre o resultado.
2. Aplique a correção e repita exatamente o mesmo caminho: o erro deve desaparecer, não apenas ficar intermitente.
3. Verifique o console e a aba Network: nenhum erro novo, nenhum recurso 404/5xx inesperado.
4. Execute os comandos de verificação do projeto (typecheck, build e testes) definidos no \`package.json\`; não pule testes para “fazer passar”.
5. Se o incidente for HTTP, confirme status 2xx e o contrato do corpo esperado pelo consumidor.
6. Se o incidente for de interface, valide com teclado e em viewport móvel (320 px e 390 px) além do desktop.
7. Confirme que o incidente não reaparece após recarregar a página e após navegar para outra rota e voltar.

## REGRESSION PREVENTION
- Liste os fluxos que compartilham o componente/endpoint corrigido e teste cada um.
${bullets(
    incident.dependencies.length
      ? incident.dependencies.map((dependency) => `Verificar impacto em: ${dependency}.`)
      : ["Mapear consumidores do componente/arquivo antes de alterar."],
  )}
- Confirme que nenhum outro incidente do ADRE foi criado durante a validação.
- Compare o comportamento antes/depois nos caminhos não relacionados para garantir que nada mudou.
- Mantenha a correção reversível: registre o diff e o arquivo original.
- Após o deploy, monitore a mesma fingerprint (${incident.fingerprint}) por pelo menos uma sessão completa antes de considerar resolvido.
`;
}
