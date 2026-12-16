import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { confirmSignup, createWorkspace, resendSignupCode, startSignup } from '@/app/(auth)/signup/actions';
import { resetPassword } from '@/app/(auth)/actions';
import { verifyPassword } from '@/lib/auth/password';
import { getViewer, requireViewer } from '@/lib/auth/session';
import { passwordLink } from '@/lib/auth/tokens';
import { getPendingSignup } from '@/lib/data/users';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Membership } from '@/lib/models/membership';
import { Otp } from '@/lib/models/otp';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { KIND_MODULES } from '@/lib/schemas/modules';
import { withWorkspace } from '@/lib/tenancy';
import { form, makeUser, newId } from '../factories';
import { switchBrowser } from '../next-request';

// M19 T6 (WSP-01, WSP-02, J1, J3): sign-up by e-mailed code, the first workspace, and an invitation accepted.

const redirectsTo = (path: string) => ({
  digest: expect.stringMatching(new RegExp(`;${path.replace(/[?]/g, '\\?')};`)),
});
// A new workspace is entered through `/switch`, which opens Home.
const toNewWorkspace = { ok: true, data: { next: expect.stringMatching(/^\/switch\?w=[a-z0-9-]+&next=%2Fhome$/) } };
let ip = 0;
const freshBrowser = () => switchBrowser(new Map(), `198.51.100.${++ip}`);
let seq = 0;
const nextEmail = () => `signup${++seq}.${Date.now()}@example.test`;
const PASSWORD = 'correct-horse-9';

beforeAll(async () => {
  await db();
  await Promise.all([Otp, User, Workspace].map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await mailQueue().close();
});

// The last message queued to an address, as the worker would send it.
async function lastMail(to: string): Promise<{ subject: string; text: string } | undefined> {
  const jobs = await mailQueue().getJobs(['waiting', 'delayed', 'prioritized']);
  return jobs
    .filter((j) => j.name === 'send' && 'to' in j.data && j.data.to === to)
    .sort((a, b) => b.timestamp - a.timestamp)
    .map((j) => ('subject' in j.data && 'text' in j.data ? { subject: j.data.subject, text: j.data.text } : undefined))
    .at(0);
}

// Step 1: the page moves to step 2, whose address names the pending sign-up.
async function start(email: string, over: Record<string, string> = {}): Promise<string> {
  const step = await startSignup(form({ name: 'Asha Mohanty', email, password: PASSWORD, ...over })).catch(
    (error: unknown) => error,
  );
  const digest = String((step as { digest?: string }).digest);
  const otpId = digest.match(/\/signup\?otp=([a-f\d]{24})/)?.[1];
  if (!otpId) throw new Error(`no step 2: ${digest}`);
  return otpId;
}

const codeOf = async (email: string) => (await lastMail(email))?.subject.match(/^(\d{6}) is your/)?.[1] ?? '';

describe('signing up (J1)', () => {
  it('e-mails a code, keeps the password only as a hash, and makes the account on the right code', async () => {
    freshBrowser();
    const email = nextEmail();
    const otpId = await start(email);
    expect(await getPendingSignup(otpId)).toEqual({ email: expect.stringMatching(/^si••••@example\.test$/) });
    const otp = await Otp.findById(otpId).lean();
    expect(otp?.passwordHash).toBeDefined();
    expect(otp?.passwordHash).not.toContain(PASSWORD);
    expect(await User.exists({ email })).toBeNull();

    const code = await codeOf(email);
    expect(code).toMatch(/^\d{6}$/);
    await expect(confirmSignup(form({ otpId, code }))).rejects.toMatchObject(redirectsTo('/home'));
    const user = await User.findOne({ email }).select('+passwordHash').lean();
    expect(user).toMatchObject({ name: 'Asha Mohanty', status: 'active' });
    expect(await verifyPassword(user?.passwordHash ?? '', PASSWORD)).toBe(true);
    expect(await Otp.exists({ _id: otpId })).toBeNull();
    expect(await AuditLog.exists({ action: 'user.signed_up', entityId: user?._id })).toBeTruthy();
    // Signed in, with no workspace yet: Home's gate sends them to name one.
    const viewer = await getViewer();
    expect(viewer).toMatchObject({ id: String(user?._id), workspace: null });
    await expect(requireViewer('member')).rejects.toMatchObject(redirectsTo('/signup?step=workspace'));
  });

  it('counts five tries, says how many are left, and refuses an expired code', async () => {
    freshBrowser();
    const email = nextEmail();
    const otpId = await start(email);
    const code = await codeOf(email);
    const wrong = code === '000000' ? '111111' : '000000';
    expect(await confirmSignup(form({ otpId, code: wrong }))).toMatchObject({
      code: 'VALIDATION',
      message: 'That code is not right.',
      fieldErrors: { code: ['You have 4 tries left.'] },
    });
    for (let i = 0; i < 3; i++) await confirmSignup(form({ otpId, code: wrong }));
    expect(await confirmSignup(form({ otpId, code: wrong }))).toMatchObject({
      fieldErrors: { code: ['No tries left. Send a new code.'] },
    });
    expect(await confirmSignup(form({ otpId, code }))).toMatchObject({
      code: 'CLOSED',
      message: 'There are no tries left for that code. Send a new one.',
    });

    const later = await start(nextEmail());
    await Otp.updateOne({ _id: later }, { $set: { sentAt: new Date(Date.now() - 11 * 60_000) } });
    expect(await confirmSignup(form({ otpId: later, code: '123456' }))).toMatchObject({
      code: 'CLOSED',
      message: 'That code has expired. Send a new one.',
    });
    expect(await User.exists({ email })).toBeNull();
  });

  it('sends a new code a minute after the last, and the old one stops working', async () => {
    freshBrowser();
    const email = nextEmail();
    const otpId = await start(email);
    const first = await codeOf(email);
    expect(await resendSignupCode(form({ otpId }))).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
    await Otp.updateOne({ _id: otpId }, { $set: { sentAt: new Date(Date.now() - 61_000) } });
    expect(await resendSignupCode(form({ otpId }))).toEqual({ ok: true, data: undefined });
    const second = await codeOf(email);
    if (second !== first) {
      expect(await confirmSignup(form({ otpId, code: first }))).toMatchObject({ code: 'VALIDATION' });
    }
    await expect(confirmSignup(form({ otpId, code: second }))).rejects.toMatchObject(redirectsTo('/home'));
  });

  it('never says an e-mail is registered: the page moves on, and the e-mail carries no code', async () => {
    freshBrowser();
    const existing = await makeUser({ email: nextEmail(), passwordHash: 'kept', name: 'Old Name' });
    const otpId = await start(existing.email);
    const mail = await lastMail(existing.email);
    expect(mail?.subject).toBe('You already have an Aaksharkul account');
    expect(mail?.text).not.toMatch(/\b\d{6}\b/);
    for (const code of ['000000', '123456']) {
      expect(await confirmSignup(form({ otpId, code }))).toMatchObject({ code: 'VALIDATION' });
    }
    expect(await User.findById(existing._id).select('+passwordHash').lean()).toMatchObject({
      passwordHash: 'kept',
      name: 'Old Name',
    });
  });

  it('finishes an invited account: the password is set and its workspace is there', async () => {
    freshBrowser();
    const invited = await makeUser({ email: nextEmail(), status: 'invited', presets: ['teacher'] });
    const otpId = await start(invited.email);
    await expect(confirmSignup(form({ otpId, code: await codeOf(invited.email) }))).rejects.toMatchObject(
      redirectsTo('/home'),
    );
    expect(await User.findById(invited._id).lean()).toMatchObject({ status: 'active' });
    expect((await getViewer())?.workspace).not.toBeNull();
  });

  it('returns to the page that asked for an account, and keeps it through the steps', async () => {
    freshBrowser();
    const email = nextEmail();
    const otpId = await start(email, { next: '/courses/join/abc' });
    expect((await lastMail(email))?.text).toContain(`/signup?otp=${otpId}&next=%2Fcourses%2Fjoin%2Fabc`);
    await expect(
      confirmSignup(form({ otpId, code: await codeOf(email), next: '/courses/join/abc' })),
    ).rejects.toMatchObject(redirectsTo('/courses/join/abc'));
    // Another site is never a place to return to.
    const outside = await start(nextEmail(), { next: '//evil.example' });
    expect(outside).toMatch(/^[a-f\d]{24}$/);
  });

  it('refuses a password that is the e-mail', async () => {
    freshBrowser();
    const email = nextEmail();
    expect(await startSignup(form({ name: 'A', email, password: email }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { password: ['Your password must not be your email address.'] },
    });
  });
});

describe('the first workspace (WSP-02)', () => {
  it('makes an Individual workspace with its presets, and its maker its Owner, in it at once', async () => {
    freshBrowser();
    const email = nextEmail();
    const otpId = await start(email);
    await expect(confirmSignup(form({ otpId, code: await codeOf(email) }))).rejects.toMatchObject(redirectsTo('/home'));
    expect(await createWorkspace(form({ name: "Asha's Physics Classes" }))).toEqual({
      ok: true,
      data: { next: '/switch?w=asha-s-physics-classes&next=%2Fhome' },
    });

    const viewer = await getViewer();
    const workspace = await Workspace.findOne({ name: "Asha's Physics Classes", ownerId: viewer?.id }).lean();
    expect(workspace).toMatchObject({ kind: 'individual', status: 'active', modules: [...KIND_MODULES.individual] });
    expect(workspace?.slug).toMatch(/^asha-s-physics-classes(-[a-z0-9]{4})?$/);
    expect(viewer?.workspace).toMatchObject({ id: String(workspace?._id), kind: 'individual' });
    expect(viewer?.membership?.presets).toEqual(['owner']);
    expect(viewer?.permissions.has('workspace.settings')).toBe(true);
    const roles = await withWorkspace(String(workspace?._id), () => Role.find({}, { preset: 1 }).lean());
    expect(roles.map((r) => r.preset).sort()).toEqual(['admin', 'assistant', 'owner', 'student', 'teacher']);
    expect(
      await AuditLog.exists({ action: 'workspace.create', workspaceId: workspace?._id, actorId: viewer?.id }),
    ).toBeTruthy();
  });

  it('gives a taken or reserved name another address, and allows five a day', async () => {
    freshBrowser();
    const user = await makeUser({ email: nextEmail() });
    const { signIn } = await import('@/lib/auth/session');
    await signIn({ id: String(user._id), sessionVersion: user.sessionVersion });
    const name = `Clash ${newId().toHexString().slice(-6)}`;
    for (let i = 0; i < 2; i++) {
      expect(await createWorkspace(form({ name }))).toMatchObject(toNewWorkspace);
    }
    const slugs = (await Workspace.find({ name }, { slug: 1 }).sort({ _id: 1 }).lean()).map((w) => w.slug);
    expect(slugs[0]).toBe(name.toLowerCase().replace(' ', '-'));
    expect(slugs[1]).toMatch(new RegExp(`^${slugs[0]}-[a-z0-9]{4}$`));
    expect(await createWorkspace(form({ name: 'Admin' }))).toMatchObject(toNewWorkspace);
    expect((await Workspace.findOne({ name: 'Admin', ownerId: user._id }).lean())?.slug).toMatch(/^w-[a-z0-9]{4}$/);
    expect(await createWorkspace(form({ name: 'Fourth' }))).toMatchObject(toNewWorkspace);
    expect(await createWorkspace(form({ name: 'Fifth' }))).toMatchObject(toNewWorkspace);
    expect(await createWorkspace(form({ name: 'Sixth' }))).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
    expect(await Workspace.countDocuments({ ownerId: user._id })).toBe(5);
  });

  it('is for someone signed in', async () => {
    freshBrowser();
    expect(await createWorkspace(form({ name: 'Nobody' }))).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
  });
});

describe('an invitation accepted (J3)', () => {
  it('asks the name the person goes by, and writes it on the account and its memberships', async () => {
    freshBrowser();
    const invited = await makeUser({ email: nextEmail(), status: 'invited', name: 'Typed by admin' });
    const link = await passwordLink({ uid: String(invited._id), sv: invited.sessionVersion, purpose: 'invite' });
    const token = new URL(link).searchParams.get('token') ?? '';
    const fields = { token, password: 'fresh-horse-7', confirm: 'fresh-horse-7' };
    expect(await resetPassword(form({ ...fields, name: '' }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { name: ['Enter your name.'] },
    });
    // Invited as a student: My learning.
    await expect(resetPassword(form({ ...fields, name: 'Ravi Patnaik' }))).rejects.toMatchObject(
      redirectsTo('/learning'),
    );
    expect(await User.findById(invited._id).lean()).toMatchObject({ name: 'Ravi Patnaik', status: 'active' });
    expect(await Membership.findOne({ userId: invited._id }).lean()).toMatchObject({
      name: 'Ravi Patnaik',
    });
  });
});
