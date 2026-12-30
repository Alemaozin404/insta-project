import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useApp, useToast } from "@/lib/store";
import type { EventsPayload } from "@/lib/types";
import { Alert, Modal } from "./ui";
import { TicketChannelCards, type TicketChannel } from "./EventTicketCards";

/** Pop-up com os dois cards (Instagram/TikTok) depois que uma compra é confirmada. */
export default function EventTicketPopup() {
  const { boot } = useApp();
  const toast = useToast();
  const userId = boot?.user?.id ?? null;
  const [data, setData] = useState<EventsPayload | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [busyChannel, setBusyChannel] = useState<TicketChannel | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId) {
      setData(null);
      return;
    }
    try {
      const next = await api<EventsPayload>("/eventos/me");
      setData(next);
      setError(null);
    } catch {
      /* mantém o estado anterior */
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setData(null);
      return;
    }
    void load();
    const onSync = () => void load();
    const onChanged = () => void load();
    window.addEventListener("postsallay:sync", onSync);
    window.addEventListener("postsallay:events-changed", onChanged);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 45_000);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("postsallay:sync", onSync);
      window.removeEventListener("postsallay:events-changed", onChanged);
    };
  }, [userId, load]);

  useEffect(() => {
    setDismissed(new Set());
    setError(null);
    setBusyChannel(null);
  }, [userId]);

  const current = data?.pending.find((item) => !dismissed.has(item.id)) ?? null;
  if (!userId || !current) return null;

  const dismiss = () => {
    const id = current.id;
    setDismissed((prev) => new Set(prev).add(id));
    setError(null);
  };

  const choose = async (channel: TicketChannel) => {
    setBusyChannel(channel);
    setError(null);
    try {
      const res = await api<{ ok: boolean; message?: string; events: EventsPayload }>("/eventos/choose", {
        method: "POST",
        body: { grantId: current.id, channel },
      });
      setData(res.events);
      toast(res.message || "Tickets escolhidos.", "success");
      window.dispatchEvent(new CustomEvent("postsallay:events-changed"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível escolher o card.");
    } finally {
      setBusyChannel(null);
    }
  };

  return (
    <Modal
      open
      onClose={dismiss}
      size="lg"
      title="Você recebeu tickets!"
      description="Escolha o card. Todos os tickets desta compra vão para a rede escolhida."
    >
      <div className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="rounded-2xl border border-violet/30 bg-violet/10 p-4 text-center">
          <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">
            Pedido #{current.orderCode}
          </p>
          <p className="mt-1 font-display text-3xl font-bold text-bark">
            {current.tickets} {current.tickets === 1 ? "ticket" : "tickets"}
          </p>
          <p className="mt-1 text-[0.72rem] text-mist">Compra confirmada de {current.total}.</p>
        </div>
        <TicketChannelCards busyChannel={busyChannel} onChoose={(channel) => void choose(channel)} />
        <p className="text-center text-[0.66rem] leading-relaxed text-mist">
          A escolha é única por compra e fica salva na aba Evento da sua conta.
        </p>
      </div>
    </Modal>
  );
}
