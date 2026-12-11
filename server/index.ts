import { Hono } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import { serveStatic } from "hono/bun";
import { existsSync } from "node:fs";
import { seed } from "./db";
import { HttpError, getSettings, rateLimit } from "./core";
import { api } from "./routes-public";
import { admin } from "./routes-admin";
import { gamification, gamificationAdmin } from "./gamification";
import { couponAdmin, couponUser } from "./coupons";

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

function isAllowedOrigin(origin: string, _host: string | undefined): boolean {
  // Trust only the configured allowlist; never trust the request Host header,
  // which can be spoofed by an attacker to bypass origin checks.
  let originHost = "";
  try {
    originHost = new URL(origin).hostname;
  } catch {
    return false;
  }
  if (!originHost) return false;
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

// Security headers for all responses.
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  const proto = new URL(c.req.url).protocol;
  if (proto === "https:") {
    c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (!c.res.headers.get("Content-Security-Policy")) {
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
  }
});

// Global per-IP rate limit for API routes (defense in depth against brute force / abuse).
app.use("/api/*", async (c, next) => {
  const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  try {
    rateLimit(`api:${ip}`, 300, 60_000);
  } catch (e) {
    return c.json({ error: "Muitas requisições. Aguarde alguns instantes." }, 429);
  }
  await next();
});

app.get("/api/health", (c) => c.json({ ok: true, at: new Date().toISOString() }));

app.route("/api/gamification", gamification);
app.route("/api/admin/gamification", gamificationAdmin);
app.route("/api/admin", couponAdmin);
app.route("/api", couponUser);
app.route("/api/admin", admin);
app.route("/api", api);

app.notFound((c) => {
  if (c.req.path.startsWith("/api")) return c.json({ error: "Rota não encontrada." }, 404);
  return c.text("Not found", 404);
});

async function reportError(err: unknown, context?: Record<string, unknown>) {
  const url = process.env.ERROR_WEBHOOK_URL;
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
        context,
        at: new Date().toISOString(),
      }),
    });
  } catch {
    // best effort
  }
}

app.onError((err, c) => {
  if (err instanceof HttpError) {
    return c.json({ error: err.message, details: err.details ?? null }, err.status as any);
  }
  if (process.env.NODE_ENV !== "production") console.error("[api]", err);
  void reportError(err, { path: c.req.path, method: c.req.method });
  return c.json({ error: "Erro interno. Tente novamente em instantes." }, 500);
});

// Production: serve the built SPA from dist/
if (process.env.NODE_ENV === "production" && existsSync("./dist")) {
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("/*", serveStatic({ path: "./dist/index.html" }));
}

const port = Number(process.env.API_PORT) || 3001;
const settings = getSettings();

console.log(`[api] http://127.0.0.1:${port}  ·  ${settings.platform_name ?? "postsallay"} API pronta`);

export default {
  port,
  hostname: process.env.HOST ?? (process.env.NODE_ENV === "production" ? "127.0.0.1" : "0.0.0.0"),
  fetch: app.fetch,
};
