import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { giveNewPin, makeIds } from '@/app/(app)/people/actions';
import { pinSignIn } from '@/app/(auth)/sign-in/actions';
import { POST as appPin } from '@/app/api/mobile/v1/auth/pin/route';
import { verifyPassword } from '@/lib/auth/password';
import { getViewer, session } from '@/lib/auth/session';
import { giveIds } from '@/lib/data/student-ids';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { addressHost, form, makeIdStudent, makeUser, rowsForm, signInAs, TEST_WORKSPACE_ID } from '../factories';
import { browser, MAIN_HOST, switchBrowser } from '../next-request';

// M19 T7b step 3 (LRN-07, J10, §8.9, §10.5): students without an e-mail sign in at their school's address with the ID and
// PIN on the teacher's sheet.

let slug = '';
let network = 0;
const atAddress = (at: string, ip = `198.51.100.${++network}`) => switchBrowser(new Map(), ip, addressHost(at));
const WRONG = { code: 'UNAUTHENTICATED', message: 'That ID and PIN do not match. Check the slip you were given.' };
const otherPin = (pin: string) => String((Number(pin) + 1) % 1_000_000).padStart(6, '0');

beforeAll(async () => {
  await db();
  await Promise.all([User, Membership].map((m) => m.syncIndexes()));
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
});

afterAll(async () => {
  await mailQueue().close();
});

async function newSchool(name: string) {
  const owner = await makeUser({ presets: ['owner'] });
  return createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, name);
}

describe('giving IDs and PINs', () => {
  it('numbers those without an ID with one step of the counter, keeps their own, and keeps only PIN hashes', async () => {
    const school = await newSchool('Numbering school');
    await withWorkspace(school.id, async () => {
      const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
      const slips = await giveIds([
        { userId: String(a._id) },
        { userId: String(b._id), ownId: ' 21 cs 045 ' },
        { userId: String(c._id) },
      ]);
      expect(slips.map((s) => s.loginId)).toEqual(['S001', '21CS045', 'S002']);
      expect((await Workspace.findById(school.id, { lastStudentNo: 1 }).lean())?.lastStudentNo).toBe(2);
      const first = slips[0];
      if (!first) throw new Error('no slip');
      expect(first.pin).toMatch(/^\d{6}$/);
      expect((await Membership.findOne({ userId: a._id }).lean())?.pinHash).toBeUndefined();
      const stored = await Membership.findOne({ userId: a._id }, { pinHash: 1 }).lean();
      expect(stored?.pinHash).not.toContain(first.pin);
      expect(await verifyPassword(stored?.pinHash ?? '', first.pin)).toBe(true);
    });
  });

  it('passes over a number typed as someone’s own, and refuses an ID that is taken or cannot be one', async () => {
    const school = await newSchool('Second numbering school');
    await withWorkspace(school.id, async () => {
      const [d, e, f] = [await makeUser(), await makeUser(), await makeUser()];
      const slips = await giveIds([{ userId: String(d._id), ownId: 's001' }, { userId: String(e._id) }]);
      expect(slips.map((s) => s.loginId)).toEqual(['S001', 'S002']);
      await expect(giveIds([{ userId: String(f._id), ownId: 'S002' }])).rejects.toMatchObject({
        code: 'CONFLICT',
        message: `The ID S002 is already ${e.name}'s.`,
      });
      await expect(giveIds([{ userId: String(f._id), ownId: '-S1' }])).rejects.toMatchObject({ code: 'VALIDATION' });
      await expect(
        giveIds([
          { userId: String(f._id), ownId: 'X1' },
          { userId: String(d._id), ownId: 'x1' },
        ]),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });
  });

  it('lets any number of accounts have no e-mail', async () => {
    await Promise.all([makeIdStudent(), makeIdStudent(), makeIdStudent()]);
    expect(await User.countDocuments({ email: { $exists: false } })).toBeGreaterThanOrEqual(3);
  });
});

describe('signing in with an ID and a PIN (J10)', () => {
  it('signs a student without an e-mail in at the address, as a learner, however the ID is typed', async () => {
    const { user, loginId, pin } = await makeIdStudent('Ritika Behera');
    atAddress(slug);
    expect(await pinSignIn(form({ loginId: ` ${loginId.toLowerCase()} `, pin, shared: 'true' }))).toEqual({
      ok: true,
      data: { next: '/home' },
    });
    expect(await getViewer()).toMatchObject({
      id: String(user._id),
      email: null,
      learner: true,
      permissions: new Set(),
      membership: { loginId },
    });
    expect((await session()).shared).toBe(true);
  });

  it('answers alike for a wrong PIN, an ID nobody has and one that cannot be an ID', async () => {
    const { loginId, pin } = await makeIdStudent();
    atAddress(slug);
    expect(await pinSignIn(form({ loginId, pin: otherPin(pin) }))).toMatchObject(WRONG);
    expect(await pinSignIn(form({ loginId: 'NOBODY9', pin }))).toMatchObject(WRONG);
    expect(await pinSignIn(form({ loginId: '_', pin }))).toMatchObject(WRONG);
  });

  it('locks one ID after five wrong PINs, and nobody else', async () => {
    const locked = await makeIdStudent();
    const other = await makeIdStudent();
    atAddress(slug);
    for (let i = 0; i < 5; i++) {
      expect(await pinSignIn(form({ loginId: locked.loginId, pin: otherPin(locked.pin) }))).toMatchObject(WRONG);
    }
    const school = await Workspace.findById(TEST_WORKSPACE_ID, { name: 1 }).lean();
    expect(await pinSignIn(form({ loginId: locked.loginId, pin: locked.pin }))).toMatchObject({
      code: 'RATE_LIMITED',
      message: expect.stringMatching(
        new RegExp(`^Too many tries for this ID\\. Wait \\d+ minutes?, or ask ${school?.name} for a new PIN\\.$`),
      ),
    });
    atAddress(slug);
    expect(await pinSignIn(form({ loginId: other.loginId, pin: other.pin }))).toMatchObject({ ok: true });
  });

  it('opens nothing at another school’s address, nor on the main site', async () => {
    const elsewhere = await newSchool('Another numbering school');
    const { loginId, pin } = await makeIdStudent();
    atAddress(elsewhere.slug);
    expect(await pinSignIn(form({ loginId, pin }))).toMatchObject(WRONG);
    switchBrowser(new Map(), '198.51.100.240', MAIN_HOST);
    expect(await pinSignIn(form({ loginId, pin }))).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('tells a paused student so, only after the right PIN', async () => {
    const { user, loginId, pin } = await makeIdStudent();
    atAddress(slug);
    // Suspended, or past a last day (WSP-16).
    for (const paused of [{ status: 'suspended' }, { status: 'active', endsAt: new Date(Date.now() - 1000) }]) {
      await Membership.updateOne({ userId: user._id }, { $set: paused });
      expect(await pinSignIn(form({ loginId, pin: otherPin(pin) }))).toMatchObject(WRONG);
      expect(await pinSignIn(form({ loginId, pin }))).toMatchObject({
        code: 'FORBIDDEN',
        message: expect.stringMatching(/has paused your access\. Ask them about it\.$/),
      });
    }
  });

  it('allows a network 100 wrong PINs a quarter-hour, then refuses it; right ones are not counted', async () => {
    const students = await Promise.all(Array.from({ length: 21 }, () => makeIdStudent()));
    const room = '198.51.100.230';
    atAddress(slug, room);
    for (const s of students.slice(0, 5)) {
      expect(await pinSignIn(form({ loginId: s.loginId, pin: s.pin }))).toMatchObject({ ok: true });
    }
    for (const s of students.slice(0, 20)) {
      for (let i = 0; i < 5; i++) {
        expect(await pinSignIn(form({ loginId: s.loginId, pin: otherPin(s.pin) }))).toMatchObject(WRONG);
      }
    }
    const last = students[20];
    if (!last) throw new Error('no student');
    expect(await pinSignIn(form({ loginId: last.loginId, pin: last.pin }))).toMatchObject({ code: 'RATE_LIMITED' });
    atAddress(slug);
    expect(await pinSignIn(form({ loginId: last.loginId, pin: last.pin }))).toMatchObject({ ok: true });
  });
});

describe('the student app signs in with an ID and a PIN', () => {
  const post = (body: unknown) =>
    new Request('http://localhost/api/mobile/v1', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('answers a token, with the ID in place of the e-mail', async () => {
    switchBrowser(new Map(), '198.51.100.231');
    const { loginId, pin } = await makeIdStudent('Sanjay Nayak');
    const signed = await appPin(post({ school: slug, loginId, pin }));
    expect(signed.status).toBe(200);
    expect(await signed.json()).toMatchObject({
      token: expect.any(String),
      user: { name: 'Sanjay Nayak', email: null, loginId, workspace: { slug } },
    });
    expect((await appPin(post({ school: slug, loginId, pin: otherPin(pin) }))).status).toBe(401);
  });
});

describe('making IDs on People (J2 step 5, J5)', () => {
  it('makes students who sign in with the slips of the answer, the only place the PINs are', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    await signInAs(admin);
    const own = `KV-${Date.now() % 100_000}`;
    const made = await makeIds(rowsForm([{ name: 'Ravi Kumar' }, { name: 'Asha Rao', ownId: own.toLowerCase() }]));
    if (!made.ok) throw new Error(made.message);
    expect(made.data).toMatchObject({
      next: '/people/sheet',
      message: '2 people added. Print their slips now.',
      sheet: {
        address: addressHost(slug),
        madeBy: admin.name,
        slips: [{ name: 'Ravi Kumar' }, { name: 'Asha Rao', loginId: own }],
      },
    });
    const [ravi, asha] = made.data.sheet.slips;
    const member = await Membership.findOne(
      { loginId: ravi.loginId },
      { userId: 1, roleIds: 1, email: 1, pinHash: 1 },
    ).lean();
    const student = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    expect(member?.roleIds.map(String)).toEqual([String(student?._id)]);
    expect(member?.email).toBeUndefined();
    expect(member?.pinHash).not.toContain(ravi.pin);
    const account = await User.findById(member?.userId).lean();
    expect(account).toMatchObject({ name: 'Ravi Kumar', status: 'active' });
    expect(account?.email).toBeUndefined();
    const log = await AuditLog.findOne({ action: 'member.ids', actorId: String(admin._id) }).lean();
    expect(log?.after).toEqual({ added: 2 });
    expect(JSON.stringify(log)).not.toContain(ravi.pin);
    for (const slip of [ravi, asha]) {
      atAddress(slug);
      // As the slip prints it: in two threes.
      const pin = `${slip.pin.slice(0, 3)} ${slip.pin.slice(3)}`;
      expect(await pinSignIn(form({ loginId: slip.loginId, pin }))).toMatchObject({ ok: true });
    }
  });

  it('adds nobody when a box is wrong or an ID is someone else’s, said at that box, and takes 200 at once', async () => {
    const taken = await makeIdStudent('Holder');
    await signInAs(await makeUser({ presets: ['admin'] }));
    const before = await Membership.countDocuments();
    const named: Record<string, string>[] = [
      { name: 'Meera', ownId: 'M 1' },
      {},
      { ownId: 'm1' },
      { name: 'Ravi', ownId: ' 7 a ' },
    ];
    expect(await makeIds(rowsForm(named))).toMatchObject({ fieldErrors: { name_2: ['Write the name.'] } });
    expect(await makeIds(rowsForm(named.with(2, { name: 'Asha', ownId: 'm1' })))).toMatchObject({
      fieldErrors: { ownId_2: ['M1 is on a row above already.'] },
    });
    const wrong: Record<string, string>[] = [
      { name: 'Meera' },
      { name: 'Ravi', ownId: taken.loginId },
      { name: 'Asha', ownId: '21_CS' },
      { name: '21CS046', ownId: 'Uma Rao' },
    ];
    expect(await makeIds(rowsForm(wrong))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: {
        ownId_1: [`${taken.loginId} is already Holder's.`],
        ownId_2: ['Use 2 to 30 letters and digits, with at least one digit, like 21CS045.'],
        ownId_3: ['Use 2 to 30 letters and digits, with at least one digit, like 21CS045.'],
      },
    });
    expect(await Membership.countDocuments()).toBe(before);
    const made = await makeIds(rowsForm(Array.from({ length: 200 }, (_, i) => ({ name: `Learner ${i + 1}` }))));
    expect(made.ok && new Set(made.data.sheet.slips.map((s) => s.loginId)).size).toBe(200);
    expect(await Membership.countDocuments()).toBe(before + 200);
  });

  it('is for whoever manages people: not a teacher', async () => {
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await makeIds(rowsForm([{ name: 'Meera' }]))).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('gives a new PIN: the old one and its sessions end, and a lock is lifted', async () => {
    const { user, loginId, pin } = await makeIdStudent('Forgetful Student');
    atAddress(slug);
    expect(await pinSignIn(form({ loginId, pin }))).toMatchObject({ ok: true });
    const phone = browser.cookies;
    atAddress(slug);
    for (let i = 0; i < 5; i++) expect(await pinSignIn(form({ loginId, pin: otherPin(pin) }))).toMatchObject(WRONG);
    expect(await pinSignIn(form({ loginId, pin }))).toMatchObject({ code: 'RATE_LIMITED' });

    await signInAs(await makeUser({ presets: ['support'] }));
    const given = await giveNewPin(form({ memberId: String(user._id) }));
    if (!given.ok) throw new Error(given.message);
    const [slip] = given.data.sheet.slips;
    expect(slip.loginId).toBe(loginId);
    expect(await AuditLog.exists({ action: 'member.pin', entityId: String(user._id) })).not.toBeNull();

    switchBrowser(phone, '198.51.100.251', addressHost(slug));
    expect(await getViewer()).toBeNull();
    atAddress(slug);
    if (slip.pin !== pin) expect(await pinSignIn(form({ loginId, pin }))).toMatchObject(WRONG);
    expect(await pinSignIn(form({ loginId, pin: slip.pin }))).toMatchObject({ ok: true });
  });

  it('gives an ID to a student with an e-mail, who stays signed in, and none to someone who only teaches', async () => {
    const student = await makeUser();
    const teacher = await makeUser({ presets: ['teacher'] });
    await signInAs(await makeUser({ presets: ['admin'] }));
    const given = await giveNewPin(form({ memberId: String(student._id) }));
    expect(given.ok && given.data.sheet.slips).toEqual([
      { name: student.name, loginId: expect.stringMatching(/^S\d{3,}$/), pin: expect.stringMatching(/^\d{6}$/) },
    ]);
    expect((await User.findById(student._id, { sessionVersion: 1 }).lean())?.sessionVersion).toBe(
      student.sessionVersion,
    );
    expect(await giveNewPin(form({ memberId: String(teacher._id) }))).toMatchObject({ code: 'CONFLICT' });
    await signInAs(teacher);
    expect(await giveNewPin(form({ memberId: String(student._id) }))).toMatchObject({ code: 'FORBIDDEN' });
  });
});
