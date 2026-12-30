import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";

/* ---------------------------------- button --------------------------------- */

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "soft" | "danger" | "link";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  block?: boolean;
  icon?: string;
  iconRight?: string;
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  block = false,
  icon,
  iconRight,
  className = "",
  children,
  disabled,
  ...rest
}: ButtonProps) {
  const variants: Record<string, string> = {
    primary: "btn-primary",
    ghost: "btn-ghost",
    soft: "btn-soft",
    danger: "btn-danger",
    link: "bg-transparent text-bark/80 hover:text-bark px-0",
  };
  const sizes: Record<string, string> = { sm: "btn-sm", md: "", lg: "btn-lg" };
  return (
    <button
      className={`btn ${variants[variant]} ${sizes[size]} ${block ? "btn-block" : ""} ${className}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner className="h-4 w-4" /> : icon ? <Icon name={icon} className="h-4 w-4" /> : null}
      {children}
      {iconRight && !loading ? <Icon name={iconRight} className="h-4 w-4" /> : null}
    </button>
  );
}

export function Spinner({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/* ---------------------------------- fields --------------------------------- */

export function Field({
  label,
  hint,
  error,
  children,
  className = "",
  htmlFor,
}: {
  label?: string;
  hint?: string;
  error?: string | null;
  children: ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <div className={className}>
      {label && (
        <label className="label" htmlFor={htmlFor}>
          {label}
        </label>
      )}
      {children}
      {hint && !error && <p className="mt-1.5 text-[0.72rem] text-mist">{hint}</p>}
      {error && <p className="mt-1.5 text-[0.72rem] text-pink">{error}</p>}
    </div>
  );
}

export const Input = (props: React.InputHTMLAttributes<HTMLInputElement>) => (
  <input {...props} className={`field ${props.className ?? ""}`} />
);

export const Textarea = (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea {...props} className={`field ${props.className ?? ""}`} />
);

export const Select = (props: React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...props} className={`field ${props.className ?? ""}`} />
);

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="switch"
    >
      <span className="switch-track" data-on={checked}>
        <span className="switch-thumb" />
      </span>
      {label && <span className="switch-text">{label}</span>}
    </button>
  );
}

/* ---------------------------------- modal ---------------------------------- */

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  hideClose = false,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  hideClose?: boolean;
}) {
  const [visible, setVisible] = useState(open);
  const panelRef = useRef<HTMLDivElement>(null);

  // Mantém o modal montado durante a animação de saída.
  useEffect(() => {
    if (open) {
      setVisible(true);
      return;
    }
    if (!visible) return;
    const timer = window.setTimeout(() => setVisible(false), 180);
    return () => window.clearTimeout(timer);
  }, [open, visible]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !hideClose) onClose();
    };
    document.addEventListener("keydown", onKey);
    const { body } = document;
    const prevOverflow = body.style.overflow;
    const prevPadding = body.style.paddingRight;
    const gap = window.innerWidth - document.documentElement.clientWidth;
    body.style.overflow = "hidden";
    if (gap > 0) body.style.paddingRight = `${gap}px`;
    return () => {
      document.removeEventListener("keydown", onKey);
      body.style.overflow = prevOverflow;
      body.style.paddingRight = prevPadding;
    };
  }, [open, onClose, hideClose]);

  useEffect(() => {
    if (open) panelRef.current?.focus({ preventScroll: true });
  }, [open]);

  if (!visible) return null;
  if (typeof document === "undefined") return null;
  const closing = !open;

  // Portal no <body>: qualquer ancestral com transform/filter (ex.: a animação
  // de entrada do painel) deixaria de ser a viewport de referência do fixed.
  return createPortal(
    <div className="modal-root" data-closing={closing ? "true" : "false"}>
      <div className="modal-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-describedby={description ? "modal-description" : undefined}
        tabIndex={-1}
        data-size={size}
        data-closing={closing ? "true" : "false"}
        className="modal-panel"
      >
        {(title || description) && (
          <div className="modal-head">
            <div className="min-w-0">
              {title && <h3 className="font-display text-xl font-bold tracking-tight">{title}</h3>}
              {description && (
                <p id="modal-description" className="mt-1 text-sm leading-relaxed text-mist">
                  {description}
                </p>
              )}
            </div>
            {!hideClose && (
              <button
                type="button"
                onClick={onClose}
                className="shrink-0 rounded-full border border-vetiver/10 bg-vetiver/5 p-2 text-bark/70 transition hover:bg-vetiver/10 hover:text-bark"
                aria-label="Fechar"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ---------------------------------- misc ----------------------------------- */

export function Chip({
  children,
  tone = "",
  className = "",
}: {
  children: ReactNode;
  tone?: string;
  className?: string;
}) {
  return <span className={`chip ${tone} ${className}`}>{children}</span>;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}

export function EmptyState({
  icon = "box",
  title,
  description,
  action,
}: {
  icon?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-vetiver/12 bg-vetiver/[0.02] px-6 py-14 text-center">
      <div className="mb-3 rounded-2xl border border-vetiver/10 bg-vetiver/5 p-3 text-bark/60">
        <Icon name={icon} className="h-6 w-6" />
      </div>
      <h4 className="font-display text-base font-semibold">{title}</h4>
      {description && <p className="mt-1.5 max-w-sm text-sm text-mist">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function SectionHead({
  eyebrow,
  title,
  description,
  action,
  align = "left",
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: string;
  action?: ReactNode;
  align?: "left" | "center";
}) {
  return (
    <div
      className={`mb-8 flex flex-col gap-4 sm:mb-10 ${
        align === "center" ? "items-center text-center" : "sm:flex-row sm:items-end sm:justify-between"
      }`}
    >
      <div className={align === "center" ? "max-w-2xl" : "max-w-2xl"}>
        {eyebrow && <p className="eyebrow mb-3">{eyebrow}</p>}
        <h2 className="display text-3xl sm:text-4xl lg:text-[2.75rem]">{title}</h2>
        {description && <p className="mt-3 text-sm leading-relaxed text-mist sm:text-base">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function CopyButton({ value, label = "Copiar" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      icon={copied ? "check" : "copy"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        } catch {}
      }}
    >
      {copied ? "Copiado" : label}
    </Button>
  );
}

export function Alert({
  tone = "info",
  children,
  className = "",
}: {
  tone?: "info" | "warning" | "success" | "danger";
  children: ReactNode;
  className?: string;
}) {
  const tones = {
    info: "border-violet/30 bg-violet/10 text-[#3f4d39]",
    warning: "border-flame/35 bg-flame/10 text-[#59431c]",
    success: "border-vetiver/30 bg-vetiver/10 text-[#2f6b4f]",
    danger: "border-pink/35 bg-pink/10 text-[#3f4d39]",
  };
  const icons = { info: "info", warning: "warning", success: "checkCircle", danger: "warning" };
  return (
    <div className={`flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm ${tones[tone]} ${className}`}>
      <Icon name={icons[tone]} className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="leading-relaxed">{children}</div>
    </div>
  );
}
