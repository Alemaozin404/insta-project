import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export type Channel = "instagram" | "tiktok";

const STORAGE_KEY = "postsallay_channel_v1";

function readChannel(): Channel {
  try {
    return localStorage.getItem(STORAGE_KEY) === "tiktok" ? "tiktok" : "instagram";
  } catch {
    return "instagram";
  }
}

let current: Channel = readChannel();

export function currentChannel(): Channel {
  return current;
}

function applyChannel(channel: Channel) {
  current = channel;
  try {
    localStorage.setItem(STORAGE_KEY, channel);
  } catch {
    /* ignore */
  }
  if (typeof document !== "undefined") {
    document.documentElement.dataset.channel = channel;
  }
}

type ChannelState = {
  channel: Channel;
  isTiktok: boolean;
  setChannel: (channel: Channel) => void;
  toggleChannel: () => void;
};

const ChannelCtx = createContext<ChannelState>({
  channel: "instagram",
  isTiktok: false,
  setChannel: () => {},
  toggleChannel: () => {},
});

export const useChannel = () => useContext(ChannelCtx);

export function ChannelProvider({ children }: { children: ReactNode }) {
  const [channel, setChannelState] = useState<Channel>(current);

  useEffect(() => {
    applyChannel(channel);
  }, [channel]);

  const setChannel = useCallback((next: Channel) => {
    applyChannel(next);
    setChannelState(next);
  }, []);

  const toggleChannel = useCallback(() => {
    setChannelState((prev) => {
      const next: Channel = prev === "tiktok" ? "instagram" : "tiktok";
      applyChannel(next);
      return next;
    });
  }, []);

  return (
    <ChannelCtx.Provider value={{ channel, isTiktok: channel === "tiktok", setChannel, toggleChannel }}>
      {children}
    </ChannelCtx.Provider>
  );
}
