// Link de indicação do colaborador.
//
// O link é `/c/<CUPOM>`. Ao abrir, o cupom fica guardado no navegador e o
// checkout já o aplica, sem o cliente digitar nada.

const KEY = "postsallay_referral_coupon";

export function normalizeReferralCode(input: string | null | undefined): string {
  return String(input ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 40);
}

/** Guarda o cupom do link e devolve o código normalizado. */
export function saveReferral(input: string | null | undefined): string {
  const code = normalizeReferralCode(input);
  if (!code) return "";
  try {
    localStorage.setItem(KEY, code);
  } catch {
    /* navegador sem armazenamento */
  }
  return code;
}

export function readReferral(): string {
  try {
    return normalizeReferralCode(localStorage.getItem(KEY));
  } catch {
    return "";
  }
}

export function clearReferral() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* navegador sem armazenamento */
  }
}

/** Link completo para o colaborador divulgar. */
export function referralLink(code: string): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/c/${normalizeReferralCode(code)}`;
}
