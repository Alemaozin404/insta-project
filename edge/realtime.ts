// Atualização em tempo real: cada ação administrativa ou de pedido incrementa
// uma versão do site. O frontend acompanha via SSE e re-busca o bootstrap
// quando a versão muda.

import { now, type Db } from "./db";

const KEY = "site_version";

export async function getSiteVersion(db: Db): Promise<string> {
  const row = await db.first<{ value: string }>(
    "SELECT value FROM platform_settings WHERE key = ?",
    KEY,
  );
  return row?.value ?? "0";
}

export async function bumpSiteVersion(db: Db): Promise<string> {
  const v = now();
  await db.run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    KEY,
    v,
    v,
  );
  return v;
}