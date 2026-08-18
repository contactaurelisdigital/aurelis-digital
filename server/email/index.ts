import { env } from '../env';

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
};

export type EmailResult = { ok: true; id?: string } | { ok: false; error: string };

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<EmailResult>;
}

/**
 * Development / unconfigured fallback. Logs the message instead of dropping it
 * silently so a missing EMAIL_API_KEY is obvious but never blocks a lead from
 * being stored — the database is the source of truth, email is a notification.
 */
const consoleProvider: EmailProvider = {
  name: 'console',
  async send(message) {
    console.info(
      `[aurelis-os][email:console] to=${message.to} subject="${message.subject}"\n${message.text}`,
    );
    return { ok: true };
  },
};

/** Resend (https://resend.com) — plain REST, no SDK dependency. */
const resendProvider: EmailProvider = {
  name: 'resend',
  async send(message) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.email.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: env.email.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
          reply_to: message.replyTo,
        }),
      });

      if (!response.ok) {
        const body = await response.text();
        return { ok: false, error: `Resend responded ${response.status}: ${body.slice(0, 400)}` };
      }
      const data = (await response.json()) as { id?: string };
      return { ok: true, id: data.id };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Unknown email transport error' };
    }
  },
};

export function getEmailProvider(): EmailProvider {
  if (env.email.provider === 'resend' && env.email.apiKey) return resendProvider;
  return consoleProvider;
}

export async function sendEmail(message: EmailMessage): Promise<EmailResult> {
  return getEmailProvider().send(message);
}

export function emailConfigured(): boolean {
  return getEmailProvider().name !== 'console' && Boolean(env.email.adminNotification);
}
