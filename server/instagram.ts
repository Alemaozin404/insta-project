/**
 * Public Instagram profile lookup (follower count).
 *
 * Instagram has no open endpoint for arbitrary profile stats without an
 * authenticated Graph API token. This module tries the same public endpoints
 * the web profile uses and returns `null` when Instagram refuses the request
 * (it answers 429/401 to anonymous traffic quite often). The UI shows the
 * unavailable state honestly and offers a retry instead of inventing numbers.
 */

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CACHE_MS = 30_000;
const TIMEOUT_MS = 8_000;

export type InstagramProfile = {
  username: string;
  followers: number | null;
  following: number | null;
  posts: number | null;
  fullName: string | null;
  biography: string | null;
  profilePicUrl: string | null;
  verified: boolean;
  private: boolean;
  fetchedAt: string;
  source: "web_profile_info" | "html";
};

type CacheEntry = { at: number; profile: InstagramProfile };

const cache = new Map<string, CacheEntry>();

export function cachedInstagram(username: string): InstagramProfile | null {
  const entry = cache.get(username);
  if (!entry) return null;
  if (Date.now() - entry.at > CACHE_MS) {
    cache.delete(username);
    return null;
  }
  return entry.profile;
}

function toCount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.trunc(value));
  return null;
}

/** "1.234", "1,234" and "1234" all become 1234. Abbreviations are rejected. */
function parseCount(raw: string): number | null {
  if (!raw || /mil|mi|k\b/i.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  if (!digits || digits.length > 12) return null;
  return Number(digits);
}

async function viaWebProfileInfo(username: string): Promise<InstagramProfile | null> {
  const res = await fetch(
    `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
    {
      headers: {
        "x-ig-app-id": "936619743392459",
        "user-agent": USER_AGENT,
        accept: "*/*",
        "accept-language": "pt-BR,pt;q=0.9,en;q=0.8",
        "x-requested-with": "XMLHttpRequest",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!res.ok) return null;
  const body: any = await res.json().catch(() => null);
  const user = body?.data?.user;
  if (!user) return null;
  return {
    username: user.username ?? username,
    followers: toCount(user.edge_followed_by?.count),
    following: toCount(user.edge_follow?.count),
    posts: toCount(user.edge_owner_to_timeline_media?.count),
    fullName: user.full_name ?? null,
    biography: user.biography ?? null,
    profilePicUrl: user.profile_pic_url_hd ?? user.profile_pic_url ?? null,
    verified: !!user.is_verified,
    private: !!user.is_private,
    fetchedAt: new Date().toISOString(),
    source: "web_profile_info",
  };
}

async function viaPublicHtml(username: string): Promise<InstagramProfile | null> {
  const res = await fetch(`https://www.instagram.com/${encodeURIComponent(username)}/`, {
    headers: {
      "user-agent": USER_AGENT,
      accept: "text/html,application/xhtml+xml",
      "accept-language": "pt-BR,pt;q=0.9,en;q=0.8",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const html = await res.text();
  const json = /"edge_followed_by":\{"count":(\d+)\}/.exec(html);
  const meta = /([\d.,]+)\s*(?:seguidores|followers)/i.exec(html);
  const followers = json ? parseCount(json[1]) : meta ? parseCount(meta[1]) : null;
  if (followers === null) return null;
  return {
    username,
    followers,
    following: null,
    posts: null,
    fullName: null,
    biography: null,
    profilePicUrl: null,
    verified: false,
    private: /"is_private":true/.test(html),
    fetchedAt: new Date().toISOString(),
    source: "html",
  };
}

/** Returns a fresh profile (30s cache) or null when Instagram blocks the lookup. */
export async function lookupInstagram(username: string): Promise<InstagramProfile | null> {
  const cached = cachedInstagram(username);
  if (cached) return cached;

  for (const attempt of [viaWebProfileInfo, viaPublicHtml]) {
    try {
      const profile = await attempt(username);
      if (profile) {
        cache.set(username, { at: Date.now(), profile });
        return profile;
      }
    } catch {
      // Network error, timeout or blocked request: try the next strategy.
    }
  }
  return null;
}

export function formatFollowers(count: number | null | undefined): string {
  if (count === null || count === undefined) return "—";
  return new Intl.NumberFormat("pt-BR").format(count);
}
