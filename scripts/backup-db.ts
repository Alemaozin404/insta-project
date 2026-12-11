import { copyFileSync, existsSync, mkdirSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";

const dbPath = process.env.DB_PATH ?? "./data/app.db";
const outDir = process.env.BACKUP_DIR ?? "./backups";
const src = resolve(dbPath);
if (!existsSync(src)) {
  console.error(`[backup] DB not found: ${src}`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const dest = resolve(outDir, `app-${stamp}.db`);
copyFileSync(src, dest);
for (const suffix of ["-wal", "-shm"]) {
  const p = src + suffix;
  if (existsSync(p)) copyFileSync(p, dest + suffix);
}

const passphrase = process.env.BACKUP_PASSPHRASE;
if (passphrase) {
  const enc = dest + ".enc";
  try {
    execFileSync("openssl", ["enc", "-aes-256-cbc", "-salt", "-pbkdf2", "-in", dest, "-out", enc, "-pass", `pass:${passphrase}`], { stdio: "inherit" });
    unlinkSync(dest);
    for (const suffix of ["-wal", "-shm"]) {
      const p = dest + suffix;
      if (existsSync(p)) unlinkSync(p);
    }
    console.log(`[backup] encrypted -> ${enc}`);
  } catch (e) {
    console.warn("[backup] openssl encryption failed, keeping plaintext backup", e);
  }
} else {
  console.log(`[backup] ${src} -> ${dest}`);
}
