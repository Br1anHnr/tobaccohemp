import { AdminError } from "@/shared/server/validation";
import { appOrigin, previewOrigin } from "@/shared/server/preview";

export type PasswordMailConfig =
  | { provider: "resend"; apiKey: string; from: string; origin: string }
  | { provider: "postmark"; serverToken: string; from: string; origin: string }
  | { provider: "mailpit"; endpoint: URL; from: string; origin: string };

const SIMPLE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u;
const NAMED_EMAIL_RE = /^[^<>]{1,80}<\s*([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)\s*>$/u;

function validFromAddress(raw: string | undefined, allowExampleTest: boolean): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  let email = "";
  if (SIMPLE_EMAIL_RE.test(trimmed)) {
    email = trimmed.toLowerCase();
  } else {
    const match = trimmed.match(NAMED_EMAIL_RE);
    if (!match) return null;
    email = match[1].toLowerCase();
  }
  if (!allowExampleTest && (email.endsWith(".test") || email.endsWith(".local") || email.endsWith("@example.com"))) {
    return null;
  }
  return trimmed;
}

function mailpitLoopbackUrl(raw: string | undefined): URL | null {
  try {
    const endpoint = new URL(raw ?? "");
    if (
      endpoint.protocol !== "http:" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname) ||
      endpoint.username ||
      endpoint.password ||
      endpoint.pathname !== "/" ||
      endpoint.search ||
      endpoint.hash
    ) {
      return null;
    }
    return endpoint;
  } catch {
    return null;
  }
}

/**
 * Validates server-side transactional e-mail configuration before any account lookup,
 * preventing account enumeration when mail delivery is not configured.
 * Supports Resend, Postmark (for Production/Preview with canonical HTTPS APP_ORIGIN),
 * and local loopback Mailpit capture (Preview validation only).
 */
export function resolvePasswordMailConfig(
  env: Record<string, string | undefined> = process.env,
): PasswordMailConfig {
  const provider = (env.MAIL_PROVIDER ?? "").trim().toLowerCase();

  if (provider === "resend") {
    const apiKey = (env.RESEND_API_KEY ?? "").trim();
    const from = validFromAddress(env.MAIL_FROM, false);
    const origin = appOrigin();
    if (!apiKey || !from || !origin) {
      throw new AdminError(503, "MAIL_NOT_CONFIGURED", "Recuperação de senha por e-mail ainda não está configurada neste ambiente.");
    }
    return { provider: "resend", apiKey, from, origin };
  }

  if (provider === "postmark") {
    const serverToken = (env.POSTMARK_SERVER_TOKEN ?? "").trim();
    const from = validFromAddress(env.MAIL_FROM, false);
    const origin = appOrigin();
    if (!serverToken || !from || !origin) {
      throw new AdminError(503, "MAIL_NOT_CONFIGURED", "Recuperação de senha por e-mail ainda não está configurada neste ambiente.");
    }
    return { provider: "postmark", serverToken, from, origin };
  }

  if (provider === "mailpit" || (!provider && env.MAILPIT_URL)) {
    const endpoint = mailpitLoopbackUrl(env.MAILPIT_URL);
    const origin = previewOrigin();
    if (!endpoint || !origin) {
      throw new AdminError(503, "MAIL_NOT_CONFIGURED", "Recuperação de senha por e-mail ainda não está configurada neste ambiente.");
    }
    return {
      provider: "mailpit",
      endpoint,
      from: validFromAddress(env.MAIL_FROM, true) ?? "no-reply@example.test",
      origin,
    };
  }

  throw new AdminError(503, "MAIL_NOT_CONFIGURED", "Recuperação de senha por e-mail ainda não está configurada neste ambiente.");
}

/** Backward-compatible check helper used before account lookup. */
export function passwordMailEndpoint(): PasswordMailConfig {
  return resolvePasswordMailConfig();
}

export async function deliverPasswordReset(
  email: string,
  token: string,
  transport: typeof fetch = fetch,
): Promise<void> {
  const config = resolvePasswordMailConfig();
  const link = new URL("/conta/redefinir-senha", config.origin);
  link.searchParams.set("token", token);

  const subject =
    config.provider === "mailpit"
      ? "Redefinição de senha — Tobacco Hemp (homologação)"
      : "Redefinição de senha — Tobacco Hemp";
  const text =
    `Recebemos uma solicitação para redefinir a senha da sua conta Tobacco Hemp.\n\n` +
    `Use o link abaixo (válido por 30 minutos e de uso único):\n${link.href}\n\n` +
    `Se você não solicitou esta alteração, ignore esta mensagem.`;

  if (config.provider === "resend") {
    const response = await transport("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.from,
        to: [email],
        subject,
        text,
      }),
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
    }).catch(() => null);
    if (!response?.ok) {
      throw new AdminError(503, "MAIL_UNAVAILABLE", "Não foi possível enviar o e-mail de redefinição no momento.");
    }
    return;
  }

  if (config.provider === "postmark") {
    const response = await transport("https://api.postmarkapp.com/email", {
      method: "POST",
      headers: {
        "X-Postmark-Server-Token": config.serverToken,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        From: config.from,
        To: email,
        Subject: subject,
        TextBody: text,
      }),
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
    }).catch(() => null);
    if (!response?.ok) {
      throw new AdminError(503, "MAIL_UNAVAILABLE", "Não foi possível enviar o e-mail de redefinição no momento.");
    }
    return;
  }

  const response = await transport(new URL("/api/v1/send", config.endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      From: { Email: config.from, Name: "Tobacco Hemp — homologação" },
      To: [{ Email: email }],
      Subject: subject,
      Text: text,
    }),
    signal: AbortSignal.timeout(5_000),
    redirect: "error",
  }).catch(() => null);
  if (!response?.ok) {
    throw new AdminError(503, "MAIL_UNAVAILABLE", "Serviço de captura de e-mail indisponível.");
  }
}
