import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login } from '@/app/(auth)/actions';
import { confirmLearnerCode, resendLearnerCode, sendLearnerCode } from '@/app/(auth)/sign-in/actions';
import { GET as addressKnown } from '@/app/api/address/known/route';
import { POST as appCode } from '@/app/api/mobile/v1/auth/code/route';
import { POST as appConfirm } from '@/app/api/mobile/v1/auth/confirm/route';
import { assessmentAccess, offeringAccess } from '@/lib/auth/access';
import { schoolOf } from '@/lib/auth/host';
import { codesBusy, NEW_PEOPLE_AN_HOUR } from '@/lib/auth/learner-sign-in';
import { getViewer, renewAddressSession, session } from '@/lib/auth/session';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Listing } from '@/lib/models/listing';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Otp } from '@/lib/models/otp';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import {
  addressHost,
  form,
  makeAssessment,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';
import { browser, MAIN_HOST, switchBrowser } from '../next-request';

// M19 T7b (02 §8.5): a workspace's address names its workspace, and a session made there is a learner's, for that
// host alone.

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };

async function signedIn() {
  const viewer = await getViewer();
  if (!viewer) throw new Error('nobody is signed in on this host');
  return viewer;
}
const HOUR = 3_600_000;
let slug = '';

beforeAll(async () => {
  await db();
  await Otp.syncIndexes();
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
});

afterAll(async () => {
  await mailQueue().close();
});

describe('a session made on a workspace address', () => {
  it('is a learner of that workspace, holding no permission, whoever the person is', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    await signInAtAddress(owner, slug);
    const viewer = await getViewer();
    expect(viewer?.workspace?.id).toBe(TEST_WORKSPACE_ID);
    expect(viewer?.learner).toBe(true);
    expect(viewer?.permissions.size).toBe(0);
    expect(viewer?.staffId).not.toBe(String(owner._id));
    expect(viewer?.membership?.roleNames).toEqual(['Owner']);
  });

  it('counts on no other host: neither the main site nor another address', async () => {
    const person = await makeUser();
    const theirs = await createWorkspaceFor(
      { id: String(person._id), name: person.name, email: person.email },
      'Another school',
    );
    await signInAtAddress(person, slug);
    expect(await getViewer()).not.toBeNull();
    browser.host = MAIN_HOST;
    expect(await getViewer()).toBeNull();
    browser.host = addressHost(theirs.slug);
    expect(await getViewer()).toBeNull();
  });

  it('is not made by the main site: a main-site session counts on no address', async () => {
    const person = await makeUser({ presets: ['teacher'] });
    await signInAs(person);
    expect(await getViewer()).not.toBeNull();
    browser.host = addressHost(slug);
    expect(await getViewer()).toBeNull();
  });

  it('needs an active membership of the workspace the address names', async () => {
    const owner = await makeUser();
    const theirs = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email },
      'Only mine',
    );
    await signInAtAddress(owner, slug);
    await withWorkspace(TEST_WORKSPACE_ID, () => Membership.deleteOne({ userId: owner._id }));
    expect(await getViewer()).toBeNull();
    await signInAtAddress(owner, theirs.slug);
    expect((await getViewer())?.workspace?.id).toBe(theirs.id);
    await Workspace.updateOne({ _id: theirs.id }, { $set: { status: 'suspended' } });
    expect(await getViewer()).toBeNull();
  });

  it('ends after 30 days, or 3 hours on a shared computer', async () => {
    const person = await makeUser();
    await signInAtAddress(person, slug, { at: Date.now() - 29 * 24 * HOUR });
    expect(await getViewer()).not.toBeNull();
    await signInAtAddress(person, slug, { at: Date.now() - 30 * 24 * HOUR - 1000 });
    expect(await getViewer()).toBeNull();
    await signInAtAddress(person, slug, { shared: true, at: Date.now() - 2 * HOUR });
    expect(await getViewer()).not.toBeNull();
    await signInAtAddress(person, slug, { shared: true, at: Date.now() - 3 * HOUR - 1000 });
    expect(await getViewer()).toBeNull();
  });

  it('is renewed when it is due, and not before', async () => {
    const person = await makeUser();
    const twoDays = Date.now() - 48 * HOUR;
    await signInAtAddress(person, slug, { at: twoDays });
    await renewAddressSession(Date.now());
    expect((await session()).at).toBeGreaterThan(Date.now() - 5_000);
    const fresh = (await session()).at;
    await renewAddressSession(Date.now());
    expect((await session()).at).toBe(fresh);
  });
});

describe('on their own students’ address, a teacher is a student', () => {
  it('teaches the course on the main site, and only learns it there', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const run = await makeOffering({ facultyIds: [teacher._id] });
    await signInAs(teacher);
    expect(await offeringAccess(await signedIn(), String(run._id))).toBe('teach');

    await signInAtAddress(teacher, slug);
    const there = await signedIn();
    await expect(offeringAccess(there, String(run._id))).rejects.toMatchObject(NOT_FOUND);
    await Enrollment.create({ offeringId: run._id, studentId: teacher._id, status: 'active' });
    expect(await offeringAccess(there, String(run._id))).toBe('learn');
  });

  it('does not own their standalone test there', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const test = await makeAssessment({ offeringId: null, ownerIds: [teacher._id] });
    await signInAs(teacher);
    expect((await assessmentAccess(await signedIn(), String(test._id))).access).toBe('manage');
    await signInAtAddress(teacher, slug);
    await expect(assessmentAccess(await signedIn(), String(test._id))).rejects.toMatchObject(NOT_FOUND);
  });
});

// T7b step 2 (LRN-02, J9, §8.9): a code by e-mail, asked for and typed at the address.

let network = 0;
// A new browser at a workspace's address, from a network of its own unless one is named.
const atAddress = (at: string, ip = `198.51.100.${++network}`) => switchBrowser(new Map(), ip, addressHost(at));
let seq = 0;
const nextEmail = () => `learner${++seq}.${Date.now()}@example.test`;

// The step after the e-mail: the page moves to the code, whose address names the row.
async function ask(email: string, fields: Record<string, string> = {}): Promise<string> {
  const step = await sendLearnerCode(form({ email, ...fields })).catch((error: unknown) => error);
  const digest = String((step as { digest?: string }).digest);
  const otpId = digest.match(/;\/login\?otp=([a-f\d]{24})/)?.[1];
  if (!otpId) throw new Error(`no code step: ${digest}`);
  return otpId;
}

// The last code e-mail queued to an address.
async function codeMail(to: string) {
  const jobs = await mailQueue().getJobs(['waiting', 'prioritized']);
  return jobs
    .filter((j) => j.name === 'send' && 'to' in j.data && j.data.to === to)
    .sort((a, b) => b.timestamp - a.timestamp)
    .at(0);
}
const codeOf = async (email: string) => {
  const mail = await codeMail(email);
  const subject = mail && 'subject' in mail.data ? mail.data.subject : '';
  return subject.match(/^(\d{6}) is your code for /)?.[1] ?? '';
};
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

async function newSchool(name: string) {
  const owner = await makeUser({ presets: ['owner'] });
  const made = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, name);
  return { ...made, owner };
}

describe('a student signs in with a code (J9)', () => {
  it('answers alike for a known, an unknown and a turned-off e-mail, and mails only who may sign in', async () => {
    const known = await makeUser();
    const off = await makeUser({ status: 'disabled' });
    const stranger = nextEmail();
    atAddress(slug);
    for (const email of [known.email, stranger, off.email]) {
      expect(await ask(email)).toMatch(/^[a-f\d]{24}$/);
    }
    expect(await codeOf(known.email)).toMatch(/^\d{6}$/);
    expect(await codeOf(stranger)).toMatch(/^\d{6}$/);
    expect(await codeMail(off.email)).toBeUndefined();
  });

  it('is refused on the main site and at an address nobody has', async () => {
    switchBrowser(new Map(), '198.51.100.250', MAIN_HOST);
    expect(await sendLearnerCode(form({ email: nextEmail() }))).toMatchObject({ code: 'NOT_FOUND' });
    atAddress('nobody-here');
    expect(await sendLearnerCode(form({ email: nextEmail() }))).toMatchObject({
      code: 'NOT_FOUND',
      message: 'This address is not in use.',
    });
  });

  it('makes someone new a student, with the name they give together with the code, and the code works once', async () => {
    const email = nextEmail();
    atAddress(slug);
    const otpId = await ask(email, { shared: 'true' });
    const code = await codeOf(email);

    expect(await confirmLearnerCode(form({ otpId, code: wrong(code) }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { code: ['You have 4 tries left.'] },
    });
    expect(await confirmLearnerCode(form({ otpId, code }))).toEqual({ ok: true, data: { needsName: true } });
    expect((await Otp.findById(otpId).lean())?.attempts).toBe(1);
    expect(await User.exists({ email })).toBeNull();

    expect(await confirmLearnerCode(form({ otpId, code, name: 'Meera Das', next: '/courses' }))).toEqual({
      ok: true,
      data: { next: '/courses' },
    });
    const user = await User.findOne({ email }).select('+passwordHash').lean();
    expect(user).toMatchObject({ name: 'Meera Das', status: 'active' });
    expect(user?.passwordHash).toBeUndefined();
    const student = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    const member = await Membership.findOne({ userId: user?._id }).lean();
    expect(member).toMatchObject({ name: 'Meera Das', email, roleIds: [student?._id], addedBy: user?._id });
    expect(
      await AuditLog.exists({ action: 'member.add', entityId: String(user?._id), actorId: String(user?._id) }),
    ).not.toBeNull();

    const viewer = await signedIn();
    expect(viewer).toMatchObject({ id: String(user?._id), learner: true });
    expect((await session()).shared).toBe(true);
    expect(await confirmLearnerCode(form({ otpId, code, name: 'Meera Das' }))).toMatchObject({ code: 'CLOSED' });
  });

  it('does nothing at another address with a code asked for at this one', async () => {
    const other = await newSchool('Ravi Coding Club');
    const email = nextEmail();
    atAddress(slug);
    const otpId = await ask(email);
    const code = await codeOf(email);
    atAddress(other.slug);
    expect(await confirmLearnerCode(form({ otpId, code, name: 'Ravi' }))).toMatchObject({ code: 'CLOSED' });
    expect(await User.exists({ email })).toBeNull();
  });

  it('tells a stranger, only after the right code, that only people added may join, and makes nothing', async () => {
    const closed = await newSchool('Asha Physics Classes');
    await Workspace.updateOne({ _id: closed.id }, { $set: { joining: 'added' } });
    const email = nextEmail();
    atAddress(closed.slug);
    const otpId = await ask(email);
    const code = await codeOf(email);
    expect(await confirmLearnerCode(form({ otpId, code: wrong(code) }))).toMatchObject({ code: 'VALIDATION' });
    expect(await confirmLearnerCode(form({ otpId, code }))).toMatchObject({
      code: 'FORBIDDEN',
      message: `You have not been added to Asha Physics Classes yet. Ask them to add ${email}.`,
    });
    expect(await User.exists({ email })).toBeNull();
    expect(await Otp.exists({ _id: otpId })).toBeNull();
  });

  it('lets in someone added where only people added may join', async () => {
    const closed = await newSchool('Closed but known');
    await Workspace.updateOne({ _id: closed.id }, { $set: { joining: 'added' } });
    const added = await withWorkspace(closed.id, () => makeUser());
    atAddress(closed.slug);
    const otpId = await ask(added.email);
    expect(await confirmLearnerCode(form({ otpId, code: await codeOf(added.email) }))).toEqual({
      ok: true,
      data: { next: '/home' },
    });
    expect((await signedIn()).workspace?.id).toBe(closed.id);
  });

  // M20 T6 (SMP-05): an open join link brings a stranger in as a student; another page does not.
  it('lets in a stranger who came by an open join link where only people added may join', async () => {
    const closed = await newSchool('Closed but joinable');
    await Workspace.updateOne({ _id: closed.id }, { $set: { joining: 'added' } });
    const token = 'Ab3_-Ab3_-Ab3_-Ab3_-Ab3_';
    await withWorkspace(closed.id, async () => {
      const course = await Course.create({ title: 'Spoken English' });
      await Offering.create({
        courseId: course._id,
        title: 'Spoken English',
        category: 'skill',
        facultyIds: [closed.owner._id],
        credits: { theory: 0, practice: 0, project: 0 },
        status: 'active',
        joinToken: token,
        joinOpen: true,
      });
    });
    const stranger = nextEmail();
    atAddress(closed.slug);
    const elsewhere = await ask(stranger, { next: '/home' });
    expect(
      await confirmLearnerCode(form({ otpId: elsewhere, code: await codeOf(stranger), name: 'Riya', next: '/home' })),
    ).toMatchObject({ code: 'FORBIDDEN' });
    const otpId = await ask(stranger, { next: `/j/${token}` });
    expect(
      await confirmLearnerCode(form({ otpId, code: await codeOf(stranger), name: 'Riya', next: `/j/${token}` })),
    ).toEqual({ ok: true, data: { next: `/j/${token}` } });
    const user = await User.findOne({ email: stranger }, { _id: 1 }).lean();
    const student = await withWorkspace(closed.id, () => Role.findOne({ preset: 'student' }, { _id: 1 }).lean());
    expect(
      await withWorkspace(closed.id, () => Membership.findOne({ userId: user?._id }, { roleIds: 1 }).lean()),
    ).toMatchObject({ roleIds: [student?._id] });
  });

  // M21 T8 (STO-04, J2): buying is how one joins. A page on sale brings a stranger in as a student; no other page does.
  it('lets in a stranger who came for a page on sale where only people added may join', async () => {
    const closed = await newSchool('Closed but selling');
    await Workspace.updateOne({ _id: closed.id }, { $set: { joining: 'added' } });
    const page = (slug: string, status: 'published' | 'draft' | 'removed' = 'published', workspaceActive = true) => ({
      item: 'course' as const,
      itemId: newId(),
      slug,
      title: slug,
      pricing: 'paid' as const,
      price: 49_900,
      status,
      workspaceActive,
    });
    await withWorkspace(closed.id, () =>
      Listing.create([
        page('on-sale'),
        page('a-draft', 'draft'),
        page('taken-off', 'removed'),
        page('out-of-sight', 'published', false),
      ]),
    );
    const comingFor = async (next: string) => {
      const email = nextEmail();
      atAddress(closed.slug);
      const otpId = await ask(email, { next });
      const answer = await confirmLearnerCode(form({ otpId, code: await codeOf(email), name: 'Riya', next }));
      return { answer, email };
    };
    for (const next of [
      '/c/a-draft/buy',
      '/c/taken-off',
      '/c/out-of-sight/buy',
      '/c/nothing-here',
      '/c/on-sale/reviews',
      '/c/on-sale/buy/more',
      '/x/c/on-sale',
      '/courses',
    ]) {
      const { answer, email } = await comingFor(next);
      expect(answer, next).toMatchObject({ code: 'FORBIDDEN' });
      expect(await User.exists({ email }), next).toBeNull();
    }
    const student = await withWorkspace(closed.id, () => Role.findOne({ preset: 'student' }, { _id: 1 }).lean());
    for (const next of ['/c/on-sale', '/c/on-sale/buy', '/c/on-sale/buy?coupon=LAUNCH20']) {
      const { answer, email } = await comingFor(next);
      expect(answer, next).toEqual({ ok: true, data: { next } });
      const user = await User.findOne({ email }, { _id: 1 }).lean();
      expect(
        await withWorkspace(closed.id, () => Membership.findOne({ userId: user?._id }, { roleIds: 1 }).lean()),
      ).toMatchObject({ roleIds: [student?._id] });
    }
  });

  it('finishes an invited account without a password, under the name the person types', async () => {
    const invited = await makeUser({ status: 'invited', name: 'M. Das' });
    atAddress(slug);
    const otpId = await ask(invited.email);
    const code = await codeOf(invited.email);
    expect(await confirmLearnerCode(form({ otpId, code }))).toEqual({ ok: true, data: { needsName: true } });
    expect(await confirmLearnerCode(form({ otpId, code, name: 'Meera Das' }))).toMatchObject({ ok: true });
    expect(await User.findById(invited._id, { name: 1, status: 1 }).lean()).toMatchObject({
      name: 'Meera Das',
      status: 'active',
    });
    expect(await Membership.findOne({ userId: invited._id }, { name: 1 }).lean()).toMatchObject({ name: 'Meera Das' });
    // The main site still asks for a password, which a code never set.
    switchBrowser(new Map(), '198.51.100.249', MAIN_HOST);
    expect(await login(form({ email: invited.email, password: 'anything at all' }))).toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });

  it('makes one account and one membership when the same code is confirmed twice at once', async () => {
    const email = nextEmail();
    atAddress(slug);
    const otpId = await ask(email);
    const code = await codeOf(email);
    const both = await Promise.all([
      confirmLearnerCode(form({ otpId, code, name: 'Twice' })),
      confirmLearnerCode(form({ otpId, code, name: 'Twice' })),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    const user = await User.findOne({ email }, { _id: 1 }).lean();
    expect(await User.countDocuments({ email })).toBe(1);
    expect(await Membership.countDocuments({ userId: user?._id })).toBe(1);
  });

  it('refuses, after the right code, someone suspended there and an account turned off', async () => {
    const paused = await makeUser();
    await Membership.updateOne({ userId: paused._id }, { $set: { status: 'suspended' } });
    const school = await Workspace.findById(TEST_WORKSPACE_ID, { name: 1 }).lean();
    atAddress(slug);
    let otpId = await ask(paused.email);
    expect(await confirmLearnerCode(form({ otpId, code: await codeOf(paused.email) }))).toMatchObject({
      code: 'FORBIDDEN',
      message: `${school?.name} has paused your access. Ask them about it.`,
    });

    // Past a last day (WSP-16), the same.
    const ended = await makeUser();
    await Membership.updateOne({ userId: ended._id }, { $set: { endsAt: new Date(Date.now() - 1000) } });
    otpId = await ask(ended.email);
    expect(await confirmLearnerCode(form({ otpId, code: await codeOf(ended.email) }))).toMatchObject({
      code: 'FORBIDDEN',
      message: `${school?.name} has paused your access. Ask them about it.`,
    });

    const leaving = await makeUser();
    otpId = await ask(leaving.email);
    const code = await codeOf(leaving.email);
    await User.updateOne({ _id: leaving._id }, { $set: { status: 'disabled' } });
    expect(await confirmLearnerCode(form({ otpId, code }))).toMatchObject({
      code: 'FORBIDDEN',
      message: 'This account has been turned off.',
    });
    expect(await getViewer()).toBeNull();
  });

  it('sends a new code a minute after the last, and the old one stops working', async () => {
    const person = await makeUser();
    atAddress(slug);
    const otpId = await ask(person.email);
    const first = await codeOf(person.email);
    expect(await resendLearnerCode(form({ otpId }))).toMatchObject({ code: 'RATE_LIMITED' });
    await Otp.updateOne({ _id: otpId }, { $set: { sentAt: new Date(Date.now() - 61_000) } });
    expect(await resendLearnerCode(form({ otpId }))).toEqual({ ok: true, data: undefined });
    const second = await codeOf(person.email);
    expect(second).not.toBe(first);
    expect(await confirmLearnerCode(form({ otpId, code: first }))).toMatchObject({ code: 'VALIDATION' });
    expect(await confirmLearnerCode(form({ otpId, code: second }))).toMatchObject({ ok: true });
  });

  it('mails the code from the school’s name, ahead of every other e-mail', async () => {
    const email = nextEmail();
    atAddress(slug);
    await ask(email);
    const mail = await codeMail(email);
    const school = await Workspace.findById(TEST_WORKSPACE_ID, { name: 1 }).lean();
    expect(mail?.data).toMatchObject({ fromName: school?.name });
    expect(mail?.opts.priority).toBe(0);
    // A job with no priority leaves before every prioritized one, and every other e-mail is prioritized.
    expect(await mail?.getState()).toBe('waiting');
    expect(mailQueue().defaultJobOptions.priority).toBe(10);
  });
});

describe('a whole class on one network', () => {
  it('signs in 200 new students, each with a code; past the hour’s limit no code leaves, and the page says so', async () => {
    const school = await newSchool('A big first day');
    const room = '198.51.100.200';
    atAddress(school.slug, room);
    const signIn = async () => {
      const email = nextEmail();
      const otpId = await ask(email);
      const done = await confirmLearnerCode(form({ otpId, code: await codeOf(email), name: 'A student' }));
      expect(done).toMatchObject({ ok: true });
    };
    expect(NEW_PEOPLE_AN_HOUR.individual).toBe(200);
    for (let i = 0; i < 200; i += 20) await Promise.all(Array.from({ length: 20 }, signIn));
    expect(await withWorkspace(school.id, () => Membership.countDocuments())).toBe(201);

    const found = await schoolOf(school.slug);
    if (!found) throw new Error('the school is gone');
    expect(await codesBusy(found)).toBe(false);
    const late = nextEmail();
    expect(await ask(late)).toMatch(/^[a-f\d]{24}$/);
    expect(await codeMail(late)).toBeUndefined();
    expect(await codesBusy(found)).toBe(true);
    // Someone the school knows still gets theirs.
    const known = await withWorkspace(school.id, () => makeUser());
    await ask(known.email);
    expect(await codeOf(known.email)).toMatch(/^\d{6}$/);
  });

  it('allows 60 wrong codes a quarter-hour, then refuses the network', async () => {
    const room = '198.51.100.201';
    atAddress(slug, room);
    const rows = [];
    for (let i = 0; i < 13; i++) {
      const email = nextEmail();
      rows.push({ otpId: await ask(email), code: await codeOf(email) });
    }
    for (const { otpId, code } of rows.slice(0, 12)) {
      for (let t = 0; t < 5; t++) {
        expect(await confirmLearnerCode(form({ otpId, code: wrong(code) }))).toMatchObject({ code: 'VALIDATION' });
      }
    }
    const last = rows[12];
    expect(
      await confirmLearnerCode(form({ otpId: last?.otpId ?? '', code: last?.code ?? '', name: 'Late' })),
    ).toMatchObject({
      code: 'RATE_LIMITED',
    });
    atAddress(slug);
    expect(
      await confirmLearnerCode(form({ otpId: last?.otpId ?? '', code: last?.code ?? '', name: 'Late' })),
    ).toMatchObject({
      ok: true,
    });
  });
});

describe('the student app signs in with a code', () => {
  const post = (body: unknown) =>
    new Request('http://localhost/api/mobile/v1', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('asks a new person their name, then answers with a token for the workspace', async () => {
    switchBrowser(new Map(), '198.51.100.202');
    const email = nextEmail();
    const asked = await appCode(post({ school: slug, email }));
    expect(asked.status).toBe(200);
    const { otpId } = (await asked.json()) as { otpId: string };
    const code = await codeOf(email);
    expect(await (await appConfirm(post({ school: slug, otpId, code }))).json()).toEqual({ needsName: true });
    const signed = await appConfirm(post({ school: slug, otpId, code, name: 'Kiran' }));
    expect(signed.status).toBe(200);
    expect(await signed.json()).toMatchObject({
      token: expect.any(String),
      user: { name: 'Kiran', email, workspace: { slug } },
    });
  });

  it('sends someone who only teaches there to the web', async () => {
    switchBrowser(new Map(), '198.51.100.203');
    const teacher = await makeUser({ presets: ['teacher'] });
    const { otpId } = (await (await appCode(post({ school: slug, email: teacher.email }))).json()) as {
      otpId: string;
    };
    const refused = await appConfirm(post({ school: slug, otpId, code: await codeOf(teacher.email) }));
    expect(refused.status).toBe(403);
  });

  it('knows no school by a slug nobody has', async () => {
    switchBrowser(new Map(), '198.51.100.204');
    expect((await appCode(post({ school: 'nobody-here', email: nextEmail() }))).status).toBe(404);
  });
});

describe('the certificate check for addresses (Q12)', () => {
  const asks = async (domain: string) =>
    (await addressKnown(new Request(`http://127.0.0.1:3100/api/address/known?domain=${domain}`))).status;

  it('answers yes for a workspace’s address, open or suspended, and no for anything else', async () => {
    const school = await newSchool(`Certificate School ${Date.now()}`);
    expect(await asks(`${school.slug}.localhost`)).toBe(200);
    expect(await asks(`${school.slug.toUpperCase()}.localhost.`)).toBe(200);
    await Workspace.updateOne({ _id: school.id }, { $set: { status: 'suspended' } });
    expect(await asks(`${school.slug}.localhost`)).toBe(200);
    expect(await asks('nobody-has-this.localhost')).toBe(404);
    expect(await asks('localhost')).toBe(404);
    expect(await asks(`a.${school.slug}.localhost`)).toBe(404);
    expect(await asks('example.com')).toBe(404);
    expect(await asks('')).toBe(404);
  });

  it('answers the server on its own machine, and nobody who asks by a name of the site', async () => {
    const school = await newSchool(`Asked School ${Date.now()}`);
    const by = async (headers: Record<string, string>) =>
      (
        await addressKnown(
          new Request(`http://127.0.0.1:3100/api/address/known?domain=${school.slug}.localhost`, { headers }),
        )
      ).status;
    // As the server asks: by this machine's number.
    expect(await by({ 'x-forwarded-host': '127.0.0.1:3100' })).toBe(200);
    // Through the site: the main site, an address, somebody's own domain.
    expect(await by({ 'x-forwarded-host': 'localhost:3000' })).toBe(404);
    expect(await by({ 'x-forwarded-host': `${school.slug}.localhost:3000` })).toBe(404);
    expect(await by({ 'x-forwarded-host': 'learn.acme.test' })).toBe(404);
  });
});
