# API na borda (Cloudflare Workers + D1)

Esta pasta é a conversão da API Bun/SQLite para rodar no Freebuff Sites com D1.
O backend antigo (`server/`) continua no ar e não depende desta pasta.

## Estado das etapas

- [x] Etapa 1 — camada de banco assíncrona (`db.ts`) e rotas públicas de leitura
      (`/api/health`, `/api/bootstrap`). D1 com schema e dados de catálogo.
- [ ] Etapa 2 — autenticação (login, sessão, cadastro, perfil)
- [ ] Etapa 3 — pedidos, assinaturas e cupons
- [ ] Etapa 4 — gamificação, colaboradores e prêmio mensal
- [ ] Etapa 5 — admin
- [ ] Etapa 6 — migrar dados de produção e trocar o site

## Arquivos

| Arquivo | Função |
| --- | --- |
| `db.ts` | Camada assíncrona sobre D1 (`all`, `first`, `run`, `exec`). |
| `core.ts` | Regras públicas portadas (settings, catálogo, planos, preços). |
| `index.ts` | Worker Hono: rotas `/api/*` e entrega dos assets do site. |
| `generated.ts` | Gerado: schema e seed vindos do SQLite atual. Não vai para o git. |
| `scripts/gen.ts` | Gera `generated.ts` a partir de `data/app.db`. |
| `scripts/local-test.ts` | Roda o worker contra um D1 falso em SQLite. |

## Comandos

```bash
bun edge/scripts/gen.ts        # atualiza schema e seed
bun edge/scripts/local-test.ts # testes locais
bun build edge/index.ts --target browser --format esm --outfile edge-build/worker.js
```

O deploy usa `edge-deploy.json` no ambiente **preview** do site, para o site
atual continuar no ar.

## Atenção

- A D1 não aceita várias instruções no mesmo comando (`exec` divide por linha).
  Por isso `Db.exec` usa `prepare().run()`.
- Cada consulta é uma ida ao banco. Use `Promise.all` em consultas independentes.
