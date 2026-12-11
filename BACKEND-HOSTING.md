# Hospedando o backend do postsallay

O GitHub Pages hospeda apenas o frontend estático. Para o site funcionar 100%, hospede a API (Bun + Hono + SQLite) em um serviço com suporte a processos longos e disco persistente.

## Opções recomendadas

- **Render** (Web Service + Disk)
- **Railway** (serviço + volume)
- **Fly.io** (app + volume)
- **VPS** (Docker ou Bun direto)

## Variáveis de ambiente (produção)

```env
NODE_ENV=production
API_PORT=3001
DB_PATH=/data/app.db
ADMIN_EMAIL=admin@postsallay.app
ADMIN_PASSWORD=<senha-forte>
SESSION_DAYS=30
# Origem do frontend publicado (GitHub Pages)
ALLOWED_ORIGINS=https://alemaozin404.github.io
```

> Use um disco persistente montado em `/data` para o SQLite não ser perdido a cada deploy.

## Deploy (exemplo genérico)

1. Faça build do frontend: `bun run build` (gera `dist/`).
2. Suba o repositório no host escolhido.
3. Configure o comando de start: `NODE_ENV=production bun server/index.ts`.
4. Garanta que a porta exposta seja a definida em `API_PORT`.
5. (Opcional) Sirva o `dist/` pelo próprio Hono (já configurado em produção) OU mantenha frontend no GitHub Pages.

## Conectando o GitHub Pages ao backend

1. No repositório GitHub: **Settings → Secrets and variables → Actions → Variables**.
2. Crie `VITE_API_BASE` com a URL da API (ex.: `https://postsallay-api.onrender.com`), sem barra final.
3. Faça um push (ou rode o workflow manualmente) para rebuildar o frontend com a URL da API.
4. Verifique em **Actions** se o deploy concluiu e teste login/pedidos no site publicado.

## CORS / mesma origem

A API já bloqueia mutações de origem cruzada. Se frontend (GitHub Pages) e backend estiverem em domínios diferentes, o navegador enviará `Origin` diferente do `Host`, e mutações (POST/PUT/PATCH/DELETE) serão rejeitadas (403). Para evitar:

- Use um proxy reverso no mesmo domínio do frontend, **ou**
- Ajuste a política de origem na API para aceitar o domínio do GitHub Pages.

## Checklist final

- [ ] API responde em `/api/health`
- [ ] Login funciona no site publicado
- [ ] Pedidos e assinaturas carregam
- [ ] Disco persistente configurado para o SQLite
- [ ] Senha do admin trocada