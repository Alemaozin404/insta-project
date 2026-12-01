# CINEFLUX

Plataforma SaaS para venda de serviços de Instagram (seguidores, curtidas, visualizações e pacotes), com painel administrativo completo, autenticação, cupons, campanhas, assinaturas, pedidos e segurança com 2FA.

## Stack

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS 4 + React Router 7
- **Backend**: Bun + Hono (API REST)
- **Banco**: SQLite (via `bun:sqlite`), com migrações leves no boot
- **Autenticação**: sessão por cookie + 2FA (TOTP RFC 6238, implementado localmente) + códigos de recuperação
- **Testes**: Bun Test

## Funcionalidades

- Catálogo de serviços/pacotes com margem mínima (20%) e meta (35%).
- Cupons, campanhas e planos de assinatura.
- Checkout e pedidos com acompanhamento.
- Painel admin com RBAC, auditoria e ações extremas confirmadas por popup específico.
- Varredura em tempo real dos seguidores do Instagram no cadastro (polling a cada 20s).
- Segurança admin: ativação de autenticador (TOTP), códigos de recuperação de uso único.
- Reset de senha desligado por padrão; token só em loopback/admin e de uso único.

## Requisitos

- [Bun](https://bun.sh) 1.x
- (Opcional) Node não é necessário.

## Instalação

```bash
bun install
cp .env.example .env
# edite .env se necessário
```

## Variáveis de ambiente

Veja `.env.example`:

| Variável | Descrição | Padrão |
|---|---|---|
| `API_PORT` | Porta da API (Vite faz proxy de `/api`) | `3001` |
| `DB_PATH` | Caminho do SQLite | `./data/app.db` |
| `ADMIN_EMAIL` | E-mail do admin criado no primeiro start | `admin@cineflux.app` |
| `ADMIN_PASSWORD` | Senha inicial do admin | `Admin@2026` |
| `SESSION_DAYS` | Duração da sessão em dias | `30` |

> Troque a senha do admin após o primeiro login.

## Execução

Desenvolvimento (API + Vite em paralelo):

```bash
bun run dev
```

- Web: http://127.0.0.1:5173
- API: http://127.0.0.1:3001

Apenas API (hot reload):

```bash
bun run server
```

Produção (após build):

```bash
bun run build
NODE_ENV=production bun run start
```

## Testes e qualidade

```bash
bun run typecheck   # tsc --noEmit
bun run test        # bun test
bun run build       # vite build
```

## Estrutura

```
server/        # API Hono (core, db, rotas públicas/admin, totp, instagram)
src/           # SPA React (páginas, admin, componentes)
scripts/       # dev runner
```

## Licença

Projeto privado. Uso interno.