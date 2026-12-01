import { Hono } from "hono";
import { logger } from "hono/logger";
import { serveStatic } from "hono/bun";
import { existsSync } from "node:fs";
import { seed } from "./db";
import { HttpError, getSettings } from "./core";
import { api } from "./routes-public";
import { admin } from "./routes-admin";

await seed();

const app = new Hono();

app.use("*", logger());

// CSRF hardening: mutating requests coming from a browser must be same-origin.
app.use("/api/*", async (c, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    const host = c.req.header("host");
    if (origin && host) {
      try {
        if (new URL(origin).host !== host) {
          return c.json({ error: "Origem não permitida." }, 403);
        }
      } catch {
        return c.json({ error: "Origem inválida." }, 403);
      }
    }
  }
  await next();
});

app.get("/api/health", (c) => c.json({ ok: true, at: new Date().toISOString() }));

app.route("/api/admin", admin);
app.route("/api", api);

app.notFound((c) => {
  if (c.req.path.startsWith("/api")) return c.json({ error: "Rota não encontrada." }, 404);
  return c.text("Not found", 404);
});

app.onError((err, c) => {
  if (err instanceof HttpError) {
    return c.json({ error: err.message, details: err.details ?? null }, err.status as any);
  }
  console.error("[api]", err);
  return c.json({ error: "Erro interno. Tente novamente em instantes." }, 500);
});

// Production: serve the built SPA from dist/
if (process.env.NODE_ENV === "production" && existsSync("./dist")) {
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("/*", serveStatic({ path: "./dist/index.html" }));
}

const port = Number(process.env.API_PORT) || 3001;
const settings = getSettings();

console.log(`[api] http://127.0.0.1:${port}  ·  ${settings.platform_name ?? "CINEFLUX"} API pronta`);

export default {
  port,
  hostname: "127.0.0.1",
  fetch: app.fetch,
};
