import 'server-only';
import { createVerify, X509Certificate, type KeyObject } from 'node:crypto';
import nodemailer, { type Transporter } from 'nodemailer';
import { z } from 'zod';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { log } from '@/lib/log';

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

// --- What the mail service tells us back (M26 P8) ---
// Amazon SES publishes each bounce and complaint to a topic of Amazon SNS, which posts it here. As their guides have
// it: docs.aws.amazon.com/ses/latest/dg/notification-contents.html and
// docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html (read 29 Dec 2026).

const Told = z.object({
  Type: z.enum(['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation']),
  MessageId: z.string(),
  TopicArn: z.string(),
  Message: z.string(),
  Timestamp: z.string(),
  Subject: z.string().optional(),
  Token: z.string().optional(),
  SubscribeURL: z.string().optional(),
  SignatureVersion: z.enum(['1', '2']),
  Signature: z.string(),
  SigningCertURL: z.string(),
});
const recipients = z
  .array(z.object({ emailAddress: z.string() }))
  .transform((list) => list.map(({ emailAddress: at }) => (/<([^>]+)>/.exec(at)?.[1] ?? at).trim().toLowerCase()));
// `eventType` where the service is set to publish events, `notificationType` where it is set to notify.
const Feedback = z.object({
  kind: z.string(),
  bounce: z.object({ bounceType: z.string(), bouncedRecipients: recipients }).optional(),
  complaint: z.object({ complainedRecipients: recipients }).optional(),
});

export type MailEvent = { type: 'bounced' | 'complained'; emails: string[] } | { type: 'none' };

export const mailEventsConfigured = () => env().MAIL_TOPIC_ARN !== undefined;

const refuse = (why: string): never => {
  log.warn('a mail event was refused', { why });
  throw new AppError('FORBIDDEN', 'This is not from the mail service.');
};

// Only an address of Amazon's own notification service is ever fetched, whatever a message names.
function atAmazon(address: string): URL {
  const url = URL.canParse(address) ? new URL(address) : refuse('no address');
  if (url.protocol !== 'https:' || !/^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(url.host)) refuse('address');
  return url;
}

const keys = new Map<string, KeyObject>();
async function signingKey(address: string): Promise<KeyObject> {
  const url = atAmazon(address).href;
  const known = keys.get(url);
  if (known) return known;
  const answer = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!answer.ok) throw new Error(`the mail service's certificate answered ${answer.status}`);
  const key = new X509Certificate(await answer.text()).publicKey;
  keys.set(url, key);
  return key;
}

const FIELDS = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
  UnsubscribeConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
} as const;

// One post of the service: who it could not deliver to for good, or who called an e-mail spam. Anyone may publish to a
// topic of their own and have it signed, so the topic must be ours as well. The first post asks whether we want the
// rest, and is answered here. A mailbox that is only full, or an answer that someone is away, is nothing to act on.
export async function parseMailEvent(rawBody: string): Promise<MailEvent> {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return refuse('not JSON');
  }
  const parsed = Told.safeParse(body);
  if (!parsed.success) return refuse('shape');
  const told = parsed.data;
  if (told.TopicArn !== env().MAIL_TOPIC_ARN) return refuse('topic');
  const signed = FIELDS[told.Type]
    .flatMap((field) => (told[field] === undefined ? [] : [`${field}\n${told[field]}\n`]))
    .join('');
  const genuine = createVerify(told.SignatureVersion === '1' ? 'RSA-SHA1' : 'RSA-SHA256')
    .update(signed, 'utf8')
    .verify(await signingKey(told.SigningCertURL), told.Signature, 'base64');
  if (!genuine) return refuse('signature');
  if (told.Type === 'SubscriptionConfirmation') {
    const answer = await fetch(atAmazon(told.SubscribeURL ?? ''), { signal: AbortSignal.timeout(10_000) });
    if (!answer.ok) throw new Error(`the mail service's topic answered ${answer.status}`);
    log.info('mail events confirmed');
  }
  if (told.Type !== 'Notification') return { type: 'none' };
  const message = z
    .looseObject({ notificationType: z.string().optional(), eventType: z.string().optional() })
    .safeParse(JSON.parse(told.Message));
  if (!message.success) return { type: 'none' };
  const feedback = Feedback.safeParse({
    ...message.data,
    kind: message.data.eventType ?? message.data.notificationType,
  });
  if (!feedback.success) return { type: 'none' };
  const { kind, bounce, complaint } = feedback.data;
  if (kind === 'Bounce' && bounce?.bounceType === 'Permanent')
    return { type: 'bounced', emails: bounce.bouncedRecipients };
  if (kind === 'Complaint' && complaint) return { type: 'complained', emails: complaint.complainedRecipients };
  return { type: 'none' };
}
