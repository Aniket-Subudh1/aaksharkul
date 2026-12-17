import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { askEmailChange, confirmOwnEmail } from '@/app/(app)/profile/actions';
import { hashPassword } from '@/lib/auth/password';
import { getViewer } from '@/lib/auth/session';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Membership } from '@/lib/models/membership';
import { Otp } from '@/lib/models/otp';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { addressHost, form, makeIdStudent, makeUser, signInAs, signInAtAddress, TEST_WORKSPACE_ID } from '../factories';
import { browser, switchBrowser } from '../next-request';

// M19 T8 (WSP-17, J16): changing the e-mail of one's own account.

const PASSWORD = 'correct horse 1';
let slug = '';
let school = '';
let seq = 0;
const nextEmail = () => `moved${++seq}.${Date.now()}@example.test`;

beforeAll(async () => {
  await db();
  await Promise.all([User, Membership, Otp].map((m) => m.syncIndexes()));
  const workspace = await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1, name: 1 }).lean();
  slug = workspace?.slug ?? '';
  school = workspace?.name ?? '';
});

afterAll(async () => {
  await mailQueue().close();
});

async function mailsTo(to: string) {
  const jobs = await mailQueue().getJobs(['waiting', 'prioritized', 'delayed']);
  return jobs.flatMap((j) => ('to' in j.data && j.data.to === to ? [j.data] : []));
}
async function codeTo(to: string): Promise<string> {
  const code = (await mailsTo(to)).map((m) => /^(\d{6}) is your code to change/.exec(m.subject)?.[1]).find(Boolean);
  if (!code) throw new Error(`no code was sent to ${to}`);
  return code;
}
const other = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

async function ask(fields: Record<string, string>): Promise<string> {
  const asked = await askEmailChange(form(fields));
  if (!asked.ok) throw new Error(`${asked.message} ${JSON.stringify(asked.fieldErrors)}`);
  return new URL(asked.data.next, 'http://localhost').searchParams.get('change') ?? '';
}

describe('with a password, on the main site', () => {
  it('asks for it, confirms the new address, tells the old one and changes every workspace’s copy', async () => {
    const person = await makeUser({ presets: ['teacher'], passwordHash: await hashPassword(PASSWORD) });
    const own = await createWorkspaceFor(
      { id: String(person._id), name: person.name, email: person.email },
      'Evening classes',
    );
    await signInAs(person);
    const elsewhere = new Map(browser.cookies);
    const email = nextEmail();
    expect(await askEmailChange(form({ email, password: 'not it at all' }))).toMatchObject({
      fieldErrors: { password: ['That is not your password.'] },
    });
    expect(await askEmailChange(form({ email: person.email.toUpperCase(), password: PASSWORD }))).toMatchObject({
      fieldErrors: { email: ['This is your e-mail already.'] },
    });
    const otpId = await ask({ email, password: PASSWORD });
    expect((await User.findById(person._id, { email: 1 }).lean())?.email).toBe(person.email);
    const code = await codeTo(email);
    expect(await confirmOwnEmail(form({ otpId, code: other(code) }))).toMatchObject({
      message: 'You have 4 tries left.',
      fieldErrors: { code: ['That code is not right.'] },
    });
    expect(await confirmOwnEmail(form({ otpId, code }))).toMatchObject({ ok: true });

    expect((await User.findById(person._id, { email: 1 }).lean())?.email).toBe(email);
    expect((await Membership.findOne({ userId: person._id }, { email: 1 }).lean())?.email).toBe(email);
    expect(
      await withWorkspace(own.id, async () => (await Membership.findOne({ userId: person._id }).lean())?.email),
    ).toBe(email);
    expect((await mailsTo(person.email)).map((m) => m.subject)).toEqual(['Your e-mail was changed']);
    expect(await AuditLog.findOne({ action: 'user.email_changed', entityId: String(person._id) }).lean()).toMatchObject(
      { before: { email: person.email }, after: { email } },
    );
    // This browser goes on; the other is signed out, and the code works once.
    expect((await getViewer())?.email).toBe(email);
    switchBrowser(elsewhere);
    expect(await getViewer()).toBeNull();
    await signInAs({ _id: person._id, sessionVersion: person.sessionVersion + 1 });
    expect(await confirmOwnEmail(form({ otpId, code }))).toMatchObject({ code: 'CLOSED' });
  });

  it('says an e-mail is someone’s only to whoever can read its code', async () => {
    const holder = await makeUser();
    await signInAs(await makeUser({ presets: ['teacher'], passwordHash: await hashPassword(PASSWORD) }));
    const otpId = await ask({ email: holder.email, password: PASSWORD });
    expect(await confirmOwnEmail(form({ otpId, code: await codeTo(holder.email) }))).toMatchObject({
      code: 'CONFLICT',
      message: 'This e-mail is already in use.',
    });
  });

  it('is five a hour, five tries each, and never someone else’s to confirm', async () => {
    const person = await makeUser({ presets: ['teacher'], passwordHash: await hashPassword(PASSWORD) });
    await signInAs(person);
    const email = nextEmail();
    const otpId = await ask({ email, password: PASSWORD });
    const code = await codeTo(email);
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await confirmOwnEmail(form({ otpId, code }))).toMatchObject({ code: 'CLOSED' });
    await signInAs(person);
    for (let i = 0; i < 5; i++) await confirmOwnEmail(form({ otpId, code: other(code) }));
    expect(await confirmOwnEmail(form({ otpId, code }))).toMatchObject({ code: 'CLOSED' });
    for (let i = 0; i < 4; i++) await ask({ email: nextEmail(), password: PASSWORD });
    expect(await askEmailChange(form({ email: nextEmail(), password: PASSWORD }))).toMatchObject({
      code: 'RATE_LIMITED',
    });
  });
});

describe('at a workspace’s address (J16)', () => {
  it('asks someone without a password for the code of each address', async () => {
    const student = await makeUser();
    await signInAtAddress(student, slug);
    const email = nextEmail();
    const otpId = await ask({ email });
    const [code, oldCode] = [await codeTo(email), await codeTo(student.email)];
    expect((await mailsTo(email))[0]?.fromName).toBe(school);
    expect(await confirmOwnEmail(form({ otpId, code }))).toMatchObject({
      fieldErrors: { oldCode: ['That code is not right.'] },
    });
    // The code of one address does nothing for the other.
    expect(await confirmOwnEmail(form({ otpId, code: oldCode, oldCode: code }))).toMatchObject({ ok: false });
    expect(await confirmOwnEmail(form({ otpId, code, oldCode }))).toMatchObject({ ok: true });
    expect(await getViewer()).toMatchObject({ email, learner: true });
  });

  it('lets a student with only an ID add an e-mail, or sends them to the school when it is in use', async () => {
    const { user, loginId } = await makeIdStudent('Uma Sahoo');
    const student = { _id: user._id, sessionVersion: user.sessionVersion };
    await signInAtAddress(student, slug);
    const holder = await makeUser();
    const refused = await ask({ email: holder.email });
    expect(await confirmOwnEmail(form({ otpId: refused, code: await codeTo(holder.email) }))).toMatchObject({
      message: `This e-mail is already in use. Ask ${school} to move you to it.`,
    });
    const email = nextEmail();
    const otpId = await ask({ email });
    expect(await confirmOwnEmail(form({ otpId, code: await codeTo(email) }))).toMatchObject({ ok: true });
    expect(await getViewer()).toMatchObject({ email, membership: { loginId } });
  });

  it('sends someone with a password to the main site', async () => {
    const teacher = await makeUser({ presets: ['teacher'], passwordHash: await hashPassword(PASSWORD) });
    await signInAtAddress(teacher, slug);
    expect(await askEmailChange(form({ email: nextEmail(), password: PASSWORD }))).toMatchObject({
      code: 'FORBIDDEN',
      message: 'Change your e-mail on the main site, where you sign in with your password.',
    });
    expect(browser.host).toBe(addressHost(slug));
  });
});
