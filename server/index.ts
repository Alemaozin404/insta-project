import { Hono } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import { serveStatic } from "hono/bun";
import { existsSync } from "node:fs";
import { seed } from "./db";
import { HttpError, getSettings } from "./core";
import { api } from "./routes-public";
import { admin } from "./routes-admin";

await seed();

const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
for (const o of ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:3001", "http://127.0.0.1:3001"]) {
  allowedOrigins.add(o);
}

function isAllowedOrigin(origin: string, host: string | undefined): boolean {
  let originHost = "";
  try {
    originHost = new URL(origin).hostname;
  } catch {
    return false;
  }
  const requestHost = host ? new URL(`http://${host}`).hostname : "";
  if (requestHost && originHost === requestHost) return true;
  return allowedOrigins.has(origin);
}

const app = new Hono();

app.use("*", logger());

// CORS for cross-origin frontends (e.g. GitHub Pages -> separately hosted API).
app.use("/api/*", cors({
  origin: (origin, c) => (origin && isAllowedOrigin(origin, c.req.header("host")) ? origin : null),
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowHeaders: ["Content-Type"],
  credentials: true,
  maxAge: 86400,
}));

// CSRF hardening: mutating browser requests must come from an allowed origin.
app.use("/api/*", async (c, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    if (origin && !isAllowedOrigin(origin, c.req.header("host"))) {
      return c.json({ error: "Origem não permitida." }, 403);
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
  hostname: process.env.HOST ?? "0.0.0.0",
  fetch: app.fetch,
};
