import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Skeleton } from "@/components/ui";

type Stats = {
  available: boolean;
  username: string;
  followers?: number | null;
  fullName?: string | null;
  profilePicUrl?: string | null;
  verified?: boolean;
  private?: boolean;
  fetchedAt?: string;
  checkedAt?: string;
  message?: string;
};

const POLL_MS = 20_000;

export const instagramHandleValid = (raw: string) => {
  const clean = raw.trim().replace(/^@/, "");
  return /^[a-zA-Z0-9._]{1,30}$/.test(clean) && !clean.includes("..") && !clean.endsWith(".");
};

export function formatFollowers(count: number | null | undefined) {
  if (count === null || count === undefined) return "—";
  return new Intl.NumberFormat("pt-BR").format(count);
}

function secondsAgo(iso: string | undefined) {
  if (!iso) return null;
  const diff = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return diff;
}

/**
 * Live follower counter for the @ typed in the form. It reads the public
 * profile through /instagram/:handle, refreshes every 20s and always shows
 * when Instagram refuses the lookup instead of inventing a number.
 */
export function InstagramLive({
  handle,
  onFollowers,
}: {
  handle: string;
  onFollowers?: (followers: number | null) => void;
}) {
  const clean = handle.trim().replace(/^@/, "").toLowerCase();
  const valid = instagramHandleValid(clean);

  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const reported = useRef<number | null | undefined>(undefined);

  useEffect(() => {
    setStats(null);
    setError(null);
    setLoading(false);
    reported.current = undefined;
  }, [clean]);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      try {
        const data = await api<Stats>(`/instagram/${encodeURIComponent(clean)}`, {
          signal: controller.signal,
        });
        if (cancelled) return;
        setStats(data);
        setError(null);
        const followers = data.available ? (data.followers ?? null) : null;
        if (reported.current !== followers) {
          reported.current = followers;
          onFollowers?.(followers);
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof ApiError ? err.message : "Não foi possível consultar o Instagram agora.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    const poll = window.setInterval(() => void load(), POLL_MS);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(poll);
      window.clearInterval(clock);
    };
  }, [clean, valid, attempt]);

  if (!valid) return null;

  if (!stats && loading) {
    return <Skeleton className="mt-2 h-20 w-full rounded-xl" />;
  }

  if (!stats && error) {
    return (
      <div className="mt-2 rounded-xl border border-flame/25 bg-flame/8 px-3 py-2.5 text-[0.7rem] leading-relaxed text-[#ffe0c9]">
        {error}
        <button
          type="button"
          onClick={() => setAttempt((v) => v + 1)}
          className="ml-2 font-semibold underline"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  if (!stats) return null;

  if (!stats.available) {
    return (
      <div className="mt-2 rounded-xl border border-white/10 bg-black/25 px-3 py-2.5">
        <p className="flex items-center gap-1.5 text-[0.72rem] font-semibold text-white/80">
          <Icon name="instagram" className="h-3.5 w-3.5" /> @{stats.username} · seguidores indisponíveis agora
        </p>
        <p className="mt-1 text-[0.68rem] leading-relaxed text-mist">{stats.message}</p>
        <button
          type="button"
          onClick={() => setAttempt((v) => v + 1)}
          className="mt-1.5 text-[0.68rem] font-semibold text-[#d9c2ff] underline"
        >
          Consultar de novo
        </button>
      </div>
    );
  }

  const elapsed = secondsAgo(stats.fetchedAt ?? stats.checkedAt);

  return (
    <div className="mt-2 flex items-center gap-3 rounded-xl border border-violet/25 bg-violet/8 px-3 py-2.5">
      {stats.profilePicUrl ? (
        <img
          src={stats.profilePicUrl}
          alt={`Foto de @${stats.username}`}
          className="h-10 w-10 rounded-full border border-white/15 object-cover"
          referrerPolicy="no-referrer"
        />
      ) : (
        <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/12 bg-black/30">
          <Icon name="instagram" className="h-4 w-4 text-[#d9c2ff]" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate text-[0.72rem] font-semibold">
          @{stats.username}
          {stats.verified && (
            <span title="Perfil verificado" className="text-[#5ab8ff]">
              ✔
            </span>
          )}
          {stats.private && <span className="chip chip-muted !px-1.5 !py-0 !text-[0.55rem]">privado</span>}
        </p>
        <p className="font-display text-lg font-bold leading-tight">
          {formatFollowers(stats.followers)}
          <span className="ml-1 text-[0.62rem] font-medium uppercase tracking-[0.08em] text-mist">seguidores</span>
        </p>
        <p className="text-[0.6rem] text-mist">
          {loading
            ? "Atualizando…"
            : elapsed === null
              ? "Consulta pública do Instagram"
              : `Atualizado há ${elapsed < 5 ? "instantes" : `${elapsed}s`} · atualiza a cada ${POLL_MS / 1000}s`}
          <span className="mx-1">·</span>
          <button type="button" onClick={() => setAttempt((v) => v + 1)} className="underline">
            atualizar
          </button>
        </p>
      </div>
      <span className="relative flex h-2 w-2 shrink-0" title="Atualização automática">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/70" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
      </span>
    </div>
  );
}
