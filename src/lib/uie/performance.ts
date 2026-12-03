/** Controle de desempenho: agrupa eventos e descarta redundantes. */

export type Throttled = { run: (fn: () => void) => void; cancel: () => void };

/**
 * Executa no máximo uma vez por janela. Chamadas seguidas guardam apenas a
 * última função, então eventos redundantes são descartados sem enfileirar lixo.
 */
export function createThrottle(intervalMs: number): Throttled {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = 0;
  let pending: (() => void) | null = null;

  const flush = () => {
    timer = null;
    last = Date.now();
    const fn = pending;
    pending = null;
    if (fn) fn();
  };

  return {
    run(fn) {
      pending = fn;
      if (timer !== null) return;
      const wait = Math.max(0, intervalMs - (Date.now() - last));
      timer = setTimeout(flush, wait);
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
}

/** Adia a execução até o silêncio de `waitMs` (última chamada vence). */
export function debounce(fn: () => void, waitMs: number): { run: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    run() {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn();
      }, waitMs);
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
