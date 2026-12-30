import { API_BASE } from "./api";
import { currentChannel } from "./channel";

/** Medição própria, sem cookies de terceiros: envia o evento ao próprio API. */
export function track(
  name: string,
  extra?: { packageId?: string; categoryId?: string; path?: string },
) {
  try {
    const channel = currentChannel();
    const body = JSON.stringify({
      name,
      channel,
      path: extra?.path ?? window.location.pathname,
      packageId: extra?.packageId,
      categoryId: extra?.categoryId,
    });
    void fetch(`${API_BASE}/api/events`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-channel": channel },
      body,
      credentials: "omit",
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* medição nunca quebra a tela */
  }
}
