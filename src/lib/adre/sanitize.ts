/**
 * Higienização de dados antes de guardar/exportar.
 *
 * Remove e-mails, tokens, valores de parâmetros sensíveis e segredos longos.
 * Não remove o significado técnico: caminho, status e mensagem continuam úteis.
 */

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const SECRET_QUERY = /([?&](?:token|key|secret|password|pwd|authorization|code|session|sig)=)[^&\s#]+/gi;
const BEARER = /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const LONG_TOKEN = /\b[A-Za-z0-9_-]{28,}\b/g;
const ABSOLUTE_URL = /https?:\/\/[^\s)"']+/g;

export function redact(value: string): string {
  if (!value) return value;
  return value
    .replace(EMAIL, "[email]")
    .replace(BEARER, "Bearer [token]")
    .replace(SECRET_QUERY, "$1[redacted]")
    .replace(LONG_TOKEN, "[token]")
    .replace(ABSOLUTE_URL, (url) => {
      try {
        const parsed = new URL(url);
        return `${parsed.origin}${parsed.pathname}`;
      } catch {
        return url;
      }
    });
}

/** Normaliza a URL para evidência: origem + caminho, sem query string. */
export function safeUrl(value: string | null | undefined): string {
  if (!value) return "";
  try {
    const parsed = new URL(value, typeof window !== "undefined" ? window.location.origin : "http://local");
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return redact(value.split("?")[0]);
  }
}
