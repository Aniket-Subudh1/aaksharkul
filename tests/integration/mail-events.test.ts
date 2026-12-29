import { execFileSync } from 'node:child_process';
import { createSign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/webhooks/mail/route';
import { countBounced, getMember, listMembers } from '@/lib/data/people';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { istDayKey } from '@/lib/domain/time';
import { env } from '@/lib/env';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { User } from '@/lib/models/user';
import { CODE_FIRST, mailQueue, nearRedis, redis } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { startMailWorker } from '@/worker/jobs/mail';
import { makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

// M26 P8 (LCH-09): the mail service's word of what it could not deliver, signed here as Amazon signs it, with a
// certificate made for this run; and what follows for the people and for the rest of a bad list.

const sent: string[] = [];
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail: async ({ to }: { to: string }) => void sent.push(to) }) },
}));

const TOPIC = 'arn:aws:sns:us-east-1:111122223333:mail-back';
const CERT = 'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-1.pem';
const DAY = 86_400_000;
let key = '';
let cert = '';
let asked: string[] = [];

type Fields = Record<string, string>;
const signedText = (message: Fields) =>
  Object.keys(message)
    .sort()
    .map((field) => `${field}\n${message[field]}\n`)
    .join('');
// A post of the service. `over` changes it after it was signed.
function post(message: Fields, over: Fields = {}, version: '1' | '2' = '2') {
  const Signature = createSign(version === '1' ? 'RSA-SHA1' : 'RSA-SHA256')
    .update(signedText(message))
    .sign(key, 'base64');
  const body = { ...message, SignatureVersion: version, Signature, SigningCertURL: CERT, ...over };
  return POST(new Request('http://localhost/api/webhooks/mail', { method: 'POST', body: JSON.stringify(body) }));
}
const notice = (message: unknown): Fields => ({
  Type: 'Notification',
  MessageId: crypto.randomUUID(),
  TopicArn: TOPIC,
  Message: JSON.stringify(message),
  Timestamp: new Date().toISOString(),
});
const bounce = (emails: string[], bounceType = 'Permanent') =>
  notice({
    notificationType: 'Bounce',
    bounce: { bounceType, bouncedRecipients: emails.map((emailAddress) => ({ emailAddress })) },
  });
const complaint = (email: string) =>
  notice({ eventType: 'Complaint', complaint: { complainedRecipients: [{ emailAddress: email }] } });

const member = (email: string) => Membership.findOne({ email }).lean();

beforeAll(async () => {
  await db();
  const dir = mkdtempSync(join(tmpdir(), 'mail-events-'));
  const [keyFile, certFile] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '2',
      '-subj',
      '/CN=sns',
      '-keyout',
      keyFile,
      '-out',
      certFile,
    ],
    { stdio: 'ignore' },
  );
  [key, cert] = [readFileSync(keyFile, 'utf8'), readFileSync(certFile, 'utf8')];
  rmSync(dir, { recursive: true });
});
beforeEach(async () => {
  Object.assign(env(), { MAIL_TOPIC_ARN: TOPIC });
  asked = [];
  sent.length = 0;
  vi.restoreAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    asked.push(String(url));
    return new Response(String(url).endsWith('.pem') ? cert : 'ok');
  });
  const keys = await nearRedis().keys('invites:*');
  if (keys.length > 0) await nearRedis().del(...keys);
});
afterAll(async () => {
  await mailQueue().close();
  await Promise.all([redis().quit(), nearRedis().quit()]);
});

describe('the mail service’s posts', () => {
  it('are taken only from our own topic, signed by Amazon, and unchanged', async () => {
    const { email } = await makeUser();
    const real = bounce([email ?? '']);
    // Signed, but of someone else's topic: anyone can have one.
    expect((await post({ ...real, TopicArn: 'arn:aws:sns:us-east-1:999:theirs' })).status).toBe(401);
    expect((await post(real, { Message: real.Message.replace('Permanent', 'permanent') })).status).toBe(401);
    expect(
      (await post(real, { SigningCertURL: 'https://sns.us-east-1.amazonaws.com.evil.example/c.pem' })).status,
    ).toBe(401);
    expect((await post(real, { SigningCertURL: 'http://sns.us-east-1.amazonaws.com/c.pem' })).status).toBe(401);
    expect((await POST(new Request('http://localhost', { method: 'POST', body: 'hello' }))).status).toBe(401);
    expect(asked.filter((url) => !url.startsWith('https://sns.us-east-1.amazonaws.com/'))).toEqual([]);
    expect((await member(email ?? ''))?.bouncedAt).toBeNull();
    Object.assign(env(), { MAIL_TOPIC_ARN: undefined });
    expect((await post(real)).status).toBe(404);
  });

  it('begin with one that asks whether we want them, which is answered', async () => {
    const SubscribeURL = 'https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription&Token=abc';
    const confirm = { ...notice({}), Type: 'SubscriptionConfirmation', Token: 'abc', SubscribeURL };
    expect((await post(confirm)).status).toBe(200);
    expect(asked).toContain(SubscribeURL);
    asked = [];
    expect((await post({ ...confirm, SubscribeURL: 'https://example.com/?Token=abc' })).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it('mark an address that came back for good, wherever it is, and no other; either signature will do', async () => {
    const [gone, full] = [await makeUser(), await makeUser()];
    const owner = await User.create({ name: 'O', email: `o.${newId()}@example.test`, status: 'active' });
    const other = await createWorkspaceFor(
      { id: String(owner._id), name: 'O', email: owner.email ?? '' },
      `Other ${newId()}`,
      'institute',
    );
    await withWorkspace(other.id, () =>
      Membership.create({ userId: gone._id, name: gone.name, email: gone.email, addedBy: owner._id }),
    );
    expect((await post(bounce([full.email ?? ''], 'Transient'))).status).toBe(200);
    expect((await post(bounce([`"Riya" <${gone.email?.toUpperCase()}>`]), {}, '1')).status).toBe(200);
    expect((await member(full.email ?? ''))?.bouncedAt).toBeNull();
    const since = (await member(gone.email ?? ''))?.bouncedAt;
    expect(since).toBeInstanceOf(Date);
    await withWorkspace(other.id, async () => expect((await member(gone.email ?? ''))?.bouncedAt).toBeInstanceOf(Date));
    // The same post again changes nothing.
    await post(bounce([gone.email ?? '']));
    expect((await member(gone.email ?? ''))?.bouncedAt).toEqual(since);

    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(await countBounced()).toBe(1);
    const { rows, total } = await listMembers({ bounced: true, page: 1 });
    expect([total, rows.map((row) => [row.id, row.bounces])]).toEqual([1, [[String(gone._id), true]]]);
    expect(await getMember(String(gone._id))).toMatchObject({ bounces: true });
    expect(await getMember(String(full._id))).toMatchObject({ bounces: false });
  });

  it('stop the reminders to whoever called one spam, and nothing else', async () => {
    const { email } = await makeUser();
    expect((await post(complaint(email ?? ''))).status).toBe(200);
    expect(await member(email ?? '')).toMatchObject({ reminderEmails: false, bouncedAt: null, status: 'active' });
  });
});

describe('a list with many wrong addresses', () => {
  const today = () => `invites:${TEST_WORKSPACE_ID}:${istDayKey(new Date())}`;
  const message = (to: string) => ({ to, subject: 'You are invited', text: 'Hello', html: '<p>Hello</p>' });

  it('waits until tomorrow once more than 5 in 100 came back, and whoever sent it is told once', async () => {
    const by = await makeUser({ presets: ['teacher'] });
    const added = await Promise.all([0, 1, 2, 3].map(() => makeUser()));
    await Membership.updateMany({ userId: { $in: added.map((one) => one._id) } }, { $set: { addedBy: by._id } });
    const longAgo = await makeUser();
    await Membership.collection.updateOne(
      { userId: longAgo._id },
      { $set: { createdAt: new Date(Date.now() - 3 * DAY) } },
    );
    await nearRedis().hset(today(), 'sent', 40);
    // Someone here for days does not count against a list; two of 40 are not yet too many.
    await post(bounce([longAgo.email ?? '', added[0].email ?? '', added[1].email ?? '']));
    const told = () => Notification.find({ userId: by._id }, { title: 1, href: 1 }).lean();
    expect(await told()).toEqual([]);
    await post(bounce([added[2].email ?? '']));
    await post(bounce([added[3].email ?? '']));
    expect(await told()).toMatchObject([
      {
        title: 'Invitations wait until tomorrow: 3 of 40 e-mails came back. Put those addresses right or remove them.',
        href: '/people?bounced=1',
      },
    ]);

    const worker = startMailWorker(env().REDIS_URL);
    const events = new QueueEvents('mail', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
    await events.waitUntilReady();
    try {
      const invitation = await mailQueue().add('send', { ...message('next@example.test'), invitation: true });
      const code = await mailQueue().add('send', message('code@example.test'), CODE_FIRST);
      await code.waitUntilFinished(events);
      await vi.waitFor(async () => expect(await invitation.isDelayed()).toBe(true));
      expect(sent).toEqual(['code@example.test']);
      // It goes at the start of the next day in India, by its own count again.
      const job = await mailQueue().getJob(invitation.id ?? '');
      const at = (job?.timestamp ?? 0) + (job?.delay ?? 0);
      expect(at - Date.now()).toBeLessThanOrEqual(DAY);
      expect(istDayKey(new Date(at + 60_000))).toBe(istDayKey(new Date(Date.now() + DAY)));
      // Another workspace's go on.
      const owner = await User.create({ name: 'P', email: `p.${newId()}@example.test`, status: 'active' });
      const fine = await createWorkspaceFor(
        { id: String(owner._id), name: 'P', email: owner.email ?? '' },
        `Fine ${newId()}`,
        'institute',
      );
      const theirs = await withWorkspace(fine.id, () =>
        mailQueue().add('send', { ...message('theirs@example.test'), invitation: true }),
      );
      await theirs.waitUntilFinished(events);
      expect(sent).toEqual(['code@example.test', 'theirs@example.test']);
      expect(await nearRedis().hget(`invites:${fine.id}:${istDayKey(new Date())}`, 'sent')).toBe('1');
      await invitation.remove();
    } finally {
      await Promise.all([worker.close(), events.close()]);
    }
  });
});
