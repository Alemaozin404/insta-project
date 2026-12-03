/**
 * Monitor de atividade do usuário.
 *
 * Reutiliza os eventos do UIIE (cliques, foco, navegação, abas) para não
 * duplicar listeners. A única observação nova é a de formulário (input/change/
 * submit), passiva e sem ler valores: só conta campos distintos, nunca conteúdo.
 *
 * Tudo é em RAM, limitado por janelas de tempo. Nada é enviado a servidor.
 */

import type { InteractionRecord } from "@/lib/uie";
import type { FormSignal, ProcessSignal, Signals } from "./types";

type FormState = {
  element: Element | null;
  section: string;
  fields: Set<string>;
  startedAt: number;
  lastInputAt: number;
  submitted: boolean;
};

export type ProcessDefinition = {
  id: string;
  label: string;
  steps: string[];
  step: () => number;
  active: () => boolean;
};

export type ActivityConfig = {
  rapidClickWindowMs: number;
  oscillationWindowMs: number;
  focusLoopWindowMs: number;
  abandonDelayMs: number;
};

function requiredLabels(form: Element): string[] {
  const labels: string[] = [];
  try {
    const fields = form.querySelectorAll<HTMLElement>("[required]");
    for (const field of fields) {
      if (labels.length >= 5) break;
      if (field.getAttribute("type") === "hidden") continue;
      const label =
        field.getAttribute("aria-label") ||
        field.getAttribute("placeholder") ||
        (field.id && typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? document.querySelector(`label[for="${CSS.escape(field.id)}"]`)?.textContent
          : "") ||
        (field.hasAttribute("name") ? field.getAttribute("name") ?? "" : "");
      const text = label.replace(/\s+/g, " ").trim();
      if (text && text.length <= 40 && !labels.includes(text)) labels.push(text);
    }
  } catch {
    return [];
  }
  return labels;
}

export function repeatedTarget(
  clicks: { target: string; at: number }[],
  now: number,
  windowMs: number,
): { target: string; count: number } {
  const recent = clicks.filter((click) => click.at >= now - windowMs);
  const counts = new Map<string, number>();
  for (const click of recent) counts.set(click.target, (counts.get(click.target) ?? 0) + 1);
  let best = { target: "", count: 0 };
  for (const [target, count] of counts) {
    if (count > best.count) best = { target, count };
  }
  return best;
}

export class ActivityMonitor {
  private config: ActivityConfig;
  private section = "app";
  private sectionEnterAt = 0;
  private pageEnterAt = 0;
  private lastActivityAt = 0;
  private clicks: { target: string; at: number }[] = [];
  private switches: number[] = [];
  private focusTimes: number[] = [];
  private form: FormState = {
    element: null,
    section: "app",
    fields: new Set(),
    startedAt: 0,
    lastInputAt: 0,
    submitted: false,
  };
  private processes = new Map<string, ProcessDefinition>();
  private listeners: { type: string; handler: (event: Event) => void }[] = [];
  private running = false;

  constructor(config: ActivityConfig, now: () => number = () => Date.now()) {
    this.config = config;
    this.now = now;
    this.sectionEnterAt = this.now();
    this.pageEnterAt = this.sectionEnterAt;
    this.lastActivityAt = this.sectionEnterAt;
  }

  private readonly now: () => number;

  start(): void {
    if (this.running || typeof document === "undefined") return;
    this.running = true;

    const onInput = (event: Event) => this.onFormActivity(event, false);
    const onSubmit = (event: Event) => this.onFormActivity(event, true);
    const onFocusIn = (event: Event) => this.onFormFocus(event, true);
    const onFocusOut = (event: Event) => this.onFormFocus(event, false);

    const bind = (type: string, handler: (event: Event) => void) =>
      this.bindListener(document, type, handler);

    bind("input", onInput);
    bind("change", onInput);
    bind("submit", onSubmit);
    bind("focusin", onFocusIn);
    bind("focusout", onFocusOut);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    for (const listener of this.listeners) {
      document.removeEventListener(listener.type, listener.handler, true);
    }
    this.listeners = [];
    this.processes.clear();
    this.clicks = [];
    this.switches = [];
    this.focusTimes = [];
    this.form = { element: null, section: this.section, fields: new Set(), startedAt: 0, lastInputAt: 0, submitted: false };
  }

  registerProcess(definition: ProcessDefinition): () => void {
    this.processes.set(definition.id, definition);
    return () => this.processes.delete(definition.id);
  }

  /** Ingestão de atividade já observada pelo UIIE (sem novos listeners). */
  ingest(record: InteractionRecord): void {
    const now = record.at;
    this.lastActivityAt = Math.max(this.lastActivityAt, now);

    if (record.section && record.section !== this.section) {
      this.section = record.section;
      this.sectionEnterAt = now;
      this.switches.push(now);
      // formulário de outra seção não é continuado aqui: evita alerta fora de contexto
      if (this.form.element && this.form.section !== record.section && !this.form.submitted) {
        this.form.element = null;
        this.form.fields.clear();
      }
      this.form.section = record.section;
    }

    if (record.kind === "click" || record.kind === "tap") {
      this.clicks.push({ target: record.target || "document", at: now });
    }
    if (record.kind === "focus") {
      this.focusTimes.push(now);
    }
  }

  setSection(section: string, at = this.now()): void {
    if (!section || section === this.section) return;
    if (this.section) this.switches.push(at);
    this.section = section;
    this.sectionEnterAt = at;
    this.lastActivityAt = Math.max(this.lastActivityAt, at);
  }

  signals(
    errors: Signals["errors"],
    now = this.now(),
  ): Signals {
    const visible = typeof document === "undefined" || document.visibilityState === "visible";
    const clicks = this.clicks.filter((click) => click.at >= now - this.config.rapidClickWindowMs);
    const repeated = repeatedTarget(clicks, now, this.config.rapidClickWindowMs);
    const switches = this.switches.filter((at) => at >= now - this.config.oscillationWindowMs);
    const focusTimes = this.focusTimes.filter((at) => at >= now - this.config.focusLoopWindowMs);

    return {
      now,
      page: typeof window === "undefined" ? "" : window.location.pathname,
      section: this.section,
      tab: this.section,
      visible,
      dwellMs: Math.max(0, now - this.sectionEnterAt),
      idleMs: Math.max(0, now - this.lastActivityAt),
      lastActivityAt: this.lastActivityAt,
      repeatedClicks: repeated,
      sectionSwitches: Math.max(0, switches.length - 1),
      focusLoops: focusTimes.length,
      form: this.formSignal(now),
      errors,
      process: this.processSignal(),
    };
  }

  private formSignal(now: number): FormSignal {
    const element = this.form.element;
    const active =
      element !== null &&
      typeof HTMLElement !== "undefined" &&
      typeof document !== "undefined" &&
      element instanceof HTMLElement &&
      element.contains(document.activeElement);
    const dirty = this.form.fields.size > 0;
    const abandoned =
      !!element &&
      dirty &&
      !this.form.submitted &&
      !active &&
      now - this.form.lastInputAt >= this.config.abandonDelayMs;
    return {
      active,
      dirty,
      abandoned,
      submitted: this.form.submitted,
      fields: this.form.fields.size,
      lastInputAt: this.form.lastInputAt,
      startedAt: this.form.startedAt,
      requiredLabels:
        element && typeof Element !== "undefined" && element instanceof Element
          ? requiredLabels(element)
          : [],
    };
  }

  private processSignal(): ProcessSignal | null {
    for (const definition of this.processes.values()) {
      try {
        const index = definition.step();
        const active = definition.active();
        const interrupted = !active && index > 0 && index < definition.steps.length - 1;
        if (interrupted) {
          return {
            id: definition.id,
            label: definition.label,
            step: definition.steps[index] ?? null,
            interrupted: true,
          };
        }
      } catch {
        /* definição com defeito não interrompe o monitor */
      }
    }
    return null;
  }

  private onFormActivity(event: Event, submit: boolean): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const field = target.closest("input,select,textarea");
    const form = field?.closest("form") ?? (target instanceof HTMLFormElement ? target : null);
    if (!form) return;

    if (submit) {
      if (form === this.form.element) this.form.submitted = true;
      return;
    }

    if (form !== this.form.element) {
      this.form = {
        element: form,
        section: this.section,
        fields: new Set(),
        startedAt: this.now(),
        lastInputAt: this.now(),
        submitted: false,
      };
    }
    // guarda apenas o nome do campo (contrato), nunca o valor digitado
    if (field && field.hasAttribute("name")) this.form.fields.add(field.getAttribute("name") ?? "");
    this.form.lastInputAt = this.now();
    this.lastActivityAt = this.now();
  }

  private onFormFocus(event: Event, entering: boolean): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const field = target.closest("input,select,textarea");
    if (!field) {
      if (!entering && this.form.element && this.form.element === target.closest("form")) return;
      return;
    }
    const form = field.closest("form");
    if (!form) return;
    if (entering && form !== this.form.element) {
      this.form = {
        element: form,
        section: this.section,
        fields: new Set(),
        startedAt: this.now(),
        lastInputAt: this.now(),
        submitted: false,
      };
    }
  }

  private bindListener(target: EventTarget, type: string, handler: (event: Event) => void): void {
    target.addEventListener(type, handler, { passive: true, capture: true });
    this.listeners.push({ type, handler });
  }
}
