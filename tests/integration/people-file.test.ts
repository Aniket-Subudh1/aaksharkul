import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMembers, changeMemberDetails, importMembers, printSlips } from '@/app/(app)/people/actions';
import { pinSignIn } from '@/app/(auth)/sign-in/actions';
import { getViewer } from '@/lib/auth/session';
import { countWaitingForSlips, getMember, listMembers, peopleNamed } from '@/lib/data/people';
import { getOwnApaar } from '@/lib/data/users';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Department } from '@/lib/models/department';
import { Intake } from '@/lib/models/intake';
import { Membership } from '@/lib/models/membership';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import type { PresetKey } from '@/lib/schemas/permissions';
import { addressHost, form, makeOffering, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';
import { switchBrowser } from '../next-request';

// M24 (UNI-01, UNI-06): one file for the people of a university, their slips, and the APAAR id.

let seq = 0;
const email = (tag: string) => `${tag}.${++seq}.${Date.now()}@example.test`;
const roleOf = async (preset: PresetKey) => (await Role.findOne({ preset }, { _id: 1 }).lean())?._id;
const people = (...rows: string[]) => form({ file: new File([rows.join('\n')], 'people.csv', { type: 'text/csv' }) });
const said = (message: string) => ({ ok: true, data: { message } });
const refused = (...file: string[]) => ({
  ...{ ok: false, code: 'VALIDATION', message: expect.any(String) },
  fieldErrors: { file },
});
const asPreset = async (preset: PresetKey) => {
  const person = await makeUser({ presets: [preset] });
  await signInAs(person);
  return person;
};
const member = (query: object) => Membership.findOne(query).lean();
const APAAR = () => String(100_000_000_000 + ++seq);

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

beforeAll(async () => {
  await db();
  await Promise.all([User, Membership, Role, Department, Program, Intake].map((model) => model.syncIndexes()));
});
afterAll(async () => {
  await mailQueue().close();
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
    expect(await importMembers(people(...rows))).toEqual(
      said('3 people added. 1 person without an e-mail: print their slips. Not read: Phone.'),
    );
    const place = { programId: btech._id, intakeId: first._id };
    const [withEmail, without, teacher] = await Promise.all([
      member({ email: asha }),
      member({ rollNo: `${tag}/2` }),
      member({ email: meera }),
    ]);
    expect(withEmail).toMatchObject({ rollNo: `${tag}-1`, section: 'A', apaarId: /^123456789\d{3}$/, ...place });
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
          `,Another Name,${asha.email},,,b,${apaarId}`,
          `${tag}-2,Ravi Das,,${mba.code},2026,,`,
          `${tag}-3,${same.name},${same.email},${btech.code},BT${tag} 2026-30,B,`,
        ),
      ),
    ).toEqual(said('2 people updated. 1 person was here already.'));
    expect(await member({ userId: asha._id })).toMatchObject({ name: 'Asha Rao', section: 'B', apaarId, ...place });
    expect(await member({ userId: ravi._id })).toMatchObject({
      ...{ programId: mba._id, intakeId: managers._id, section: null, rollNo: `${tag}-2` },
    });
    const entries = await AuditLog.find({ actorId: admin._id }, { action: 1, entityId: 1, before: 1, after: 1 })
      .sort({ _id: 1 })
      .lean();
    expect(entries).toMatchObject([
      {
        ...{ action: 'member.details', entityId: asha._id },
        before: { section: 'A', apaarId: null },
        after: { section: 'B', apaarId: `•••• •••• ${apaarId.slice(-4)}` },
      },
      {
        ...{ action: 'member.details', entityId: ravi._id },
        before: { programId: String(btech._id), intakeId: String(first._id), section: 'B' },
        after: { programId: String(mba._id), intakeId: String(managers._id), section: null },
      },
      { action: 'member.import', after: { added: 0, changed: 2, already: 1 } },
    ]);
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
        'Row 2: There is no programme NONE. Add it under Programmes first.',
        `Row 3: Batch 2031 of ${btech.code} does not exist. Add it under Batches first.`,
        `Row 4: ${first.name} has no section D. Add it to the batch first.`,
        'Row 5: Give an e-mail: only a student signs in with an ID.',
        'Row 6: Give a name.',
        `Row 7: Roll number ${tag}-1 is already Asha Rao's, who is here with another e-mail.`,
        `Row 8: The e-mail "${fine}" already appears in row 1.`,
        'Row 9: The spreadsheet has shortened the roll number. Make that column text there and save the file again.',
        'Row 10: An APAAR id has 12 digits.',
        expect.stringMatching(/^Row 11: 'Tacher' is not a role here\. Roles: /),
      ),
    );
    expect(await Membership.countDocuments()).toBe(before);
    expect(await member({ userId: asha._id })).toMatchObject({ name: 'Asha Rao' });
  });

  it('changes nobody the one who drops it may not change, themselves included', async () => {
    const tag = `Q${++seq}`;
    const teacher = await makeUser({ presets: ['teacher'] });
    const desk = await asPreset('frontdesk');
    expect(
      await importMembers(people('email,name,employee id', `${teacher.email},x,${tag}1`, `${desk.email},x,${tag}2`)),
    ).toEqual(
      refused(
        `Row 1: You cannot change ${teacher.name}. Leave this row out.`,
        'Row 2: Someone else has to change you. Leave this row out.',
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
      ...{ entity: 'batch', entityId: first._id },
      after: { section: 'A', loginIds: [`${tag}-1`, `${tag}-3`] },
    });
    // Nobody's working PIN is replaced by printing again.
    expect(await printSlips(form({ intakeId, section: 'A' }))).toMatchObject({
      ...{ ok: false, code: 'CONFLICT' },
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
    expect(await getOwnApaar()).toBe(apaarId);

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
    const limited = await makeUser({ presets: ['support'] });
    await Membership.updateOne({ userId: limited._id }, { $set: { 'scope.batchIds': [run._id] } });
    await signInAs(limited);
    expect(await listed({})).toEqual([]);
  });
});
