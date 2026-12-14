# API na borda (Cloudflare Workers + D1)

Esta pasta é a conversão da API Bun/SQLite para rodar no Freebuff Sites com D1.
O backend antigo (`server/`) continua no ar e não depende desta pasta.

## Estado das etapas

- [x] Etapa 1 — camada de banco assíncrona (`db.ts`) e rotas públicas de leitura
      (`/api/health`, `/api/bootstrap`). D1 com schema e dados de catálogo.
- [x] Etapa 2 — cadastro, login, sessão por cookie, perfil e troca de senha
      (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`,
      `PATCH /api/auth/profile`, `PATCH /api/auth/instagram`, `POST /api/auth/password`)
- [x] Etapa 3 — pedidos, assinaturas e cupons (`/api/orders/preview`,
      `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:code`,
      `POST /api/orders/:code/whatsapp`, `/api/subscriptions` (consulta, pedido,
      quote, upgrade, cancelar), `/api/coupons/mine` e `/api/cart/touch`)
- [x] Etapa 4 — gamificação, colaboradores e prêmio mensal
      (`/api/gamification/me`, `POST /api/gamification/explore`,
      `PATCH /api/gamification/preferences`, `/api/collaborator/me`,
      `POST /api/collaborator/messages/:id/read`, `POST /api/collaborator/award/collect`).
      Inclui o cupom sorteado a cada 10 níveis.
- [x] Etapa 5 — admin (`/api/admin/*`: métricas, lucro, catálogo, planos,
      cupons, colaboradores, mensagens, ofertas, pop-ups, usuários, pedidos,
      assinaturas, pagamentos, configurações, registros e gamificação).
      A verificação em duas etapas fica desativada: ativá-la travaria a conta,
      porque o login da borda ainda não aceita o segundo fator.
- [x] Etapa 6 — dados copiados para a D1 de produção e site trocado para a API
      de borda. O `server/` e o túnel ficaram sem uso, mas continuam no
      repositório.

## Arquivos

| Arquivo | Função |
| --- | --- |
| `db.ts` | Camada assíncrona sobre D1 (`all`, `first`, `run`, `exec`). |
| `auth.ts` | Sessão por cookie, validadores, limite de tentativas e auditoria. |
| `passwords.ts` | Verificação argon2id (contas antigas) e PBKDF2 (contas novas). |
| `core.ts` | Regras públicas portadas (settings, catálogo, planos, preços). |
| `commerce.ts` | Etapa 3: cálculo do pedido, mensagem do WhatsApp, pedidos e assinaturas. |
| `coupons.ts` | Etapa 3: cupons do usuário, cupom do carrinho parado e cupom de marco de nível. |
| `gamification.ts` | Etapa 4: XP, níveis, conquistas, desafios e preferências. |
| `collaborators.ts` | Etapa 4: aba do colaborador, mensagens e prêmio mensal. |
| `admin.ts` | Etapa 5: rotas de administração. |
| `admin-gamification.ts` | Etapa 5: administração da gamificação. |
| `scripts/gen-data.ts` | Gera os dados pessoais para a importação única da etapa 6. |
| `index.ts` | Worker Hono: rotas `/api/*` e entrega dos assets do site. |
| `generated.ts` | Gerado: schema e seed vindos do SQLite atual. Não vai para o git. |
| `scripts/gen.ts` | Gera `generated.ts` a partir de `data/app.db`. |
| `scripts/local-test.ts` | Roda o worker contra um D1 falso em SQLite. |

## Comandos

```bash
bun edge/scripts/gen.ts        # atualiza schema e seed
bun edge/scripts/local-test.ts # testes locais
bun build edge/index.ts --target browser --format esm --outfile edge-build/worker.js

# site (front): gera dist e copia para a pasta sem arquivos internos
bun x vite build
rm -rf edge-site && mkdir edge-site && cp -r dist/. edge-site/ && rm -f edge-site/.nojekyll
```

O deploy usa `edge-deploy.json` no ambiente **preview** e `prod-edge-deploy.json`
na **produção**. O `assetsDirectory` é `./edge-site` (preview) e `./prod-site`
(produção): o Sites envia o conteúdo dessa pasta para a raiz, então ela precisa
ter `index.html` e `assets/`. Arquivos ocultos, como `.nojekyll`, fazem o deploy
falhar.

### Importar os dados de novo

`bun edge/scripts/gen-data.ts` lê `data/app.db` e escreve
`edge/production-data.ts` (fora do git). A cópia para a D1 é feita por uma rota
temporária protegida pelo segredo `MIGRATE_TOKEN`, removida logo depois da
importação; os comandos usam `INSERT OR IGNORE`, então repetir não duplica.
Linhas de contas já excluídas ficam de fora, porque a D1 recusa chave
estrangeira sem dono.

## Atenção

- A D1 não aceita várias instruções no mesmo comando (`exec` divide por linha).
  Por isso `Db.exec` usa `prepare().run()`.
- Cada consulta é uma ida ao banco. Use `Promise.all` em consultas independentes.
- A D1 não tem transações. A criação do pedido valida tudo antes de gravar e
  apaga o pedido se um passo seguinte falha (as tabelas filhas têm cascata).
- A recompensa de cupom por nível (sorteio a cada 10 níveis) é emitida em
  `grantLevelRewardCoupons`, chamada junto da escrita de XP e como backfill em
  `/api/coupons/mine`. O marco fica em `coupon_grants.milestone_level`, com
  índice único: nunca sai duas vezes.
- O fechamento do prêmio mensal grava cupom, concessão e registro do mês em
  sequência. Se o registro falhar (outra chamada fechou o mês antes), o cupom é
  apagado. A chave única do mês mantém um vencedor só.
- Cupons gerais liberados pela administração são concedidos em `/api/coupons/mine`.

## Senhas na borda

Medido no Workers de preview (m=65536, t=2, p=1, 64 MiB):

- Uma verificação argon2id por requisição funciona: 8 de 8 chamadas com 200.
- **Duas** verificações na mesma requisição derrubam a instância (502). O login
  faz só uma.
- `performance.now()` fica congelado em CPU, então a medição confiável é o tempo
  de parede: ~0,9 s no computador local.

Regras:

- Conta nova: PBKDF2-SHA256 com 100.000 iterações. O Workers recusa mais que isso.
- Conta antiga: verificação argon2id e rehash para PBKDF2 no login seguinte.
- Conta com autenticador (2FA) não entra nesta versão: o login devolve 409.
  Nunca emitimos sessão sem o segundo fator.

## E-mail do link de redefinição

`POST /api/auth/forgot` cria o token e envia o link por e-mail pela API da
Brevo (`edge/email.ts`). O token nunca volta na resposta HTTP: quem tem a conta
recebe o link só na caixa de e-mail.

Segredos do Sites (produção e preview):

- `BREVO_API_KEY`: chave da API da Brevo (a chave começa com `xkeysib-`).
- `EMAIL_FROM`: endereço remetente verificado na Brevo, por exemplo
  `postsallay@gmail.com`. A Brevo pede a confirmação por e-mail no painel.
- `EMAIL_FROM_NAME` (opcional): nome que aparece no remetente. Padrão: `postsallay`.
- `APP_ORIGIN` (opcional): origem pública usada no link. Sem ela, o link usa
  `https://cineflux-7wtm2u.freebuff.site`. O Host da requisição nunca entra no
  link.

Sem `BREVO_API_KEY` ou `EMAIL_FROM` a rota responde 200 do mesmo jeito, com
`emailDeliveryConfigured: false`, e nenhum e-mail sai. Uma falha do provedor é
registrada em `admin_logs` com o canal `email-failed`.
