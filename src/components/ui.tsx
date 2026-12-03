import { useEffect, useState, type ReactNode } from "react";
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
    link: "bg-transparent text-white/80 hover:text-white px-0",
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
    <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs text-white/75">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors ${
          checked ? "border-violet/60 bg-violet/70" : "border-white/15 bg-white/10"
        }`}
      >
        <span
          className={`absolute top-0.5 h-4.5 w-4.5 rounded-full bg-white transition-transform ${
            checked ? "translate-x-5.5" : "translate-x-0.5"
          }`}
          style={{ height: 18, width: 18, transform: `translateX(${checked ? 22 : 2}px)` }}
        />
      </button>
      {label}
    </label>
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
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  const widths = { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-2xl", xl: "max-w-4xl" };

  return (
    <div className="fixed inset-0 z-100 flex items-end justify-center p-0 sm:items-center sm:p-6">
      <div
        className="absolute inset-0 bg-ink/80 backdrop-blur-md"
        onClick={onClose}
        style={{ animation: "fadeUp .2s ease both" }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative z-10 w-full ${widths[size]} overflow-hidden rounded-t-3xl border border-white/12 bg-[#100a1e] shadow-[0_40px_120px_-30px_rgba(129,46,255,.6)] sm:rounded-3xl`}
        style={{ animation: "fadeUp .28s cubic-bezier(.22,.61,.36,1) both" }}
      >
        <div className="max-h-[85vh] overflow-y-auto p-6 sm:p-7">
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              {title && <h3 className="font-display text-xl font-bold tracking-tight">{title}</h3>}
              {description && <p className="mt-1 text-sm text-mist">{description}</p>}
            </div>
            <button
              onClick={onClose}
              className="rounded-full border border-white/10 bg-white/5 p-2 text-white/70 transition hover:bg-white/10 hover:text-white"
              aria-label="Fechar"
            >
              <Icon name="close" className="h-4 w-4" />
            </button>
          </div>
          {children}
        </div>
        {footer && <div className="border-t border-white/8 bg-black/20 px-6 py-4 sm:px-7">{footer}</div>}
      </div>
    </div>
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
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/12 bg-white/[0.02] px-6 py-14 text-center">
      <div className="mb-3 rounded-2xl border border-white/10 bg-white/5 p-3 text-white/60">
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
    info: "border-violet/30 bg-violet/10 text-[#e3d5ff]",
    warning: "border-flame/35 bg-flame/10 text-[#ffe3cd]",
    success: "border-emerald-400/30 bg-emerald-400/10 text-[#c6f7e2]",
    danger: "border-pink/35 bg-pink/10 text-[#ffd6ea]",
  };
  const icons = { info: "info", warning: "warning", success: "checkCircle", danger: "warning" };
  return (
    <div className={`flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm ${tones[tone]} ${className}`}>
      <Icon name={icons[tone]} className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="leading-relaxed">{children}</div>
    </div>
  );
}
