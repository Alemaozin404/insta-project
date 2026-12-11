import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "@/components/icons";
import { getUMEE, type UmeeSnapshot } from "./engine";

const ICONS: Record<string, "crown" | "checkCircle" | "spark"> = {
  achievement: "crown",
  level: "spark",
  challenge: "checkCircle",
};

export function UmeeHost() {
  const engine = getUMEE();
  const [snapshot, setSnapshot] = useState<UmeeSnapshot | null>(() => engine?.snapshot() ?? null);

  useEffect(() => {
    if (!engine) return;
    const sync = () => setSnapshot(engine.snapshot());
    sync();
    return engine.subscribe(sync);
  }, [engine]);

  const item = snapshot?.queue[0] ?? null;

  useEffect(() => {
    if (!item || !engine) return;
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // sem animação; o cartão permanece legível
    }
    const timer = window.setTimeout(() => engine.dismiss(item.id), 7_000);
    return () => window.clearTimeout(timer);
  }, [item?.id, engine]);

  if (!engine || !snapshot?.state || !item) return null;
  if (!snapshot.state.enabled || !snapshot.state.preferences.notifications) return null;

  return (
    <div className="fixed inset-x-3 top-20 z-80 sm:inset-x-auto sm:right-4 sm:w-[21rem]" role="status" aria-live="polite">
      <div
        className="relative flex items-start gap-3 overflow-hidden rounded-2xl border border-violet/40 bg-[#140c26]/95 p-3.5 shadow-[0_25px_70px_-20px_rgba(129,46,255,.65)] backdrop-blur-xl"
        style={{ animation: "floatIn .3s cubic-bezier(.22,.61,.36,1) both" }}
      >
        <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-pink/80 to-transparent" />
        <span className="pointer-events-none absolute -left-6 -top-8 h-20 w-20 rounded-full bg-violet/30 blur-2xl" />
        <span className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet to-pink text-white ring-1 ring-white/25 shadow-[0_10px_24px_-12px_rgba(241,47,155,.95)]">
          <Icon name={ICONS[item.kind] ?? "spark"} className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[0.62rem] uppercase tracking-wider text-white/45">
            {item.kind === "achievement" ? "Conquista" : item.kind === "level" ? "Evolução" : "Desafio concluído"}
          </p>
          <p className="text-sm font-semibold leading-snug">{item.title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-mist">{item.description}</p>
          <div className="mt-1.5 flex items-center gap-2">
            {item.xp > 0 && <span className="chip chip-violet">+{item.xp} XP</span>}
            <Link to="/progresso" className="text-[0.7rem] font-medium text-[#d9c2ff] hover:underline">
              Ver progresso
            </Link>
          </div>
        </div>
        <button
          onClick={() => engine.dismiss(item.id)}
          className="rounded-full p-1.5 text-white/40 transition hover:bg-white/8 hover:text-white"
          aria-label="Dispensar reconhecimento"
        >
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
