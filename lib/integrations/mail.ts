import 'server-only';
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '@/lib/env';

let transport: Transporter | undefined;

export async function sendMail(message: {
  to: string;
  subject: string;
  text: string;
  html: string;
  calendar?: { method: 'REQUEST' | 'CANCEL'; content: string };
  fromName?: string;
  unsubscribe?: string;
}): Promise<void> {
  const { SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD, MAIL_FROM } = env();
  transport ??= nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_SECURE,
    auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASSWORD } : undefined,
  });
  const { calendar, fromName, unsubscribe, ...mail } = message;
  // T7b: a workspace's name in front of our own address (`"Name" <lms@…>`); nodemailer quotes it.
  const from = fromName ? { name: fromName, address: /<([^>]+)>/.exec(MAIL_FROM)?.[1] ?? MAIL_FROM } : MAIL_FROM;
  // M03c T4: a calendar part that Gmail and Outlook read as an invitation (Yes · Maybe · No) and add to the calendar.
  await transport.sendMail({
    from,
    ...mail,
    // RFC 8058: the mailbox's own Unsubscribe button, which asks this address without opening a page.
    ...(unsubscribe && {
      headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    }),
    ...(calendar ? { icalEvent: { method: calendar.method, filename: 'invite.ics', content: calendar.content } } : {}),
  });
}
