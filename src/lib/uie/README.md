# UIIE — Universal Interactive Intelligence Engine

Camada **aditiva** de detecção e resposta a interações. Não altera componentes,
regras de negócio, autenticação, banco ou APIs; não cancela cliques, toques nem
navegação. Pode ser desligada por completo com `stopUIE()`.

## Arquivos

| Arquivo | Responsabilidade |
| --- | --- |
| `config.ts` | Configuração, seletores semânticos e resolvedores de contexto |
| `performance.ts` | Throttle/debounce, descarte de eventos redundantes |
| `memory.ts` | Memória limitada (TTL, teto global e por seção), sem dados pessoais |
| `context.ts` | Página, seção e aba — via resolvedores injetáveis |
| `analyzer.ts` | Repetição, sequências, intenção de permanência, saturação |
| `selector.ts` | Escolha de resposta visual sem repetir a última da seção |
| `feedback.ts` | Classes `uie-*`, CSS injetado uma vez, reversível |
| `sensors.ts` | Sensores delegados: ponteiro, toque, scroll, teclado, foco, visibilidade, navegação |
| `engine.ts` | Composição, ciclo de vida, snapshot, singleton |
| `index.ts` | API pública |
| `core.test.ts` | Testes das partes puras |

## Uso

```ts
import { startUIE, stopUIE, configureUIE, getUIE } from "@/lib/uie";

const uie = startUIE();                      // idempotente
configureUIE({ intensity: 0.4 });            // ajuste em runtime
getUIE()?.snapshot();                        // estado operacional
stopUIE();                                    // remove listeners, CSS e patch de history
```

Contexto explícito (opcional — o padrão é `location.pathname`):

```ts
startUIE({
  resolve: {
    section: () => document.body.dataset.section ?? location.pathname,
    tab: () => document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("data-tab") ?? "principal",
  },
});
```

Elementos:

- Qualquer elemento interativo semântico (`a`, `button`, `input`, `[role="button"]`…) é detectado.
- `data-uie-ignore` desliga a camada naquele elemento e seus filhos.
- `data-uie-action="nome"` entra no descritor do alvo (sem guardar texto visível).

## Configuração principal

```ts
{
  enabled: true,
  sensors: { mouse, touch, scroll, click, hover, keyboard, focus, visibility, navigation },
  intensity: 0.7,                 // 0..1 aplica em --uie-intensity
  hoverDwellMs: 140,              // movimento isolado não conta como intenção
  pressMs: 140, tapMs: 160,
  repeatWindowMs: 700,            // clique repetido não repete efeito
  memory: { maxEvents: 160, maxPerSection: 48, ttlMs: 300000 },
  feedback: { press, tap, hover, focus, flash },
  performance: { moveIntervalMs: 80, scrollIntervalMs: 120 },
  interactiveSelector, ignoreSelector, resolve,
}
```

## Privacidade e integridade

- Só dados operacionais: tipo de evento, instante, seção/aba, descritor do alvo
  (`tag:role:data-uie-action`) e resposta aplicada.
- Nunca registra texto digitado, valores de campos, cookies ou identificação de usuário.
- Listeners passivos, sem `preventDefault`/`stopPropagation`; nenhum evento é
  interceptado ou reemitido.
- Histórico é limitado e expira; `stopUIE()` restaura `history.pushState/replaceState`.

## Acessibilidade

- `prefers-reduced-motion: reduce` desliga efeitos móveis (press/tap/hover);
  o realce de foco continua.
- Foco ganha realce apenas com `:focus-visible` (navegação por teclado).

## Limites conhecidos

- Testes automatizados cobrem as partes puras (memória, análise, seletor,
  throttle, config, contexto). Sensores e CSS dependem do DOM e foram verificados
  manualmente no navegador, não em suíte headless.
- Como qualquer camada no DOM, um site que substitua `history.pushState` depois
  de `startUIE()` pode invalidar o detector de navegação; reinicie a camada nesse caso.
