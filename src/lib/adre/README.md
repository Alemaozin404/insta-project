# ADRE — Autonomous Diagnostic & Repair Engine

Camada independente de engenharia: monitora a aplicação, agrupa falhas, investiga causas com evidência e gera um prompt técnico de correção. **Não altera código sozinho** e não substitui nada existente.

## O que ele faz

| Módulo | Arquivo | Responsabilidade |
|---|---|---|
| Monitor | `monitor.ts` | Erros JS, promise rejections, recursos, requisições HTTP (via wrapper de `fetch`), navegação (`history`), tarefas longas (`PerformanceObserver`), overflow responsivo. Listeners passivos/de captura; nada de `preventDefault`. |
| Memória | `memory.ts` | Agrupa o mesmo defeito por fingerprint, acumula evidência, retenção por tempo e teto total, persistência opcional em `localStorage` higienizada. |
| Análise | `analyzer.ts` | Diagnóstico com padrões explícitos (CORS, 5xx, 401/403/404, chunk antigo, acesso a nulo, JSON inválido, hidratação, loop de render, permissões, storage cheio, abort, recurso, desempenho, responsividade). Separa causa **confirmada**, **provável**, **hipótese** e **desconhecida**. |
| Prompt | `prompt.ts` | Prompt técnico com CONTEXT, INCIDENT, TECHNICAL EVIDENCE, ROOT CAUSE, AFFECTED COMPONENTS, REPAIR OBJECTIVE, IMPLEMENTATION STRATEGY, RESTRICTIONS, VALIDATION e REGRESSION PREVENTION. |
| Validação | `validator.ts` | Só conclui uma correção com janela mínima (5 s), verificações aprovadas — incluindo ao menos uma **específica**, não apenas as padrão —, sem recorrência da mesma fingerprint e sem novos incidentes altos/críticos. |
| Motor | `engine.ts` | Composição, snapshot, saúde, exportação JSON, cópia de prompt e instância única (`window.__ADRE__`). |
| Dashboard | `src/admin/Diagnostico.tsx` | Página `/admin/diagnostico` (área administrativa autenticada): saúde, incidentes ativos, histórico, evidências, prompts, validação, exportação. |
| Tipos/Config | `types.ts`, `config.ts`, `sanitize.ts`, `fingerprint.ts` | Contratos, limites, higienização e agrupamento. |

## Uso

O motor inicia no ponto de entrada, antes do primeiro render, para capturar falhas de carregamento:

```ts
import { startADRE, stopADRE } from "@/lib/adre";

startADRE({
  appName: "postsallay",
  resolve: {
    page: () => window.location.pathname,
    section: () => document.querySelector("main")?.id ?? "",
  },
});
```

Consumo direto:

```ts
const adre = window.__ADRE__!;
const snapshot = adre.snapshot();          // saúde + incidentes + verificações
const prompt = adre.promptFor(incidentId);  // gerado sob demanda e cacheado
adre.startValidation(incidentId);           // status "validating"
await adre.finishValidation(incidentId);    // "passed" | "failed"
adre.exportJSON();                         // relatório completo com prompts
```

Reporte manual (ex.: de um error boundary opcional):

```ts
adre.reportComponentError(error, componentStack);
```

## Semântica da validação

`fixed` significa **"não recorreu na janela + verificação explícita passou"**, não "o código foi corrigido". O ADRE nunca aplica patches: a correção acontece fora da aplicação, com o prompt gerado e autorização explícita.

Para concluir como corrigido é preciso:

1. iniciar a validação (`startValidation`);
2. aguardar a janela mínima (5 s por padrão);
3. ao menos uma verificação **específica** registrada e aprovada (as padrão — nó raiz montado e ausência de crítico — não bastam);
4. nenhuma nova ocorrência da mesma fingerprint;
5. nenhum incidente novo de severidade alta/crítica;
6. desempenho não degradado além do limite, quando medido.

Sem esses itens o status volta a `open` (ou `regressed`, se recorreu).

## Limites e privacidade

- Memória por aba/operador, limitada (60 incidentes e 7 dias por padrão) e higienizada: e-mails, tokens, `Bearer`, valores de query sensíveis e URLs longas são removidos antes de guardar ou exportar.
- Não coleta texto digitado, dados de formulário nem informação pessoal.
- O prompt nunca promete comandos específicos de um projeto: validação usa os scripts existentes (`typecheck`, `build`, `test`) e exige confirmação do caminho real.
- Requisições são observadas pelo wrapper de `fetch`, que **devolve a resposta original** e **relança o erro original** — o erro nunca é engolido.
- O dashboard fica sob a área administrativa autenticada no servidor; o histórico não é público.

## Verificações reais executadas

`bun run typecheck`, `bun test` (76 pass / 0 fail) e `bun run build`. No navegador, com o dev server, foram provocados e registrados: erro de JavaScript, promise rejeitada, 404 de API, falha de rede, recurso ausente, tarefa longa e overflow horizontal (1800 px em viewport de 719 px). O prompt gerado (4,7 mil–5,2 mil caracteres) continha todas as seções, o ID do incidente e as restrições, com cache funcionando. A validação reprovou sem verificação específica e passou com `fluxo-principal-visivel` aprovada após a janela mínima.

Não verificado: o dashboard não pôde ser aberto visualmente nesta sessão porque exige login de administrador; a interface foi compilada no build, mas não foi inspecionada na tela.
