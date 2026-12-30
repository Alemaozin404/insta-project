import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

export type Channel = "instagram" | "tiktok";

const STORAGE_KEY = "postsallay_channel_v1";

function isTikTokPath(pathname: string) {
  return pathname === "/tiktok" || pathname.startsWith("/tiktok/");
}

function readChannel(): Channel {
  try {
    if (typeof window !== "undefined" && isTikTokPath(window.location.pathname)) return "tiktok";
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
  const location = useLocation();
  const navigate = useNavigate();
  const pathname = location.pathname;

  useEffect(() => {
    applyChannel(channel);
  }, [channel]);

  // A URL manda no canal: /tiktok abre a aba TikTok e a home abre Instagram.
  useEffect(() => {
    const pathChannel: Channel | null = isTikTokPath(pathname)
      ? "tiktok"
      : pathname === "/"
        ? "instagram"
        : null;
    if (pathChannel && pathChannel !== current) {
      applyChannel(pathChannel);
      setChannelState(pathChannel);
    }
  }, [pathname]);

  const setChannel = useCallback(
    (next: Channel) => {
      applyChannel(next);
      setChannelState(next);
      if (pathname === "/" || isTikTokPath(pathname)) {
        const target = next === "tiktok" ? "/tiktok" : "/";
        if (pathname !== target) navigate(target);
      }
    },
    [pathname, navigate],
  );

  const toggleChannel = useCallback(() => {
    setChannel(current === "tiktok" ? "instagram" : "tiktok");
  }, [setChannel]);

  return (
    <ChannelCtx.Provider value={{ channel, isTiktok: channel === "tiktok", setChannel, toggleChannel }}>
      {children}
    </ChannelCtx.Provider>
  );
}
