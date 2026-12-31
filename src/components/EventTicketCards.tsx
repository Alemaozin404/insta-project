import { InstagramIcon, TikTokIcon } from "./icons";

export type TicketChannel = "instagram" | "tiktok";

const OPTIONS = [
  {
    channel: "instagram" as const,
    label: "Instagram",
    Icon: InstagramIcon,
    iconClass: "bg-violet/40 text-bark",
    cardClass:
      "hover:border-pink/50 hover:bg-violet/15",
  },
  {
    channel: "tiktok" as const,
    label: "TikTok",
    Icon: TikTokIcon,
    iconClass: "bg-[#D9C7A3]/25 text-bark",
    cardClass: "hover:border-vetiver/35 hover:bg-vetiver/10",
  },
];

/** Dois cards (Instagram e TikTok) para direcionar todos os tickets de uma compra. */
export function TicketChannelCards({
  busyChannel = null,
  onChoose,
}: {
  busyChannel?: TicketChannel | null;
  onChoose: (channel: TicketChannel) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {OPTIONS.map(({ channel, label, Icon, iconClass, cardClass }) => {
        const busy = busyChannel === channel;
        return (
          <button
            key={channel}
            type="button"
            disabled={!!busyChannel}
            onClick={() => onChoose(channel)}
            className={`group relative flex flex-col rounded-2xl border border-vetiver/10 bg-vetiver/[0.03] p-4 text-left transition disabled:opacity-60 ${cardClass}`}
          >
            <span className="flex items-center gap-2 font-display text-base font-bold text-bark">
              <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${iconClass}`}>
                <Icon className="h-4 w-4" />
              </span>
              {label}
            </span>
            <span className="mt-4 flex items-center justify-center gap-1.5 rounded-xl border border-vetiver/10 bg-vetiver/5 px-3 py-2 text-[0.72rem] font-semibold text-bark/85 transition group-hover:bg-vetiver/10">
              {busy ? "Escolhendo…" : "Escolher ticket"}
            </span>
          </button>
        );
      })}
    </div>
  );
}
