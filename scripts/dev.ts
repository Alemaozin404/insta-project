// Starts the Hono API (Bun) and the Vite dev server side by side.
const procs: Bun.Subprocess[] = [];

const spawn = (label: string, cmd: string[]) => {
  const proc = Bun.spawn(cmd, {
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, FORCE_COLOR: "1" },
  });
  procs.push(proc);
  proc.exited.then((code) => {
    console.error(`[dev] ${label} encerrado (código ${code}).`);
    shutdown(code ?? 1);
  });
  return proc;
};

let closing = false;
function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  for (const p of procs) {
    try {
      p.kill();
    } catch {}
  }
  setTimeout(() => process.exit(code), 150);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

spawn("api", [process.execPath, "--hot", "server/index.ts"]);
spawn("web", [process.execPath, "x", "vite"]);
