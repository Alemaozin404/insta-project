/**
 * Sensores de interação.
 *
 * Todos os listeners são delegados (documento/janela), passivos e registrados
 * uma única vez. Nada é cancelado ou redirecionado: cliques, toques e navegação
 * seguem exatamente como antes. Eventos de alta frequência passam por throttle e
 * apenas estado operacional é guardado (sem texto digitado nem dados pessoais).
 */

import { createThrottle, type Throttled } from "./performance";
import { isRepeat } from "./analyzer";
import { selectResponse } from "./selector";
import { ContextManager } from "./context";
import { InteractionMemory, type EventKind } from "./memory";
import { VisualFeedback } from "./feedback";
import type { UIEConfig } from "./config";

export type SensorState = {
  pointer: { x: number; y: number; speed: number; direction: "approaching" | "receding" | "idle" };
  scroll: { direction: "up" | "down" | "idle"; speed: number; depth: number };
  lastEvent: string;
  lastAt: number;
};

type Listener = {
  target: EventTarget;
  type: string;
  handler: (event: Event) => void;
  options?: AddEventListenerOptions;
};

const initialState = (): SensorState => ({
  pointer: { x: 0, y: 0, speed: 0, direction: "idle" },
  scroll: { direction: "idle", speed: 0, depth: 0 },
  lastEvent: "",
  lastAt: 0,
});

export class SensorManager {
  private config: UIEConfig;
  private context: ContextManager;
  private memory: InteractionMemory;
  private feedback: VisualFeedback;
  private state: SensorState = initialState();
  private listeners: Listener[] = [];
  private timers: ReturnType<typeof setTimeout>[] = [];
  private moveThrottle: Throttled;
  private scrollThrottle: Throttled;
  private pendingMove: PointerEvent | null = null;
  private hoverTarget: Element | null = null;
  private hoverTimer: ReturnType<typeof setTimeout> | null = null;
  private pointerDistance = Number.POSITIVE_INFINITY;
  private pointerLast = { x: 0, y: 0, at: 0 };
  private scrollLast = { y: 0, at: 0 };
  private touchStartedAt = 0;
  private touchPoints = 0;
  private originalPush: typeof history.pushState | null = null;
  private originalReplace: typeof history.replaceState | null = null;
  private running = false;

  constructor(
    config: UIEConfig,
    context: ContextManager,
    memory: InteractionMemory,
    feedback: VisualFeedback,
  ) {
    this.config = config;
    this.context = context;
    this.memory = memory;
    this.feedback = feedback;
    this.moveThrottle = createThrottle(config.performance.moveIntervalMs);
    this.scrollThrottle = createThrottle(config.performance.scrollIntervalMs);
  }

  /** Aplica configuração em runtime; recria throttles só se os intervalos mudarem. */
  updateConfig(config: UIEConfig): void {
    const moveInterval = this.config.performance.moveIntervalMs;
    const scrollInterval = this.config.performance.scrollIntervalMs;
    this.config = config;

    if (config.performance.moveIntervalMs !== moveInterval) {
      this.moveThrottle.cancel();
      this.moveThrottle = createThrottle(config.performance.moveIntervalMs);
    }
    if (config.performance.scrollIntervalMs !== scrollInterval) {
      this.scrollThrottle.cancel();
      this.scrollThrottle = createThrottle(config.performance.scrollIntervalMs);
    }

    if (!this.running) return;
    if (config.sensors.navigation && !this.originalPush) this.patchHistory();
    if (!config.sensors.navigation && this.originalPush) this.restoreHistory();
  }

  snapshot(): SensorState {
    return {
      pointer: { ...this.state.pointer },
      scroll: { ...this.state.scroll },
      lastEvent: this.state.lastEvent,
      lastAt: this.state.lastAt,
    };
  }

  start(): void {
    if (this.running || typeof window === "undefined" || typeof document === "undefined") return;
    this.running = true;
    this.feedback.install();
    const win = window;

    this.listen(win, "click", (event) => this.onClick(event as MouseEvent), {
      passive: true,
      capture: true,
    });
    this.listen(win, "pointermove", (event) => this.onPointerMove(event as PointerEvent), { passive: true });
    this.listen(win, "pointerover", (event) => this.onPointerOver(event as PointerEvent), { passive: true });
    this.listen(win, "pointerout", (event) => this.onPointerOut(event as PointerEvent), { passive: true });
    this.listen(win, "touchstart", (event) => this.onTouchStart(event as TouchEvent), { passive: true });
    this.listen(win, "touchend", (event) => this.onTouchEnd(event as TouchEvent), { passive: true });
    this.listen(win, "touchcancel", () => this.onTouchCancel(), { passive: true });
    this.listen(win, "scroll", () => this.onScroll(), { passive: true });
    this.listen(win, "keydown", (event) => this.onKeyDown(event as KeyboardEvent), { passive: true });
    this.listen(document, "focusin", (event) => this.onFocusIn(event as FocusEvent), { passive: true });
    this.listen(document, "focusout", (event) => this.onFocusOut(event as FocusEvent), { passive: true });
    this.listen(document, "visibilitychange", () => this.onVisibility());
    this.listen(win, "popstate", () => this.onNavigation());
    this.listen(win, "hashchange", () => this.onNavigation());

    if (this.config.sensors.navigation) this.patchHistory();
    this.context.rebase();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    for (const listener of this.listeners) {
      listener.target.removeEventListener(listener.type, listener.handler, listener.options);
    }
    this.listeners = [];
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    this.moveThrottle.cancel();
    this.scrollThrottle.cancel();
    this.clearHover();
    this.restoreHistory();
    this.feedback.uninstall();
  }

  /* ------------------------------- sensores ------------------------------- */

  private onClick(event: MouseEvent): void {
    if (!this.config.enabled || !this.config.sensors.click || event.button !== 0) return;
    const element = this.interactive(event.target);
    if (!element) return;

    const context = this.context.current();
    const target = this.describe(element);
    const repeated = isRepeat(this.memory, context.section, target, this.config.repeatWindowMs);
    const response = selectResponse(this.memory, context.section, ["press"]);

    // clique repetido não repete o efeito: só registra a interação
    if (!repeated && this.config.feedback.press) {
      this.feedback.apply(element, response, this.config.pressMs);
    }
    this.record("click", element, repeated ? "" : response);
  }

  private onPointerMove(event: PointerEvent): void {
    if (!this.config.enabled || !this.config.sensors.mouse) return;
    this.pendingMove = event;
    this.moveThrottle.run(() => this.processMove());
  }

  private processMove(): void {
    const event = this.pendingMove;
    if (!event) return;
    const now = Date.now();
    const dx = event.clientX - this.pointerLast.x;
    const dy = event.clientY - this.pointerLast.y;
    const dt = now - this.pointerLast.at;
    this.pointerLast = { x: event.clientX, y: event.clientY, at: now };

    let direction: SensorState["pointer"]["direction"] = "idle";
    if (this.hoverTarget) {
      const rect = this.hoverTarget.getBoundingClientRect();
      const distance = Math.hypot(
        event.clientX - (rect.left + rect.width / 2),
        event.clientY - (rect.top + rect.height / 2),
      );
      if (distance !== this.pointerDistance) {
        direction = distance < this.pointerDistance ? "approaching" : "receding";
      }
      this.pointerDistance = distance;
    }

    this.state.pointer = {
      x: event.clientX,
      y: event.clientY,
      speed: dt > 0 ? Math.round((Math.hypot(dx, dy) / dt) * 100) / 100 : 0,
      direction,
    };
  }

  private onPointerOver(event: PointerEvent): void {
    if (!this.config.enabled || !this.config.sensors.hover) return;
    const element = this.interactive(event.target);
    if (!element || element === this.hoverTarget) return;

    this.clearHover();
    this.hoverTarget = element;
    this.pointerDistance = Number.POSITIVE_INFINITY;

    // movimento isolado não confirma intenção: espera permanência no alvo
    this.hoverTimer = setTimeout(() => {
      this.hoverTimer = null;
      const target = this.hoverTarget;
      if (!target || !this.config.enabled) return;
      const response = selectResponse(this.memory, this.context.current().section, ["hover"]);
      if (this.config.feedback.hover) this.feedback.apply(target, response);
      this.record("hover", target, response);
    }, this.config.hoverDwellMs);
  }

  private onPointerOut(event: PointerEvent): void {
    if (!this.hoverTarget) return;
    const next = event.relatedTarget;
    if (next instanceof Node && this.hoverTarget.contains(next)) return;
    this.clearHover();
  }

  private onTouchStart(event: TouchEvent): void {
    if (!this.config.enabled || !this.config.sensors.touch) return;
    this.touchStartedAt = Date.now();
    this.touchPoints = event.touches.length;
    const element = this.interactive(event.target);
    if (element && this.config.feedback.tap) this.feedback.apply(element, "tap", this.config.tapMs);
  }

  private onTouchEnd(event: TouchEvent): void {
    if (!this.config.enabled || !this.config.sensors.touch || !this.touchStartedAt) return;
    const element = this.interactive(event.target);
    this.touchPoints = Math.max(this.touchPoints, 1);
    this.touchStartedAt = 0;
    this.record("tap", element, "tap");
    this.state.lastEvent = this.touchPoints > 1 ? "multi-touch" : "tap";
    this.state.lastAt = Date.now();
  }

  private onTouchCancel(): void {
    this.touchStartedAt = 0;
    this.touchPoints = 0;
  }

  private onScroll(): void {
    if (!this.config.enabled || !this.config.sensors.scroll) return;
    this.scrollThrottle.run(() => this.processScroll());
  }

  private processScroll(): void {
    const now = Date.now();
    const y = window.scrollY;
    const delta = y - this.scrollLast.y;
    const dt = now - this.scrollLast.at;
    this.scrollLast = { y, at: now };
    const height = Math.max(document.documentElement.scrollHeight - window.innerHeight, 1);
    this.state.scroll = {
      direction: delta > 0 ? "down" : delta < 0 ? "up" : "idle",
      speed: dt > 0 ? Math.round((Math.abs(delta) / dt) * 100) / 100 : 0,
      depth: Math.min(1, Math.round((y / height) * 100) / 100),
    };
    this.record("scroll", null, "");
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (!this.config.enabled || !this.config.sensors.keyboard) return;
    const element = this.interactive(event.target);
    // só a categoria da tecla é registrada — nunca o caractere digitado
    const label = event.key.length === 1 ? "char" : event.key;
    this.record("key", element, "");
    this.state.lastEvent = `key:${label}`;
    this.state.lastAt = Date.now();
  }

  private onFocusIn(event: FocusEvent): void {
    if (!this.config.enabled || !this.config.sensors.focus) return;
    const element = this.interactive(event.target);
    if (!element) return;
    let keyboardFocus = false;
    try {
      keyboardFocus = element.matches(":focus-visible");
    } catch {
      keyboardFocus = false;
    }
    if (keyboardFocus && this.config.feedback.focus) this.feedback.apply(element, "focus");
    this.record("focus", element, keyboardFocus ? "focus" : "");
  }

  private onFocusOut(event: FocusEvent): void {
    if (!this.config.enabled || !this.config.sensors.focus) return;
    this.record("blur", this.interactive(event.target), "");
  }

  private onVisibility(): void {
    if (!this.config.enabled || !this.config.sensors.visibility) return;
    const visible = document.visibilityState === "visible";
    this.record("visibility", null, "");
    this.state.lastEvent = visible ? "visible" : "hidden";
    this.state.lastAt = Date.now();
    if (visible) this.context.rebase();
  }

  private onNavigation(): void {
    if (!this.running || !this.config.sensors.navigation) return;
    this.clearHover();
    this.record("navigation", null, "");
    this.state.lastEvent = "navigation";
    this.state.lastAt = Date.now();
  }

  /* ------------------------------- internos ------------------------------- */

  private listen(
    target: EventTarget,
    type: string,
    handler: (event: Event) => void,
    options?: AddEventListenerOptions,
  ): void {
    target.addEventListener(type, handler, options);
    this.listeners.push({ target, type, handler, options });
  }

  private interactive(target: EventTarget | null): Element | null {
    if (!(target instanceof Element)) return null;
    const found = target.closest(this.config.interactiveSelector);
    if (!found || this.ignored(found)) return null;
    return found;
  }

  private ignored(element: Element): boolean {
    try {
      return !!element.closest(this.config.ignoreSelector);
    } catch {
      return false;
    }
  }

  private describe(element: Element | null): string {
    if (!element) return "document";
    return [element.tagName.toLowerCase(), element.getAttribute("role"), element.getAttribute("data-uie-action")]
      .filter(Boolean)
      .join(":");
  }

  private record(kind: EventKind, element: Element | null, response = ""): void {
    const now = Date.now();
    const change = this.context.changed();
    if (change.changed && change.kind !== "none") {
      this.memory.add({
        kind: change.kind === "tab" ? "tab" : "navigation",
        at: now,
        section: change.context.section,
        tab: change.context.tab,
        target: "context",
        response: "",
      });
    }
    this.memory.add({
      kind,
      at: now,
      section: change.context.section,
      tab: change.context.tab,
      target: this.describe(element),
      response,
    });
    if (!response) {
      this.state.lastEvent = kind;
      this.state.lastAt = now;
    }
  }

  private clearHover(): void {
    if (this.hoverTimer !== null) {
      clearTimeout(this.hoverTimer);
      this.hoverTimer = null;
    }
    if (this.hoverTarget) this.feedback.clear(this.hoverTarget, "hover");
    this.hoverTarget = null;
    this.pointerDistance = Number.POSITIVE_INFINITY;
  }

  private patchHistory(): void {
    if (typeof window === "undefined" || this.originalPush) return;
    const history = window.history;
    const push = history.pushState;
    const replace = history.replaceState;
    this.originalPush = push;
    this.originalReplace = replace;
    const notify = () => this.onNavigation();

    history.pushState = function patchedPush(this: History, ...args: Parameters<History["pushState"]>) {
      push.apply(this, args);
      notify();
    } as typeof history.pushState;

    history.replaceState = function patchedReplace(this: History, ...args: Parameters<History["replaceState"]>) {
      replace.apply(this, args);
      notify();
    } as typeof history.replaceState;
  }

  private restoreHistory(): void {
    if (typeof window === "undefined") return;
    if (this.originalPush) window.history.pushState = this.originalPush;
    if (this.originalReplace) window.history.replaceState = this.originalReplace;
    this.originalPush = null;
    this.originalReplace = null;
  }
}
