import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, money } from "@/lib/api";
import { useToast } from "@/lib/store";
import { Icon } from "@/components/icons";
import { Alert, Button, Field, Input, Modal, Skeleton } from "@/components/ui";

export function useAdminData<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const result = await api<T>(path);
      setData(result);
      setError(null);
      return result;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Falha ao carregar dados.");
      return null;
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, setData, loading, error, reload };
}

export function AdminSection({
  title,
  description,
  action,
  children,
  className = "",
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card overflow-hidden ${className}`}>
      <div className="flex flex-col gap-3 border-b border-vetiver/8 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
            <span className="h-1.5 w-1.5 rounded-full bg-gradient-to-br from-violet to-pink" aria-hidden="true" />
            {title}
          </h2>
          {description && <p className="mt-0.5 pl-3.5 text-[0.72rem] text-mist">{description}</p>}
        </div>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function AdminLoading({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-16 w-full rounded-xl" />
      ))}
    </div>
  );
}

export function AdminError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Alert tone="danger">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span>{message}</span>
        {onRetry && (
          <button onClick={onRetry} className="text-xs font-semibold text-bark underline">
            Tentar novamente
          </button>
        )}
      </div>
    </Alert>
  );
}

export function Toolbar({ children }: { children: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-center gap-2">{children}</div>;
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = "default",
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: string;
  tone?: "default" | "violet" | "pink" | "flame" | "green";
}) {
  const tones: Record<string, string> = {
    default: "from-white/8 to-white/[0.02] text-bark/70",
    violet: "from-violet/25 to-violet/5 text-[#3f4d39]",
    pink: "from-pink/25 to-pink/5 text-[#3f4d39]",
    flame: "from-flame/25 to-flame/5 text-[#59431c]",
    green: "from-vetiver/20 to-vetiver/5 text-[#2f6b4f]",
  };
  return (
    <div className="card group relative overflow-hidden p-4 transition hover:border-vetiver/15 hover:bg-vetiver/[0.045]">
      <span
        className={`pointer-events-none absolute -right-8 -top-10 h-24 w-24 rounded-full bg-gradient-to-br ${tones[tone]} opacity-40 blur-2xl transition group-hover:opacity-70`}
        aria-hidden="true"
      />
      <div className="relative flex items-start justify-between gap-3">
        <p className="text-[0.66rem] font-semibold uppercase tracking-[0.1em] text-mist">{label}</p>
        {icon && (
          <span
            className={`flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br ring-1 ring-inset ring-vetiver/10 ${tones[tone]}`}
          >
            <Icon name={icon} className="h-4 w-4" />
          </span>
        )}
      </div>
      <p className="relative mt-3 font-display text-2xl font-bold leading-none tracking-tight tabular-nums">
        {value}
      </p>
      {hint && <p className="relative mt-1.5 text-[0.68rem] text-mist">{hint}</p>}
    </div>
  );
}

export function Bars({
  data,
  labelFormat,
  tone = "from-violet to-pink",
}: {
  data: { label: string; value: number }[];
  labelFormat?: (value: number) => string;
  tone?: string;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  if (data.length === 0) return <p className="py-8 text-center text-xs text-mist">Sem dados no período.</p>;
  return (
    <div className="flex h-40 items-stretch gap-1.5">
      {data.map((d, i) => (
        <div key={`${d.label}-${i}`} className="group flex min-w-0 flex-1 flex-col items-center gap-1.5">
          <div className="relative flex w-full flex-1 items-end">
            <div
              className={`w-full rounded-t bg-gradient-to-t ${tone} transition-all group-hover:opacity-80`}
              style={{ height: `${Math.max(3, (d.value / max) * 100)}%` }}
              title={`${d.label}: ${labelFormat ? labelFormat(d.value) : d.value}`}
            />
          </div>
          <span className="w-full truncate text-center text-[0.55rem] text-mist">
            {d.label.slice(5)}
          </span>
        </div>
      ))}
    </div>
  );
}

export function LineChart({ data }: { data: { label: string; value: number }[] }) {
  if (data.length < 2) return <p className="py-8 text-center text-xs text-mist">Sem dados no período.</p>;
  const max = Math.max(1, ...data.map((d) => d.value));
  const points = data
    .map((d, i) => `${(i / (data.length - 1)) * 100},${40 - (d.value / max) * 36}`)
    .join(" ");
  return (
    <div>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-32 w-full overflow-visible">
        <defs>
          <linearGradient id="lineGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#5a6b4f" />
            <stop offset="100%" stopColor="#47573e" />
          </linearGradient>
        </defs>
        <polyline
          points={`0,40 ${points} 100,40`}
          fill="rgba(90,107,79,.16)"
          stroke="none"
        />
        <polyline points={points} fill="none" stroke="url(#lineGrad)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-2 flex justify-between text-[0.58rem] text-mist">
        <span>{data[0].label}</span>
        <span>{data[data.length - 1].label}</span>
      </div>
    </div>
  );
}

/** Money text input that keeps the pt-BR comma format. */
export function MoneyInput({
  value,
  onChange,
  placeholder,
  id,
  allowEmpty = false,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  id?: string;
  allowEmpty?: boolean;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-mist">R$</span>
      <input
        id={id}
        className="field pl-9"
        inputMode="decimal"
        value={value}
        placeholder={placeholder ?? "0,00"}
        onChange={(e) => {
          const clean = e.target.value.replace(/[^\d,.]/g, "");
          onChange(clean);
        }}
      />
    </div>
  );
}

export const centsToInput = (cents: number | null | undefined) => {
  if (cents === null || cents === undefined) return "";
  const val = cents / 100;
  // Custos fracionários (ex.: visualizações) precisam de mais casas decimais.
  const decimals = cents !== Math.trunc(cents) ? 3 : 2;
  return val.toFixed(decimals).replace(".", ",");
};

/**
 * Confirmation popup for sensitive admin actions. Each action asks its own
 * question and lists what will change, so the operator confirms the intent
 * instead of a generic "are you sure?". High-risk actions can require typing
 * a word (e.g. the record code) before the confirm button unlocks.
 */
export function ConfirmAction({
  open,
  title,
  question,
  consequences = [],
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  variant = "danger",
  confirmWord,
  onClose,
  onConfirm,
  children,
}: {
  open: boolean;
  title: string;
  question: string;
  consequences?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "soft";
  confirmWord?: string;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    if (open) setTyped("");
  }, [open]);

  const blocked = !!confirmWord && typed.trim().toUpperCase() !== confirmWord.toUpperCase();

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      size="sm"
      footer={
        <div>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={variant}
            loading={busy}
            disabled={blocked}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <p className="text-sm leading-relaxed text-bark/85">{question}</p>

      {consequences.length > 0 && (
        <ul className="mt-3 space-y-1.5 rounded-xl border border-vetiver/8 bg-vetiver/5 p-3">
          {consequences.map((item) => (
            <li key={item} className="flex gap-2 text-[0.72rem] leading-relaxed text-mist">
              <span className="mt-0.5 text-pink">•</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      )}

      {children && <div className="mt-3">{children}</div>}

      {confirmWord && (
        <div className="mt-3">
          <Field
            label={`Digite ${confirmWord} para liberar a confirmação`}
            htmlFor="confirm-word"
          >
            <Input
              id="confirm-word"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={confirmWord}
              autoComplete="off"
            />
          </Field>
        </div>
      )}
    </Modal>
  );
}

export function useSaver() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const save = async (key: string, fn: () => Promise<unknown>, success = "Alterações salvas.") => {
    setBusy(key);
    try {
      await fn();
      toast(success, "success");
      return true;
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : "Não foi possível salvar.";
      toast(message, "error");
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, save };
}

export const moneyOrDash = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : money(value);
