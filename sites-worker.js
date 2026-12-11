// Worker do site publicado no Freebuff Sites.
//
// O frontend chama a API por caminho relativo (/api/...). Um host estático
// devolveria o index.html no lugar da API, então este worker encaminha /api/*
// para o backend real (postsallay API) e mantém tudo na MESMA origem — sem CORS
// e sem cookie cross-site. Todo o resto continua sendo servido pelos assets.

// Backend usado hoje. Para trocar de host (ex.: voltar para o Render), basta
// definir a variável API_ORIGIN no painel do Sites — nenhuma alteração de código.
const DEFAULT_API_ORIGIN = "https://raw-talented-mae-order.trycloudflare.com";

export default {
  async fetch(request, env) {
    const API_ORIGIN = (env.API_ORIGIN || DEFAULT_API_ORIGIN).replace(/\/+$/, "");
    const url = new URL(request.url);

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      const target = API_ORIGIN + url.pathname + url.search;

      const headers = new Headers(request.headers);
      // Mesma origem de ponta a ponta: o backend valida Origin/Host e emite
      // cookie Lax, então não repassamos a origem do navegador.
      headers.delete("origin");
      headers.delete("referer");
      headers.delete("host");
      headers.delete("cf-connecting-ip");
      headers.delete("cf-ipcountry");
      headers.delete("cf-ray");
      headers.delete("cf-visitor");
      headers.delete("x-forwarded-for");
      headers.delete("x-forwarded-proto");
      headers.set("x-forwarded-host", url.host);

      const init = { method: request.method, headers, redirect: "manual" };
      if (request.method !== "GET" && request.method !== "HEAD") {
        init.body = request.body;
      }

      let upstream;
      try {
        upstream = await fetch(target, init);
      } catch {
        return Response.json(
          { error: "A API não respondeu a tempo. Tentando reconectar…" },
          { status: 502 },
        );
      }

      const out = new Headers();
      for (const [key, value] of upstream.headers) {
        if (key.toLowerCase() === "set-cookie") continue;
        out.set(key, value);
      }
      out.delete("content-encoding");
      out.delete("content-length");
      for (const cookie of upstream.headers.getSetCookie?.() ?? []) {
        out.append("set-cookie", cookie);
      }
      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: out,
      });
    }

    return env.ASSETS.fetch(request);
  },
};
