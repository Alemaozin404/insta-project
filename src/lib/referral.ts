// Link de indicação do colaborador e link de afiliado.
//
// O link do colaborador é `/c/<CUPOM>`. O link do afiliado é `/a/<CÓDIGO>` e
// aplica o cupom do colaborador guardando também o código do afiliado, para que
// a comissão dele seja calculada no pedido.

const KEY = "postsallay_referral_coupon";
const AFFILIATE_KEY = "postsallay_referral_affiliate";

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

/** Guarda o código do afiliado que veio no link. */
export function saveReferralAffiliate(input: string | null | undefined): string {
  const code = normalizeReferralCode(input);
  if (!code) return "";
  try {
    localStorage.setItem(AFFILIATE_KEY, code);
  } catch {
    /* navegador sem armazenamento */
  }
  return code;
}

export function readReferralAffiliate(): string {
  try {
    return normalizeReferralCode(localStorage.getItem(AFFILIATE_KEY));
  } catch {
    return "";
  }
}

export function clearReferral() {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(AFFILIATE_KEY);
  } catch {
    /* navegador sem armazenamento */
  }
}

/** Link completo para o colaborador divulgar. */
export function referralLink(code: string): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/c/${normalizeReferralCode(code)}`;
}

/** Link de divulgação de um afiliado. */
export function affiliateLink(code: string): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/a/${normalizeReferralCode(code)}`;
}

/** Link único do colaborador para novas contas entrarem como afiliadas. */
export function affiliateInviteLink(couponCode: string): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/afiliado/${normalizeReferralCode(couponCode)}`;
}
