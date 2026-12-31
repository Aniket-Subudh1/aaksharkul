import { updateTag } from 'next/cache';
import mongoose, { type Types } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createOfferings,
  makeTermClasses,
  removeTermClasses,
  setTeachers,
  setTermStatus,
  updateOfferingFaculty,
} from '@/app/(app)/classes/actions';
import { addStudents, setEnrollmentStatus } from '@/app/(app)/courses/actions';
import { findPeople } from '@/app/(app)/meetings/actions';
import { changeMemberDetails, importMembers, removeMember, setMemberStatus } from '@/app/(app)/people/actions';
import { saveProgram } from '@/app/(app)/structure/actions';
import { cacheTags } from '@/lib/cache-tags';
import { STALE_RUN_MS } from '@/lib/data/exams';
import {
  getClassRun,
  getSeatRun,
  getTeacherGrid,
  getTermPlan,
  getTermStanding,
  listOfferings,
} from '@/lib/data/offerings';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { istDateToDate } from '@/lib/domain/time';
import { env } from '@/lib/env';
import { Attendance } from '@/lib/models/attendance';
import { AuditLog } from '@/lib/models/audit-log';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Intake } from '@/lib/models/intake';
import { Lesson } from '@/lib/models/lesson';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { RubricMark } from '@/lib/models/rubric-mark';
import { School } from '@/lib/models/school';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { computeQueue, mailQueue } from '@/lib/queue';
import { SeatStudentsJob, TermClassesJob } from '@/lib/schemas/jobs';
import { FIRST_RULES } from '@/lib/schemas/marking';
import { MAX_ENROLLMENTS, MAX_TERM_BATCHES } from '@/lib/schemas/structure';
import { withWorkspace } from '@/lib/tenancy';
import { seatStudents, termClasses } from '@/worker/jobs/classes';
import { startComputeWorker } from '@/worker/jobs/compute';
import {
  form,
  makeCourse,
  makeOffering,
  makeProgram,
  makeUser,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';

// M24 T4 (UNI-10, §8.2): a term's classes made by the worker, who teaches them, who comes later, and the term opened,
// closed and taken away. Every test has a university of its own.

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const at = (day: string) => istDateToDate(day);
// Inside the odd term of 2026-27, when a batch that began in 2026 is in its first semester.
const NOW = at('2026-08-10');
const THEORY = { theory: 3, practice: 0, project: 0 };

type Doc = { _id: Types.ObjectId };
const id = (doc: Doc) => String(doc._id);
const sorted = (docs: readonly Doc[]) => docs.map(id).sort();
const said = (message: string) => ({ ok: true, data: { message } });
let n = 0;
let registrar: Awaited<ReturnType<typeof makeUser>>;

beforeAll(async () => {
  await db();
  const models = [AuditLog, CurriculumEntry, Department, Enrollment, Intake, Membership, Notification, Offering];
  await Promise.all([...models, Program, School, SyncRun, Term].map((model) => model.createIndexes()));
  registrar = await makeUser({ presets: ['admin'], name: 'Registrar' });
});
beforeEach(async () => {
  await computeQueue().obliterate({ force: true });
  await signInAs(registrar);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

async function university(sections = ['A', 'B']) {
  n += 1;
  const school = await School.create({ code: `SC${n}`, name: `School ${n}` });
  const department = await Department.create({ code: `DP${n}`, name: `Department ${n}`, schoolId: school._id });
  const baskets = [{ name: 'Electives', scope: 'choice' as const }];
  const program = await makeProgram({ code: `UG${n}`, departmentId: department._id, baskets });
  const intake = await Intake.create({
    programId: program._id,
    name: `UG${n} 2026–30`,
    startYear: 2026,
    sections,
  });
  const term = await Term.create({
    code: `2026-ODD-${n}`,
    name: 'Odd 2026',
    academicYear: '2026-27',
    startsOn: at('2026-07-15'),
    endsOn: at('2026-12-20'),
  });
  const teaches = async (
    semester: number | null,
    basket: string | null = null,
    over: Parameters<typeof makeCourse>[0] = {},
  ) => {
    const course = await makeCourse({ credits: THEORY, modules: [{ title: 'Introduction' }], ...over });
    const listed = { programId: program._id, courseId: course._id, courseCode: course.code ?? '' };
    await CurriculumEntry.create({ ...listed, semester, basket });
    return course;
  };
  const place = { programId: program._id, intakeId: intake._id };
  const student = (section?: string) => makeUser({ ...place, section });
  const teacher = (over = {}) => makeUser({ presets: ['teacher'], departmentId: department._id, ...over });
  return { school, department, program, intake, term, place, teaches, student, teacher };
}
type University = Awaited<ReturnType<typeof university>>;

// Sets the clock, for what goes by today: whether a term is over, and how long ago something was.
const clock = (now: Date) => vi.useFakeTimers({ now, toFake: ['Date'] });
// What making the term's classes would make for its batch.
const planOf = async (u: University) =>
  (await getTermPlan(id(u.term)))?.batches.find((batch) => batch.id === id(u.intake));

// Asks for a term's classes: those of its own batch, and of the others' batches in that same term, all in semester 1.
const make = (u: University, ...others: University[]) =>
  makeTermClasses(form({ termId: id(u.term), 'batches[]': [u, ...others].map(({ intake }) => `${id(intake)}:1`) }));
const latest = async (u: University) => {
  const run = await SyncRun.findOne({ termId: u.term._id }).sort({ _id: -1 }).lean();
  if (!run) throw new Error('no run');
  return run;
};
// The term's job as the worker gets it, run here.
async function work(u: University, lastTry = false) {
  const job = await computeQueue().getJob(`classes-${id(await latest(u))}`);
  if (!job) throw new Error('no job');
  await withWorkspace(TEST_WORKSPACE_ID, () => termClasses(TermClassesJob.parse(job.data), lastTry));
}
async function made(u: University, ...others: University[]) {
  expect(await make(u, ...others)).toMatchObject({ ok: true });
  await work(u);
}
// The students waiting for their seats, seated as the worker would on `now`.
async function seat(now = NOW) {
  const waiting = (await computeQueue().getJobs(['waiting', 'delayed'])).filter((job) => job.name === 'seatStudents');
  for (const job of waiting) {
    await withWorkspace(TEST_WORKSPACE_ID, () => seatStudents(SeatStudentsJob.parse(job.data), now));
    await job.remove();
  }
  return waiting.length;
}

const classesOf = (u: University) => Offering.find({ termId: u.term._id }).sort({ title: 1 }).lean();
async function classOf(u: University, course: Doc, section: string | null = 'A') {
  const found = await Offering.findOne({ termId: u.term._id, courseId: course._id, section }).lean();
  if (!found) throw new Error('no such class');
  return found;
}
const inside = async (one: Doc) =>
  (await Enrollment.distinct('studentId', { offeringId: one._id, status: 'active' })).map(String).sort();
const told = (person: Doc) =>
  Notification.findOne({ userId: person._id, kind: 'classes.done' }).sort({ _id: -1 }).lean();
const present = (one: Doc, student: Doc) =>
  Attendance.create({ sessionId: newId(), offeringId: one._id, studentId: student._id, status: 'present' });
const change = (doc: Doc, fields: Record<string, string>) =>
  changeMemberDetails(form({ memberId: id(doc), ...fields }));
const seatNow = (...people: Doc[]) =>
  withWorkspace(TEST_WORKSPACE_ID, () => seatStudents({ studentIds: people.map(id), actorId: id(registrar) }, NOW));

const headOf = async (u: University) => {
  const head = await makeUser({ presets: ['hod'], departmentId: u.department._id });
  await signInAs(head);
  return head;
};

describe('a term’s classes', () => {
  it('are shown before any is made: each batch’s semester, its courses, its classes and its students', async () => {
    clock(NOW);
    const u = await university();
    await Promise.all([u.teaches(1), u.teaches(1), u.teaches(1, 'Electives'), u.teaches(3), u.teaches(null)]);
    await u.teaches(1, null, { status: 'archived' });
    await Promise.all([u.student('A'), u.student('A'), u.student('B'), u.student()]);
    await Membership.updateOne({ userId: (await u.student('B'))._id }, { status: 'suspended' });
    // A programme without a department has nowhere to put a class.
    const homeless = await makeProgram({ departmentId: null });
    await Intake.create({ programId: homeless._id, name: 'Homeless', startYear: 2026 });

    expect(await planOf(u)).toEqual({
      id: id(u.intake),
      name: u.intake.name,
      startYear: 2026,
      semester: 1,
      courses: [3, 0, 1, 0, 0, 0, 0, 0],
      classes: [5, 0, 2, 0, 0, 0, 0, 0],
      chosen: [1, 0, 0, 0, 0, 0, 0, 0],
      noPolicy: Array(8).fill(false),
      students: 4,
      unplaced: 1,
    });
    expect((await getTermPlan(id(u.term)))?.batches.map((batch) => batch.name)).not.toContain('Homeless');
    // A head of department sees their own.
    await headOf(u);
    expect(await getTermPlan(id(u.term))).toMatchObject({ batches: [{ id: id(u.intake) }], noSemester: 1 });
    await expect(getTermPlan(String(newId()))).rejects.toThrow(NOT_FOUND);
  });

  it('are planned to the end of the term’s last day', async () => {
    const u = await university();
    await u.teaches(1);
    clock(new Date('2026-12-20T23:59:59+05:30'));
    expect(await planOf(u)).toMatchObject({ semester: 1, classes: [2, 0, 0, 0, 0, 0, 0, 0] });
    clock(new Date('2026-12-21T00:00:00+05:30'));
    expect(await getTermPlan(id(u.term))).toBeNull();
  });

  it('are planned by the year each batch began; what is made in one term does not count in the next', async () => {
    clock(NOW);
    const u = await university();
    await u.teaches(1);
    const began = (startYear: number, over = {}) =>
      Intake.create({ programId: u.program._id, name: `UG${n} ${startYear}`, startYear, ...over });
    // Its programme has eight semesters: the batch of 2022 is through them, that of 2025 has left, that of 2027 has not
    // begun.
    await Promise.all([began(2024), began(2022), began(2027), began(2025, { status: 'graduated' })]);
    const next = await Term.create({
      code: `2027-EVEN-${n}`,
      name: 'Even 2027',
      academicYear: '2026-27',
      startsOn: at('2027-01-05'),
      endsOn: at('2027-06-10'),
    });
    await made(u);
    await headOf(u);
    // The year, the semester it is in, and the classes of the first semester it has yet to get.
    const plan = async (term: Doc) =>
      (await getTermPlan(id(term)))?.batches.map((one) => [one.startYear, one.semester, one.classes[0]]);
    expect(await plan(u.term)).toEqual([
      [2027, null, 1],
      [2026, 1, 0],
      [2024, 5, 1],
      [2022, null, 1],
    ]);
    expect(await plan(next)).toEqual([
      [2027, null, 1],
      [2026, 2, 2],
      [2024, 6, 1],
      [2022, null, 1],
    ]);
  });

  it('are not made again where the batch has them in a term that runs beside it', async () => {
    clock(NOW);
    const u = await university();
    await u.teaches(1);
    await made(u);
    // As where first-years begin later. The term they are in ends on 20 December.
    const beside = async (startsOn: string): Promise<University> => {
      const days = { startsOn: at(startsOn), endsOn: at('2027-06-10') };
      const term = await Term.create({ code: `${startsOn}-${n}`, name: 'Beside', academicYear: '2026-27', ...days });
      return { ...u, term };
    };
    const [within, onItsLastDay] = [await beside('2026-09-01'), await beside('2026-12-20')];
    const after = await beside('2026-12-21');
    for (const term of [within, onItsLastDay]) {
      expect(await planOf(term)).toMatchObject({ courses: [1, 0, 0, 0, 0, 0, 0, 0], classes: Array(8).fill(0) });
      expect(await make(term)).toMatchObject({
        ok: false,
        code: 'CONFLICT',
        message: 'Nothing to make: these semesters have their classes already, or no courses yet.',
      });
    }
    expect((await planOf(after))?.classes[0]).toBe(2);
    // What it has in neither of them is made in one, and is then there for the other.
    const added = await u.teaches(1);
    expect(await make(onItsLastDay)).toEqual(said('Making 2 classes. You can leave this page: it goes on by itself.'));
    await work(onItsLastDay);
    expect((await classesOf(onItsLastDay)).map((one) => one.courseId)).toEqual([added._id, added._id]);
    expect((await planOf(u))?.classes[0]).toBe(0);
  });

  it('are planned with each batch’s students, but once they are all made nobody is counted', async () => {
    clock(NOW);
    const u = await university();
    await Promise.all([u.student('A'), u.student()]);
    await headOf(u);
    const none = Array(8).fill(0);
    expect(await planOf(u)).toMatchObject({ classes: none, students: 2, unplaced: 1 });
    await u.teaches(1);
    await made(u);
    expect(await planOf(u)).toMatchObject({ classes: none, students: 0, unplaced: 0 });
    // Another course of its semester, and there is something to make again.
    await u.teaches(1);
    expect(await planOf(u)).toMatchObject({ classes: [2, ...none.slice(1)], students: 2, unplaced: 1 });
  });

  it('are made with the students of each section; a course they choose gets one class and nobody in it', async () => {
    const u = await university();
    const [maths, choice] = [await u.teaches(1), await u.teaches(1, 'Electives')];
    const [a1, a2, b, suspended] = await Promise.all(['A', 'A', 'B', 'A'].map((section) => u.student(section)));
    await Membership.updateOne({ userId: suspended._id }, { status: 'suspended' });
    await u.student();
    expect(await make(u)).toEqual(said('Making 3 classes. You can leave this page: it goes on by itself.'));
    expect(await getClassRun(id(u.term))).toMatchObject({ status: 'running', rows: null, applied: 0 });
    await work(u);

    const title = (course: typeof maths, section = '') =>
      `${course.code} · ${course.title} · ${u.term.code} · ${u.intake.name}${section}`;
    const classes = await classesOf(u);
    expect(classes.map((one) => [one.title, one.section, one.elective]).sort()).toEqual(
      [
        [title(maths, ' A'), 'A', false],
        [title(maths, ' B'), 'B', false],
        [title(choice), null, true],
      ].sort(),
    );
    for (const one of classes) {
      expect(one).toMatchObject({
        status: 'draft',
        category: 'ugc',
        credits: THEORY,
        facultyIds: [],
        projectMode: null,
        programId: u.program._id,
        departmentId: u.department._id,
        intakeId: u.intake._id,
        policy: { name: 'Rules for all', version: 1, rules: FIRST_RULES },
        modules: [{ title: 'Introduction', order: 0 }],
      });
    }
    expect(await inside(await classOf(u, maths))).toEqual(sorted([a1, a2]));
    expect(await inside(await classOf(u, maths, 'B'))).toEqual(sorted([b]));
    expect(await inside(await classOf(u, choice, null))).toEqual([]);
    expect(await Enrollment.countDocuments({ studentId: a1._id, source: 'section' })).toBe(1);

    clock(new Date(Number((await latest(u)).finishedAt) + 60_000));
    expect(await getClassRun(id(u.term))).toEqual({
      kind: 'classes_make',
      status: 'succeeded',
      age: 60_000,
      rows: 3,
      applied: 3,
      failed: 0,
      failures: [],
    });
    expect(await told(registrar)).toMatchObject({
      title: `3 classes of ${u.term.name} are made. Now choose who teaches them.`,
      href: `/classes?term=${id(u.term)}`,
    });
    const entries = await AuditLog.find({ entityId: { $in: classes.map((one) => one._id) } }).lean();
    expect(entries.map((entry) => entry.action)).toEqual(Array(3).fill('offering.created'));
    expect(entries.find((entry) => String(entry.entityId) === id(classes[0]))).toMatchObject({
      actorId: registrar._id,
      after: { title: classes[0].title },
    });
  });

  it('are made for the semester each batch is said to be in, and for none that sits the term out', async () => {
    const u = await university();
    const [third] = [await u.teaches(3), await u.teaches(1)];
    const older = await Intake.create({ programId: u.program._id, name: `UG${n} 2025–29`, startYear: 2025 });
    const pick = (...batches: string[]) => makeTermClasses(form({ termId: id(u.term), 'batches[]': batches }));
    const refused = (message: string) => ({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { 'batches[]': [message] },
    });
    expect(await pick()).toMatchObject(refused('Choose the semester of at least one batch.'));
    expect(await pick('', `${id(older)}:3`)).toMatchObject(refused('Choose the semester again.'));
    expect(await pick(`${id(older)}:3`, `${id(older)}:1`)).toMatchObject(refused('Each batch can appear once.'));
    const changed = {
      ok: false,
      code: 'CONFLICT',
      message: 'The batches changed meanwhile. Reload the page and try again.',
    };
    // Its programme has eight: nothing is made for the other batch either.
    expect(await pick(`${id(u.intake)}:1`, `${id(older)}:9`)).toMatchObject(changed);
    const strangers = Array.from({ length: MAX_TERM_BATCHES + 1 }, () => `${String(newId())}:1`);
    expect(await pick(...strangers)).toMatchObject(refused('Make the classes of up to 1000 batches at a time.'));
    expect(await pick(...strangers.slice(1))).toMatchObject(changed);
    expect(await pick(`${id(older)}:3`)).toEqual(
      said('Making 1 class. You can leave this page: it goes on by itself.'),
    );
    await work(u);
    expect(await classesOf(u)).toMatchObject([{ courseId: third._id, intakeId: older._id, section: null }]);
  });

  it('are one for a batch without sections, tracked by us where the course has a project', async () => {
    const u = await university([]);
    const course = await u.teaches(1, null, { credits: { theory: 2, practice: 0, project: 1 } });
    const student = await u.student();
    await made(u);
    const one = await classOf(u, course, null);
    expect(one).toMatchObject({ projectMode: 'tracker', elective: false });
    expect(await inside(one)).toEqual(sorted([student]));
    expect(await told(registrar)).toMatchObject({
      title: `1 class of ${u.term.name} is made. Now choose who teaches it.`,
    });
  });

  it('are made once: asked again, given a new course, made by hand meanwhile, worked twice at the same time', async () => {
    const u = await university();
    const [first, student, teacher] = [await u.teaches(1), await u.student('A'), await u.teacher()];
    await made(u);
    expect(await make(u)).toMatchObject({ ok: false, code: 'CONFLICT', message: expect.stringMatching(/^Nothing to/) });

    const [second] = [await u.teaches(1), await u.teaches(1)];
    expect(await make(u)).toEqual(said('Making 4 classes. You can leave this page: it goes on by itself.'));
    const byHand = { termId: id(u.term), intakeId: id(u.intake), courseId: id(second), 'faculty[]': id(teacher) };
    expect(await createOfferings(form({ ...byHand, 'sections[]': 'A' }))).toEqual({
      ok: true,
      data: { created: 1, message: '1 class made.' },
    });
    await Promise.all([work(u), work(u)]);
    expect(await Offering.countDocuments({ termId: u.term._id })).toBe(6);
    expect((await classOf(u, second)).facultyIds).toEqual([teacher._id]);
    expect(await inside(await classOf(u, first))).toEqual(sorted([student]));
    expect(await Enrollment.countDocuments({ studentId: student._id })).toBe(3);
  });

  it('go on where the worker stopped, with nobody seated twice', async () => {
    const u = await university();
    await Promise.all([u.teaches(1), u.teaches(1), u.student('A'), u.student('B')]);
    await make(u);
    const write = AuditLog.insertMany.bind(AuditLog);
    let calls = 0;
    vi.spyOn(AuditLog, 'insertMany').mockImplementation((...args) => {
      calls += 1;
      return calls === 3 ? Promise.reject(new Error('the database went away')) : write(...args);
    });
    await expect(work(u)).rejects.toThrow('the database went away');
    // The third left nothing behind.
    const here = { termId: u.term._id };
    const seats = async () =>
      Enrollment.countDocuments({ offeringId: { $in: (await classesOf(u)).map((one) => one._id) } });
    expect([await Offering.countDocuments(here), await seats()]).toEqual([2, 2]);
    expect(await latest(u)).toMatchObject({ status: 'running', stats: { rows: 4, applied: 2, failed: 0 } });
    await work(u);
    expect([await Offering.countDocuments(here), await seats()]).toEqual([4, 4]);
    expect(await latest(u)).toMatchObject({ status: 'succeeded', stats: { rows: 4, applied: 4, skipped: 0 } });
  });

  it('end up with whoever was given the section while they were being made', async () => {
    const u = await university(['A']);
    await Promise.all([u.teaches(1), u.teaches(1)]);
    await make(u);
    const write = AuditLog.insertMany.bind(AuditLog);
    // The first class has its students by now.
    vi.spyOn(AuditLog, 'insertMany').mockImplementationOnce(async (...args) => {
      await u.student('A');
      return write(...args);
    });
    await work(u);
    const counts = async () => Promise.all((await classesOf(u)).map(async (one) => (await inside(one)).length));
    expect((await counts()).sort()).toEqual([0, 1]);
    await seat();
    expect(await counts()).toEqual([1, 1]);
  });

  it('are called what their batch is called, were it renamed while they are being made', async () => {
    const u = await university();
    await Promise.all([u.teaches(1), u.teaches(1)]);
    await make(u);
    const code = `RE${n}`;
    const fields = { id: id(u.program), code, name: 'Renamed', departmentId: id(u.department), status: 'active' };
    const write = AuditLog.insertMany.bind(AuditLog);
    let renamed: ReturnType<typeof saveProgram> | undefined;
    // The first class is written and nobody else can see it yet.
    vi.spyOn(AuditLog, 'insertMany').mockImplementationOnce(async (...args) => {
      renamed = saveProgram(form({ ...fields, durationSemesters: '6' }));
      await new Promise((done) => setTimeout(done, 100));
      return write(...args);
    });
    await work(u);
    expect(await renamed).toMatchObject({ ok: true });
    const batches = (await classesOf(u)).map((one) => one.title.split(' · ').at(-1)).sort();
    expect(batches).toEqual(['A', 'A', 'B', 'B'].map((section) => `${code} 2026–29 ${section}`));
  });

  it('say so when the worker gives up, and can be started again', async () => {
    const u = await university();
    await Promise.all([u.teaches(1), u.student('A')]);
    await make(u);
    vi.spyOn(AuditLog, 'insertMany').mockRejectedValueOnce(new Error('the database went away'));
    await expect(work(u, true)).rejects.toThrow('the database went away');
    expect(await getClassRun(id(u.term))).toMatchObject({
      status: 'failed',
      applied: 0,
      failures: [{ what: null, why: 'Something went wrong here. Start it again: what is done already stays.' }],
    });
    expect(await told(registrar)).toMatchObject({
      title: `The classes of ${u.term.name} stopped halfway. Start again: what is done already stays.`,
    });
    await made(u);
    expect(await Offering.countDocuments({ termId: u.term._id })).toBe(2);
  });

  it('name one that cannot be made, and make the others', async () => {
    const u = await university();
    const [course] = [await u.teaches(1), await u.student('B')];
    await Membership.insertMany(
      Array.from({ length: MAX_ENROLLMENTS + 1 }, (_, i) => ({
        userId: newId(),
        name: `Student ${i}`,
        addedBy: registrar._id,
        ...u.place,
        section: 'A',
      })),
    );
    await made(u);
    expect(await getClassRun(id(u.term))).toMatchObject({
      status: 'partial',
      rows: 2,
      applied: 1,
      failed: 1,
      failures: [
        {
          what: `${course.code} · ${course.title} · ${u.term.code} · ${u.intake.name} A`,
          why: 'A class holds at most 1,000 students, dropped ones included.',
        },
      ],
    });
    expect(await told(registrar)).toMatchObject({
      title: `1 class of ${u.term.name} is made. 1 was not made: open to see why.`,
    });
    expect((await classesOf(u)).map((one) => one.section)).toEqual(['B']);
  });

  it('are made or taken away one run at a time, and a run that never began keeps nobody waiting', async () => {
    const u = await university();
    await u.teaches(1);
    vi.spyOn(computeQueue(), 'add').mockRejectedValueOnce(new Error('the queue is away'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await make(u)).toMatchObject({ ok: false, code: 'INTERNAL' });
    expect(await SyncRun.countDocuments({ termId: u.term._id })).toBe(0);

    await make(u);
    await work(u);
    await u.teaches(1);
    expect(await make(u)).toMatchObject({ ok: true });
    const busy = { ok: false, code: 'CONFLICT', message: expect.stringContaining('right now') };
    expect(await make(u)).toMatchObject(busy);
    expect(await removeTermClasses(form({ termId: id(u.term) }))).toMatchObject(busy);
    // One that stopped long ago is over.
    const old = new Date(Date.now() - STALE_RUN_MS - 1_000);
    await SyncRun.updateOne({ _id: (await latest(u))._id }, { $set: { updatedAt: old } }, { timestamps: false });
    expect(await getClassRun(id(u.term))).toMatchObject({ status: 'stopped' });
    expect(await make(u)).toMatchObject({ ok: true });
  });

  it('are those of their own department for its head; a dean looks at their school’s and changes none', async () => {
    const [u, other] = [await university(), await university()];
    await Promise.all([u.teaches(1), other.teaches(1)]);
    await made(other);
    await headOf(u);
    expect(await make(u, other)).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: expect.stringMatching(/^The batches changed/),
    });
    await made(u);
    expect((await classesOf(u)).map((one) => one.departmentId)).toEqual([u.department._id, u.department._id]);
    expect(await getClassRun(id(other.term))).toBeNull();
    const [mine, theirs] = [id(u.term), id(other.term)];
    expect(await listOfferings(mine, 1, {})).toMatchObject({ total: 2 });
    expect(await listOfferings(theirs, 1, {})).toEqual({ rows: [], total: 0 });

    await signInAs(await makeUser({ presets: ['dean'], schoolId: other.school._id }));
    const batch = other.intake.name;
    expect(await listOfferings(theirs, 1, {})).toMatchObject({ total: 2, rows: [{ batch }, { batch }] });
    expect(await getTermStanding(theirs)).toMatchObject({ classes: 2, drafts: 2 });
    expect(await getTermStanding(mine)).toMatchObject({ classes: 0 });
    const [one] = await classesOf(other);
    const changes = [
      await make(other),
      await removeTermClasses(form({ termId: theirs })),
      await setTermStatus(form({ termId: theirs, status: 'active' })),
      await setTeachers(form({ termId: theirs, [`teacher_${id(one)}`]: id(registrar) })),
    ];
    for (const change of changes) expect(change).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    for (const read of [getTermPlan, getTeacherGrid]) {
      await expect(read(theirs)).rejects.toMatchObject({ digest: expect.stringMatching(/;\/home;/) });
    }
  });

  it('come from the worker itself', async () => {
    const u = await university();
    await Promise.all([u.teaches(1), u.student('A')]);
    // It goes by today's date.
    await Term.updateOne({ _id: u.term._id }, { $set: { endsOn: new Date(Date.now() + 86_400_000) } });
    await make(u);
    const worker = startComputeWorker(env().REDIS_URL);
    await vi.waitFor(async () => expect((await latest(u)).status).toBe('succeeded'), { timeout: 10_000 });
    const late = await u.student();
    expect(await change(late, { intakeId: id(u.intake), section: 'B' })).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect(await Enrollment.countDocuments({ studentId: late._id })).toBe(1));
    await worker.close();
  });
});

describe('who comes later', () => {
  // A teacher takes someone off the list of a class.
  const drop = async (one: Doc, student: Doc) => {
    const row = await Enrollment.findOne({ offeringId: one._id, studentId: student._id }).lean();
    const off = { offeringId: id(one), enrollmentId: String(row?._id), status: 'dropped' };
    expect(await setEnrollmentStatus(form(off))).toMatchObject({ ok: true });
  };
  const add = async (one: Doc, email: string) =>
    expect(await addStudents(form({ offeringId: id(one), people: email }))).toMatchObject({ ok: true });

  it('joins the classes of their section, not those they choose, from the people file or one by one', async () => {
    const u = await university();
    const [maths, choice] = [await u.teaches(1), await u.teaches(1, 'Electives')];
    await made(u);
    const rows = [
      'roll number,name,programme,batch,section',
      `${u.program.code}-1,Asha Rao,${u.program.code},2026,A`,
      `${u.program.code}-2,Ravi Das,${u.program.code},2026,`,
    ];
    const file = new File([rows.join('\n')], 'people.csv', { type: 'text/csv' });
    expect(await importMembers(form({ file }))).toMatchObject({ ok: true });
    expect(await seat()).toBe(1);
    const [asha, ravi] = await Membership.find({ intakeId: u.intake._id }).sort({ rollNo: 1 }).lean();
    const [a, b] = [await classOf(u, maths), await classOf(u, maths, 'B')];
    expect(await inside(a)).toEqual([String(asha.userId)]);
    expect(await inside(await classOf(u, choice, null))).toEqual([]);
    expect(await AuditLog.findOne({ offeringId: a._id, action: 'enrollment.changed' }).lean()).toMatchObject({
      actorId: registrar._id,
      after: { added: 1, dropped: 0, source: 'section' },
    });

    // Without a section they are in no class of one, until someone says which.
    expect(await inside(b)).toEqual([]);
    const place = { rollNo: ravi.rollNo ?? '', programId: id(u.program), intakeId: id(u.intake) };
    expect(await change({ _id: ravi.userId }, { ...place, section: 'B' })).toMatchObject({ ok: true });
    expect(await seat()).toBe(1);
    expect(await inside(b)).toEqual([String(ravi.userId)]);
    // A change of something else asks for nothing.
    expect(await change({ _id: ravi.userId }, { ...place, section: 'B', employeeId: `NEW${n}` })).toMatchObject({
      ok: true,
    });
    expect(await seat()).toBe(0);
  });

  it('moves with their section, but out of no class that has something of theirs, and that is named', async () => {
    const u = await university();
    const courses = [await u.teaches(1), await u.teaches(1), await u.teaches(1)];
    const [asha, ravi] = [await u.student('A'), await u.student('A')];
    await made(u);
    const [plain, attended, marked] = courses;
    await present(await classOf(u, attended), asha);
    const criteria = { practiceConcept: 4 };
    await RubricMark.create({
      offeringId: (await classOf(u, marked))._id,
      studentId: asha._id,
      component: 'practice',
      criteria,
      updatedBy: newId(),
    });
    expect(await change(asha, { intakeId: id(u.intake), section: 'B' })).toMatchObject({ ok: true });
    await seat();

    expect(await inside(await classOf(u, plain))).toEqual(sorted([ravi]));
    expect(await inside(await classOf(u, plain, 'B'))).toEqual(sorted([asha]));
    for (const kept of [attended, marked]) {
      expect(await inside(await classOf(u, kept))).toEqual(sorted([asha, ravi]));
      expect(await inside(await classOf(u, kept, 'B'))).toEqual([]);
    }
    const run = await SyncRun.findOne({ kind: 'classes_seat' }).sort({ _id: -1 }).lean();
    const seen = await getSeatRun(String(run?._id));
    expect(seen).toMatchObject({ kind: 'classes_seat', status: 'partial', applied: 2, failed: 2 });
    expect(seen?.failures.map(({ what, why }) => [what, why]).sort()).toEqual(
      [attended, marked]
        .map((course) => [
          asha.name,
          `Still in ${course.code} · ${course.title} · ${u.term.code} · ${u.intake.name} A: they have marks, attendance or work there.`,
        ])
        .sort(),
    );
    expect(await told(registrar)).toMatchObject({
      title: `2 classes of ${asha.name} did not change with the section. Open to see why.`,
      href: `/people?seats=${String(run?._id)}`,
    });
    // The same again changes nothing.
    const before = await Enrollment.countDocuments({ studentId: asha._id });
    await seatNow(asha);
    expect(await Enrollment.countDocuments({ studentId: asha._id })).toBe(before);
    // The run names students: only whoever changed the section sees it.
    await signInAs(await makeUser({ presets: ['admin'] }));
    expect(await getSeatRun(String(run?._id))).toBeNull();
  });

  it('are told of by class and by person, once each, and to whoever can open the list', async () => {
    const u = await university();
    const course = await u.teaches(1);
    const twins = [await u.student('A'), await u.student('A')];
    await Membership.updateMany({ userId: { $in: twins.map((one) => one._id) } }, { $set: { name: 'Priya Sen' } });
    await made(u);
    for (const one of twins) await present(await classOf(u, course), one);
    await Membership.updateMany({ intakeId: u.intake._id }, { $set: { section: 'B' } });
    // A head of department, whose making of classes seats whoever changed meanwhile, has no People page.
    const head = await headOf(u);
    const studentIds = twins.map(id);
    const by = (person: Doc) =>
      withWorkspace(TEST_WORKSPACE_ID, () => seatStudents({ studentIds, actorId: id(person) }, NOW));
    await by(head);
    expect(await told(head)).toBeNull();
    expect(await SyncRun.exists({ actorId: head._id, kind: 'classes_seat' })).toBeNull();
    await by(registrar);
    expect(await told(registrar)).toMatchObject({
      title: '1 class of 2 students did not change with the section. Open to see why.',
    });
  });

  it('stays out where a teacher dropped them, and in where someone added them', async () => {
    const u = await university();
    const [maths, physics] = [await u.teaches(1), await u.teaches(1)];
    const [asha, guest] = [await u.student('A'), await makeUser()];
    await made(u);
    const dropped = await classOf(u, maths, 'A');
    await drop(dropped, asha);
    // The guest is added by hand to a class of section B, then given section A.
    const added = await classOf(u, physics, 'B');
    await add(added, guest.email);
    await change(guest, { intakeId: id(u.intake), section: 'A' });
    await seat();
    expect(await inside(added)).toEqual(sorted([guest]));
    expect(await inside(await classOf(u, physics))).toEqual(sorted([asha]));
    expect(await inside(dropped)).toEqual(sorted([guest]));
    // Away and back: still not where they were dropped.
    await change(asha, { intakeId: id(u.intake), section: 'B' });
    await seat();
    await change(asha, { intakeId: id(u.intake), section: 'A' });
    await seat();
    expect(await inside(dropped)).toEqual(sorted([guest]));
    expect(await inside(await classOf(u, physics))).toEqual(sorted([asha]));
  });

  it('finds the classes made while they were suspended, once restored', async () => {
    const u = await university();
    const [maths, asha] = [await u.teaches(1), await u.student('A')];
    const status = (to: string) => setMemberStatus(form({ memberId: id(asha), status: to }));
    expect(await status('suspended')).toMatchObject({ ok: true });
    await made(u);
    await seat();
    expect(await inside(await classOf(u, maths))).toEqual([]);
    expect(await status('active')).toMatchObject({ ok: true });
    await seat();
    expect(await inside(await classOf(u, maths))).toEqual(sorted([asha]));
  });

  it('joins again where their section put them, once removed from the university and added again', async () => {
    const u = await university();
    const [maths, physics, third] = [await u.teaches(1), await u.teaches(1), await u.teaches(1)];
    const asha = await u.student('A');
    await made(u);
    const [own, dropped, byHand] = [await classOf(u, maths), await classOf(u, physics), await classOf(u, third)];
    // A teacher dropped them from one class, and put them back in another.
    await drop(dropped, asha);
    await drop(byHand, asha);
    await add(byHand, asha.email);
    const where = () => Promise.all([own, dropped, byHand].map(inside));
    expect(await where()).toEqual([[id(asha)], [], [id(asha)]]);

    vi.mocked(updateTag).mockClear();
    const marks = () => Promise.all([own, dropped, byHand].map((one) => computeQueue().getJob(`ce-${id(one)}`)));
    for (const job of await marks()) await job?.remove();
    expect(await removeMember(form({ memberId: id(asha) }))).toMatchObject({ ok: true });
    expect(await where()).toEqual([[], [], []]);
    // The marks of each class they were in are worked out again without them.
    expect((await marks()).map(Boolean)).toEqual([true, false, true]);
    // The number of students in each class's header, too.
    const counted = vi.mocked(updateTag).mock.calls.map(([tag]) => tag);
    expect(counted).toEqual(expect.arrayContaining([own, byHand].map((one) => cacheTags.classroom(id(one)))));
    const rows = `name,e-mail,programme,batch,section\n${asha.name},${asha.email},${u.program.code},2026,A`;
    const file = new File([rows], 'people.csv', { type: 'text/csv' });
    expect(await importMembers(form({ file }))).toMatchObject({ ok: true });
    expect(await seat()).toBe(1);
    expect(await where()).toEqual([[id(asha)], [], []]);
    // Their section put them there, so it takes them out of it again.
    await change(asha, { intakeId: id(u.intake), section: 'B' });
    await seat();
    expect(await where()).toEqual([[], [], []]);
    expect(await inside(await classOf(u, maths, 'B'))).toEqual([id(asha)]);
  });

  it('leaves alone what is locked, closed or over', async () => {
    const u = await university();
    const [locked, closed, open] = [await u.teaches(1), await u.teaches(1), await u.teaches(1)];
    const asha = await u.student('A');
    await made(u);
    const lock = { $set: { lockedAt: NOW, lockedBy: registrar._id, status: 'active' } } as const;
    await Offering.updateMany({ termId: u.term._id, courseId: locked._id }, lock);
    await Offering.updateMany({ termId: u.term._id, courseId: closed._id }, { $set: { status: 'completed' } });
    await change(asha, { intakeId: id(u.intake), section: 'B' });
    await seat();
    const where = async (course: Doc) =>
      Promise.all(['A', 'B'].map(async (section) => (await inside(await classOf(u, course, section))).length));
    expect(await Promise.all([locked, closed, open].map(where))).toEqual([
      [1, 0],
      [1, 0],
      [0, 1],
    ]);
    const named = async () => (await SyncRun.findOne({ kind: 'classes_seat' }).sort({ _id: -1 }).lean())?.failures;
    const [a, b] = [await classOf(u, locked), await classOf(u, locked, 'B')];
    expect(await named()).toMatchObject([{ key: asha.name, message: `Still in ${a.title}: its marks are locked.` }]);
    const late = await u.student('B');
    await seatNow(late);
    expect(await Promise.all([locked, closed, open].map(where))).toEqual([
      [1, 0],
      [1, 0],
      [0, 2],
    ]);
    expect(await named()).toMatchObject([
      {
        key: late.name,
        message: `Not in ${b.title} yet. Marks are locked for this course, so nobody can join or leave it.`,
      },
    ]);
    // And after the term's last day, nothing.
    await change(asha, { intakeId: id(u.intake), section: 'A' });
    await seat(at('2027-01-05'));
    expect(await where(open)).toEqual([0, 2]);
  });
});

describe('who teaches them', () => {
  // What the teachers' window posts: a box for each class that gets someone, named after the class.
  const box = (one: Doc) => `teacher_${id(one)}`;
  const give = (u: University, ...given: [one: Doc, to: Doc][]) =>
    setTeachers(form({ termId: id(u.term), ...Object.fromEntries(given.map(([one, to]) => [box(one), id(to)])) }));
  const taught = (...classes: Doc[]) =>
    Promise.all(classes.map(async ({ _id }) => (await Offering.findById(_id).lean())?.facultyIds.map(String)));
  const changes = (...classes: Doc[]) =>
    AuditLog.find({ action: 'offering.faculty_changed', entityId: { $in: classes.map((one) => one._id) } })
      .sort({ _id: 1 })
      .lean();
  // Another university on the platform.
  let elsewhere: string;
  beforeAll(async () => {
    const { _id, name, email } = await makeUser();
    elsewhere = (await createWorkspaceFor({ id: String(_id), name, email }, 'Elsewhere', 'university')).id;
  });

  it('is chosen batch by batch: the one asked for, else the first with a class nobody teaches yet', async () => {
    const u = await university(['B', 'A']);
    // Made, and titled, in another order than their codes.
    const maths = await u.teaches(1, null, { code: `Z${n}`, title: 'Algebra' });
    const physics = await u.teaches(1, null, { code: `A${n}`, title: 'Waves' });
    const [choice, third] = [await u.teaches(1, 'Electives', { code: `M${n}` }), await u.teaches(3)];
    const older = await Intake.create({ programId: u.program._id, name: `UG${n} 2025–29`, startYear: 2025 });
    const batches = [`${id(u.intake)}:1`, `${id(older)}:3`];
    expect(await makeTermClasses(form({ termId: id(u.term), 'batches[]': batches }))).toMatchObject({ ok: true });
    await work(u);
    const [ravi, meera] = [await u.teacher({ name: 'Ravi Das' }), await u.teacher({ name: 'Meera Iyer' })];
    // Not offered: someone suspended, a student of the department, a teacher of another one.
    const suspended = await u.teacher();
    await Membership.updateOne({ userId: suspended._id }, { status: 'suspended' });
    await Promise.all([u.teacher({ presets: ['student'] }), u.teacher({ departmentId: newId() })]);
    const teachers = [
      { id: id(meera), label: 'Meera Iyer' },
      { id: id(ravi), label: 'Ravi Das' },
    ];
    const grid = (batch?: Doc) => getTeacherGrid(id(u.term), batch && id(batch));
    const cell = async (course: Doc, section: string | null, ...names: string[]) => ({
      id: id(await classOf(u, course, section)),
      section,
      elective: course === choice,
      teachers: names,
    });

    expect(await grid()).toEqual({
      batches: [
        { id: id(older), label: older.name, waiting: 1 },
        { id: id(u.intake), label: u.intake.name, waiting: 5 },
      ],
      batchId: id(older),
      sections: [],
      courses: [{ id: id(third), code: third.code, label: third.title, classes: [await cell(third, null)] }],
      teachers,
    });

    await Offering.updateOne({ courseId: third._id }, { $set: { facultyIds: [ravi._id] } });
    await Offering.updateOne({ courseId: maths._id, section: 'A' }, { $set: { facultyIds: [meera._id, ravi._id] } });
    const next = await grid();
    expect(next).toMatchObject({
      batches: [{ waiting: 0 }, { waiting: 4 }],
      batchId: id(u.intake),
      sections: ['A', 'B'],
      teachers,
    });
    // The window finds each class by its section, whatever order they come in.
    const bySection = next?.courses.map(({ classes, ...course }) => ({
      ...course,
      classes: classes.toSorted((x, y) => String(x.section).localeCompare(String(y.section))),
    }));
    expect(bySection).toEqual([
      { id: id(physics), code: `A${n}`, label: 'Waves', classes: [await cell(physics, 'A'), await cell(physics, 'B')] },
      { id: id(choice), code: `M${n}`, label: choice.title, classes: [await cell(choice, null)] },
      {
        id: id(maths),
        code: `Z${n}`,
        label: 'Algebra',
        classes: [await cell(maths, 'A', 'Meera Iyer', 'Ravi Das'), await cell(maths, 'B')],
      },
    ]);
    expect(await grid(older)).toMatchObject({
      batchId: id(older),
      courses: [{ classes: [await cell(third, null, 'Ravi Das')] }],
    });
    // With nobody missing there is nothing to choose, whichever batch is asked for.
    await Offering.updateMany({ termId: u.term._id }, { $set: { facultyIds: [ravi._id] } });
    expect(await grid()).toBeNull();
    expect(await grid(older)).toBeNull();
  });

  it('is chosen by a head of department for their own batches alone, and for no class that is closed', async () => {
    const [u, other] = [await university(), await university()];
    await Promise.all([u.teaches(1), other.teaches(1)]);
    await made(u, other);
    await headOf(u);
    const own = (waiting: number, sections: string[]) => ({
      batches: [{ id: id(u.intake), label: u.intake.name, waiting }],
      batchId: id(u.intake),
      sections,
    });
    expect(await getTeacherGrid(id(u.term))).toMatchObject(own(2, ['A', 'B']));
    expect(await getTeacherGrid(id(u.term), id(other.intake))).toMatchObject(own(2, ['A', 'B']));
    const close = (section: string) =>
      Offering.updateOne({ termId: u.term._id, intakeId: u.intake._id, section }, { $set: { status: 'completed' } });
    await close('A');
    expect(await getTeacherGrid(id(u.term))).toMatchObject(own(1, ['B']));
    await close('B');
    expect(await getTeacherGrid(id(u.term))).toBeNull();
    // Nor is there anything to choose in a term without classes.
    expect(await getTeacherGrid(id(other.term))).toBeNull();
  });

  it('is given to several classes at once, each in the activity log; one that has a teacher keeps them', async () => {
    const u = await university();
    await Promise.all([u.teaches(1), u.teaches(1), u.teaches(1)]);
    await made(u);
    const all = await classesOf(u);
    const [a, b, c, d, e, f] = all;
    const [ravi, meera, asha] = [await u.teacher(), await u.teacher(), await u.teacher()];
    // One is open to its students without a teacher; two got theirs from someone else while the window was open.
    await Offering.updateOne({ _id: b._id }, { $set: { status: 'active' } });
    await Offering.updateMany({ _id: { $in: [c._id, d._id] } }, { $set: { facultyIds: [asha._id] } });
    expect(await give(u, [a, ravi], [b, meera], [c, ravi], [d, meera])).toEqual(
      said('2 classes have their teacher. 2 classes had one already. 2 classes of Odd 2026 still have none.'),
    );
    expect(await taught(...all)).toEqual([[id(ravi)], [id(meera)], [id(asha)], [id(asha)], [], []]);
    const entry = (one: Doc, to: Doc) => ({
      actorId: registrar._id,
      entity: 'offering',
      entityId: one._id,
      offeringId: one._id,
      before: { facultyIds: [] },
      after: { facultyIds: [id(to)] },
    });
    expect(await changes(...all)).toMatchObject([entry(a, ravi), entry(b, meera)]);

    expect(await give(u, [a, meera], [e, meera])).toEqual(
      said('1 class has its teacher. 1 class had one already. 1 class of Odd 2026 still has none.'),
    );
    expect(await give(u, [f, ravi])).toEqual(said('1 class has its teacher.'));
    expect(await taught(...all)).toEqual([ravi, meera, asha, asha, meera, ravi].map((person) => [id(person)]));
    expect(await changes(...all)).toHaveLength(4);
    expect(await give(u)).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      message: 'Choose a teacher for at least one class.',
    });
  });

  it('is at most five people on one class', async () => {
    const u = await university([]);
    await u.teaches(1);
    await made(u);
    const [one] = await classesOf(u);
    const six = await Promise.all(Array.from({ length: 6 }, () => u.teacher()));
    const choose = (people: Doc[], otherFaculty = '') =>
      updateOfferingFaculty(form({ offeringId: id(one), 'faculty[]': people.map(id), otherFaculty }));
    const tooMany = (message: string) => ({ ok: false, code: 'VALIDATION', fieldErrors: { 'faculty[]': [message] } });
    expect(await choose(six)).toMatchObject(tooMany('Choose at most 5 teachers.'));
    expect(await choose(six.slice(1), six[0].email)).toMatchObject(tooMany('Choose 1 to 5 teachers.'));
    expect(await taught(one)).toEqual([[]]);
    expect(await choose(six.slice(1))).toEqual({ ok: true });
    expect((await taught(one))[0]?.sort()).toEqual(sorted(six.slice(1)));
  });

  it('is refused at their box when they do not teach here now, and nothing is saved', async () => {
    const u = await university();
    await Promise.all([u.teaches(1), u.teaches(1), u.teaches(1)]);
    await made(u);
    const all = await classesOf(u);
    const [a, b, c, d, e] = all;
    const [ravi, suspended, gone] = [await u.teacher(), await u.teacher(), await u.teacher()];
    await Membership.updateOne({ userId: suspended._id }, { status: 'suspended' });
    await Membership.updateOne({ userId: gone._id }, { endsAt: new Date(Date.now() - 1_000) });
    const student = await u.student('A');
    const stranger = await withWorkspace(elsewhere, () => makeUser({ presets: ['teacher'] }));
    expect(await give(u, [a, ravi], [b, suspended], [c, gone], [d, student], [e, stranger])).toEqual({
      ok: false,
      code: 'VALIDATION',
      message: `Nothing is saved yet. ${suspended.name} no longer teaches here. Choose someone else for ${u.intake.name}.`,
      fieldErrors: Object.fromEntries([b, c, d, e].map((one) => [box(one), ['Choose someone else.']])),
    });
    const noId = form({ termId: id(u.term), [box(a)]: id(ravi), [box(b)]: 'nobody' });
    expect(await setTeachers(noId)).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { [box(b)]: ['Choose the teacher again.'] },
    });
    expect((await classesOf(u)).flatMap((one) => one.facultyIds)).toEqual([]);
    expect(await changes(...all)).toEqual([]);
  });

  it('is said by name when they no longer teach here, with the batches they were chosen for', async () => {
    const u = await university([]);
    const programId = u.program._id;
    const batches = await Intake.create(
      ['E', 'C', 'A', 'D', 'B'].map((letter, i) => ({ programId, name: `Batch ${letter}`, startYear: 2020 + i })),
    );
    const own = { termId: u.term._id, departmentId: u.department._id, facultyIds: [] };
    const all = await Promise.all(batches.map(({ _id }) => makeOffering({ ...own, intakeId: _id })));
    const [e, c, a, d, b] = all;
    const [ravi, gone, also] = [await u.teacher(), await u.teacher(), await u.teacher()];
    await Membership.updateMany({ userId: { $in: [gone._id, also._id] } }, { status: 'suspended' });
    const refused = (message: string, ...boxes: Doc[]) => ({
      ok: false,
      code: 'VALIDATION',
      message: `Nothing is saved yet. ${message}`,
      fieldErrors: Object.fromEntries(boxes.map((one) => [box(one), ['Choose someone else.']])),
    });
    expect(await give(u, [a, ravi], [d, gone], [b, gone])).toEqual(
      refused(`${gone.name} no longer teaches here. Choose someone else for Batch B and Batch D.`, d, b),
    );
    expect(await give(u, ...all.map((one): [Doc, Doc] => [one, gone]))).toEqual(
      refused(
        `${gone.name} no longer teaches here. Choose someone else for Batch A, Batch B, Batch C and 2 more.`,
        ...all,
      ),
    );
    // Of two, the first is named, and the boxes of both are marked.
    expect(await give(u, [e, also], [c, gone])).toEqual(
      refused(`${also.name} no longer teaches here. Choose someone else for Batch E.`, e, c),
    );
    // Nobody of this university has no name to say.
    expect(await give(u, [c, { _id: newId() }])).toEqual(
      refused('Someone you chose no longer teaches here. Choose someone else for Batch C.', c),
    );
    expect(await taught(...all)).toEqual(all.map(() => []));
  });

  it('says apart which classes had one already and which were closed or taken away meanwhile', async () => {
    const u = await university(['A', 'B', 'C', 'D', 'E']);
    await u.teaches(1);
    await made(u);
    const all = await classesOf(u);
    const [had, closed, gone, free, last] = all;
    const [ravi, meera] = [await u.teacher(), await u.teacher()];
    await Offering.updateOne({ _id: had._id }, { $set: { facultyIds: [meera._id] } });
    await Offering.updateOne({ _id: closed._id }, { $set: { status: 'completed' } });
    await Offering.deleteOne({ _id: gone._id });
    expect(await give(u, [had, ravi], [closed, ravi], [gone, ravi])).toEqual(
      said(
        '1 class had one already. 2 classes were closed or taken away meanwhile. 2 classes of Odd 2026 still have none.',
      ),
    );
    expect(await changes(...all)).toEqual([]);
    expect(await give(u, [closed, ravi], [free, ravi], [last, ravi])).toEqual(
      said('2 classes have their teacher. 1 class was closed or taken away meanwhile.'),
    );
    expect(await taught(had, closed, free, last)).toEqual([[id(meera)], [], [id(ravi)], [id(ravi)]]);
  });

  it('is found by how their name begins, in any department, while they teach here', async () => {
    const u = await university();
    const named = (name: string, over = {}) => u.teacher({ name, ...over });
    const [vasant, vasundhara] = [
      await named('Vasant Rao'),
      await named('Vasundhara D.Rao', { departmentId: newId() }),
    ];
    await Membership.updateOne({ userId: (await named('Vasudha Rao'))._id }, { status: 'suspended' });
    await named('Vasanti Rao', { presets: ['student'] });
    await headOf(u);
    const found = async (q: string) => {
      const answer = await findPeople({ q, scope: 'faculty' });
      return answer.ok ? answer.data.map((person) => person.id) : answer;
    };
    expect(await found('vas')).toEqual([id(vasant), id(vasundhara)]);
    expect(await found('RA vasu')).toEqual([id(vasundhara)]);
    // Not by what is within it, and what is typed is no pattern.
    expect(await found('asant')).toEqual([]);
    expect(await found('vas.')).toEqual([]);
  });

  it('is given to no class that is closed, or of another term, department or university', async () => {
    const [u, other] = [await university(), await university()];
    const [maths, physics] = [await u.teaches(1), await other.teaches(1)];
    await made(u, other);
    const [free, closed, theirs] = [await classOf(u, maths), await classOf(u, maths, 'B'), await classOf(u, physics)];
    await Offering.updateOne({ _id: closed._id }, { $set: { status: 'completed' } });
    const own = { departmentId: u.department._id, intakeId: u.intake._id, facultyIds: [], status: 'draft' as const };
    const later = await makeOffering({ ...own, termId: other.term._id });
    const foreign = await withWorkspace(elsewhere, () => makeOffering({ ...own, termId: u.term._id }));
    // Another department's teacher may be given one of theirs.
    const [head, guest] = [await headOf(u), await other.teacher()];
    const all = [free, closed, theirs, later, foreign];
    expect(await give(u, ...all.map((one): [Doc, Doc] => [one, guest]))).toEqual(
      said('1 class has its teacher. 4 classes were closed or taken away meanwhile.'),
    );
    expect(await taught(free, closed, theirs, later)).toEqual([[id(guest)], [], [], []]);
    expect(await withWorkspace(elsewhere, () => taught(foreign))).toEqual([[]]);
    expect(await changes(...all)).toMatchObject([{ actorId: head._id, entityId: free._id }]);
  });

  it('is whoever was saved first, when two people save at the same moment', async () => {
    const u = await university();
    await Promise.all([u.teaches(1), u.teaches(1)]);
    await made(u);
    const [one, both, two] = await classesOf(u);
    const [ravi, meera] = [await u.teacher(), await u.teacher()];
    // Each has read the classes before either of them writes.
    const begin = mongoose.connection.transaction.bind(mongoose.connection);
    const ready = Promise.withResolvers<void>();
    let saving = 0;
    vi.spyOn(mongoose.connection, 'transaction').mockImplementation(async (...args) => {
      saving += 1;
      if (saving === 2) ready.resolve();
      await ready.promise;
      return begin(...args);
    });
    const saves = [() => give(u, [one, ravi], [both, ravi]), () => give(u, [both, meera], [two, meera])];
    const answers = await Promise.all(saves.map((save) => save()));
    const [won, lost] = answers[0].ok ? [0, 1] : [1, 0];
    expect(answers[won]).toMatchObject({ ok: true });
    expect(answers[lost]).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Someone else gave one of these classes a teacher just now. Save again.',
    });
    expect(await taught(one, both, two)).toEqual(
      won === 0 ? [[id(ravi)], [id(ravi)], []] : [[], [id(meera)], [id(meera)]],
    );
    expect(await changes(one, both, two)).toHaveLength(2);
    expect(await saves[lost]()).toMatchObject({ ok: true });
    expect(await taught(one, both, two)).toEqual([[id(ravi)], [id(won === 0 ? ravi : meera)], [id(meera)]]);
  });
});

describe('the term', () => {
  const set = (u: University, status: 'active' | 'completed') => setTermStatus(form({ termId: id(u.term), status }));

  it('opens to its students where there is a teacher, asks once for their plans, and closes', async () => {
    const u = await university();
    const [maths, physics] = [await u.teaches(1), await u.teaches(1)];
    await made(u);
    const waits = { ok: false, code: 'CONFLICT' };
    expect(await set(u, 'active')).toMatchObject({
      ...waits,
      message: '4 classes wait for a teacher. Add the teachers first.',
    });
    expect(await set(u, 'completed')).toMatchObject({ ...waits, message: 'No class of this term is open.' });
    const [ravi, meera] = [await u.teacher(), await u.teacher()];
    const teach = (course: Doc, by: Doc, over = {}) =>
      Offering.updateMany({ termId: u.term._id, courseId: course._id }, { $set: { facultyIds: [by._id], ...over } });
    await teach(maths, ravi);
    await Offering.updateOne({ _id: (await classOf(u, physics))._id }, { $set: { facultyIds: [meera._id] } });
    await Offering.updateMany({ facultyIds: meera._id }, { $set: { 'plan.publishedAt': new Date() } });
    expect(await set(u, 'active')).toEqual(said('3 classes opened. 1 class without a teacher was not.'));
    expect((await classesOf(u)).map((one) => one.status).sort()).toEqual(['active', 'active', 'active', 'draft']);
    // Two classes, one notice; and none to whoever has published theirs.
    const asked = await Notification.find({ userId: { $in: [ravi._id, meera._id] }, kind: 'plan.requested' }).lean();
    expect(asked).toMatchObject([
      {
        userId: ravi._id,
        href: '/courses',
        title: `Your classes of ${u.term.name} are open. Publish their course plans and calendars.`,
      },
    ]);
    expect(await AuditLog.findOne({ entityId: id(u.term), action: 'classes.opened' }).lean()).toMatchObject({
      entity: 'term',
      after: { term: u.term.code, classes: 3 },
    });
    expect(await set(u, 'active')).toMatchObject({
      ...waits,
      message: '1 class waits for a teacher. Add the teachers first.',
    });

    expect(await set(u, 'completed')).toEqual(said('3 classes closed.'));
    expect((await classesOf(u)).map((one) => one.status).sort()).toEqual([
      'completed',
      'completed',
      'completed',
      'draft',
    ]);
    expect(await AuditLog.exists({ entityId: id(u.term), action: 'classes.closed' })).not.toBeNull();
  });

  it('is opened, and closed, by one of two people who press at the same moment, and its teachers are asked once', async () => {
    const u = await university();
    await u.teaches(1);
    await made(u);
    const teacher = await u.teacher();
    await Offering.updateMany({ termId: u.term._id }, { $set: { facultyIds: [teacher._id] } });
    const begin = mongoose.connection.transaction.bind(mongoose.connection);
    for (const [status, action, done, late] of [
      ['active', 'classes.opened', '2 classes opened.', 'There is no class to open.'],
      ['completed', 'classes.closed', '2 classes closed.', 'No class of this term is open.'],
    ] as const) {
      // Neither saves before both have been let in.
      const ready = Promise.withResolvers<void>();
      let saving = 0;
      vi.spyOn(mongoose.connection, 'transaction').mockImplementation(async (...args) => {
        saving += 1;
        if (saving === 2) ready.resolve();
        await ready.promise;
        return begin(...args);
      });
      const answers = await Promise.all([set(u, status), set(u, status)]);
      expect(answers.toSorted((x, y) => Number(y.ok) - Number(x.ok))).toEqual([
        said(done),
        { ok: false, code: 'CONFLICT', message: late },
      ]);
      expect((await classesOf(u)).map((one) => one.status)).toEqual([status, status]);
      expect(await AuditLog.find({ entityId: id(u.term), action }).lean()).toMatchObject([
        { after: { term: u.term.code, classes: 2 } },
      ]);
    }
    expect(await Notification.countDocuments({ userId: teacher._id, kind: 'plan.requested' })).toBe(1);
  });

  it('counts the classes it opened or closed itself, not those someone else did meanwhile', async () => {
    const u = await university();
    await u.teaches(1);
    await made(u);
    const teacher = await u.teacher();
    await Offering.updateMany({ termId: u.term._id }, { $set: { facultyIds: [teacher._id] } });
    const [first] = await classesOf(u);
    const begin = mongoose.connection.transaction.bind(mongoose.connection);
    for (const [status, action, message] of [
      ['active', 'classes.opened', '1 class opened.'],
      ['completed', 'classes.closed', '1 class closed.'],
    ] as const) {
      // Someone changes one of the two once this save is asked for, and before it reads them.
      vi.spyOn(mongoose.connection, 'transaction').mockImplementationOnce(async (...args) => {
        await Offering.updateOne({ _id: first._id }, { $set: { status } });
        return begin(...args);
      });
      expect(await set(u, status)).toEqual(said(message));
      expect(await AuditLog.findOne({ entityId: id(u.term), action }).lean()).toMatchObject({
        actorId: registrar._id,
        after: { term: u.term.code, classes: 1 },
      });
      expect((await classesOf(u)).map((one) => one.status)).toEqual([status, status]);
    }
  });

  it('takes away what was never opened and holds nothing, and names what it keeps', async () => {
    const u = await university();
    const [maths, physics] = [await u.teaches(1), await u.teaches(1)];
    await Promise.all([u.student('A'), u.student('B')]);
    await made(u);
    const [opened, used] = [await classOf(u, maths), await classOf(u, physics)];
    await Offering.updateOne({ _id: opened._id }, { $set: { status: 'active' } });
    const lesson = { moduleId: newId(), order: 0, kind: 'link', title: 'Notes', url: 'https://example.com' } as const;
    await Lesson.create({ offeringId: used._id, ...lesson });

    expect(await removeTermClasses(form({ termId: id(u.term) }))).toEqual(
      said('Taking away 3 classes. You can leave this page: it goes on by itself.'),
    );
    await work(u);
    expect((await classesOf(u)).map(id).sort()).toEqual(sorted([opened, used]));
    expect(await Enrollment.countDocuments({ offeringId: { $in: [opened._id, used._id] } })).toBe(2);
    expect(await getClassRun(id(u.term))).toMatchObject({
      kind: 'classes_remove',
      status: 'partial',
      rows: 3,
      applied: 2,
      failed: 1,
      failures: [{ what: used.title, why: 'It already has lessons, so it is kept.' }],
    });
    expect(await told(registrar)).toMatchObject({
      title: `2 classes of ${u.term.name} are taken away. 1 was kept: open to see why.`,
    });
    // The two that went can be made again; what is there stays.
    expect(await make(u)).toEqual(said('Making 2 classes. You can leave this page: it goes on by itself.'));

    await Offering.updateMany({ termId: u.term._id }, { $set: { status: 'active' } });
    await SyncRun.updateMany({ termId: u.term._id }, { $set: { status: 'succeeded' } });
    expect(await removeTermClasses(form({ termId: id(u.term) }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Every class of this term has been opened, so none is taken away.',
    });
  });

  it('keeps a class that has students someone added, not one with those of a section alone', async () => {
    const u = await university(['A']);
    const [maths, asha, guest] = [await u.teaches(1), await u.student('A'), await u.student()];
    const chosen = [await u.teaches(1, 'Electives'), await u.teaches(1, 'Electives'), await u.teaches(1, 'Electives')];
    await made(u);
    expect(await inside(await classOf(u, maths))).toEqual([id(asha)]);
    const [one, two, left] = await Promise.all(chosen.map((course) => classOf(u, course, null)));
    for (const { _id } of [one, two, left]) {
      expect(await addStudents(form({ offeringId: String(_id), people: guest.email }))).toMatchObject({ ok: true });
    }
    // Nobody is in the last one any more.
    await Enrollment.updateOne({ offeringId: left._id }, { $set: { status: 'dropped' } });
    expect(await removeTermClasses(form({ termId: id(u.term) }))).toMatchObject({ ok: true });
    await work(u);
    expect(sorted(await classesOf(u))).toEqual(sorted([one, two]));
    expect(await Promise.all([one, two].map(inside))).toEqual([[id(guest)], [id(guest)]]);
    const why = 'It has students someone added, so it is kept.';
    const run = await getClassRun(id(u.term));
    expect(run).toMatchObject({ status: 'partial', rows: 4, applied: 2, failed: 2, failures: [{ why }, { why }] });
    expect(run?.failures.map(({ what }) => what).sort()).toEqual([one.title, two.title].sort());
    expect(await told(registrar)).toMatchObject({
      title: `2 classes of ${u.term.name} are taken away. 2 were kept: open to see why.`,
    });
  });

  it('is its department’s part of it for a head of department', async () => {
    const [u, other] = [await university(), await university()];
    await Promise.all([u.teaches(1), other.teaches(1)]);
    await made(u, other);
    await headOf(u);
    expect(await removeTermClasses(form({ termId: id(u.term) }))).toEqual(
      said('Taking away 2 classes. You can leave this page: it goes on by itself.'),
    );
    await work(u);
    expect((await classesOf(u)).map((one) => one.departmentId)).toEqual([other.department._id, other.department._id]);
    await made(u);
    const teacher = await u.teacher();
    await Offering.updateMany({ termId: u.term._id }, { $set: { facultyIds: [teacher._id] } });
    expect(await set(u, 'active')).toEqual(said('2 classes opened.'));
    const theirs = { termId: u.term._id, departmentId: other.department._id };
    expect(await Offering.distinct('status', theirs)).toEqual(['draft']);
    await signInAs(teacher);
    expect(await set(u, 'completed')).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });
});
