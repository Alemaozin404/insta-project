// Senhas na borda.
//
// As contas antigas usam argon2id gerado pelo Bun (m=65536, t=2, p=1).
// O Workers não tem `Bun.password`, então a verificação usa @noble/hashes
// (JavaScript puro). Contas novas usam PBKDF2-SHA256 do WebCrypto, que é
// barato e nativo.

import { argon2id } from "@noble/hashes/argon2.js";

const te = new TextEncoder();

function b64ToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/=+$/, "");
}

export type Argon2Params = { m: number; t: number; p: number; salt: Uint8Array; hash: Uint8Array };

export function parseArgon2id(phc: string): Argon2Params | null {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(phc);
  if (!match) return null;
  return {
    m: Number(match[1]),
    t: Number(match[2]),
    p: Number(match[3]),
    salt: b64ToBytes(match[4]),
    hash: b64ToBytes(match[5]),
  };
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Verifica um hash argon2id no formato do Bun. */
export function verifyArgon2id(phc: string, password: string): boolean {
  const parsed = parseArgon2id(phc);
  if (!parsed) return false;
  const out = argon2id(te.encode(password), parsed.salt, {
    t: parsed.t,
    m: parsed.m,
    p: parsed.p,
    dkLen: parsed.hash.length,
  });
  return timingSafeEqual(out, parsed.hash);
}

// O Workers recusa PBKDF2 acima de 100.000 iterações.
const PBKDF2_ITERATIONS = 100_000;

/** Gera um hash PBKDF2-SHA256 no formato `pbkdf2$<iterações>$<salt>$<hash>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await derive(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToB64(salt)}$${bytesToB64(bits)}`;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", te.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    256,
  );
  return new Uint8Array(bits);
}

/** Verifica PBKDF2 ou argon2id (contas antigas). */
export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  if (stored.startsWith("$argon2id$")) return verifyArgon2id(stored, password);
  if (stored.startsWith("pbkdf2$")) {
    const [, iterations, salt, hash] = stored.split("$");
    const expected = b64ToBytes(hash);
    const actual = await derive(password, b64ToBytes(salt), Number(iterations));
    return timingSafeEqual(actual, expected);
  }
  return false;
}

export const isLegacyArgon2 = (stored: string) => stored.startsWith("$argon2id$");
