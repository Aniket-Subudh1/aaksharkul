import { mongo, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addMembers,
  addStaff,
  addStudents,
  changeMemberDetails,
  changeMemberRoles,
  countSections,
  importMembers,
  printSlips,
} from '@/app/(app)/people/actions';
import { pinSignIn } from '@/app/(auth)/sign-in/actions';
import { getViewer, setWorkspace } from '@/lib/auth/session';
import { getSeatRun } from '@/lib/data/offerings';
import {
  countWaitingForSlips,
  getMember,
  getMemberPlaces,
  listMembers,
  listPeoplePlaces,
  peopleNamed,
} from '@/lib/data/people';
import { getOwnPlace } from '@/lib/data/users';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { istDateToDate } from '@/lib/domain/time';
import { AuditLog } from '@/lib/models/audit-log';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Intake } from '@/lib/models/intake';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { Term } from '@/lib/models/term';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { tally } from '@/lib/rate-limit';
import { SeatStudentsJob } from '@/lib/schemas/jobs';
import type { PresetKey } from '@/lib/schemas/permissions';
import { inJobWorkspace, withWorkspace } from '@/lib/tenancy';
import { seatStudents } from '@/worker/jobs/classes';
import {
  addressHost,
  enroll,
  form,
  makeCourse,
  makeIdStudent,
  makeOffering,
  makeUser,
  newId,
  rowsForm,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';
import { switchBrowser } from '../next-request';

// M24 (UNI-01, UNI-06): the people of a university, from one file or written on the page, their slips, and the APAAR id.

// A day inside the term of the classes made here.
const TODAY = istDateToDate('2026-08-10');
const DAY = 24 * 60 * 60_000;

type Doc = { _id: Types.ObjectId };
type Boxes = Record<string, string>;

let seq = 0;
const email = (tag: string) => `${tag}.${++seq}.${Date.now()}@example.test`;
const roleOf = async (preset: PresetKey) => (await Role.findOne({ preset }, { _id: 1 }).lean())?._id;
const people = (...rows: string[]) => form({ file: new File([rows.join('\n')], 'people.csv', { type: 'text/csv' }) });
const said = (message: string) => ({ ok: true, data: { message } });
const refused = (...file: string[]) => ({
  ok: false,
  code: 'VALIDATION',
  message: expect.any(String),
  fieldErrors: { file },
});
const asPreset = async (preset: PresetKey) => {
  const person = await makeUser({ presets: [preset] });
  await signInAs(person);
  return person;
};
const member = (query: object) => Membership.findOne(query).lean();
const APAAR = () => String(100_000_000_000 + ++seq);

const toSection = (batch: Doc, section: string, ...rows: Boxes[]) =>
  addStudents(rowsForm(rows, { intakeId: String(batch._id), section }));
const toStaff = async (preset: PresetKey, department: Doc, ...rows: Boxes[]) =>
  addStaff(rowsForm(rows, { roleId: String(await roleOf(preset)), departmentId: String(department._id) }));
// The boxes that are wrong, each with what is said there, and no other box.
const marked = (fieldErrors: Record<string, string[]>) => ({
  ok: false,
  code: 'VALIDATION',
  message: expect.any(String),
  fieldErrors,
});

// Two programmes: a batch of two sections and one of a single section, and a batch without sections.
async function college() {
  const tag = `N${++seq}`;
  const department = await Department.create({ code: `CS${tag}`, name: 'Computer Science' });
  const [btech, mba] = await Program.create([
    { code: `BT${tag}`, name: 'B.Tech', departmentId: department._id, durationSemesters: 8 },
    { code: `MB${tag}`, name: 'MBA', departmentId: department._id, durationSemesters: 4 },
  ]);
  const [first, second, managers] = await Intake.create([
    { programId: btech._id, name: `BT${tag} 2026–30`, startYear: 2026, sections: ['A', 'B'] },
    { programId: btech._id, name: `BT${tag} 2025–29`, startYear: 2025, sections: ['A'] },
    { programId: mba._id, name: `MB${tag} 2026–28`, startYear: 2026, sections: [] },
  ]);
  return { tag, department, btech, mba, first, second, managers };
}

type College = Awaited<ReturnType<typeof college>>;

// Another university with the same places, and its owner at work in it.
async function elsewhere() {
  const owner = await makeUser({ presets: ['owner'] });
  const { id } = await createWorkspaceFor(
    { id: String(owner._id), name: owner.name, email: owner.email },
    'Another University',
    'university',
  );
  await signInAs(owner);
  await setWorkspace(id);
  return { id, owner, ...(await withWorkspace(id, college)) };
}

// A class of each of these sections of the first batch, in a term that is on.
async function classesOf({ tag, department, btech, first }: College, ...sections: string[]) {
  const term = await Term.create({
    code: `${tag}-ODD`,
    name: 'Odd 2026',
    academicYear: '2026-27',
    startsOn: istDateToDate('2026-07-15'),
    endsOn: istDateToDate('2026-12-20'),
  });
  const place = { termId: term._id, programId: btech._id, intakeId: first._id, departmentId: department._id };
  return Promise.all(sections.map((section) => makeOffering({ ...place, section })));
}
const inside = async (run: Doc) =>
  (await Enrollment.distinct('studentId', { offeringId: run._id, status: 'active' })).map(String).sort();

// Those who were given a section, seated in its classes as the worker does it.
async function seat() {
  const waiting = (await computeQueue().getJobs(['waiting', 'delayed'])).filter((job) => job.name === 'seatStudents');
  for (const job of waiting) {
    await inJobWorkspace(job.data, () => seatStudents(SeatStudentsJob.parse(job.data), TODAY));
    await job.remove();
  }
}

// Someone who looks after one class alone, signed in.
async function keeperOf(run: Doc, preset: PresetKey) {
  const keeper = await makeUser({ presets: [preset] });
  await Membership.updateOne({ userId: keeper._id }, { $set: { 'scope.batchIds': [run._id] } });
  await signInAs(keeper);
}

// What is answered while the workspace has no academic structure.
async function withoutStructure<T>(ask: () => Promise<T>): Promise<T> {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'structure' } });
  try {
    return await ask();
  } finally {
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $addToSet: { modules: 'structure' } });
  }
}

beforeAll(async () => {
  await db();
  await Promise.all([User, Membership, Role, Department, Program, Intake].map((model) => model.syncIndexes()));
});
afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

describe('the people file', () => {
  it('brings in students with and without an e-mail, and teachers, each where they belong', async () => {
    const { tag, department, btech, first } = await college();
    await asPreset('admin');
    const [asha, meera] = [email('asha'), email('meera')];
    const rows = [
      'Roll No.,Name,E-mail,Role,Programme,Batch,Section,APAAR ID,Employee ID,Department,Phone',
      `${tag}-1,Asha Rao,${asha},,${btech.code},2026,a,1234 5678 9${String(++seq).padStart(3, '0')},,,98765`,
      `${tag}/2,Ravi Das,,Student,${btech.code.toLowerCase()},2026-30,B,,,,`,
      `,Meera Iyer,${meera},Teacher,,,,,e${tag},${department.code},`,
    ];
    expect(await importMembers(people(...rows))).toEqual({
      ok: true,
      data: {
        message:
          '3 people added. 1 person without an e-mail: choose their batch in the list to print their slips. Not read: Phone.',
        next: `/people?batch=${String(first._id)}`,
      },
    });
    const place = { programId: btech._id, intakeId: first._id };
    const [withEmail, without, teacher] = await Promise.all([
      member({ email: asha }),
      member({ rollNo: `${tag}/2` }),
      member({ email: meera }),
    ]);
    expect(withEmail).toMatchObject({ rollNo: `${tag}-1`, section: 'A', ...place });
    expect(withEmail?.apaarId).toMatch(/^123456789\d{3}$/);
    expect(withEmail?.loginId).toBeUndefined();
    expect(without).toMatchObject({ name: 'Ravi Das', loginId: `${tag}/2`, section: 'B', ...place });
    expect(without).not.toHaveProperty('email');
    expect(await User.findById(without?.userId).lean()).toMatchObject({ name: 'Ravi Das', status: 'active' });
    expect(teacher).toMatchObject({ employeeId: `E${tag}`, departmentId: department._id });
    expect(teacher?.roleIds).toEqual([await roleOf('teacher')]);
    // Only who has an e-mail is written to.
    const jobs = await mailQueue().getJobs(['waiting', 'prioritized', 'delayed']);
    const told = jobs.flatMap((job) => (job.name === 'fanout' && 'userIds' in job.data ? [job.data.userIds] : []));
    expect(told).toContainEqual([String(withEmail?.userId), String(teacher?.userId)]);

    expect(await importMembers(people(...rows))).toEqual(
      said('0 people added. 3 people were here already. Not read: Phone.'),
    );
  });

  it('opens the batch of those without an e-mail only when they are all in one', async () => {
    const { tag, btech, mba, first } = await college();
    await asPreset('admin');
    const add = (...rows: string[]) => importMembers(people('roll no,name,email,programme,batch,section', ...rows));
    const told = (n: number) =>
      `2 people added. ${n === 1 ? '1 person' : `${n} people`} without an e-mail: choose their batch in the list to print their slips.`;
    const slip = `${tag}-1,Ravi Das,,${btech.code},2026,A`;
    // One with an e-mail needs no slip, whatever their batch.
    expect(await add(slip, `${tag}-2,Asha Rao,${email('asha')},${mba.code},2026,`)).toEqual({
      ok: true,
      data: { message: told(1), next: `/people?batch=${String(first._id)}` },
    });
    expect(await add(`${tag}-3,Meera Iyer,,${btech.code},2026,B`, `${tag}-4,Arjun Nair,,${mba.code},2026,`)).toEqual(
      said(told(2)),
    );
    expect(await add(`${tag}-5,Leela Menon,,${btech.code},2026,B`, `${tag}-6,Tara Bose,,,,`)).toEqual(said(told(2)));
  });

  it('puts right what it says of those who are here, and says in the activity log what was there', async () => {
    const { tag, btech, mba, first, managers } = await college();
    const admin = await asPreset('admin');
    const place = { programId: btech._id, intakeId: first._id };
    const asha = await makeUser({ name: 'Asha Rao', rollNo: `${tag}-1`, section: 'A', ...place });
    const ravi = await makeUser({ name: 'Ravi Das', rollNo: `${tag}-2`, section: 'B', ...place });
    const same = await makeUser({ rollNo: `${tag}-3`, section: 'B', ...place });
    const apaarId = APAAR();
    expect(
      await importMembers(
        people(
          'roll number,name,email,program,batch,section,apaar',
          `,Asha Mohanty,${asha.email},,,b,${apaarId}`,
          `${tag}-2,Ravi Das,,${mba.code},2026,,`,
          `${tag}-3,${same.name},${same.email},${btech.code},BT${tag} 2026-30,B,`,
        ),
      ),
    ).toEqual(said('2 people updated. 1 person was here already.'));
    expect(await member({ userId: asha._id })).toMatchObject({ name: 'Asha Rao', section: 'B', apaarId, ...place });
    expect(await member({ userId: ravi._id })).toMatchObject({
      programId: mba._id,
      intakeId: managers._id,
      section: null,
      rollNo: `${tag}-2`,
    });
    const entries = await AuditLog.find({ actorId: admin._id }, { action: 1, entityId: 1, before: 1, after: 1 })
      .sort({ _id: 1 })
      .lean();
    expect(entries).toMatchObject([
      {
        action: 'member.details',
        entityId: asha._id,
        before: { section: 'A', apaarId: null },
        after: { section: 'B', apaarId: `•••• •••• ${apaarId.slice(-4)}` },
      },
      {
        action: 'member.details',
        entityId: ravi._id,
        before: { programId: String(btech._id), intakeId: String(first._id), section: 'B' },
        after: { programId: String(mba._id), intakeId: String(managers._id), section: null },
      },
      { action: 'member.import', after: { added: 0, changed: 2, already: 1 } },
    ]);
  });

  it('leaves the roles of those who are here, and names whoever their row gives another', async () => {
    const { tag } = await college();
    await asPreset('admin');
    const asha = await makeUser({ name: 'Asha Rao', presets: ['student'] });
    const meera = await makeUser({ name: 'Meera Iyer', presets: ['teacher'] });
    const row = (one: { name: string; email: string }, role: string) => `${one.name},${one.email},${role},`;
    const list = (...rows: string[]) => importMembers(people('name,email,role,employee id', ...rows));
    const roles = async () => (await member({ userId: asha._id }))?.roleIds.map(String);
    const before = await roles();
    expect(await list(row(asha, 'Teacher'), row(meera, 'Teacher'))).toEqual(
      said(
        '0 people added. 2 people were here already. Asha Rao keeps the role they have: change it on their own page.',
      ),
    );
    expect(await list(row(asha, 'Teacher'), `Meera Iyer,${meera.email},Student,${tag}-E`)).toEqual(
      said(
        '1 person updated. 1 person was here already. Asha Rao and Meera Iyer keep the roles they have: change those on their own pages.',
      ),
    );
    expect(await roles()).toEqual(before);
  });

  it('writes on nobody a row with their number or e-mail and somebody else’s name', async () => {
    const { tag, btech, first } = await college();
    await asPreset('admin');
    const place = { programId: btech._id, intakeId: first._id };
    const asha = await makeUser({ name: 'Asha Rao', rollNo: `${tag}-1`, section: 'A', ...place });
    const arjun = await makeUser({ name: 'Arjun Nair', section: 'A', ...place });
    const meera = await makeUser({ name: 'Meera Iyer', presets: ['teacher'], rollNo: `${tag}-2` });
    const row = (rollNo: string, name: string, address: string) =>
      `${rollNo},${name},${address},${btech.code},2026,B,${APAAR()}`;
    expect(
      await importMembers(
        people(
          'roll number,name,email,program,batch,section,apaar',
          row(`${tag}-1`, 'Ravi Das', ''),
          row(`${tag}-9`, 'Ravi Das', arjun.email),
          row(`${tag}-2`, 'Meera Iyer', ''),
        ),
      ),
    ).toEqual(
      refused(
        `Row 2: Roll number ${tag}-1 is already Asha Rao's. Write their name, or another number.`,
        "Row 3: This e-mail is already Arjun Nair's. Write their name, or another e-mail.",
        'Row 4: Meera Iyer is here already, and not as a student. Check the roll number, or give them the role Student first.',
      ),
    );
    for (const one of [asha, arjun]) expect(await member({ userId: one._id })).toMatchObject({ section: 'A' });
    expect(await member({ userId: meera._id })).not.toHaveProperty('section');
  });

  it('saves nothing while one line is wrong, and names every wrong one at once', async () => {
    const { tag, btech, first } = await college();
    await asPreset('admin');
    const asha = await makeUser({ name: 'Asha Rao', rollNo: `${tag}-1` });
    const fine = email('fine');
    const before = await Membership.countDocuments();
    expect(
      await importMembers(
        people(
          'roll no,name,email,role,programme,batch,section,apaar',
          `${tag}-10,Fine Student,${fine},,${btech.code},2026,A,`,
          `${tag}-11,No Programme,${email('x')},,NONE,2026,A,`,
          `${tag}-12,No Batch,${email('x')},,${btech.code},2031,A,`,
          `${tag}-13,No Section,${email('x')},,${btech.code},2026,D,`,
          `${tag}-14,Teacher Without,,Teacher,,,,`,
          `${tag}-15,,,,,,,`,
          `${tag}-1,Someone Else,${email('x')},,,,,`,
          `${tag}-16,Fine Student,${fine},,,,,`,
          '2.10301E+11,Cut Short,,,,,,',
          `${tag}-17,Short Id,,,,,,12345678901`,
          `${tag}-18,No Role,,Tacher,,,,`,
        ),
      ),
    ).toMatchObject(
      refused(
        'Row 3: There is no programme NONE. Add it under Programmes first.',
        `Row 4: Batch 2031 of ${btech.code} does not exist. Add it under Batches first.`,
        `Row 5: ${first.name} has no section D. Add it to the batch first.`,
        'Row 6: Give an e-mail: only a student signs in with an ID.',
        'Row 7: Give a name.',
        `Row 8: Roll number ${tag}-1 is already Asha Rao's, who is here with another e-mail.`,
        `Row 9: The e-mail "${fine}" already appears in row 2.`,
        'Row 10: The spreadsheet has shortened the roll number. Make that column text there and save the file again.',
        'Row 11: An APAAR id has 12 digits.',
        expect.stringMatching(/^Row 12: 'Tacher' is not a role here\. Roles: /),
      ),
    );
    expect(await Membership.countDocuments()).toBe(before);
    expect(await member({ userId: asha._id })).toMatchObject({ name: 'Asha Rao' });
  });

  it('gives a batch to students alone, whether they are here already or new', async () => {
    const { btech, first } = await college();
    await asPreset('admin');
    const teacher = await makeUser({ presets: ['teacher'] });
    const both = await makeUser({ presets: ['teacher', 'student'] });
    const head = 'name,email,role,programme,batch,section';
    const place = `${btech.code},2026,A`;
    expect(
      await importMembers(
        people(
          head,
          `${both.name},${both.email},,${place}`,
          `${teacher.name},${teacher.email},,${place}`,
          `New Teacher,${email('new')},Teacher,${place}`,
        ),
      ),
    ).toEqual(
      refused(
        `Row 3: ${teacher.name} is here already, and not as a student. Check the e-mail, or give them the role Student first.`,
        'Row 4: Only a student has a batch. Leave it empty, or give the role Student.',
      ),
    );
    expect(await Membership.countDocuments({ intakeId: first._id })).toBe(0);
    expect(await importMembers(people(head, `${both.name},${both.email},,${place}`))).toMatchObject({ ok: true });
    expect(await member({ userId: both._id })).toMatchObject({ intakeId: first._id, section: 'A' });
  });

  it('changes nobody the one who drops it may not change, themselves included', async () => {
    const tag = `Q${++seq}`;
    const teacher = await makeUser({ presets: ['teacher'] });
    const desk = await asPreset('frontdesk');
    expect(
      await importMembers(
        people('email,name,employee id', `${teacher.email},${teacher.name},${tag}1`, `${desk.email},,${tag}2`),
      ),
    ).toEqual(
      refused(
        `Row 2: You cannot change ${teacher.name}. Leave this row out.`,
        'Row 3: Someone else has to change you. Leave this row out.',
      ),
    );
    expect((await member({ userId: teacher._id }))?.employeeId).toBeUndefined();
    await asPreset('support');
    expect(await importMembers(people('email', email('x')))).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('makes a member of someone a test’s link let in, from a list of e-mails and from a file', async () => {
    const [one, two] = [await makeUser({ candidate: true }), await makeUser({ candidate: true })];
    await asPreset('admin');
    const student = await roleOf('student');
    expect(await addMembers(form({ emails: one.email, roleId: String(student) }))).toEqual(
      said('1 person added. 1 already had an account.'),
    );
    const rollNo = `G${++seq}`;
    expect(await importMembers(people('email,roll no', `${two.email},${rollNo}`))).toEqual(
      said('1 person added. 1 already had an account.'),
    );
    const found = await Membership.find({ userId: { $in: [one._id, two._id] } }).sort({ userId: 1 });
    expect(found).toMatchObject([
      { candidate: false, roleIds: [student] },
      { candidate: false, roleIds: [student], rollNo },
    ]);
  });

  it('looks people up by their indexes', async () => {
    const row = { row: 1, name: '', role: '', email: 'a@example.test', rollNo: 'R1', employeeId: 'E1', apaarId: '1' };
    expect(await peopleNamed([row])).toEqual([]);
    const plan = await Membership.find({
      candidate: false,
      $or: ['email', 'rollNo', 'loginId', 'employeeId', 'apaarId'].map((key) => ({ [key]: { $in: ['x', 'y'] } })),
    }).explain('queryPlanner');
    expect(JSON.stringify(plan)).not.toContain('COLLSCAN');
  });
});

describe('people written on the page', () => {
  it('puts students in their batch and section, and one without an e-mail signs in with the roll number', async () => {
    const { tag, btech, first } = await college();
    const admin = await asPreset('admin');
    const [asha, meera] = [email('asha'), email('meera')];
    expect(
      await toSection(
        first,
        'B',
        { rollNo: `${tag.toLowerCase()}/1`, name: 'Ravi Das', email: '' },
        {},
        { rollNo: `${tag}/2`, name: 'Asha Rao', email: asha.toUpperCase() },
        { rollNo: '', name: 'Meera Iyer', email: meera },
      ),
    ).toEqual({
      ok: true,
      data: {
        message: '3 people added. 1 person without an e-mail: print their slips.',
        next: `/people?batch=${String(first._id)}&section=B`,
      },
    });
    const place = { programId: btech._id, intakeId: first._id, section: 'B' };
    const student = await roleOf('student');
    const [byRoll, both, byEmail] = await Promise.all([
      member({ loginId: `${tag}/1` }),
      member({ email: asha }),
      member({ email: meera }),
    ]);
    expect(byRoll).toMatchObject({ name: 'Ravi Das', rollNo: `${tag}/1`, roleIds: [student], ...place });
    expect(byRoll).not.toHaveProperty('email');
    expect(both).toMatchObject({ name: 'Asha Rao', rollNo: `${tag}/2`, roleIds: [student], ...place });
    expect(both).not.toHaveProperty('loginId');
    expect(byEmail).toMatchObject({ name: 'Meera Iyer', roleIds: [student], ...place });

    const where = { programId: String(btech._id), intakeId: String(first._id), section: 'B' };
    const roleIds = [String(student)];
    const entries = await AuditLog.find({ actorId: admin._id }, { action: 1, entityId: 1, after: 1 })
      .sort({ _id: 1 })
      .lean();
    expect(entries).toMatchObject([
      { action: 'member.add', entityId: byRoll?.userId, after: { roleIds, rollNo: `${tag}/1`, ...where } },
      { action: 'member.add', entityId: both?.userId, after: { roleIds, rollNo: `${tag}/2`, ...where } },
      { action: 'member.add', entityId: byEmail?.userId, after: { roleIds, ...where } },
    ]);
  });

  it('seats them in the classes of their section, and in no other', async () => {
    const here = await college();
    const { tag, first } = here;
    const [ours, theirs] = await classesOf(here, 'A', 'B');
    await asPreset('admin');
    await computeQueue().obliterate({ force: true });
    await toSection(first, 'A', { rollNo: `${tag}-1`, name: 'Ravi Das' }, { name: 'Asha Rao', email: email('asha') });
    await seat();
    const added = await Membership.distinct('userId', { intakeId: first._id });
    expect(added).toHaveLength(2);
    expect(await inside(ours)).toEqual(added.map(String).sort());
    expect(await inside(theirs)).toEqual([]);
  });

  it('adds them where the workspace may seat no more by hand, and says who is in no class', async () => {
    const there = await elsewhere();
    const { id, owner, tag, first } = there;
    const [run] = await withWorkspace(id, () => classesOf(there, 'A'));
    await Workspace.updateOne({ _id: id }, { $set: { handLimit: 1 } });
    await computeQueue().obliterate({ force: true });
    expect(
      await toSection(first, 'A', { rollNo: `${tag}-1`, name: 'Ravi Das' }, { rollNo: `${tag}-2`, name: 'Asha Rao' }),
    ).toMatchObject({ ok: true });
    await seat();
    await withWorkspace(id, async () => {
      expect(await Membership.countDocuments({ intakeId: first._id })).toBe(2);
      expect(await inside(run)).toEqual([]);
      const notice = await Notification.findOne({ userId: owner._id, kind: 'classes.done' }).lean();
      const why = `Not in ${run.title} yet. You can add 1 more.`;
      expect(await getSeatRun(notice?.href.replace('/people?seats=', '') ?? '')).toMatchObject({
        applied: 0,
        failures: [
          { what: 'Ravi Das', why },
          { what: 'Asha Rao', why },
        ],
      });
    });
  });

  it('refuses a list that goes over the day’s limit of new people whole, and does not count it', async () => {
    const { id, tag, first } = await elsewhere();
    await tally('ids-ws', id, DAY, 9_999);
    const ravi = { rollNo: `${tag}-1`, name: 'Ravi Das' };
    expect(await toSection(first, 'A', ravi, { rollNo: `${tag}-2`, name: 'Asha Rao' })).toMatchObject({
      code: 'RATE_LIMITED',
      message: 'A workspace can give IDs to 10,000 people a day. Add fewer, or go on tomorrow.',
    });
    expect(await toSection(first, 'A', ravi)).toMatchObject({ ok: true });
    const names = await withWorkspace(id, () => Membership.distinct('name', { intakeId: first._id }));
    expect(names).toEqual(['Ravi Das']);
  });

  it('gives the day’s counts back when a list is refused after it was counted', async () => {
    const { id, tag, first } = await elsewhere();
    const counts = () => Promise.all([tally('invite-ws', id, DAY, 0), tally('ids-ws', id, DAY, 0)]);
    const add = () =>
      toSection(first, 'A', { rollNo: `${tag}-1`, name: 'Ravi Das' }, { name: 'Asha Rao', email: email('asha') });
    await tally('ids-ws', id, DAY, 10_000);
    expect(await add()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(await counts()).toEqual([0, 10_000]);

    await tally('ids-ws', id, DAY, -10_000);
    // Someone else adds the same student between the reading and the writing.
    const clash = new mongo.MongoServerError({ message: 'E11000', code: 11000 });
    const write = vi.spyOn(Membership, 'insertMany').mockRejectedValueOnce(clash);
    expect(await add()).toMatchObject({ code: 'CONFLICT' });
    write.mockRestore();
    expect(await counts()).toEqual([0, 0]);
    expect(await add()).toMatchObject({ ok: true });
    expect(await counts()).toEqual([1, 1]);
  });

  it('marks every wrong box of the list at once, and adds nobody', async () => {
    const { tag, first } = await college();
    await asPreset('admin');
    const [fine, twice] = [email('fine'), email('twice')];
    expect(
      await toSection(
        first,
        'A',
        { rollNo: `${tag}-1`, name: 'Fine Student', email: fine },
        { rollNo: `${tag}-2`, name: ' ' },
        {},
        { name: 'No Number' },
        { rollNo: `${tag}-3`, name: 'Half an E-mail', email: 'asha@' },
        { rollNo: `${tag}-4`, name: 'Ravi Das', email: twice },
        { rollNo: `${tag.toLowerCase()}-4`, name: 'Asha Rao', email: twice.toUpperCase() },
      ),
    ).toEqual(
      marked({
        name_1: ['Write the name.'],
        rollNo_3: ['Give a roll number or an e-mail.'],
        email_4: ['Enter a valid email address.'],
        rollNo_6: [`${tag}-4 is on a row above already.`],
        email_6: [`${twice} is on a row above already.`],
      }),
    );
    expect(await toSection(first, 'A', {}, {})).toMatchObject({ message: 'Fill in at least one row.' });
    expect(await Membership.countDocuments({ intakeId: first._id })).toBe(0);
    expect(await User.exists({ email: { $in: [fine, twice] } })).toBeNull();
  });

  it('names who is here with other details at their box, and changes and adds nobody', async () => {
    const { tag, btech, first } = await college();
    const place = { programId: btech._id, intakeId: first._id };
    await makeUser({ name: 'Asha Rao', rollNo: `${tag}-1`, section: 'A', ...place });
    await makeUser({ name: 'Ravi Das', rollNo: `${tag}-2`, section: 'A', ...place });
    const meera = await makeUser({ name: 'Meera Iyer', rollNo: `${tag}-3`, section: 'B', ...place });
    const arjun = await makeUser({ name: 'Arjun Nair', rollNo: `${tag}-4`, section: 'A', ...place });
    await asPreset('admin');
    const before = await Membership.countDocuments();
    const other = 'is here already, with other details. Change them on their own page.';
    const answer = await toSection(
      first,
      'A',
      { rollNo: `${tag}-9`, name: 'New Student' },
      { rollNo: `${tag}-1`, name: 'Someone Else' },
      { rollNo: `${tag}-2`, name: 'Ravi Das', email: email('ravi') },
      { rollNo: `${tag}-3`, name: 'Meera Iyer' },
      { rollNo: `${tag}-5`, name: 'Arjun Nair', email: arjun.email },
    );
    expect(answer).toEqual(
      marked({
        rollNo_1: [`Roll number ${tag}-1 is already Asha Rao's. Write their name, or another number.`],
        rollNo_2: [`Roll number ${tag}-2 is already Ravi Das's, who is here with another e-mail.`],
        name_3: [`Meera Iyer ${other}`],
        name_4: [`Arjun Nair ${other}`],
      }),
    );
    expect(answer).toMatchObject({ message: 'Nobody is added yet. Put the marked rows right first.' });
    expect(await Membership.countDocuments()).toBe(before);
    expect(await member({ userId: meera._id })).toMatchObject({ section: 'B' });
    expect(await member({ userId: arjun._id })).toMatchObject({ rollNo: `${tag}-4` });
  });

  it('names whose e-mail a row has when it is another’s, or someone’s here with another role', async () => {
    const { tag, department, first } = await college();
    const asha = await makeUser({ name: 'Asha Rao', presets: ['teacher'] });
    const meera = await makeUser({ name: 'Meera Iyer' });
    // Invited by e-mail alone: called what comes before the @ until they join.
    const invited = await makeUser();
    await Membership.updateOne({ userId: invited._id }, { $set: { name: invited.email?.split('@')[0] } });
    await asPreset('admin');
    const theirs = "This e-mail is already Meera Iyer's. Write their name, or another e-mail.";
    const answer = await toSection(
      first,
      'A',
      { rollNo: `${tag}-1`, name: 'Asha Rao', email: asha.email },
      {},
      { rollNo: `${tag}-2`, name: 'Ravi Kumar', email: meera.email },
      { rollNo: `${tag}-3`, name: 'Tara Bose', email: invited.email },
    );
    expect(answer).toEqual(
      marked({
        email_0: ['Asha Rao is here already, as Teacher. Change their roles on their own page.'],
        name_2: [theirs],
      }),
    );
    expect(await toStaff('teacher', department, { name: 'Meera Iyer', email: meera.email })).toEqual(
      marked({ email_0: ['Meera Iyer is here already, as Student. Change their roles on their own page.'] }),
    );
    expect(await Membership.countDocuments({ rollNo: { $in: [1, 2, 3].map((n) => `${tag}-${n}`) } })).toBe(0);
    // One who came as a student, with an ID and no roll number, and assists here now.
    const { user, loginId } = await makeIdStudent('Leela Menon');
    const assistant = await Role.findOne({ preset: 'assistant' }, { name: 1 }).lean();
    await Membership.updateOne({ userId: user._id }, { $set: { roleIds: [assistant?._id] } });
    const as = `Leela Menon is here already, as ${assistant?.name}. Change their roles on their own page.`;
    expect(await toSection(first, 'A', { rollNo: loginId, name: 'Leela Menon' })).toEqual(marked({ rollNo_0: [as] }));
    // A part of the name is enough.
    expect(
      await toSection(
        first,
        'A',
        { rollNo: `${tag}-2`, name: 'Meera', email: meera.email },
        { rollNo: `${tag}-3`, name: 'Tara Bose', email: invited.email },
      ),
    ).toMatchObject({ data: { message: '2 people updated.' } });
  });

  it('says of someone on two rows that they are on one above, and no number', async () => {
    const { tag, first } = await college();
    const meera = await makeUser({ name: 'Meera Iyer', rollNo: `${tag}-1` });
    await asPreset('admin');
    expect(
      await toSection(
        first,
        'A',
        {},
        { name: 'Meera Iyer', email: meera.email },
        { rollNo: `${tag}-1`, name: 'Meera Iyer' },
      ),
    ).toEqual(marked({ rollNo_2: ['Meera Iyer is on a row above already.'] }));
  });

  it('counts who is here just as their row says, and fills in what was missing of them', async () => {
    const { tag, btech, first } = await college();
    const place = { programId: btech._id, intakeId: first._id, section: 'A' };
    await makeUser({ name: 'Asha Rao', rollNo: `${tag}-1`, ...place });
    const meera = await makeUser({ name: 'Meera Iyer' });
    const admin = await asPreset('admin');
    const add = () =>
      toSection(
        first,
        'A',
        { rollNo: `${tag}-1`, name: 'asha rao' },
        { rollNo: `${tag}-2`, name: 'Meera Iyer', email: meera.email },
      );
    expect(await add()).toMatchObject({ data: { message: '1 person updated. 1 person was here already.' } });
    expect(await member({ userId: meera._id })).toMatchObject({ rollNo: `${tag}-2`, ...place });
    expect(await AuditLog.find({ actorId: admin._id }).lean()).toMatchObject([
      {
        action: 'member.details',
        entityId: meera._id,
        before: { rollNo: null, intakeId: null, section: null },
        after: { rollNo: `${tag}-2`, intakeId: String(first._id), section: 'A' },
      },
    ]);
    expect(await add()).toMatchObject({ data: { message: '0 people added. 2 people were here already.' } });
    expect((await member({ rollNo: `${tag}-1` }))?.name).toBe('Asha Rao');
  });

  it('asks for a section of the batch, and for none where the batch has none', async () => {
    const { tag, mba, first, managers } = await college();
    await asPreset('admin');
    const ravi = { rollNo: `${tag}-1`, name: 'Ravi Das' };
    for (const section of ['', 'C']) {
      expect(await toSection(first, section, ravi)).toEqual(marked({ section: ['Choose their section.'] }));
    }
    expect(await toSection(managers, '', ravi)).toMatchObject({
      data: { next: `/people?batch=${String(managers._id)}` },
    });
    const added = await member({ rollNo: `${tag}-1` });
    expect(added).toMatchObject({ programId: mba._id, intakeId: managers._id });
    expect(added).not.toHaveProperty('section');
  });

  it('adds nobody to a batch that is not here, nor to one of another university', async () => {
    const there = await elsewhere();
    await asPreset('admin');
    for (const batch of [there.first, { _id: newId() }]) {
      expect(await toSection(batch, 'A', { rollNo: `${there.tag}-1`, name: 'Ravi Das' })).toEqual(
        marked({ intakeId: ['Choose the batch again.'] }),
      );
    }
    expect(await member({ rollNo: `${there.tag}-1` })).toBeNull();
  });

  it('adds nobody to a batch that has finished', async () => {
    const { tag, second } = await college();
    await Intake.updateOne({ _id: second._id }, { $set: { status: 'graduated' } });
    await asPreset('admin');
    expect(await toSection(second, 'A', { rollNo: `${tag}-1`, name: 'Ravi Das' })).toEqual(
      marked({ intakeId: ['Choose the batch again.'] }),
    );
    expect(await member({ rollNo: `${tag}-1` })).toBeNull();
  });

  it('brings in teachers and staff with their role, department and employee id, and writes to each', async () => {
    const { tag, department } = await college();
    const admin = await asPreset('admin');
    const [meera, arjun] = [email('meera'), email('arjun')];
    const teacher = await roleOf('teacher');
    expect(
      await toStaff(
        'teacher',
        department,
        { name: 'Meera Iyer', email: meera, employeeId: `e${tag}` },
        { name: 'Arjun Nair', email: arjun, employeeId: '' },
      ),
    ).toEqual({ ok: true, data: { message: '2 people added.', next: `/people?role=${String(teacher)}` } });
    const [first, second] = await Promise.all([member({ email: meera }), member({ email: arjun })]);
    const holds = { roleIds: [teacher], departmentId: department._id };
    expect(first).toMatchObject({ name: 'Meera Iyer', employeeId: `E${tag}`, ...holds });
    expect(second).toMatchObject({ name: 'Arjun Nair', ...holds });
    const after = { roleIds: [String(teacher)], departmentId: String(department._id) };
    expect(await AuditLog.find({ actorId: admin._id }).sort({ _id: 1 }).lean()).toMatchObject([
      { action: 'member.add', entityId: first?.userId, after: { employeeId: `E${tag}`, ...after } },
      { action: 'member.add', entityId: second?.userId, after },
    ]);
    const jobs = await mailQueue().getJobs(['waiting', 'prioritized', 'delayed']);
    const told = jobs.flatMap((job) => (job.name === 'fanout' && 'userIds' in job.data ? [job.data.userIds] : []));
    expect(told).toContainEqual([String(first?.userId), String(second?.userId)]);
  });

  it('gives nobody the Owner role, more than whoever adds them holds, or a role that needs its part', async () => {
    const { tag, department, first } = await college();
    const asha = { name: 'Asha Rao', email: email('asha') };
    await asPreset('frontdesk');
    expect(await toSection(first, 'A', { rollNo: `${tag}-1`, name: 'Ravi Das' })).toMatchObject({ ok: true });
    expect(await toStaff('teacher', department, asha)).toMatchObject({
      code: 'FORBIDDEN',
      message: 'Only someone who can do everything the role Teacher allows can do this.',
    });
    await asPreset('owner');
    expect(await toStaff('owner', department, asha)).toMatchObject({
      code: 'FORBIDDEN',
      message: 'The Owner role passes only when the owner hands the workspace over.',
    });
    for (const preset of ['dean', 'hod'] as const) {
      expect(await toStaff(preset, department, asha)).toEqual(
        marked({
          roleId: ['Add them with another role first, then give this one in Edit roles, where you choose its part.'],
        }),
      );
    }
    expect(await User.exists({ email: asha.email })).toBeNull();
  });

  it('marks a teacher without an e-mail, and an employee id that is on two rows or someone else’s', async () => {
    const { tag, department } = await college();
    await makeUser({ name: 'Meera Iyer', presets: ['teacher'], employeeId: `E${tag}` });
    await asPreset('admin');
    const [asha, ravi] = [email('asha'), email('ravi')];
    expect(
      await toStaff(
        'teacher',
        department,
        { name: 'No E-mail', employeeId: `E${tag}-1` },
        { name: 'Asha Rao', email: asha, employeeId: `E${tag}-2` },
        { name: 'Ravi Das', email: ravi, employeeId: `e${tag}-2` },
      ),
    ).toEqual(
      marked({
        email_0: ['Enter a valid email address.'],
        employeeId_2: [`E${tag}-2 is on a row above already.`],
      }),
    );
    expect(
      await toStaff(
        'teacher',
        department,
        { name: 'Asha Rao', email: asha, employeeId: `E${tag}-2` },
        { name: 'Ravi Das', email: ravi, employeeId: `e${tag}` },
      ),
    ).toEqual(
      marked({ employeeId_1: [`Employee id E${tag} is already Meera Iyer's, who is here with another e-mail.`] }),
    );
    expect(await User.exists({ email: { $in: [asha, ravi] } })).toBeNull();
  });

  it('asks again for a department that is not here', async () => {
    const there = await elsewhere();
    await asPreset('admin');
    const asha = { name: 'Asha Rao', email: email('asha') };
    for (const department of [there.department, { _id: newId() }]) {
      expect(await toStaff('teacher', department, asha)).toEqual(
        marked({ departmentId: ['Choose the department again.'] }),
      );
    }
    const roleId = String(await roleOf('teacher'));
    const left: Boxes[] = [{}, { departmentId: '' }];
    for (const unsaid of left) {
      expect(await addStaff(rowsForm([asha], { roleId, ...unsaid }))).toEqual(
        marked({ departmentId: ['Choose their department, or No department.'] }),
      );
    }
    expect(await User.exists({ email: asha.email })).toBeNull();
    // Someone of no department is said to have none.
    expect(await addStaff(rowsForm([asha], { roleId, departmentId: 'none' }))).toMatchObject({ ok: true });
    expect(await member({ email: asha.email })).not.toHaveProperty('departmentId');
  });

  it('asks again for a role that is not here', async () => {
    const there = await elsewhere();
    const theirs = await withWorkspace(there.id, () => roleOf('teacher'));
    await asPreset('admin');
    const asha = { name: 'Asha Rao', email: email('asha') };
    for (const roleId of [String(theirs), String(newId())]) {
      expect(await addStaff(rowsForm([asha], { roleId, departmentId: 'none' }))).toEqual(
        marked({ roleId: ['Choose a role of this workspace.'] }),
      );
      expect(await addMembers(form({ emails: asha.email, roleId }))).toEqual(
        marked({ roleId: ['Choose a role of this workspace.'] }),
      );
    }
    expect(await User.exists({ email: asha.email })).toBeNull();
  });

  it('is for whoever adds people to all of a university', async () => {
    const { tag, department, first } = await college();
    const ravi = { rollNo: `${tag}-1`, name: 'Ravi Das' };
    const asha = { name: 'Asha Rao', email: email('asha') };
    const all = async () => [
      await toSection(first, 'A', ravi),
      await toStaff('assistant', department, asha),
      await countSections({ intakeId: String(first._id) }),
    ];
    await asPreset('teacher');
    for (const answer of await all()) expect(answer).toMatchObject({ code: 'FORBIDDEN' });
    await keeperOf(await makeOffering(), 'frontdesk');
    for (const answer of await all()) {
      expect(answer).toMatchObject({
        code: 'FORBIDDEN',
        message:
          'You look after a part of this workspace, so you cannot add people to all of it. Add students to one of your batches instead.',
      });
    }
    await asPreset('admin');
    for (const answer of await withoutStructure(all)) expect(answer).toMatchObject({ code: 'NOT_FOUND' });
    expect(await Membership.countDocuments({ $or: [{ rollNo: ravi.rollNo }, { email: asha.email }] })).toBe(0);
  });

  it('counts the students each section of a batch has now', async () => {
    const { btech, first, second } = await college();
    const put = (intake: Doc, section?: string) => makeUser({ programId: btech._id, intakeId: intake._id, section });
    for (const section of ['A', 'A', 'B', undefined]) await put(first, section);
    await put(second, 'A');
    const paused = await put(first, 'B');
    await Membership.updateOne({ userId: paused._id }, { $set: { status: 'suspended' } });
    await asPreset('admin');
    expect(await countSections({ intakeId: String(first._id) })).toEqual({ ok: true, data: { A: 2, B: 1, '': 1 } });
  });
});

describe('the slips of a section', () => {
  it('are for who has an ID and no PIN yet, by roll number, and open the workspace (AC-M24-18)', async () => {
    const { tag, btech, first } = await college();
    await asPreset('admin');
    const row = (n: number, section: string) => `${tag}-${n},Student ${n},${btech.code},2026,${section}`;
    await importMembers(people('roll no,name,programme,batch,section', row(3, 'A'), row(1, 'A'), row(2, 'B')));
    const intakeId = String(first._id);
    const waiting = (section?: string) => countWaitingForSlips({ intakeId, section });
    expect([await waiting('A'), await waiting('B'), await waiting()]).toEqual([2, 1, 3]);

    const support = await asPreset('support');
    const printed = await printSlips(form({ intakeId, section: 'A' }));
    if (!printed.ok || !printed.data) throw new Error('no slips');
    expect(printed.data.sheet.slips.map(({ name, loginId }) => [name, loginId])).toEqual([
      ['Student 1', `${tag}-1`],
      ['Student 3', `${tag}-3`],
    ]);
    expect([await waiting('A'), await waiting()]).toEqual([0, 1]);
    const entry = await AuditLog.findOne({ action: 'member.pins', actorId: support._id }).lean();
    expect(entry).toMatchObject({
      entity: 'batch',
      entityId: first._id,
      after: { section: 'A', loginIds: [`${tag}-1`, `${tag}-3`] },
    });
    // Nobody's working PIN is replaced by printing again.
    expect(await printSlips(form({ intakeId, section: 'A' }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Everyone here has a PIN or signs in by e-mail. For a lost slip, open the student.',
    });

    const slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
    switchBrowser(new Map(), '198.51.100.77', addressHost(slug));
    const { loginId, pin } = printed.data.sheet.slips[0];
    expect(await pinSignIn(form({ loginId: loginId.toLowerCase(), pin }))).toMatchObject({ ok: true });
    expect(await getViewer()).toMatchObject({ name: 'Student 1', learner: true });
  });

  it('are printed only by who may give a new PIN, over the whole workspace, for a batch of it', async () => {
    const { first } = await college();
    const place = form({ intakeId: String(first._id) });
    await asPreset('teacher');
    expect(await printSlips(place)).toMatchObject({ code: 'FORBIDDEN' });
    const limited = await makeUser({ presets: ['support'] });
    const run = await makeOffering();
    await Membership.updateOne({ userId: limited._id }, { $set: { 'scope.batchIds': [run._id] } });
    await signInAs(limited);
    expect(await printSlips(place)).toMatchObject({ code: 'FORBIDDEN' });
    expect(await countWaitingForSlips({ intakeId: String(first._id) })).toBe(0);
    await asPreset('admin');
    expect(await printSlips(form({ intakeId: String(newId()) }))).toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('the details of one person', () => {
  it('keeps an APAAR id as 12 digits: in full for who keeps details and its owner, else its last four', async () => {
    const student = await makeUser();
    const id = String(student._id);
    const admin = await asPreset('admin');
    const apaarId = APAAR();
    const spaced = `${apaarId.slice(0, 4)} ${apaarId.slice(4, 8)}-${apaarId.slice(8)}`;
    const save = (fields: Record<string, string>) => changeMemberDetails(form({ memberId: id, ...fields }));
    expect(await save({ apaarId: '12345678901' })).toMatchObject({
      fieldErrors: { apaarId: ['An APAAR id has 12 digits.'] },
    });
    expect(await save({ apaarId: spaced })).toMatchObject({ ok: true });
    expect((await member({ userId: student._id }))?.apaarId).toBe(apaarId);
    expect((await getMember(id))?.details.apaarId).toBe(apaarId);
    const masked = `•••• •••• ${apaarId.slice(-4)}`;
    const log = () => AuditLog.find({ actorId: admin._id, entityId: student._id }).sort({ _id: 1 }).lean();
    expect(await log()).toMatchObject([{ before: { apaarId: null }, after: { apaarId: masked } }]);

    const other = await makeUser();
    expect(await changeMemberDetails(form({ memberId: String(other._id), apaarId }))).toMatchObject({
      fieldErrors: { apaarId: [`This APAAR id is already ${student.name}'s.`] },
    });
    await asPreset('support');
    expect((await getMember(id))?.details.apaarId).toBe(masked);
    await signInAs(student);
    expect(await getOwnPlace()).toEqual({ rollNo: null, batch: null, apaarId });

    await signInAs(admin);
    expect(await save({ apaarId: '' })).toMatchObject({ ok: true });
    expect((await log())[1]).toMatchObject({ before: { apaarId: masked }, after: { apaarId: null } });
    expect(await save({ apaarId: '' })).toMatchObject({ ok: true });
    expect(await log()).toHaveLength(2);
  });

  it('takes the programme from the batch, and a section only of that batch', async () => {
    const { btech, mba, first, managers } = await college();
    const student = await makeUser();
    await asPreset('admin');
    const save = (fields: Record<string, string>) =>
      changeMemberDetails(form({ memberId: String(student._id), ...fields }));
    expect(await save({ intakeId: String(first._id), section: 'B' })).toMatchObject({ ok: true });
    const place = { programId: btech._id, intakeId: first._id, section: 'B' };
    expect(await member({ userId: student._id })).toMatchObject(place);
    expect(await save({ programId: String(mba._id), intakeId: String(first._id) })).toMatchObject({
      fieldErrors: { intakeId: [`${first.name} is a batch of another programme.`] },
    });
    expect(await save({ programId: String(btech._id), section: 'B' })).toMatchObject({
      fieldErrors: { section: ['Choose the batch of this section.'] },
    });
    expect(await save({ intakeId: String(managers._id), section: 'B' })).toMatchObject({
      fieldErrors: { section: ['B is not a section of that batch. Add it to the batch first.'] },
    });
    expect(await save({ intakeId: String(newId()) })).toMatchObject({
      fieldErrors: { intakeId: ['Choose a batch of this workspace.'] },
    });
    expect(await member({ userId: student._id })).toMatchObject(place);
  });

  it('keeps the batch, the section and the programme of someone whose batch has finished', async () => {
    const { btech, first, managers } = await college();
    const place = { programId: btech._id, intakeId: first._id, section: 'B' };
    const student = await makeUser(place);
    await Intake.updateOne({ _id: first._id }, { $set: { status: 'graduated' } });
    await asPreset('admin');
    const id = String(student._id);
    const save = (fields: Boxes) => changeMemberDetails(form({ memberId: id, ...fields }));
    // Edit details offers their own batch with all its sections.
    const intake = { id: String(first._id), name: first.name, sections: ['A', 'B'] };
    expect((await getMember(id))?.details).toMatchObject({ intake, section: 'B', program: null });
    const apaarId = APAAR();
    expect(await save({ intakeId: intake.id, section: 'B', apaarId })).toMatchObject({ ok: true });
    expect(await member({ userId: student._id })).toMatchObject({ apaarId, ...place });

    // Out of the batch they keep the programme, which is shown then; another batch brings its own.
    expect(await save({ intakeId: '', apaarId })).toMatchObject({ ok: true });
    expect(await member({ userId: student._id })).toMatchObject({
      programId: btech._id,
      intakeId: null,
      section: null,
    });
    expect((await getMember(id))?.details.program).toEqual({ id: String(btech._id), name: 'B.Tech' });
    expect(await save({ intakeId: String(managers._id), apaarId })).toMatchObject({ ok: true });
    expect((await member({ userId: student._id }))?.programId).toEqual(managers.programId);
  });

  it('seats someone again whose last day is changed', async () => {
    const here = await college();
    const { btech, first } = here;
    const student = await makeUser({ programId: btech._id, intakeId: first._id, section: 'A' });
    await Membership.updateOne({ userId: student._id }, { $set: { endsAt: istDateToDate('2026-08-01') } });
    // Made after they had left.
    const [run] = await classesOf(here, 'A');
    await asPreset('admin');
    await computeQueue().obliterate({ force: true });
    const save = async (fields: Boxes) =>
      changeMemberRoles(
        form({ memberId: String(student._id), 'roleIds[]': [String(await roleOf('student'))], ...fields }),
      );
    expect(await save({ lastDay: '2026-07-31' })).toMatchObject({ ok: true });
    await seat();
    expect(await inside(run)).toEqual([]);
    expect(await save({ lastDay: '' })).toMatchObject({ ok: true });
    await seat();
    expect(await inside(run)).toEqual([String(student._id)]);
    expect(await save({ lastDay: '' })).toMatchObject({ ok: true });
    expect((await computeQueue().getJobs(['waiting', 'delayed'])).map((job) => job.name)).not.toContain('seatStudents');
  });

  it('shows a student their own roll number, batch and section, and nobody else any', async () => {
    const { tag, btech, first } = await college();
    const place = { programId: btech._id, intakeId: first._id };
    await signInAs(await makeUser({ rollNo: `${tag}-1`, section: 'B', ...place }));
    expect(await getOwnPlace()).toEqual({ rollNo: `${tag}-1`, batch: `${first.name} B`, apaarId: null });
    expect(await withoutStructure(getOwnPlace)).toBeNull();
    await asPreset('teacher');
    expect(await getOwnPlace()).toBeNull();
  });

  it('names a class by its course, with the code and the term', async () => {
    const [run] = await classesOf(await college(), 'A');
    const course = await makeCourse({ title: 'Data Structures' });
    await run.updateOne({ $set: { courseId: course._id } });
    const student = await makeUser();
    await enroll(run._id, student._id);
    await asPreset('admin');
    const courses = async () => (await getMember(String(student._id)))?.courses;
    const id = String(run._id);
    expect(await courses()).toEqual([{ id, name: 'Data Structures', detail: `${course.code} · Odd 2026` }]);
    expect(await withoutStructure(courses)).toEqual([{ id, name: run.title, detail: null }]);
  });
});

describe('People by batch and section', () => {
  it('lists them by roll number, and for someone limited to a class only its students', async () => {
    const { tag, btech, first } = await college();
    const place = { programId: btech._id, intakeId: first._id };
    const [c, a, b] = [
      await makeUser({ rollNo: `${tag}-3`, section: 'A', ...place }),
      await makeUser({ rollNo: `${tag}-1`, section: 'A', ...place }),
      await makeUser({ rollNo: `${tag}-2`, section: 'B', ...place }),
    ];
    const listed = async (filter: { section?: string; q?: string }) =>
      (await listMembers({ intakeId: String(first._id), page: 1, ...filter })).rows.map((row) => row.id);
    const ids = (...who: { _id: Types.ObjectId }[]) => who.map((one) => String(one._id));
    await asPreset('admin');
    expect(await listed({})).toEqual(ids(a, b, c));
    expect(await listed({ section: 'A' })).toEqual(ids(a, c));
    expect(await listed({ q: b.email })).toEqual(ids(b));

    const run = await makeOffering();
    await enroll(run._id, c._id);
    await keeperOf(run, 'support');
    expect(await listed({})).toEqual(ids(c));
    expect(await listed({ section: 'B' })).toEqual([]);
  });

  it('says the roll number and the place of each: their batch and section, or their department', async () => {
    const { tag, btech, department, first } = await college();
    const place = { programId: btech._id, intakeId: first._id };
    const four = [
      await makeUser({ name: `${tag} Asha`, rollNo: `${tag}-1`, section: 'A', ...place }),
      await makeUser({ name: `${tag} Ravi`, ...place }),
      await makeUser({ name: `${tag} Meera`, presets: ['teacher'], departmentId: department._id }),
      await makeUser({ name: `${tag} Desk`, presets: ['frontdesk'] }),
    ];
    await asPreset('admin');
    const { rows } = await listMembers({ q: tag, page: 1 });
    const listed = four.map((one) => {
      const row = rows.find(({ id }) => id === String(one._id));
      return [row?.rollNo, row?.place];
    });
    expect(listed).toEqual([
      [`${tag}-1`, `${first.name} A`],
      [null, first.name],
      [null, 'Computer Science'],
      [null, null],
    ]);
  });

  it('has neither where there is no academic structure', async () => {
    const { tag, btech, first } = await college();
    const asha = await makeUser({ rollNo: `${tag}-1`, section: 'A', programId: btech._id, intakeId: first._id });
    await asPreset('admin');
    const { rows } = await withoutStructure(() => listMembers({ q: asha.email, page: 1 }));
    expect(rows).toMatchObject([{ id: String(asha._id), rollNo: null, place: null }]);
  });

  it('offers the batches that study now, the newest first, and the departments, to whoever sees everybody', async () => {
    const { id, tag, btech, department, first, second, managers } = await elsewhere();
    const offered = await withWorkspace(id, async () => {
      await Intake.create({ programId: btech._id, name: 'Finished', startYear: 2020, status: 'graduated' });
      return Promise.all([listPeoplePlaces(), getMemberPlaces()]);
    });
    const batches = [
      { id: String(first._id), name: `BT${tag} 2026–30`, sections: ['A', 'B'] },
      { id: String(managers._id), name: `MB${tag} 2026–28`, sections: [] },
      { id: String(second._id), name: `BT${tag} 2025–29`, sections: ['A'] },
    ];
    const departments = [{ id: String(department._id), label: `CS${tag} · Computer Science` }];
    expect(offered).toEqual([
      { batches, departments },
      {
        schools: [],
        departments,
        intakes: batches.map(({ id, name, sections }) => ({ id, label: name, sections })),
        runs: [],
      },
    ]);

    // One that has finished is read by its id, to find people by, and is not offered with the others.
    const asked = (batch: string) => withWorkspace(id, () => listPeoplePlaces(batch));
    const finished = await withWorkspace(id, () => Intake.findOne({ name: 'Finished' }).lean());
    const gone = { id: String(finished?._id), name: 'Finished', sections: [] };
    expect(await asked(gone.id)).toEqual({ batches, departments, asked: gone });
    expect(await asked(String(first._id))).toEqual({ batches, departments, asked: batches[0] });
    expect(await asked(String((await college()).first._id))).toEqual({ batches, departments });

    const run = await makeOffering();
    await keeperOf(run, 'frontdesk');
    expect(await listPeoplePlaces(String((await college()).first._id))).toEqual({ batches: [], departments: [] });
    expect((await getMemberPlaces()).runs).toEqual([]);
    await asPreset('admin');
    expect(await withoutStructure(listPeoplePlaces)).toEqual({ batches: [], departments: [] });
  });
});
