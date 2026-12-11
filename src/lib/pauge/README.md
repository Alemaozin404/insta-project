# PAUGE — Proactive Assistance & User Guidance Engine

Camada de assistência proativa e contextual. Detecta sinais de dificuldade, decide **se** e **quando** pode falar, e oferece uma conversa curta com orientação baseada apenas em conteúdo real da aplicação. Não altera regras, não executa operações e não substitui nada existente.

## Módulos

| Módulo | Arquivo | Papel |
|---|---|---|
| Activity Monitor | `activity.ts` | Tempo na seção, inatividade, cliques repetidos, trocas de seção, foco repetido, formulário iniciado/abandonado/concluído. Reutiliza eventos do UIIE; só adiciona listeners passivos de `input/change/submit`. |
| Confusion Detection | `detector.ts` | Hipótese com motivos e pesos. Não afirma “usuário confuso”; devolve tópico + confiança (0–0,97). Inatividade curta não gera nada. |
| Context Manager | `engine.ts` + `resolve` | Página/seção atuais vêm de resolvedores injetáveis, sem presumir rotas. |
| Assistance Decision | `controller.ts` | Zonas críticas, formulário ativo, rotas sensíveis, cooldown, limites por seção/sessão, dispensa e desativação. |
| Conversational Engine | `responses.ts` | Mensagens naturais por tópico, escolhidas deterministicamente pelo contexto — sem aleatoriedade incoerente. |
| Response Library | `responses.ts` | 3–4 variações por tópico, expansível; respostas rápidas com “Agora não” e “Desativar ajuda automática”. |
| Interaction Memory | `memory.ts` | Histórico limitado (30 entradas, expira em 2 h) em RAM; preferência de desativar persistida com retenção de 7 dias. Sem texto digitado. |
| Interruption Controller | `controller.ts` + `memory.ts` | Intervalo global (90 s), mesmo tópico (5 min), máx. 4 por sessão, 2 por seção, silêncio após 2 dispensas (exceto erro). |
| Contextual Guidance | `guidance.ts` + `guides.ts` | Explica seção, formulário, erro real (via ADRE) e opções existentes no DOM. Se não houver dado real, devolve `null` e a interface diz isso. |
| Assistant Interface | `ui.tsx` | Cartão flutuante / folha inferior no mobile, mensagens, respostas rápidas, orientação passo a passo, histórico, dispensar e desativar. Identidade visual existente (violet/pink, `card`, `chip`). |
| Universal Adapter | `index.ts` | API pública, `startPAUGE/stopPAUGE/getPAUGE/configurePAUGE`, `registerProcess`. |

## Sem duplicar listeners

- **Cliques, foco, navegação, abas, scroll e visibilidade:** vêm do UIIE (`onActivity`, assinatura adicionada à memória existente).
- **Erros de operação:** vêm do ADRE (`subscribe` + incidentes recentes), não de um novo handler de `error`.
- **Único listener novo:** `input/change/submit/focusin/focusout` em captura passiva, apenas para saber se um formulário foi iniciado/abandonado. Nenhum valor é lido.

## Quando o assistente pode falar

Bloqueios (todos testados):

- autenticação, checkout, criação de conta, recuperação de senha e `/admin`;
- `[data-pauge-critical]`, `aria-busy="true"`, senha ou cartão em foco;
- formulário com campos já preenchidos e foco ativo;
- aba oculta, cooldown, mesmo tópico recente, limite por seção/sessão;
- ajuda automática desativada ou duas dispensas anteriores (erro real continua permitido).

O botão **Ajuda** manual continua disponível mesmo com a automação desligada.

## Conteúdo e honestidade

- `postsallay_GUIDES` descreve apenas o que existe nas páginas reais (catálogo, planos, checkout, conta, autenticação).
- Sem guia cadastrado, a resposta usa **opções visíveis no DOM** e avisa que são as opções encontradas.
- Sem guia nem opções, devolve `null`: a interface diz “não há orientação específica cadastrada” — não inventa funcionalidade.
- Erros vêm do ADRE com mensagem real e confiança declarada; a interface afirma explicitamente que não há correção automática.

## Privacidade e desempenho

- Nenhum valor de campo, senha, e-mail digitado ou texto livre é armazenado.
- Histórico em RAM, limitado e expirado; só a preferência (`disabled`) e cooldowns são persistidos, com expiração de 7 dias.
- Análise a cada 1,5 s (leitura de estado em memória + `location.pathname`); nenhum MutationObserver, nenhum polling de DOM.
- `stopPAUGE()` remove listeners de formulário, timers e assinaturas, e limpa o estado corrente.

## Integração

```ts
startPAUGE({
  guides: postsallay_GUIDES,
  resolve: { page: () => location.pathname, section: () => location.pathname },
});
```

A interface é montada uma vez em `SiteLayout` (`<PaugeAssistant />`). Nenhum componente existente foi alterado além dessa linha e da assinatura opcional no UIIE.

## Verificações executadas

| Check | Resultado |
|---|---|
| `bun run typecheck` | ✅ |
| `bun test` | ✅ 96 pass / 0 fail (20 novos do PAUGE) |
| `bun run build` | ✅ |
| Navegador — erro real | ✅ card com confiança 0,85, **“Explicar o erro”** abriu a mensagem real `Uncaught Error: PAUGE teste erro real` e confiança “desconhecida”, com aviso de que não há correção automática |
| Navegador — formulário abandonado | ✅ `abandoned-form`, confiança 0,94; guia com passos reais + campo obrigatório identificado (`E-mail de teste`) + opções reais da tela |
| Navegador — dispensa | ✅ painel fechou, histórico `dismissed`, botão flutuante voltou |
| Navegador — desativar | ✅ `disabled: true` persistido em `postsallay:pauge:v1`; nenhuma nova oferta automática |
| Navegador — ajuda manual desativada | ✅ painel abriu, guia real, botão “Reativar ajuda automática”; reativação funcionou |
| Navegador — `/checkout` | ✅ formulário abandonado (confiança 0,62) **não** gerou card: `operação crítica (login/pagamento) em andamento` |
| Mobile 390×844 | ✅ painel 356 px dentro do viewport (12–368 px), sem overflow horizontal |

## Limites honestos

- A verificação usou eventos e elementos sintéticos no navegador de preview; não houve teste com usuário real nem leitor de tela.
- A conversa é determinística (respostas rápidas + correspondência simples de palavras). Não é um modelo de linguagem e não responde perguntas fora dos guias/DOM.
- Não há focus trap no painel: ele não bloqueia a página e não deve prender o foco.
- Registro de processos (`registerProcess`) existe na API, mas o postsallay não declarou etapas — não há detecção de etapa incompleta neste app.
- O painel não foi revisado visualmente por screenshot; a checagem foi de estrutura, limites e viewport.
