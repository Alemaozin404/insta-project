# UMEE — Universal Motivation & Engagement Engine

Camada modular de progresso e reconhecimento do postsallay. Não substitui autenticação, banco, APIs nem regras de negócio: lê os sistemas existentes e registra apenas recompensas virtuais.

## Módulos

| Módulo | Onde | Responsabilidade |
| --- | --- | --- |
| Motivation Core | `server/gamification-core.ts` | pontos, níveis, conquistas embutidas, sanitização e caminhos válidos |
| Progress Engine | `server/gamification.ts` | XP total, histórico, progresso por categoria |
| Achievement Engine | `server/gamification-core.ts` + `gamification.ts` | definições, desbloqueio e XP único |
| Challenge Engine | `gamification.ts` + tabelas | desafios com janela, progresso, conclusão e renovação |
| Reward Engine | `gamification.ts` | XP e medalhas; **nenhum benefício financeiro** |
| Recognition Engine | `src/lib/umee/ui.tsx` | cartão discreto, dispensável, sem pressão |
| Engagement Analyzer | `stateFor` | estado consolidado por usuário |
| Reward Memory | tabelas `gamification_*` | eventos, conquistas, conclusões e auditoria |
| Anti-Abuse | servidor + UNIQUE | XP nunca vem do cliente, idempotência e limites |
| Administration | `gamificationAdmin` + `src/lib/umee/admin.tsx` | métricas, pontos, desafios, conquistas e histórico |
| Integration Adapter | `src/lib/umee/engine.ts` | usa UIIE para navegação; não cria listeners próprios |

## Como o XP é calculado

```
XP = SUM(gamification_events.points)
   + SUM(gamification_achievements.xp_awarded)
   + SUM(gamification_challenge_completions.xp_awarded)
```

- Pedido: status `paid`, `processing` ou `completed` (verificado no banco).
- Assinatura: `active` e dentro do período.
- Perfil: nome (3+ caracteres) e Instagram preenchidos.
- Descoberta: única contribuição do cliente, limitada a rotas públicas, uma vez por caminho e por teto diário.

O corpo de `POST /api/gamification/explore` aceita somente `path`; qualquer `points`/`xp` enviado é ignorado.

## Idempotência

- `gamification_events` tem `UNIQUE(user_id, event_key)` e usa `INSERT OR IGNORE`.
- Conquistas: `PRIMARY KEY(user_id, achievement_id)`.
- Desafios: `PRIMARY KEY(user_id, challenge_id)`.

## Níveis

Faixa 1 = 0 XP; nível 2 = 160 XP; cada nível seguinte soma 80 XP à faixa anterior. A fórmula é idêntica em `server/gamification-core.ts` e `src/lib/umee/levels.ts` (teste de paridade).

## Controle do usuário

`/progresso` permite ver nível, conquistas, desafios, histórico e categorias, desativar a gamificação e dispensar reconhecimentos. Desativar interrompe a concessão de novas recompensas e não apaga o histórico. Não há perda de XP, punição por ausência, contagem regressiva ou notificação insistente.

## Administração

`/admin/gamificacao` (somente admin) permite:

- ver métricas e os 25 eventos mais recentes;
- alterar pontos e teto diário, ativar/desativar a campanha;
- criar, desativar e renovar desafios;
- criar conquistas personalizadas (ids embutidos são recusados).

Toda alteração gera registro em `audit`.

## Limites conhecidos

- A cada 10 níveis o usuário recebe um cupom sorteado por raridade: comum 5% (70%), raro 10% (25%), épico 15% (5%). O cupom não empilha com desconto de plano ou outro cupom: vale o maior desconto.
- Conquistas são derivadas de estatísticas atuais (não retrospectivas por período), exceto desafios, que usam a janela do desafio.
- Notificações são apenas em memória da sessão; não há e-mail/push.
- O reconhecimento não celebra o estado inicial (evita despejar conquistas antigas ao entrar).
- `explore` usa caminhos fixos; novas rotas exigem atualizar a lista no servidor e no cliente.

## Verificação

```bash
bun run typecheck
bun test
bun scripts/umee-check.ts   # banco SQLite temporário, nunca ./data/app.db
bun run build
```
