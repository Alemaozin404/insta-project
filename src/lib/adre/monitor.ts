/**
 * Engineering Monitor.
 *
 * Usa apenas APIs nativas e listeners passivos/de captura. Não chama
 * preventDefault/stopPropagation, não engole exceções e restaura tudo em
 * `uninstall()` (fetch, history, listeners e observers).
 */

import type { ADREConfig } from "./config";
import type { Evidence, IncidentDraft } from "./types";

type Sink = (draft: IncidentDraft) => void;

const errorMessage = (error: unknown): string => {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error).slice(0, 400);
  } catch {
    return String(error);
  }
};

const errorStack = (error: unknown): string | null => (error instanceof Error ? error.stack ?? null : null);

/** Detecção pura de overflow horizontal (testável fora do DOM). */
export function detectOverflow(scrollWidth: number, innerWidth: number): number {
  if (!Number.isFinite(scrollWidth) || !Number.isFinite(innerWidth)) return 0;
  return Math.max(0, Math.round(scrollWidth - innerWidth));
}

export class Monitor {
  private readonly disposers: Array<() => void> = [];
  private observer: PerformanceObserver | null = null;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  private firstLayoutTimer: ReturnType<typeof setTimeout> | null = null;
  private lastLongTaskAt = 0;
  private installed = false;

  constructor(
    private readonly config: ADREConfig,
    private readonly sink: Sink,
  ) {}

  install(): void {
    if (this.installed || typeof window === "undefined") return;
    this.installed = true;
    this.listenErrors();
    this.listenRejections();
    if (this.config.monitorFetch) this.wrapFetch();
    if (this.config.capturePerformance) this.observeLongTasks();
    if (this.config.captureConsole) this.wrapConsole();
    this.wrapHistory();
    if (this.config.responsiveCheck) this.watchLayout();
  }

  uninstall(): void {
    if (!this.installed) return;
    this.installed = false;
    for (const dispose of this.disposers.splice(0)) {
      try {
        dispose();
      } catch {
        /* restauração é best-effort, mas não pode derrubar a aplicação */
      }
    }
    this.observer?.disconnect();
    this.observer = null;
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    if (this.firstLayoutTimer) clearTimeout(this.firstLayoutTimer);
    this.resizeTimer = null;
    this.firstLayoutTimer = null;
  }

  /** Reporte explícito de exceção de componente (usado por um error boundary opcional). */
  reportComponentError(error: unknown, componentStack?: string): void {
    this.sink({
      category: "component",
      message: errorMessage(error),
      stack: [errorStack(error), componentStack].filter(Boolean).join("\n\n") || null,
      evidence: componentStack
        ? [{ kind: "context", detail: `componentStack:\n${componentStack}`, at: Date.now() }]
        : [],
    });
  }

  /* --------------------------------- eventos -------------------------------- */

  private listenErrors(): void {
    const onError = (event: Event) => {
      const target = event.target;
      if (target instanceof Element) {
        const url = target.getAttribute("src") ?? target.getAttribute("href") ?? "";
        this.sink({
          category: "resource",
          message: `Falha ao carregar <${target.tagName.toLowerCase()}>${url ? `: ${url}` : ""}`,
          url,
          evidence: [
            { kind: "dom", detail: `<${target.tagName.toLowerCase()}> ${url}`, at: Date.now() },
          ],
        });
        return;
      }
      if (!(event instanceof ErrorEvent)) return;
      const error = event.error ?? null;
      this.sink({
        category: "javascript",
        message: event.message || errorMessage(error),
        stack: errorStack(error),
        evidence: [
          { kind: "context", detail: `${event.filename || "arquivo desconhecido"}:${event.lineno ?? 0}:${event.colno ?? 0}`, at: Date.now() },
        ],
      });
    };

    window.addEventListener("error", onError, true);
    this.disposers.push(() => window.removeEventListener("error", onError, true));
  }

  private listenRejections(): void {
    const onRejection = (event: PromiseRejectionEvent) => {
      this.sink({
        category: "promise",
        message: errorMessage(event.reason),
        stack: errorStack(event.reason),
        evidence: [{ kind: "message", detail: "Promise rejeitada sem handler registrado.", at: Date.now() }],
      });
    };
    window.addEventListener("unhandledrejection", onRejection);
    this.disposers.push(() => window.removeEventListener("unhandledrejection", onRejection));
  }

  /* ----------------------------------- rede --------------------------------- */

  private wrapFetch(): void {
    const original = window.fetch;
    if (typeof original !== "function") return;

    const monitor = this;
    const wrapped = async function monitoredFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const started = performance.now();
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();

      try {
        const response = await original.call(window, input, init);
        const duration = Math.round(performance.now() - started);
        if (!response.ok) {
          monitor.sink({
            category: "http",
            message: `${method} ${url} respondeu ${response.status} ${response.statusText}`.trim(),
            status: response.status,
            url,
            method,
            evidence: [
              { kind: "http", detail: `${method} ${url} → ${response.status} (${duration} ms)`, at: Date.now() },
            ],
          });
        } else if (duration > monitor.config.slowRequestMs) {
          monitor.sink({
            category: "performance",
            message: `Requisição lenta (${duration} ms) em ${method} ${url}`,
            url,
            method,
            evidence: [
              { kind: "timing", detail: `${method} ${url} levou ${duration} ms (limite ${monitor.config.slowRequestMs} ms)`, at: Date.now() },
            ],
          });
        }
        return response;
      } catch (error) {
        monitor.sink({
          category: "http",
          message: `Falha de rede em ${method} ${url}: ${errorMessage(error)}`,
          url,
          method,
          stack: errorStack(error),
          evidence: [
            { kind: "http", detail: `${method} ${url} não produziu resposta (${errorMessage(error)})`, at: Date.now() },
          ],
        });
        throw error;
      }
    };

    window.fetch = wrapped as unknown as typeof window.fetch;
    this.disposers.push(() => {
      if (window.fetch === wrapped) window.fetch = original;
    });
  }

  /* ------------------------------- desempenho ------------------------------- */

  private observeLongTasks(): void {
    if (typeof PerformanceObserver === "undefined") return;
    const supported = PerformanceObserver.supportedEntryTypes ?? [];
    if (!supported.includes("longtask")) return;

    try {
      this.observer = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const longest = entries.reduce((max, entry) => Math.max(max, entry.duration), 0);
        if (longest < this.config.longTaskMs) return;
        const now = Date.now();
        if (now - this.lastLongTaskAt < 5_000) return;
        this.lastLongTaskAt = now;
        this.sink({
          category: "performance",
          message: "Tarefa longa bloqueou a thread principal",
          evidence: [
            {
              kind: "timing",
              detail: `${Math.round(longest)} ms de bloqueio (limite ${this.config.longTaskMs} ms) em ${entries.length} entrada(s)`,
              at: now,
            },
          ],
        });
      });
      this.observer.observe({ entryTypes: ["longtask"] });
    } catch {
      this.observer = null;
    }
  }

  /* -------------------------------- console --------------------------------- */

  private wrapConsole(): void {
    const original = console.error;
    const monitor = this;
    const patched = (...args: unknown[]) => {
      original.apply(console, args);
      try {
        const text = args.map((arg) => errorMessage(arg)).join(" ");
        if (!text) return;
        monitor.sink({ category: "javascript", message: `console.error: ${text}` });
      } catch {
        /* nunca deixar o monitor quebrar o console */
      }
    };
    console.error = patched;
    this.disposers.push(() => {
      if (console.error === patched) console.error = original;
    });
  }

  /* ------------------------------- navegação -------------------------------- */

  private wrapHistory(): void {
    const monitor = this;
    (["pushState", "replaceState"] as const).forEach((name) => {
      const original = history[name];
      const patched: History[typeof name] = function patchedHistory(this: History, ...args: Parameters<History[typeof name]>) {
        try {
          return original.apply(this, args);
        } catch (error) {
          monitor.sink({
            category: "navigation",
            message: `Falha em history.${name}: ${errorMessage(error)}`,
            stack: errorStack(error),
          });
          throw error;
        }
      } as History[typeof name];
      try {
        history[name] = patched;
        monitor.disposers.push(() => {
          if (history[name] === patched) history[name] = original;
        });
      } catch {
        /* navegador com history não gravável: segue sem patch */
      }
    });

    const onPop = () => {
      /* Navegação em si não é erro; o contexto é lido no momento de cada incidente. */
    };
    window.addEventListener("popstate", onPop);
    this.disposers.push(() => window.removeEventListener("popstate", onPop));
  }

  /* ------------------------------ responsividade ---------------------------- */

  private watchLayout(): void {
    const check = () => {
      if (!document.body || !document.body.firstElementChild) return;
      const overflow = detectOverflow(document.documentElement.scrollWidth, window.innerWidth);
      if (overflow <= 2) return;
      this.sink({
        category: "responsive",
        message: `Conteúdo excede a largura do viewport em ${overflow} px`,
        evidence: [
          {
            kind: "dom",
            detail: `scrollWidth=${document.documentElement.scrollWidth}px viewport=${window.innerWidth}px overflow=${overflow}px`,
            at: Date.now(),
          },
        ],
      });
    };

    const schedule = () => {
      if (this.resizeTimer) clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(check, 500);
    };

    window.addEventListener("resize", schedule, { passive: true });
    this.disposers.push(() => window.removeEventListener("resize", schedule));
    this.firstLayoutTimer = setTimeout(check, 1_500);
  }
}

export type { Evidence };
