import { one, run, now } from "./db";

const KEY = "site_version";

export function getSiteVersion(): string {
  const row = one<{ value: string }>("SELECT value FROM platform_settings WHERE key = ?", KEY);
  return row?.value ?? "0";
}

export function bumpSiteVersion(): string {
  const v = now();
  run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    KEY,
    v,
    v,
  );
  return v;
}