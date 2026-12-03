/**
 * Feedback visual independente.
 *
 * Aplica classes `uie-*` por tempo limitado em elementos já existentes; não
 * escreve estilos inline, não esconde conteúdo e não altera o resultado das
 * operações. O CSS é injetado uma única vez, usa `currentColor` para respeitar a
 * identidade visual, intensidade configurável e desliga movimento quando o
 * usuário pede movimento reduzido. `uninstall()` remove tudo.
 */

import type { UIEConfig } from "./config";
import type { ResponseId } from "./selector";

const STYLE_ID = "uie-visual-feedback";

const RESPONSE_CLASS: Record<ResponseId, string> = {
  press: "uie-press",
  tap: "uie-tap",
  hover: "uie-hover",
  focus: "uie-focus",
  success: "uie-success",
  error: "uie-error",
  none: "",
};

const ALL_CLASSES = Object.values(RESPONSE_CLASS).filter(Boolean);

const CSS = `
.uie-press { filter: brightness(calc(1 + 0.06 * var(--uie-intensity, 0.7))); transition: filter 120ms ease-out; }
.uie-tap { opacity: calc(1 - 0.05 * var(--uie-intensity, 0.7)); transition: opacity 120ms ease-out; }
.uie-hover { box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 22%, transparent); }
.uie-focus { outline: 2px solid color-mix(in srgb, currentColor 70%, transparent); outline-offset: 2px; }
.uie-success { box-shadow: 0 0 0 2px color-mix(in srgb, #34d399 60%, transparent); }
.uie-error { box-shadow: 0 0 0 2px color-mix(in srgb, #f12f9b 60%, transparent); }
@media (prefers-reduced-motion: reduce) {
  .uie-press, .uie-tap, .uie-hover { filter: none; opacity: 1; box-shadow: none; transition: none; }
}
`;

const reducedMotion = (): boolean => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
};

export class VisualFeedback {
  private config: UIEConfig;
  private timers = new Map<Element, ReturnType<typeof setTimeout>>();

  constructor(config: UIEConfig) {
    this.config = config;
  }

  update(config: UIEConfig): void {
    this.config = config;
    this.setIntensity();
  }

  install(): void {
    if (typeof document === "undefined") return;
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    this.setIntensity();
  }

  uninstall(): void {
    if (typeof document === "undefined") return;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    document.querySelectorAll(ALL_CLASSES.map((name) => `.${name}`).join(",")).forEach((element) => {
      element.classList.remove(...ALL_CLASSES);
    });
    document.getElementById(STYLE_ID)?.remove();
  }

  /** Aplica uma resposta ao elemento. Efeitos móveis são ignorados com movimento reduzido. */
  apply(element: Element | null, id: ResponseId, ms?: number): void {
    if (!element || id === "none" || typeof element.classList === "undefined") return;
    if (reducedMotion() && (id === "press" || id === "tap" || id === "hover")) return;

    const className = RESPONSE_CLASS[id];
    if (!className) return;

    element.classList.add(className);

    const duration = ms ?? (id === "focus" ? 1200 : id === "hover" ? 0 : 200);
    if (duration <= 0) return;

    const existing = this.timers.get(element);
    if (existing !== undefined) clearTimeout(existing);
    this.timers.set(
      element,
      setTimeout(() => {
        element.classList.remove(className);
        this.timers.delete(element);
      }, duration),
    );
  }

  clear(element: Element | null, id: ResponseId): void {
    if (!element || id === "none") return;
    const className = RESPONSE_CLASS[id];
    if (className) element.classList.remove(className);
  }

  /** Resposta de sucesso/erro para uso explícito da aplicação. */
  flash(tone: "success" | "error", element?: Element | null): void {
    if (!this.config.feedback.flash) return;
    const target = element ?? (typeof document !== "undefined" ? document.body : null);
    this.apply(target, tone, 600);
  }

  private setIntensity(): void {
    if (typeof document === "undefined") return;
    try {
      document.documentElement.style.setProperty("--uie-intensity", String(this.config.intensity));
    } catch {
      // ambiente sem style: ignora
    }
  }
}
