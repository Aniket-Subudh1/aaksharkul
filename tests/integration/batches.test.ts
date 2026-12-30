import type { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRun, updateRun } from '@/app/(app)/batches/actions';
import { updateOfferingFaculty } from '@/app/(app)/classes/actions';
import { createCourse, renameCourse } from '@/app/(app)/courses/actions';
import {
  publishListing,
  saveListing,
  sellBatch,
  setLessonPreview,
} from '@/app/(app)/courses/[offeringId]/selling/actions';
import {
  addMembers,
  changeMemberRoles,
  giveNewPin,
  importMembers,
  makeIds,
  removeMember,
  sendMemberReset,
} from '@/app/(app)/people/actions';
import { saveGroup } from '@/app/(app)/people/groups/actions';
import { savePolicy } from '@/app/(platform)/platform/selling/actions';
import { keeps, offeringAccess, peopleInScope, requireKeeper } from '@/lib/auth/access';
import { listMyOfferings } from '@/lib/data/classroom';
import { refusalFor } from '@/lib/data/checkout';
import { listGroupMembers, listGroups } from '@/lib/data/groups';
import { getSellingTab } from '@/lib/data/listings';
import { getJoinLink } from '@/lib/data/join';
import { findPeople } from '@/lib/data/meetings';
import { getMember, getMemberPlaces, listMembers } from '@/lib/data/people';
import { getRunFacts, listFillSources, listRunCourses, listRuns } from '@/lib/data/runs';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { AuditLog } from '@/lib/models/audit-log';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Group } from '@/lib/models/group';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { KIND_MODULES, type ModuleKey } from '@/lib/schemas/modules';
import type { Permission, PresetKey } from '@/lib/schemas/permissions';
import { withWorkspace } from '@/lib/tenancy';
import {
  enroll,
  fillRun,
  form,
  makeCourse,
  makeIdStudent,
  makeOffering,
  makeUser,
  newId,
  rowsForm,
  signInAs,
  TEST_WORKSPACE_ID,
  viewerOf,
} from '../factories';

// M23 T4 (INS-01; J1, J5, §6, §8.1): an institute's batches, people limited to some of them, and the one its course
// page sells.

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const DAY = 86_400_000;
const dayFrom = (days: number) => istDayKey(new Date(Date.now() + days * DAY));
const [yesterday, today, tomorrow] = [dayFrom(-1), dayFrom(0), dayFrom(1)];
let n = 0;

type Person = Awaited<ReturnType<typeof makeUser>>;
let admin: Person;
let teacher: Person;

const modulesAre = (modules: readonly ModuleKey[]) =>
  Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: [...modules], kind: 'institute' } });

beforeAll(async () => {
  await db();
  await Promise.all([Offering, Course, Membership, Enrollment, Listing].map((model) => model.createIndexes()));
  await modulesAre(KIND_MODULES.institute);
  admin = await makeUser({ presets: ['admin'] });
  teacher = await makeUser({ presets: ['teacher'] });
});

afterAll(async () => {
  await mailQueue().close();
});

const roleOf = async (preset: PresetKey) => String((await Role.findOne({ preset }, { _id: 1 }).lean())?._id);

// Someone with a role of the workspace's own making.
async function withRole(...permissions: Permission[]): Promise<Person> {
  const role = await Role.create({ name: `Role ${++n}`, description: 'x', permissions, createdBy: newId() });
  const person = await makeUser();
  await Membership.updateOne({ userId: person._id }, { $set: { roleIds: [role._id] } });
  return person;
}
const limitTo = (person: Person, ...runs: { _id: Types.ObjectId }[]) =>
  Membership.updateOne({ userId: person._id }, { $set: { 'scope.batchIds': runs.map((run) => run._id) } });

const course = (title = `JEE ${++n}`) => makeCourse({ title, code: null });
type Days = { startsOn?: string; endsOn?: string };
async function batch(of: { _id: Types.ObjectId }, title: string, { startsOn, endsOn }: Days = {}, over = {}) {
  return makeOffering({
    courseId: of._id,
    termId: null,
    intakeId: null,
    departmentId: null,
    title,
    facultyIds: [],
    startsOn: startsOn ? istDateToDate(startsOn) : null,
    endsOn: endsOn ? istDateToDate(endsOn) : null,
    ...over,
  });
}
const audits = async (entityId: string, action: string) => AuditLog.find({ entityId, action }).lean();

describe('making a batch (J1)', () => {
  it('starts it as a course’s first run is, on its days in India, taught by whoever makes it if they teach', async () => {
    const jee = await course();
    await signInAs(admin);
    const made = await createRun(
      form({ courseId: String(jee._id), title: ' JEE · Evening ', startsOn: '2027-01-05', endsOn: '2027-06-30' }),
    );
    if (!made.ok) throw new Error(made.message);
    const run = await Offering.findById(made.data.offeringId).lean();
    expect(made.data.next).toBe(`/courses/${made.data.offeringId}`);
    expect(run).toMatchObject({
      courseId: jee._id,
      title: 'JEE · Evening',
      status: 'draft',
      category: 'skill',
      joinOpen: true,
      facultyIds: [admin._id],
      startsOn: new Date('2027-01-04T18:30:00Z'),
      endsOn: new Date('2027-06-29T18:30:00Z'),
    });
    expect(run?.modules).toHaveLength(1);
    expect(run?.joinToken).toMatch(/^[\w-]{24}$/);
    expect((await audits(made.data.offeringId, 'offering.created'))[0]?.after).toEqual({
      courseId: String(jee._id),
      title: 'JEE · Evening',
      startsOn: '2027-01-05',
      endsOn: '2027-06-30',
    });
  });

  it('refuses a name its course has already, a last day before the first, and a course that is not here', async () => {
    const [jee, neet] = [await course(), await course()];
    await batch(jee, 'Morning');
    await signInAs(admin);
    const make = (over: Record<string, string>) =>
      createRun(form({ courseId: String(jee._id), title: 'Morning', startsOn: today, endsOn: '', ...over }));
    const refused = (field: string, message: string) => ({ code: 'VALIDATION', fieldErrors: { [field]: [message] } });
    expect(await make({ title: 'MORNING ' })).toMatchObject(
      refused('title', 'A batch of this course already has this name.'),
    );
    expect(await make({ courseId: String(neet._id) })).toMatchObject({ ok: true });
    expect(await make({ title: 'Late', startsOn: today, endsOn: yesterday })).toMatchObject(
      refused('endsOn', 'End the batch on or after the day it starts.'),
    );
    expect(await make({ title: 'One day', startsOn: today, endsOn: today })).toMatchObject({ ok: true });
    expect(await make({ title: 'Nowhere', courseId: String(newId()) })).toMatchObject(
      refused('courseId', 'Choose a course.'),
    );
    await Course.updateOne({ _id: neet._id }, { $set: { status: 'archived' } });
    expect(await make({ title: 'Old', courseId: String(neet._id) })).toMatchObject(
      refused('courseId', 'Choose a course.'),
    );
  });

  it('needs the permission for the whole workspace, and leaves the front desk on the list', async () => {
    const jee = await course();
    const make = (title: string) => createRun(form({ courseId: String(jee._id), title, startsOn: today }));
    await signInAs(teacher);
    expect(await make('Group A')).toMatchObject({ code: 'FORBIDDEN' });
    const desk = await makeUser({ presets: ['frontdesk'] });
    await signInAs(desk);
    const made = await make('Group B');
    if (!made.ok) throw new Error(made.message);
    expect(made.data.next).toBe(`/batches?batch=${made.data.offeringId}`);
    expect((await Offering.findById(made.data.offeringId).lean())?.facultyIds).toEqual([]);
    await limitTo(desk, { _id: newId() });
    expect(await make('Group C')).toMatchObject({
      code: 'FORBIDDEN',
      message: 'You look after a part of this workspace, so you cannot make a batch.',
    });
  });

  it('is not there without batches, nor beside a university’s own way of making classes', async () => {
    const jee = await course();
    await signInAs(admin);
    const make = () => createRun(form({ courseId: String(jee._id), title: `T${++n}`, startsOn: today }));
    await modulesAre(KIND_MODULES.individual);
    expect(await make()).toMatchObject({ code: 'NOT_FOUND' });
    await expect(listRuns({ page: 1 })).rejects.toThrow(NOT_FOUND);
    await modulesAre([...KIND_MODULES.institute, 'structure']);
    expect(await make()).toMatchObject({ code: 'CONFLICT' });
    await modulesAre(KIND_MODULES.institute);
    expect(await make()).toMatchObject({ ok: true });
  });

  it('gives a new course’s first run today as its first day, only where courses run in batches', async () => {
    await signInAs(teacher);
    const first = async () => {
      const made = await createCourse(form({ title: `Course ${++n}` }));
      if (!made.ok) throw new Error(made.message);
      return (await Offering.findById(made.data.offeringId).lean())?.startsOn;
    };
    expect(await first()).toEqual(istDateToDate(today));
    await modulesAre(KIND_MODULES.individual);
    expect(await first()).toBeNull();
    await modulesAre(KIND_MODULES.institute);
  });
});

describe('changing a batch', () => {
  it('is for its teacher and whoever keeps batches there: not its assistant, nor someone limited to another', async () => {
    const jee = await course();
    const assistant = await makeUser({ presets: ['assistant'] });
    const mine = await batch(jee, 'Mine', {}, { facultyIds: [teacher._id], assistantIds: [assistant._id] });
    const other = await batch(jee, 'Other');
    const keeper = await withRole('batches.manage', 'members.view');
    await limitTo(keeper, mine);
    const save = (run: { _id: Types.ObjectId }, title: string, days: Days = {}) =>
      updateRun(form({ offeringId: String(run._id), title, startsOn: today, endsOn: '', ...days }));

    await signInAs(teacher);
    expect(await save(mine, 'Mine at six')).toMatchObject({ ok: true });
    await expect(save(other, 'Not mine')).rejects.toThrow(NOT_FOUND);
    await signInAs(assistant);
    await expect(save(mine, 'Not mine')).rejects.toThrow(NOT_FOUND);
    await signInAs(keeper);
    expect(await save(mine, 'Mine at seven', { endsOn: tomorrow })).toMatchObject({ ok: true });
    await expect(save(other, 'Not mine')).rejects.toThrow(NOT_FOUND);
    expect(await save(mine, 'other')).toMatchObject({
      fieldErrors: { title: ['A batch of this course already has this name.'] },
    });
    // Its own name in other capitals is no clash, and saving what is there already writes nothing.
    expect(await save(mine, 'MINE at seven', { endsOn: tomorrow })).toMatchObject({ ok: true });
    expect(await save(mine, 'MINE at seven', { endsOn: tomorrow })).toMatchObject({ ok: true });
    const log = await audits(String(mine._id), 'offering.dates_changed');
    expect(log).toHaveLength(3);
    expect(log[1]).toMatchObject({
      before: { title: 'Mine at six', startsOn: today, endsOn: null },
      after: { title: 'Mine at seven', startsOn: today, endsOn: tomorrow },
    });
    // A keeper reads nothing of the lessons and marks.
    await expect(offeringAccess(await viewerOf(keeper), String(mine._id))).rejects.toThrow(NOT_FOUND);
    await expect(requireKeeper(await viewerOf(keeper), String(other._id))).rejects.toThrow(NOT_FOUND);
  });

  it('lets a batch that ended run again, and takes its last day away', async () => {
    const ended = await batch(await course(), 'Old', { startsOn: dayFrom(-30), endsOn: yesterday });
    await signInAs(admin);
    expect((await getRunFacts(String(ended._id))).joining).toBe('ended');
    await updateRun(form({ offeringId: String(ended._id), title: 'Old', startsOn: dayFrom(-30), endsOn: '' }));
    expect(await getRunFacts(String(ended._id))).toMatchObject({ joining: 'open', phase: 'running', endsOn: null });
  });
});

describe('who teaches a batch', () => {
  it('is chosen by whoever runs its course, also when limited to it, and never by its own teacher', async () => {
    const jee = await course();
    const [run, other] = [await batch(jee, 'Staffed'), await batch(jee, 'Not theirs')];
    const change = (of: { _id: Types.ObjectId }, ...teachers: Person[]) =>
      updateOfferingFaculty(
        form({ offeringId: String(of._id), 'faculty[]': teachers.map((one) => String(one._id)), otherFaculty: '' }),
      );
    const second = await makeUser({ presets: ['teacher'] });
    const head = await withRole('courses.view', 'courses.manage');
    await limitTo(head, run);
    await signInAs(head);
    expect(await change(run, teacher, second)).toMatchObject({ ok: true });
    expect((await getRunFacts(String(run._id))).teachers).toHaveLength(2);
    expect(await change(other, second)).toMatchObject({ ok: false });
    expect((await Offering.findById(other._id).lean())?.facultyIds).toEqual([]);
    expect(await change(run)).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'faculty[]': ['Choose 1 to 5 teachers.'] },
    });
    await signInAs(teacher);
    expect(await change(run, teacher)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect((await Offering.findById(run._id).lean())?.facultyIds).toHaveLength(2);
  });
});

describe('the list of batches', () => {
  it('shows each with its dates, phase, teachers and active students, the ended ones last', async () => {
    const jee = await course('Physics for JEE');
    const old = await batch(jee, 'Morning', { startsOn: dayFrom(-40), endsOn: yesterday });
    const now = await batch(
      jee,
      'Evening',
      { startsOn: dayFrom(-10), endsOn: today },
      { facultyIds: [teacher._id], status: 'draft' },
    );
    const soon = await batch(jee, 'Weekend', { startsOn: tomorrow });
    const plain = await batch(jee, 'Physics for JEE');
    await Promise.all([enroll(now._id, newId()), enroll(now._id, newId()), enroll(now._id, newId(), 'dropped')]);
    await signInAs(admin);
    const list = async (filter: Partial<Parameters<typeof listRuns>[0]> = {}) => {
      const { rows, total } = await listRuns({ courseId: String(jee._id), page: 1, ...filter });
      expect(total).toBe(rows.length);
      return rows.map((row) => row.id);
    };
    const all = await listRuns({ courseId: String(jee._id), page: 1 });
    expect(all.rows.map((row) => row.id)).toEqual([soon, now, plain, old].map((run) => String(run._id)));
    expect(all.rows[1]).toEqual({
      id: String(now._id),
      title: 'Evening',
      course: { id: String(jee._id), title: 'Physics for JEE' },
      startsOn: dayFrom(-10),
      endsOn: today,
      phase: 'running',
      status: 'draft',
      students: 2,
      teachers: [teacher.name],
      keeps: true,
    });
    // The database's phases are `runPhase`'s: the last day still runs, and no first day has begun.
    for (const phase of ['soon', 'running', 'ended'] as const) {
      expect(await list({ phase })).toEqual(all.rows.filter((row) => row.phase === phase).map((row) => row.id));
    }
    expect(await list({ phase: 'running' })).toEqual([String(now._id), String(plain._id)]);
    // By the batch's own name, and by its course's.
    expect(await list({ q: 'weekend' })).toEqual([String(soon._id)]);
    expect(await list({ q: 'physics' })).toHaveLength(4);
    expect(await list({ q: 'chemistry' })).toEqual([]);
    expect((await listRunCourses()).find((one) => one.id === String(jee._id))).toMatchObject({ runs: 4 });
  });

  it('is ten a page', async () => {
    const jee = await course();
    for (let i = 0; i < 12; i++) await batch(jee, `Batch ${i}`, { startsOn: dayFrom(-i) });
    await signInAs(admin);
    const [first, second] = [
      await listRuns({ courseId: String(jee._id), page: 1 }),
      await listRuns({ courseId: String(jee._id), page: 2 }),
    ];
    expect([first.rows.length, second.rows.length, second.total]).toEqual([10, 2, 12]);
    expect(first.rows[0]?.title).toBe('Batch 0');
    expect(second.rows.at(-1)?.title).toBe('Batch 11');
  });

  it('shows each once where a page holds the last that are on and the first that ended', async () => {
    const jee = await course();
    for (let i = 0; i < 7; i++) await batch(jee, `On ${i}`, { startsOn: dayFrom(-90 - i) });
    // They began later than any that is on, and come after them all the same.
    for (let i = 0; i < 16; i++) await batch(jee, `Over ${i}`, { startsOn: dayFrom(-20 - i), endsOn: yesterday });
    await signInAs(admin);
    const pages = [];
    for (const page of [1, 2, 3, 4]) pages.push(await listRuns({ courseId: String(jee._id), page }));
    expect(pages.map(({ rows, total }) => [rows.length, total])).toEqual([
      [10, 23],
      [10, 23],
      [3, 23],
      [0, 23],
    ]);
    expect(pages.flatMap(({ rows }) => rows.map((row) => row.title))).toEqual([
      ...Array.from({ length: 7 }, (_, i) => `On ${i}`),
      ...Array.from({ length: 16 }, (_, i) => `Over ${i}`),
    ]);
  });

  it('shows a teacher theirs, a limited keeper those they are limited to, and a student nothing', async () => {
    const jee = await course();
    const [taught, kept, other] = [
      await batch(jee, 'Taught', {}, { facultyIds: [teacher._id] }),
      await batch(jee, 'Kept'),
      await batch(jee, 'Other'),
    ];
    const keeper = await withRole('batches.manage');
    await limitTo(keeper, kept);
    const student = await makeUser();
    await enroll(other._id, student._id);
    const seen = async () => (await listRuns({ courseId: String(jee._id), page: 1 })).rows;

    await signInAs(teacher);
    expect((await seen()).map((row) => [row.id, row.keeps])).toEqual([[String(taught._id), true]]);
    await expect(getRunFacts(String(other._id))).rejects.toThrow(NOT_FOUND);
    expect((await listRunCourses()).map((one) => one.id)).toContain(String(jee._id));
    await signInAs(keeper);
    expect((await seen()).map((row) => row.id)).toEqual([String(kept._id)]);
    expect((await listRunCourses()).map((one) => one.id)).toEqual([String(jee._id)]);
    // The front desk keeps a batch without opening it, and does not choose its teachers.
    expect(await getRunFacts(String(kept._id))).toMatchObject({ keeps: true, sale: null, opens: false, staffs: false });
    await expect(getRunFacts(String(taught._id))).rejects.toThrow(NOT_FOUND);
    await expect(getRunFacts('nonsense')).rejects.toThrow(NOT_FOUND);
    await signInAs(student);
    await expect(listRuns({ page: 1 })).rejects.toThrow(NOT_FOUND);
    // Someone who only sees every batch changes none.
    await signInAs(await withRole('courses.view'));
    expect((await seen()).map((row) => row.keeps)).toEqual([false, false, false]);
    expect(await getRunFacts(String(kept._id))).toMatchObject({ keeps: false, opens: true, staffs: false });
    await signInAs(teacher);
    expect(await getRunFacts(String(taught._id))).toMatchObject({ keeps: true, opens: true, staffs: false });
    await signInAs(admin);
    expect(await getRunFacts(String(other._id))).toMatchObject({ keeps: true, opens: true, staffs: true });
  });

  it('is kept by whoever leads it or looks after it, and by nobody who only reads or helps', async () => {
    const jee = await course();
    const [assistant, student] = [await makeUser(), await makeUser()];
    const run = await batch(jee, 'Kept by', {}, { facultyIds: [teacher._id], assistantIds: [assistant._id] });
    const other = await batch(jee, 'Not kept by');
    await enroll(run._id, student._id);
    const desk = await withRole('batches.manage');
    await limitTo(desk, run);
    const says = async (person: Person) => {
      const viewer = await viewerOf(person);
      return [await keeps(viewer, String(run._id)), await keeps(viewer, String(other._id))];
    };
    expect(await says(admin)).toEqual([true, true]);
    expect(await says(teacher)).toEqual([true, false]);
    expect(await says(desk)).toEqual([true, false]);
    expect(await says(await withRole('courses.view'))).toEqual([false, false]);
    expect(await says(assistant)).toEqual([false, false]);
    expect(await says(student)).toEqual([false, false]);
    expect(await keeps(await viewerOf(admin), 'nonsense')).toBe(false);
  });

  it('gives, to fill one from, the others its keeper keeps and someone learns in, its own course’s first', async () => {
    const [jee, neet] = [await course('JEE to fill'), await course('NEET to fill')];
    const lead = await makeUser({ presets: ['teacher'] });
    const mine = { facultyIds: [lead._id] };
    const target = await batch(jee, 'Target', {}, mine);
    const [far, near, empty, gone, theirs] = [
      await batch(neet, 'Far', { startsOn: today }, mine),
      await batch(jee, 'Near', { startsOn: dayFrom(-300), endsOn: yesterday }, mine),
      await batch(jee, 'Empty', {}, mine),
      await batch(jee, 'All dropped', {}, mine),
      await batch(jee, 'Theirs'),
    ];
    await Promise.all([far, near, theirs, target].map((run) => enroll(run._id, newId())));
    await enroll(near._id, newId());
    await enroll(gone._id, newId(), 'dropped');
    // One they only help in is not theirs to give from.
    const helped = await batch(jee, 'Helped', {}, { assistantIds: [lead._id] });
    await enroll(helped._id, newId());
    const ids = async () => (await listFillSources(String(target._id))).map((run) => run.id);
    await signInAs(lead);
    // An ended one too: next year's students often come from it.
    expect(await listFillSources(String(target._id))).toEqual([
      { id: String(near._id), title: 'Near', students: 2, startsOn: dayFrom(-300), endsOn: yesterday },
      { id: String(far._id), title: 'Far', students: 1, startsOn: today, endsOn: null },
    ]);
    await signInAs(admin);
    expect(await ids()).not.toContain(String(empty._id));
    expect((await ids()).slice(0, 3).sort()).toEqual([near, theirs, helped].map((run) => String(run._id)).sort());
    const reader = await withRole('courses.view');
    await signInAs(reader);
    await expect(ids()).rejects.toThrow(NOT_FOUND);
    const desk = await withRole('batches.manage');
    await limitTo(desk, target, theirs);
    await signInAs(desk);
    expect(await ids()).toEqual([String(theirs._id)]);
    await signInAs(lead);
    await modulesAre(['core', 'courses']);
    await expect(ids()).rejects.toThrow(NOT_FOUND);
    await modulesAre(KIND_MODULES.institute);
  });

  it('says whether a batch still takes students', async () => {
    const run = await batch(await course(), 'Nearly full', {}, { joinOpen: false });
    await modulesAre([...KIND_MODULES.institute, 'live']);
    await fillRun(run._id, 999);
    await signInAs(admin);
    expect(await getRunFacts(String(run._id))).toMatchObject({ joining: 'open', limit: 1_000, joinOpen: false });
    await fillRun(run._id, 1, 'dropped');
    expect(await getRunFacts(String(run._id))).toMatchObject({ joining: 'full', students: 999 });
    await modulesAre(KIND_MODULES.institute);
    expect(await getRunFacts(String(run._id))).toMatchObject({ joining: 'open', limit: 50_000 });
  });
});

describe('a person limited to batches (J5)', () => {
  it('is limited in Edit roles, never an Admin, and to batches of this workspace', async () => {
    const jee = await course();
    const [a, b] = [await batch(jee, 'A'), await batch(jee, 'B')];
    const person = await makeUser({ presets: ['support'] });
    await signInAs(admin);
    const save = async (roles: PresetKey[], batches: string[]) =>
      changeMemberRoles(
        form({
          memberId: String(person._id),
          'roleIds[]': await Promise.all(roles.map(roleOf)),
          'batchIds[]': batches,
        }),
      );
    const scope = async () => (await Membership.findOne({ userId: person._id }).lean())?.scope.batchIds.map(String);
    expect(await save(['support'], [String(a._id), String(b._id)])).toMatchObject({ ok: true });
    expect(await scope()).toEqual([String(a._id), String(b._id)]);
    expect((await getMember(String(person._id)))?.batches.map((one) => one.name).sort()).toEqual(['A', 'B']);
    expect((await getMemberPlaces()).runs.map((one) => one.id)).toEqual(
      expect.arrayContaining([String(a._id), String(b._id)]),
    );
    // Two courses may each have a "Morning": the form names the course beside it.
    expect((await getMemberPlaces()).runs.find((one) => one.id === String(a._id))).toMatchObject({
      label: 'A',
      detail: (await Course.findById(a.courseId).lean())?.title,
    });
    expect(await save(['support', 'admin'], [String(a._id)])).toMatchObject({
      fieldErrors: { 'batchIds[]': [expect.stringContaining('An Admin runs the whole workspace')] },
    });
    expect(await save(['support'], [String(newId())])).toMatchObject({
      fieldErrors: { 'batchIds[]': ['Choose batches of this workspace.'] },
    });
    // While the workspace runs no batches the form does not ask, nor in a university, which limits someone by school or
    // department and has classes by the hundred. A limit already there is not lost.
    for (const kind of ['individual', 'university'] as const) {
      await modulesAre(KIND_MODULES[kind]);
      expect((await getMemberPlaces()).runs).toEqual([]);
      expect(await save(['support'], [])).toMatchObject({ ok: true });
      expect(await scope()).toHaveLength(2);
    }
    await modulesAre(KIND_MODULES.institute);
    expect(await save(['support'], [])).toMatchObject({ ok: true });
    expect(await scope()).toEqual([]);
    // An Admin runs the whole workspace, so the limit goes where no box could take it away.
    expect(await save(['support'], [String(a._id)])).toMatchObject({ ok: true });
    await modulesAre(KIND_MODULES.university);
    expect(await save(['support', 'admin'], [])).toMatchObject({ ok: true });
    expect(await scope()).toEqual([]);
    await modulesAre(KIND_MODULES.institute);
  });

  it('gives only what they hold: a role in their batches, not in another or in all of it', async () => {
    const jee = await course();
    const [a, b] = [await batch(jee, 'A'), await batch(jee, 'B')];
    const lead = await withRole('members.view', 'members.manage', 'members.reset');
    await limitTo(lead, a);
    const support = await makeUser({ presets: ['support'] });
    await limitTo(support, a);
    await Offering.updateOne({ _id: a._id }, { $set: { assistantIds: [support._id] } });
    await signInAs(lead);
    const give = async (batches: string[]) =>
      changeMemberRoles(
        form({ memberId: String(support._id), 'roleIds[]': [await roleOf('support')], 'batchIds[]': batches }),
      );
    expect(await give([String(a._id)])).toMatchObject({ ok: true });
    expect(await give([String(b._id)])).toMatchObject({ code: 'FORBIDDEN' });
    expect(await give([])).toMatchObject({ code: 'FORBIDDEN' });
    expect((await getMemberPlaces()).runs.map((one) => one.id)).toEqual([String(a._id)]);
  });

  it('sees and runs the courses of their batches alone, whatever intake a class is of', async () => {
    const jee = await course();
    const [mine, other] = [await batch(jee, 'Mine'), await batch(jee, 'Other')];
    const classOf = await batch(jee, 'Class', {}, { intakeId: mine._id });
    const viewsIt = await withRole('courses.view');
    const runsIt = await withRole('courses.manage');
    await Promise.all([limitTo(viewsIt, mine), limitTo(runsIt, mine)]);
    expect(await offeringAccess(await viewerOf(viewsIt), String(mine._id))).toBe('oversee');
    expect(await offeringAccess(await viewerOf(runsIt), String(mine._id))).toBe('manage');
    for (const run of [other, classOf]) {
      await expect(offeringAccess(await viewerOf(viewsIt), String(run._id))).rejects.toThrow(NOT_FOUND);
      await expect(offeringAccess(await viewerOf(runsIt), String(run._id))).rejects.toThrow(NOT_FOUND);
    }
    await signInAs(viewsIt);
    expect((await listMyOfferings(1, {})).rows.map((row) => [row.id, row.view.as])).toEqual([
      [String(mine._id), 'teacher'],
    ]);
  });

  it('cannot make a course, add people to the workspace or touch its groups', async () => {
    const run = await batch(await course(), 'Mine');
    const lead = await makeUser({ presets: ['teacher', 'frontdesk'] });
    await limitTo(lead, run);
    await signInAs(lead);
    const refused = {
      code: 'FORBIDDEN',
      message: expect.stringMatching(/^You look after a part of this workspace, so/),
    };
    expect(await createCourse(form({ title: 'A course of mine' }))).toMatchObject(refused);
    expect(await addMembers(form({ emails: 'new@example.test', roleId: await roleOf('student') }))).toMatchObject(
      refused,
    );
    expect(await makeIds(rowsForm([{ name: 'Asha Rao' }]))).toMatchObject(refused);
    const file = new File(['email\nnew@example.test'], 'people.csv', { type: 'text/csv' });
    expect(await importMembers(form({ file }))).toMatchObject(refused);
    expect(await saveGroup(form({ name: 'Mine' }))).toMatchObject(refused);
  });
});

describe('the people someone limited to batches sees', () => {
  let mine: Awaited<ReturnType<typeof batch>>;
  let other: Awaited<ReturnType<typeof batch>>;
  let support: Person;
  let ours: Person;
  let theirs: Person;
  let left: Person;
  let helper: Person;
  let coach: Person;

  beforeAll(async () => {
    const jee = await course();
    helper = await makeUser({ presets: ['assistant'], name: 'Hari Helper' });
    coach = await makeUser({ presets: ['teacher'], name: 'Kiran Coach' });
    mine = await batch(jee, 'Mine', {}, { facultyIds: [coach._id], assistantIds: [helper._id] });
    other = await batch(jee, 'Other', {}, { facultyIds: [teacher._id] });
    ours = await makeUser({ name: 'Omkar Patnaik' });
    theirs = await makeUser({ name: 'Tara Patnaik' });
    left = await makeUser({ name: 'Leela Patnaik' });
    support = await makeUser({ presets: ['support'] });
    await limitTo(support, mine);
    await Promise.all([
      enroll(mine._id, ours._id),
      enroll(other._id, ours._id),
      enroll(other._id, theirs._id),
      enroll(mine._id, left._id, 'dropped'),
    ]);
  });

  it('are the active students, teachers and assistants of those batches', async () => {
    await signInAs(support);
    const listed = async (filter: Partial<Parameters<typeof listMembers>[0]> = {}) => {
      const { rows, total } = await listMembers({ page: 1, ...filter });
      expect(total).toBe(rows.length);
      return rows.map((row) => row.name);
    };
    // The newest account first.
    expect(await listed()).toEqual(['Omkar Patnaik', 'Kiran Coach', 'Hari Helper']);
    expect(await listed({ roleId: await roleOf('student') })).toEqual(['Omkar Patnaik']);
    expect(await listed({ roleId: await roleOf('teacher') })).toEqual(['Kiran Coach']);
    expect(await listed({ q: 'Patnaik' })).toEqual(['Omkar Patnaik']);
    expect(await listed({ q: 'Patnaik', roleId: await roleOf('teacher') })).toEqual([]);
    expect(await listed({ q: theirs.email })).toEqual([]);
    expect(await listed({ q: ours.email })).toEqual(['Omkar Patnaik']);
    // Everyone, for whoever is not limited.
    await signInAs(admin);
    expect(await listed({ q: 'Patnaik' })).toHaveLength(3);
  });

  it('are counted in this workspace alone', async () => {
    // A teacher of the batch who left this workspace, and is in another.
    const gone = await makeUser({ presets: ['teacher'] });
    const elsewhere = await createWorkspaceFor(
      { id: String(gone._id), name: gone.name, email: gone.email },
      `Elsewhere ${++n}`,
    );
    await Membership.deleteOne({ userId: gone._id });
    expect(await withWorkspace(elsewhere.id, () => Membership.countDocuments({ userId: gone._id }))).toBe(1);
    await Offering.updateOne({ _id: mine._id }, { $push: { facultyIds: gone._id } });
    await signInAs(support);
    expect((await listMembers({ page: 1 })).total).toBe(3);
    expect((await listMembers({ page: 1, roleId: await roleOf('teacher') })).total).toBe(1);
    await Offering.updateOne({ _id: mine._id }, { $pull: { facultyIds: gone._id } });
  });

  it('open in their panel with the courses of those batches; anyone else is not there', async () => {
    await signInAs(support);
    expect(await getMember(String(ours._id))).toMatchObject({
      courses: [{ id: String(mine._id), name: 'Mine' }],
      courseCount: 1,
      changeable: false,
      resettable: true,
    });
    expect(await getMember(String(coach._id))).toMatchObject({ resettable: false });
    for (const person of [theirs, left, admin]) expect(await getMember(String(person._id))).toBeNull();
    await signInAs(admin);
    expect((await getMember(String(ours._id)))?.courseCount).toBe(2);
  });

  it('get a reset link or a new PIN from them; nobody else does, nor someone who holds more', async () => {
    const pupil = await makeIdStudent('Pupil One');
    const stranger = await makeIdStudent('Pupil Two');
    await enroll(mine._id, pupil.user._id);
    await signInAs(support);
    const reset = (person: { _id: Types.ObjectId }) => sendMemberReset(form({ memberId: String(person._id) }));
    const pin = (person: { _id: Types.ObjectId }) => giveNewPin(form({ memberId: String(person._id) }));
    const missing = { code: 'NOT_FOUND', message: 'This person is not in this workspace.' };
    expect(await reset(ours)).toMatchObject({ ok: true });
    expect(await pin(pupil.user)).toMatchObject({ ok: true });
    expect(await reset(theirs)).toMatchObject(missing);
    expect(await reset(left)).toMatchObject(missing);
    expect(await pin(stranger.user)).toMatchObject(missing);
    expect(await reset(coach)).toMatchObject({ code: 'FORBIDDEN' });
    // A student may be in other batches too: only someone with the whole workspace takes them out of it.
    const lead = await withRole('members.view', 'members.manage');
    await limitTo(lead, mine);
    await signInAs(lead);
    expect(await removeMember(form({ memberId: String(ours._id) }))).toMatchObject({ code: 'FORBIDDEN' });
    await Enrollment.deleteOne({ studentId: pupil.user._id });
  });

  it('are found for a meeting by whoever hosts it, with the students of the classes they teach', async () => {
    const host = await withRole('meetings.host', 'members.view');
    await limitTo(host, mine);
    const found = async () => (await findPeople(await viewerOf(host), 'Patnaik', 'all')).map((one) => one.name);
    expect(await found()).toEqual(['Omkar Patnaik']);
    await Offering.updateOne({ _id: other._id }, { $push: { facultyIds: host._id } });
    expect((await found()).sort()).toEqual(['Omkar Patnaik', 'Tara Patnaik']);
    expect([...(await peopleInScope(await viewerOf(host), [ours._id, theirs._id]))]).toEqual([String(ours._id)]);
    expect((await peopleInScope(await viewerOf(admin), [ours._id, theirs._id])).size).toBe(2);
  });

  it('are not shown in groups, which hold people of the whole workspace', async () => {
    const group = await Group.create({ name: `Toppers ${++n}`, createdBy: newId() });
    await signInAs(support);
    await expect(listGroups()).rejects.toThrow(NOT_FOUND);
    await expect(listGroupMembers(String(group._id), 1)).rejects.toThrow(NOT_FOUND);
    await signInAs(teacher);
    expect((await listGroups()).map((one) => one.id)).toContain(String(group._id));
  });
});

describe('renaming a course', () => {
  it('takes the runs still called like it along, and leaves a batch with a name of its own', async () => {
    const jee = await course('Maths');
    const first = await batch(jee, 'Maths', {}, { facultyIds: [teacher._id] });
    const evening = await batch(jee, 'Maths · Evening', {}, { facultyIds: [teacher._id] });
    await signInAs(teacher);
    expect(await renameCourse(form({ offeringId: String(evening._id), title: 'Mathematics' }))).toMatchObject({
      ok: true,
    });
    const titles = async () => (await Offering.find({ courseId: jee._id }).sort({ _id: 1 }).lean()).map((r) => r.title);
    expect((await Course.findById(jee._id).lean())?.title).toBe('Mathematics');
    expect(await titles()).toEqual(['Mathematics', 'Maths · Evening']);
    expect((await audits(String(jee._id), 'course.updated'))[0]).toMatchObject({
      before: { title: 'Maths' },
      after: { title: 'Mathematics' },
    });
    // A course may take the name one of its batches has.
    await renameCourse(form({ offeringId: String(first._id), title: 'Maths · Evening' }));
    expect(await titles()).toEqual(['Maths · Evening', 'Maths · Evening']);
  });
});

describe('the batch a course page sells (§8.1)', () => {
  const page = (runId: string, over: Record<string, string> = {}) =>
    form({ item: 'course', id: runId, pricing: 'paid', price: '499', slug: `jee-${n}`, ...over });
  const listingOf = (of: { _id: Types.ObjectId }) => Listing.findOne({ itemId: of._id }).lean();
  const sell = (run: { _id: Types.ObjectId }) => sellBatch(form({ offeringId: String(run._id) }));

  beforeAll(async () => {
    const [by, at] = [newId(), new Date()];
    const person = { email: 'help@example.test', phone: '+91 674 123 4567', address: 'Bhubaneswar' };
    await PlatformSetting.create([
      {
        _id: 'seller',
        value: { ...person, legalName: 'A Company', state: 'OD', gstin: '21ABCDE1234F1Z5' },
        updatedBy: by,
        updatedAt: at,
      },
      {
        _id: 'grievance',
        value: { ...person, name: 'A Person', designation: 'Officer' },
        updatedBy: by,
        updatedAt: at,
      },
      {
        _id: 'tax',
        value: { sac: '999293', confirmed: true, confirmedOn: '2027-01-10' },
        updatedBy: by,
        updatedAt: at,
      },
    ]);
    const superadmin = await makeUser({ presets: ['admin'], platformRoles: ['superadmin'] });
    await signInAs(superadmin);
    const doc = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }],
    });
    for (const policy of ['terms', 'refunds', 'privacy', 'teachers']) await savePolicy(form({ policy, doc }));
  });

  it('is moved from one to another, with the page keeping the course’s name', async () => {
    const jee = await course();
    const one = await batch(jee, 'Batch one', {}, { coverKey: 'w/one.jpg' });
    const two = await batch(jee, 'Batch two');
    await signInAs(admin);
    expect(await sell(two)).toMatchObject({
      code: 'CONFLICT',
      message: "Set the course's price first, on its Selling tab.",
    });
    expect((await getRunFacts(String(one._id))).sale).toBe('none');
    await saveListing(page(String(one._id)));
    expect(await listingOf(jee)).toMatchObject({ offeringId: one._id, title: jee.title, coverKey: 'w/one.jpg' });
    const published = await publishListing(form({ item: 'course', id: String(two._id), acceptTerms: 'true' }));
    expect(published).toMatchObject({ ok: true });

    expect(await sell(two)).toMatchObject({ ok: true });
    const listing = await listingOf(jee);
    expect(listing).toMatchObject({ offeringId: two._id, status: 'published', title: jee.title, price: 49_900 });
    // The page shows the new batch's picture, or none: never a file the old batch may delete.
    expect(listing?.coverKey).toBeUndefined();
    expect((await getRunFacts(String(one._id))).sale).toBe('elsewhere');
    expect((await getRunFacts(String(two._id))).sale).toBe('here');
    // The join link of the one sold leads to its page, which is then the link to share; the other's still joins.
    expect((await getJoinLink(String(two._id))).sold).toContain(`/c/${listing?.slug}`);
    expect((await getJoinLink(String(one._id))).sold).toBeNull();
    expect(await sell(two)).toMatchObject({ ok: true });
    const log = await audits(String(listing?._id), 'listing.batch_changed');
    expect(log.map((entry) => [entry.before, entry.after])).toEqual([
      [{ offeringId: String(one._id) }, { offeringId: String(two._id) }],
    ]);
  });

  it('must be open to join, and to open while its page is on sale', async () => {
    const jee = await course();
    const [one, ended, full, draft] = [
      await batch(jee, 'One'),
      await batch(jee, 'Ended', { startsOn: dayFrom(-9), endsOn: yesterday }),
      await batch(jee, 'Full'),
      await batch(jee, 'Draft', {}, { status: 'draft' }),
    ];
    await signInAs(admin);
    await saveListing(page(String(one._id)));
    // A page not on sale yet may wait for a batch that is not open yet.
    expect(await sell(draft)).toMatchObject({ ok: true });
    expect(await publishListing(form({ item: 'course', id: String(one._id) }))).toMatchObject({ code: 'CONFLICT' });
    expect((await getSellingTab({ item: 'course', id: String(one._id) })).live).toBe(false);
    expect(await sell(one)).toMatchObject({ ok: true });
    expect(await publishListing(form({ item: 'course', id: String(draft._id) }))).toMatchObject({ ok: true });
    expect(await sell(draft)).toMatchObject({
      code: 'CONFLICT',
      message: 'Publish this batch first: its page is on sale.',
    });
    expect(await sell(ended)).toMatchObject({ code: 'CONFLICT', message: 'This batch has ended.' });
    await modulesAre([...KIND_MODULES.institute, 'live']);
    await fillRun(full._id, 1_000);
    expect(await sell(full)).toMatchObject({
      code: 'CONFLICT',
      message: 'A batch holds at most 1,000 students, dropped ones included.',
    });
    await modulesAre(KIND_MODULES.institute);
    expect((await listingOf(jee))?.offeringId).toEqual(one._id);
  });

  it('shows its own previews on every batch’s Selling tab, and takes the purchases', async () => {
    const jee = await course();
    const [one, two] = [await batch(jee, 'One'), await batch(jee, 'Two')];
    const lesson = (run: { _id: Types.ObjectId }, title: string) =>
      Lesson.create({
        offeringId: run._id,
        moduleId: newId(),
        order: 1,
        kind: 'video',
        title,
        published: true,
        preview: true,
      });
    const [, second] = [await lesson(one, 'First’s'), await lesson(two, 'Second’s')];
    await signInAs(admin);
    await saveListing(page(String(one._id)));
    const tab = () => getSellingTab({ item: 'course', id: String(one._id) });
    expect(await tab()).toMatchObject({ title: jee.title, sells: { title: 'One' }, previews: [{ title: 'First’s' }] });
    await sell(two);
    expect(await tab()).toMatchObject({ sells: { id: String(two._id) }, previews: [{ title: 'Second’s' }] });
    // The tab's Remove: the batch sold and the lesson, as the screen sends them.
    expect(
      await setLessonPreview(
        form({ offeringId: (await tab()).sells?.id ?? '', lessonId: String(second._id), preview: 'false' }),
      ),
    ).toMatchObject({ ok: true });
    expect((await tab()).previews).toEqual([]);

    const learner = await makeUser();
    await enroll(one._id, learner._id);
    const listing = await listingOf(jee);
    const refusal = (offeringId: Types.ObjectId) =>
      refusalFor(
        {
          id: String(listing?._id),
          item: 'course',
          itemId: String(jee._id),
          offeringId: String(offeringId),
          slug: 'x',
          title: 'x',
          pricing: 'paid',
          price: 49_900,
          access: { kind: 'always' },
        },
        String(learner._id),
        new Date(),
      );
    // Having one batch, they may buy the next.
    expect(await refusal(one._id)).toBe('owned');
    expect(await refusal(two._id)).toBeNull();
  });

  it('is chosen by someone who sells for the whole workspace', async () => {
    const jee = await course();
    const [one, two] = [await batch(jee, 'One'), await batch(jee, 'Two')];
    await signInAs(admin);
    await saveListing(page(String(one._id)));
    const seller = await withRole('store.manage', 'courses.manage');
    await signInAs(seller);
    expect((await getRunFacts(String(two._id))).sale).toBe('elsewhere');
    await limitTo(seller, one, two);
    expect(await sell(two)).toMatchObject({ code: 'FORBIDDEN' });
    expect((await getRunFacts(String(two._id))).sale).toBeNull();
    await signInAs(teacher);
    expect(await sell(two)).toMatchObject({ code: 'FORBIDDEN' });
    await modulesAre(['core', 'courses', 'tests', 'store']);
    await signInAs(admin);
    expect(await sell(two)).toMatchObject({ code: 'NOT_FOUND' });
    await modulesAre(KIND_MODULES.institute);
  });
});

describe('an account in two workspaces', () => {
  it('finds no batch, and no person, of the other', async () => {
    const email = `both.${++n}@example.test`;
    const both = await User.create({ name: 'Both', email, status: 'active' });
    const theirs = await createWorkspaceFor({ id: String(both._id), name: 'Both', email }, `Theirs ${n}`);
    const foreign = await withWorkspace(theirs.id, async () => {
      await Workspace.updateOne({ _id: theirs.id }, { $set: { modules: [...KIND_MODULES.institute] } });
      const made = await Course.create({ title: 'Theirs', status: 'active' });
      return batch(made, 'Theirs');
    });
    await signInAs(admin);
    await expect(getRunFacts(String(foreign._id))).rejects.toThrow(NOT_FOUND);
    expect((await listRuns({ q: 'Theirs', page: 1 })).rows).toEqual([]);
    expect(await createRun(form({ courseId: String(foreign.courseId), title: 'Mine', startsOn: today }))).toMatchObject(
      { code: 'VALIDATION' },
    );
    await expect(updateRun(form({ offeringId: String(foreign._id), title: 'Mine', startsOn: today }))).rejects.toThrow(
      NOT_FOUND,
    );
    await expect(sellBatch(form({ offeringId: String(foreign._id) }))).rejects.toThrow(NOT_FOUND);
  });
});
