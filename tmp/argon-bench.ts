// Compara a verificação argon2id do Bun com a do @noble/hashes (JS puro)
// e mede o tempo. Base para saber se cabe no Workers.

import { argon2id } from "@noble/hashes/argon2.js";

const PASSWORD = "SenhaDeTeste2026";
const HASH = await Bun.password.hash(PASSWORD, { algorithm: "argon2id" });
console.log("hash do Bun:", HASH);

type Parsed = { m: number; t: number; p: number; salt: Uint8Array; hash: Uint8Array };

const b64 = (s: string) => Uint8Array.from(Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64"));

function parsePhc(phc: string): Parsed {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(phc);
  if (!match) throw new Error("hash fora do formato argon2id esperado");
  return {
    m: Number(match[1]),
    t: Number(match[2]),
    p: Number(match[3]),
    salt: b64(match[4]),
    hash: b64(match[5]),
  };
}

function verify(password: string, phc: string): boolean {
  const parsed = parsePhc(phc);
  const out = argon2id(new TextEncoder().encode(password), parsed.salt, {
    t: parsed.t,
    m: parsed.m,
    p: parsed.p,
    dkLen: parsed.hash.length,
  });
  if (out.length !== parsed.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < out.length; i++) diff |= out[i] ^ parsed.hash[i];
  return diff === 0;
}

const parsed = parsePhc(HASH);
console.log(`parâmetros: m=${parsed.m} KiB (${parsed.m / 1024} MiB), t=${parsed.t}, p=${parsed.p}`);

let ok = verify(PASSWORD, HASH);
console.log("senha certa aceita:", ok);
ok = verify("senha-errada", HASH) === false;
console.log("senha errada recusada:", ok);

// Um hash real do banco (senha desconhecida): só mede o custo.
const REAL = "$argon2id$v=19$m=65536,t=2,p=1$cmO0g8DbnMhElbGBdA6wOX31KbDn1abc$AAAAAAAAAAAAAAAAAAAAAA";
try {
  parsePhc(REAL);
} catch (e) {
  console.log("(hash real tem comprimento diferente; a medição abaixo usa o hash gerado)");
}

const runs = 3;
const times: number[] = [];
for (let i = 0; i < runs; i++) {
  const t0 = performance.now();
  verify(PASSWORD, HASH);
  times.push(performance.now() - t0);
}
const mem = process.memoryUsage();
console.log("tempos (ms):", times.map((t) => t.toFixed(1)).join(", "));
console.log("média:", (times.reduce((a, b) => a + b, 0) / runs).toFixed(1), "ms");
console.log("heap usado:", (mem.heapUsed / 1024 / 1024).toFixed(1), "MiB | rss:", (mem.rss / 1024 / 1024).toFixed(1), "MiB");
