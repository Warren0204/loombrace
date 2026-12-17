import { randomUUID } from "node:crypto";
import { createConnection } from "node:net";

export type EmailProviderKind = "console" | "resend" | "smtp";

export interface EmailMessageInput {
  readonly topic: string;
  readonly to: string | readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly idempotencyKey: string;
}

export interface EmailSendResult {
  readonly delivered: true;
  readonly provider: EmailProviderKind;
  readonly messageId: string;
}

export interface EmailProvider {
  readonly kind: EmailProviderKind;
  sendEmail(input: EmailMessageInput): Promise<EmailSendResult>;
}

export class EmailDeliveryError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly httpStatus?: number;

  constructor(
    code: string,
    message: string,
    options?: { readonly retryable?: boolean; readonly httpStatus?: number }
  ) {
    super(message);
    this.name = "EmailDeliveryError";
    this.code = code;
    this.retryable = options?.retryable ?? true;
    this.httpStatus = options?.httpStatus;
  }
}

const DEFAULT_MAIL_FROM = "Loombrace <no-reply@loombrace.example>";

function normalizeRecipients(to: string | readonly string[]): string[] {
  const list = Array.isArray(to) ? to : [to];
  const normalized: string[] = [];
  for (const item of list) {
    const cleaned = String(item ?? "")
      .replace(/[\r\n]/g, "")
      .trim()
      .toLowerCase();
    if (cleaned.includes("@") && !normalized.includes(cleaned)) {
      normalized.push(cleaned);
    }
  }
  return normalized;
}

function sanitizeHeaderLine(raw: string, maxLength: number): string {
  return raw
    .replace(/[\r\n\t\x00-\x1f\x7f]/g, " ")
    .trim()
    .slice(0, maxLength);
}

function extractEnvelopeAddress(fromHeader: string): string {
  const angleMatch = /<([^>]+)>/.exec(fromHeader);
  const candidate = (angleMatch?.[1] ?? fromHeader).trim();
  return candidate.includes("@") ? candidate : "no-reply@loombrace.example";
}

/**
 * Resolves the active transactional email provider lazily from `EMAIL_PROVIDER`
 * (`"console"` default | `"resend"` | `"smtp"`). Safe for Next.js static prerendering.
 */
export function resolveEmailProviderKind(): EmailProviderKind {
  const raw = (process.env.EMAIL_PROVIDER ?? "console").trim().toLowerCase();
  if (raw === "resend") return "resend";
  if (raw === "smtp") return "smtp";
  return "console";
}

class ConsoleEmailProvider implements EmailProvider {
  readonly kind: EmailProviderKind = "console";

  async sendEmail(input: EmailMessageInput): Promise<EmailSendResult> {
    const recipients = normalizeRecipients(input.to);
    if (recipients.length === 0) {
      throw new EmailDeliveryError(
        "EMAIL_RECIPIENT_MISSING",
        "At least one valid recipient address is required for email delivery.",
        { retryable: false }
      );
    }

    const messageId = `console-${randomUUID()}`;
    const safeTopic = sanitizeHeaderLine(input.topic, 96);
    const safeSubject = sanitizeHeaderLine(input.subject, 160);
    const safeKey = sanitizeHeaderLine(input.idempotencyKey, 160);

    // Strictly zero-SPI / zero-secret delivery metadata log
    console.info(
      JSON.stringify({
        event: "loombrace.email.console_delivered",
        topic: safeTopic,
        to: recipients,
        subject: safeSubject,
        idempotencyKey: safeKey,
        messageId,
      })
    );

    return {
      delivered: true,
      provider: "console",
      messageId,
    };
  }
}

class ResendEmailProvider implements EmailProvider {
  readonly kind: EmailProviderKind = "resend";

  async sendEmail(input: EmailMessageInput): Promise<EmailSendResult> {
    const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
    if (!apiKey || apiKey.startsWith("change_me_")) {
      throw new EmailDeliveryError(
        "EMAIL_RESEND_KEY_MISSING",
        "RESEND_API_KEY is not configured for EMAIL_PROVIDER=resend.",
        { retryable: true }
      );
    }

    const recipients = normalizeRecipients(input.to);
    if (recipients.length === 0) {
      throw new EmailDeliveryError(
        "EMAIL_RECIPIENT_MISSING",
        "At least one valid recipient address is required for Resend delivery.",
        { retryable: false }
      );
    }

    const mailFrom = sanitizeHeaderLine(
      process.env.MAIL_FROM?.trim() || DEFAULT_MAIL_FROM,
      160
    );
    const safeSubject = sanitizeHeaderLine(input.subject, 160);
    const safeKey = sanitizeHeaderLine(input.idempotencyKey, 160);

    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": safeKey,
        },
        body: JSON.stringify({
          from: mailFrom,
          to: recipients,
          subject: safeSubject,
          text: input.text,
          ...(input.html ? { html: input.html } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Resend HTTP request failed";
      throw new EmailDeliveryError(
        "EMAIL_RESEND_NETWORK_ERROR",
        `Resend API request failed: ${sanitizeHeaderLine(reason, 180)}`,
        { retryable: true }
      );
    }

    if (response.status === 429 || response.status >= 500) {
      throw new EmailDeliveryError(
        `EMAIL_RESEND_HTTP_${response.status}`,
        `Resend API returned retryable HTTP ${response.status}.`,
        { retryable: true, httpStatus: response.status }
      );
    }

    if (!response.ok) {
      throw new EmailDeliveryError(
        `EMAIL_RESEND_HTTP_${response.status}`,
        `Resend API rejected email request with HTTP ${response.status}.`,
        { retryable: false, httpStatus: response.status }
      );
    }

    const body = (await response.json().catch(() => ({}))) as {
      id?: unknown;
    };
    const messageId =
      typeof body.id === "string" && body.id.trim().length > 0
        ? body.id.trim()
        : `resend-${randomUUID()}`;

    return {
      delivered: true,
      provider: "resend",
      messageId,
    };
  }
}

/**
 * Minimal zero-dependency SMTP/Mailpit socket adapter for Docker Safeguard Mode
 * (`SMTP_HOST` / `SMTP_PORT`, e.g., Mailpit on `localhost:1025`).
 */
class SmtpEmailProvider implements EmailProvider {
  readonly kind: EmailProviderKind = "smtp";

  async sendEmail(input: EmailMessageInput): Promise<EmailSendResult> {
    const host = process.env.SMTP_HOST?.trim() || "localhost";
    const portRaw = Number.parseInt(process.env.SMTP_PORT?.trim() || "1025", 10);
    const port =
      Number.isInteger(portRaw) && portRaw > 0 && portRaw <= 65535
        ? portRaw
        : 1025;
    const mailFrom = sanitizeHeaderLine(
      process.env.MAIL_FROM?.trim() || DEFAULT_MAIL_FROM,
      160
    );
    const envelopeFrom = extractEnvelopeAddress(mailFrom);
    const recipients = normalizeRecipients(input.to);

    if (recipients.length === 0) {
      throw new EmailDeliveryError(
        "EMAIL_RECIPIENT_MISSING",
        "At least one valid recipient address is required for SMTP delivery.",
        { retryable: false }
      );
    }

    const messageId = `smtp-${randomUUID()}`;
    const safeSubject = sanitizeHeaderLine(input.subject, 160);
    const safeKey = sanitizeHeaderLine(input.idempotencyKey, 160);
    const dotStuffedBody = input.text
      .replace(/\r?\n/g, "\r\n")
      .replace(/^\./gm, "..");

    const dataPayload = [
      `From: ${mailFrom}`,
      `To: ${recipients.join(", ")}`,
      `Subject: ${safeSubject}`,
      `Message-ID: <${messageId}@loombrace.example>`,
      `X-Idempotency-Key: ${safeKey}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      dotStuffedBody,
      ".",
    ].join("\r\n");

    await new Promise<void>((resolve, reject) => {
      const socket = createConnection({ host, port });
      socket.setTimeout(3_000);

      let buffer = "";
      let stage = 0;
      let rcptIdx = 0;
      let settled = false;

      const finishError = (code: string, message: string) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        reject(new EmailDeliveryError(code, message, { retryable: true }));
      };

      const finishOk = () => {
        if (settled) return;
        settled = true;
        socket.end();
        resolve();
      };

      socket.on("timeout", () => {
        finishError(
          "EMAIL_SMTP_TIMEOUT",
          `SMTP relay ${host}:${port} timed out.`
        );
      });

      socket.on("error", (err) => {
        finishError(
          "EMAIL_SMTP_CONNECT_FAILED",
          `SMTP relay ${host}:${port} unavailable: ${sanitizeHeaderLine(err.message, 140)}`
        );
      });

      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        const lines = buffer.split("\r\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (line.length < 3) continue;
          // Wait for final line of multi-line SMTP response (`NNN ...` vs `NNN-...`)
          if (line.length >= 4 && line[3] === "-") continue;

          const statusCode = Number.parseInt(line.slice(0, 3), 10);
          if (!Number.isFinite(statusCode)) continue;

          if (stage === 0) {
            if (statusCode !== 220) {
              finishError(
                "EMAIL_SMTP_GREETING_ERROR",
                `Unexpected SMTP greeting (${statusCode}).`
              );
              return;
            }
            stage = 1;
            socket.write("EHLO loombrace.local\r\n");
          } else if (stage === 1) {
            if (statusCode >= 400) {
              finishError(
                "EMAIL_SMTP_EHLO_ERROR",
                `SMTP EHLO rejected (${statusCode}).`
              );
              return;
            }
            stage = 2;
            socket.write(`MAIL FROM:<${envelopeFrom}>\r\n`);
          } else if (stage === 2) {
            if (statusCode >= 400) {
              finishError(
                "EMAIL_SMTP_MAIL_FROM_ERROR",
                `SMTP MAIL FROM rejected (${statusCode}).`
              );
              return;
            }
            stage = 3;
            socket.write(`RCPT TO:<${recipients[rcptIdx]}>\r\n`);
            rcptIdx += 1;
          } else if (stage === 3) {
            if (statusCode >= 400) {
              finishError(
                "EMAIL_SMTP_RCPT_ERROR",
                `SMTP RCPT TO rejected (${statusCode}).`
              );
              return;
            }
            if (rcptIdx < recipients.length) {
              socket.write(`RCPT TO:<${recipients[rcptIdx]}>\r\n`);
              rcptIdx += 1;
            } else {
              stage = 4;
              socket.write("DATA\r\n");
            }
          } else if (stage === 4) {
            if (statusCode !== 354) {
              finishError(
                "EMAIL_SMTP_DATA_ERROR",
                `SMTP DATA rejected (${statusCode}).`
              );
              return;
            }
            stage = 5;
            socket.write(`${dataPayload}\r\n`);
          } else if (stage === 5) {
            if (statusCode >= 400) {
              finishError(
                "EMAIL_SMTP_DELIVERY_ERROR",
                `SMTP message body rejected (${statusCode}).`
              );
              return;
            }
            stage = 6;
            socket.write("QUIT\r\n");
            finishOk();
            return;
          }
        }
      });
    });

    return {
      delivered: true,
      provider: "smtp",
      messageId,
    };
  }
}

export function getEmailProvider(
  overrideKind?: EmailProviderKind
): EmailProvider {
  const kind = overrideKind ?? resolveEmailProviderKind();
  if (kind === "resend") {
    return new ResendEmailProvider();
  }
  if (kind === "smtp") {
    return new SmtpEmailProvider();
  }
  return new ConsoleEmailProvider();
}
