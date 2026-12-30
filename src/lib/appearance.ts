export type Appearance = "verde" | "classic";

export const APPEARANCE_KEY = "postsallay_appearance";

export function normalizeAppearance(value: unknown): Appearance {
  return value === "classic" ? "classic" : "verde";
}

/** Aplica o visual escolhido em todo o site e guarda a escolha no navegador. */
export function applyAppearance(value: Appearance) {
  if (typeof document === "undefined") return;
  const next = normalizeAppearance(value);
  document.documentElement.dataset.theme = next;
  // O CSS do tema clássico não entra no pacote inicial: baixa ao ativar o tema.
  if (next === "classic") void import("../classic.css").catch(() => {});
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", next === "classic" ? "#090711" : "#f4f3ef");
  try {
    localStorage.setItem(APPEARANCE_KEY, next);
  } catch {
    /* ignore */
  }
}

export function readCachedAppearance(): Appearance {
  try {
    return normalizeAppearance(localStorage.getItem(APPEARANCE_KEY));
  } catch {
    return "verde";
  }
}
