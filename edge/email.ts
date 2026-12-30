// Envio de e-mail transacional pela API da Brevo (https://developers.brevo.com).
//
// A chave fica no segredo `BREVO_API_KEY` do Sites. O remetente precisa estar
// verificado na Brevo: assim dá para enviar sem domínio próprio.
//
// Sem chave, a API de redefinição continua respondendo, mas nenhum e-mail sai.

export type EmailBindings = {
  BREVO_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_FROM_NAME?: string;
  APP_ORIGIN?: string;
};

const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

/** Configurado = chave e remetente presentes. */
export function emailConfigured(env: EmailBindings): boolean {
  return !!String(env.BREVO_API_KEY ?? "").trim() && !!String(env.EMAIL_FROM ?? "").trim();
}

/**
 * Origem pública do site. É sempre um valor fixo: `APP_ORIGIN` quando definido,
 * senão a produção. Nunca usa o Host da requisição, que o cliente controla.
 */
export const DEFAULT_PUBLIC_ORIGIN = "https://cineflux-7wtm2u.freebuff.site";

export function publicOrigin(env: EmailBindings): string {
  const fixed = String(env.APP_ORIGIN ?? "").trim();
  return (fixed || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, "");
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function passwordResetEmail(name: string, link: string) {
  const safeName = escapeHtml(name || "cliente");
  const subject = "Redefinição de senha — postsallay";
  const text = [
    `Olá, ${name || "cliente"}.`,
    "",
    "Recebemos um pedido para redefinir a senha da sua conta postsallay.",
    "Abra o link abaixo para criar uma senha nova:",
    link,
    "",
    "O link vale por 1 hora e só funciona uma vez.",
    "Se você não pediu a troca, ignore este e-mail: sua senha continua a mesma.",
  ].join("\n");
  const html = `<!doctype html>
<html lang="pt-BR"><body style="margin:0;padding:24px;background:#f6f7fb;font-family:Arial,Helvetica,sans-serif;color:#1f2330">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">
    <tr><td>
      <h1 style="margin:0 0 16px;font-size:20px">Redefinir sua senha</h1>
      <p style="margin:0 0 12px;line-height:1.5">Olá, ${safeName}.</p>
      <p style="margin:0 0 20px;line-height:1.5">Recebemos um pedido para redefinir a senha da sua conta postsallay. Clique no botão para criar uma senha nova.</p>
      <p style="margin:0 0 24px">
        <a href="${escapeHtml(link)}" style="display:inline-block;background:#5b3df5;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold">Criar senha nova</a>
      </p>
      <p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:#5a6072">Se o botão não abrir, copie este endereço no navegador:<br><span style="word-break:break-all">${escapeHtml(link)}</span></p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#5a6072">O link vale por 1 hora e só funciona uma vez. Se você não pediu a troca, ignore este e-mail: sua senha continua a mesma.</p>
    </td></tr>
  </table>
</body></html>`;
  return { subject, html, text };
}

export function orderStatusEmail(name: string, code: string, statusLabel: string, link: string) {
  const safeName = escapeHtml(name || "cliente");
  const subject = `Pedido #${code}: ${statusLabel} — postsallay`;
  const text = [
    `Olá, ${name || "cliente"}.`,
    "",
    `Seu pedido #${code} mudou de status para: ${statusLabel}.`,
    "Acompanhe os detalhes nesta página:",
    link,
    "",
    "Se precisar falar com a equipe, responda este e-mail ou use o WhatsApp de atendimento no site.",
  ].join("\n");
  const html = `<!doctype html>
<html lang="pt-BR"><body style="margin:0;padding:24px;background:#f6f7fb;font-family:Arial,Helvetica,sans-serif;color:#1f2330">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">
    <tr><td>
      <h1 style="margin:0 0 16px;font-size:20px">Atualização do pedido #${escapeHtml(code)}</h1>
      <p style="margin:0 0 12px;line-height:1.5">Olá, ${safeName}.</p>
      <p style="margin:0 0 20px;line-height:1.5">Seu pedido mudou de status para <strong>${escapeHtml(statusLabel)}</strong>.</p>
      <p style="margin:0 0 24px">
        <a href="${escapeHtml(link)}" style="display:inline-block;background:#5b3df5;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold">Acompanhar pedido</a>
      </p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#5a6072">Se o botão não abrir, copie este endereço no navegador:<br><span style="word-break:break-all">${escapeHtml(link)}</span></p>
    </td></tr>
  </table>
</body></html>`;
  return { subject, html, text };
}

export function checkoutReminderEmail(name: string, link: string, summary: string) {
  const safeName = escapeHtml(name || "cliente");
  const subject = "Seu pedido está esperando — postsallay";
  const text = [
    `Olá, ${name || "cliente"}.`,
    "",
    "Você começou um pedido no postsallay e ele ficou esperando.",
    summary,
    "",
    "Finalize pelo link abaixo:",
    link,
    "",
    "Se você já concluiu, ignore este e-mail.",
  ].join("\n");
  const html = `<!doctype html>
<html lang="pt-BR"><body style="margin:0;padding:24px;background:#f6f7fb;font-family:Arial,Helvetica,sans-serif;color:#1f2330">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">
    <tr><td>
      <h1 style="margin:0 0 16px;font-size:20px">Seu pedido ficou esperando</h1>
      <p style="margin:0 0 12px;line-height:1.5">Olá, ${safeName}.</p>
      <p style="margin:0 0 16px;line-height:1.5">Você começou um pedido no postsallay e ainda não finalizou. Ele continua disponível:</p>
      <pre style="margin:0 0 20px;padding:12px;border-radius:8px;background:#f2f3f8;font-size:13px;white-space:pre-wrap">${escapeHtml(summary)}</pre>
      <p style="margin:0 0 24px">
        <a href="${escapeHtml(link)}" style="display:inline-block;background:#5b3df5;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold">Continuar pedido</a>
      </p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#5a6072">Se o botão não abrir, copie este endereço no navegador:<br><span style="word-break:break-all">${escapeHtml(link)}</span></p>
    </td></tr>
  </table>
</body></html>`;
  return { subject, html, text };
}

export type SendResult = { ok: boolean; skipped?: boolean; status?: number; error?: string };

/** Envia um e-mail pela Brevo. Nunca lança: o chamador decide o que fazer. */
export async function sendEmail(
  env: EmailBindings,
  message: { to: string; subject: string; html: string; text?: string },
): Promise<SendResult> {
  const key = String(env.BREVO_API_KEY ?? "").trim();
  const from = String(env.EMAIL_FROM ?? "").trim();
  if (!key || !from) return { ok: false, skipped: true, error: "BREVO_API_KEY ou EMAIL_FROM ausente" };

  try {
    const res = await fetch(BREVO_ENDPOINT, {
      method: "POST",
      headers: {
        "api-key": key,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { email: from, name: String(env.EMAIL_FROM_NAME ?? "postsallay").trim() || "postsallay" },
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
      }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      return { ok: false, status: res.status, error: detail || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message ?? err) };
  }
}
