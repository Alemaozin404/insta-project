import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

export type Channel = "instagram" | "tiktok";

const STORAGE_KEY = "postsallay_channel_v1";
const HOME_KEY = "postsallay_home_channel_v1";

function isTikTokPath(pathname: string) {
  return pathname === "/tiktok" || pathname.startsWith("/tiktok/");
}

function isInstagramPath(pathname: string) {
  return pathname === "/instagram" || pathname.startsWith("/instagram/");
}

function readHomeChannel(): Channel {
  try {
    return typeof window !== "undefined" && localStorage.getItem(HOME_KEY) === "tiktok" ? "tiktok" : "instagram";
  } catch {
    return "instagram";
  }
}

let homeChannel: Channel = readHomeChannel();

export function getHomeChannel(): Channel {
  return homeChannel;
}

/** Define a aba inicial do site (Configurações → Aba inicial). */
export function setHomeChannel(next: Channel) {
  const changed = homeChannel !== next;
  homeChannel = next;
  try {
    localStorage.setItem(HOME_KEY, next);
  } catch {
    /* ignore */
  }
  if (changed && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("postsallay:home-channel", { detail: next }));
  }
}

function channelForPath(pathname: string): Channel | null {
  if (isTikTokPath(pathname)) return "tiktok";
  if (isInstagramPath(pathname)) return "instagram";
  if (pathname === "/") return homeChannel;
  return null;
}

/** Caminho que abre cada aba de acordo com a aba inicial do site. */
export function channelPath(next: Channel): string {
  if (next === "tiktok") return "/tiktok";
  return homeChannel === "tiktok" ? "/instagram" : "/";
}

function readChannel(): Channel {
  try {
    if (typeof window !== "undefined") {
      const fromPath = channelForPath(window.location.pathname);
      if (fromPath) return fromPath;
    }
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

  // A URL manda no canal: /tiktok abre TikTok, /instagram abre Instagram e a
  // home abre a aba inicial definida no painel.
  useEffect(() => {
    const pathChannel = channelForPath(pathname);
    if (pathChannel && pathChannel !== current) {
      applyChannel(pathChannel);
      setChannelState(pathChannel);
    }
  }, [pathname]);

  // A aba inicial pode chegar do servidor depois do primeiro render.
  useEffect(() => {
    const onHome = (event: Event) => {
      const next = (event as CustomEvent<Channel>).detail;
      if (next !== "tiktok" && next !== "instagram") return;
      if (window.location.pathname === "/" && next !== current) {
        applyChannel(next);
        setChannelState(next);
      }
    };
    window.addEventListener("postsallay:home-channel", onHome);
    return () => window.removeEventListener("postsallay:home-channel", onHome);
  }, []);

  const setChannel = useCallback(
    (next: Channel) => {
      applyChannel(next);
      setChannelState(next);
      if (pathname === "/" || isTikTokPath(pathname) || isInstagramPath(pathname)) {
        const target = channelPath(next);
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
