import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { useChannel } from "@/lib/channel";
import { Icon } from "./icons";

function dateLabel(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long" });
}

function timeLabel(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
}

function countdown(iso: string, nowMs: number) {
  const diff = Date.parse(iso) - nowMs;
  if (!Number.isFinite(diff) || diff <= 0) return null;
  const totalMin = Math.floor(diff / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}min`;
  if (hours > 0) return `${hours}h ${mins}min`;
  return `${Math.max(1, mins)}min`;
}

/** Aviso da oferta automática do TikTok: ativa mostra o contador até terminar;
    fora do período mostra quando a oferta volta. */
export default function OfferBanner({ className = "" }: { className?: string }) {
  const { boot } = useApp();
  const { isTiktok } = useChannel();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const offer = boot?.offer;
  if (!isTiktok || !offer) return null;

  if (offer.active) {
    const day = offer.endsAt ? dateLabel(offer.endsAt) : null;
    const time = offer.endsAt ? timeLabel(offer.endsAt) : null;
    const left = offer.endsAt ? countdown(offer.endsAt, now) : null;
    return (
      <div
        className={`card relative overflow-hidden border-flame/40 bg-gradient-to-r from-flame/15 via-pink/10 to-violet/10 p-4 sm:p-5 ${className}`}
        role="status"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-flame to-pink text-bark">
            <Icon name="zap" className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm font-bold sm:text-base">
              {offer.name}: {offer.percent}% OFF em todo o TikTok
            </p>
            <p className="mt-1 text-[0.74rem] leading-relaxed text-bark/75">
              {offer.description || "Desconto aplicado automaticamente em todos os pacotes do TikTok."}
            </p>
            <p className="mt-2 text-[0.72rem] font-semibold text-[#59431c]">
              {day && time ? `Termina ${day} às ${time}` : "Por tempo limitado"}
              {left ? ` · restam ${left}` : ""}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (offer.nextStartsAt) {
    const day = dateLabel(offer.nextStartsAt);
    const time = timeLabel(offer.nextStartsAt);
    return (
      <div
        className={`card relative overflow-hidden border-violet/35 bg-gradient-to-r from-violet/15 via-white/[0.03] to-transparent p-4 sm:p-5 ${className}`}
        role="status"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-vetiver/10 bg-vetiver/5 text-bark/80">
            <Icon name="clock" className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm font-bold sm:text-base">
              {offer.name}: {offer.percent}% OFF em todo o TikTok
            </p>
            <p className="mt-1 text-[0.74rem] leading-relaxed text-bark/75">
              {offer.description || "Desconto automático em todos os pacotes do TikTok."}
            </p>
            <p className="mt-2 text-[0.72rem] font-semibold text-[#3f4d39]">
              Volta {day}
              {time ? ` às ${time}` : ""} — o desconto entra sozinho no carrinho.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
