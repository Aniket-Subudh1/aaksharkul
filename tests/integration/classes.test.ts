import type { Types } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createOfferings,
  makeTermClasses,
  removeTermClasses,
  setTeachers,
  setTermStatus,
} from '@/app/(app)/classes/actions';
import { addStudents, setEnrollmentStatus } from '@/app/(app)/courses/actions';
import { changeMemberDetails, importMembers, setMemberStatus } from '@/app/(app)/people/actions';
import { STALE_RUN_MS } from '@/lib/data/exams';
import {
  getClassRun,
  getOfferingStats,
  getSeatRun,
  getTermPlan,
  listOfferings,
  listUnstaffed,
} from '@/lib/data/offerings';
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
import { SETTINGS } from '@/lib/schemas/settings';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';
import { withWorkspace } from '@/lib/tenancy';
import { seatStudents, termClasses } from '@/worker/jobs/classes';
import { startComputeWorker } from '@/worker/jobs/compute';
import { form, makeCourse, makeProgram, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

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
afterEach(() => vi.restoreAllMocks());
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
    ...{ programId: program._id, name: `UG${n} 2026–30`, startYear: 2026, sections },
  });
  const term = await Term.create({
    ...{ code: `2026-ODD-${n}`, name: 'Odd 2026', academicYear: '2026-27' },
    ...{ startsOn: at('2026-07-15'), endsOn: at('2026-12-20') },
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

const make = (u: University, semester = 1) =>
  makeTermClasses(form({ termId: id(u.term), 'batches[]': [`${id(u.intake)}:${semester}`] }));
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
async function made(u: University) {
  expect(await make(u)).toMatchObject({ ok: true });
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
  it('are shown before any is made: each batch’s semester, its classes and its students', async () => {
    const u = await university();
    await Promise.all([u.teaches(1), u.teaches(1), u.teaches(1, 'Electives'), u.teaches(3), u.teaches(null)]);
    await u.teaches(1, null, { status: 'archived' });
    await Promise.all([u.student('A'), u.student('A'), u.student('B'), u.student()]);
    // A programme without a department has nowhere to put a class.
    const homeless = await makeProgram({ departmentId: null });
    await Intake.create({ programId: homeless._id, name: 'Homeless', startYear: 2026 });

    const plan = await getTermPlan(id(u.term));
    expect(plan.batches.find((batch) => batch.id === id(u.intake))).toEqual({
      ...{ id: id(u.intake), name: u.intake.name, semester: 1, students: 4, unplaced: 1 },
      classes: [5, 0, 2, 0, 0, 0, 0, 0],
    });
    expect(plan.batches.map((batch) => batch.name)).not.toContain('Homeless');
    // A head of department sees their own.
    await headOf(u);
    expect(await getTermPlan(id(u.term))).toMatchObject({ batches: [{ id: id(u.intake) }], noSemester: 1 });
    await expect(getTermPlan(String(newId()))).rejects.toThrow(NOT_FOUND);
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
        ...{ status: 'draft', category: 'ugc', credits: THEORY, facultyIds: [], projectMode: null },
        ...{ programId: u.program._id, departmentId: u.department._id, intakeId: u.intake._id },
        evaluation: SETTINGS.evaluation.schema.parse({}),
        modules: [{ title: 'Introduction', order: 0 }],
      });
    }
    expect(await inside(await classOf(u, maths))).toEqual(sorted([a1, a2]));
    expect(await inside(await classOf(u, maths, 'B'))).toEqual(sorted([b]));
    expect(await inside(await classOf(u, choice, null))).toEqual([]);
    expect(await Enrollment.countDocuments({ studentId: a1._id, source: 'section' })).toBe(1);

    expect(await getClassRun(id(u.term))).toMatchObject({
      ...{ kind: 'classes_make', status: 'succeeded', rows: 3, applied: 3, failed: 0, failures: [] },
    });
    expect(await told(registrar)).toMatchObject({ title: `3 classes of ${u.term.code} are ready.` });
    const entries = await AuditLog.find({ entityId: { $in: classes.map((one) => one._id) } }).lean();
    expect(entries.map((entry) => entry.action)).toEqual(Array(3).fill('offering.created'));
    expect(entries.find((entry) => String(entry.entityId) === id(classes[0]))).toMatchObject({
      ...{ actorId: registrar._id, after: { title: classes[0].title } },
    });
  });

  it('are one for a batch without sections, tracked by us where the course has a project', async () => {
    const u = await university([]);
    const course = await u.teaches(1, null, { credits: { theory: 2, practice: 0, project: 1 } });
    const student = await u.student();
    await made(u);
    const one = await classOf(u, course, null);
    expect(one).toMatchObject({ projectMode: 'tracker', elective: false });
    expect(await inside(one)).toEqual(sorted([student]));
  });

  it('are made once: asked again, given a new course, made by hand meanwhile, worked twice at the same time', async () => {
    const u = await university();
    const [first, student, teacher] = [await u.teaches(1), await u.student('A'), await u.teacher()];
    await made(u);
    expect(await make(u)).toMatchObject({ ok: false, code: 'CONFLICT', message: expect.stringMatching(/^Nothing to/) });

    const [second] = [await u.teaches(1), await u.teaches(1)];
    expect(await make(u)).toEqual(said('Making 4 classes. You can leave this page: it goes on by itself.'));
    const byHand = { termId: id(u.term), intakeId: id(u.intake), courseId: id(second), 'faculty[]': id(teacher) };
    expect(await createOfferings(form({ ...byHand, 'sections[]': 'A' }))).toEqual({ ok: true, data: { created: 1 } });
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

  it('say so when the worker gives up, and can be started again', async () => {
    const u = await university();
    await Promise.all([u.teaches(1), u.student('A')]);
    await make(u);
    vi.spyOn(AuditLog, 'insertMany').mockRejectedValueOnce(new Error('the database went away'));
    await expect(work(u, true)).rejects.toThrow('the database went away');
    expect(await getClassRun(id(u.term))).toMatchObject({
      ...{ status: 'failed', applied: 0 },
      failures: [{ what: null, why: 'Something went wrong here. Start it again: what is done already stays.' }],
    });
    expect(await told(registrar)).toMatchObject({
      title: `The classes of ${u.term.code} stopped halfway. Start again: what is done already stays.`,
    });
    await made(u);
    expect(await Offering.countDocuments({ termId: u.term._id })).toBe(2);
  });

  it('name one that cannot be made, and make the others', async () => {
    const u = await university();
    const [course] = [await u.teaches(1), await u.student('B')];
    await Membership.insertMany(
      Array.from({ length: MAX_ENROLLMENTS + 1 }, (_, i) => ({
        ...{ userId: newId(), name: `Student ${i}`, addedBy: registrar._id, ...u.place, section: 'A' },
      })),
    );
    await made(u);
    expect(await getClassRun(id(u.term))).toMatchObject({
      ...{ status: 'partial', rows: 2, applied: 1, failed: 1 },
      failures: [
        {
          what: `${course.code} · ${course.title} · ${u.term.code} · ${u.intake.name} A`,
          why: 'A class holds at most 1,000 students, dropped ones included.',
        },
      ],
    });
    expect(await told(registrar)).toMatchObject({
      title: `1 class of ${u.term.code} is ready. 1 class could not be.`,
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
    const picks = [u, other].map(({ intake }) => `${id(intake)}:1`);
    expect(await makeTermClasses(form({ termId: id(u.term), 'batches[]': picks }))).toMatchObject({
      ...{ ok: false, code: 'CONFLICT', message: expect.stringMatching(/^The batches changed/) },
    });
    await made(u);
    expect((await classesOf(u)).map((one) => one.departmentId)).toEqual([u.department._id, u.department._id]);
    expect(await getClassRun(id(other.term))).toBeNull();
    expect(await listOfferings(1, {})).toMatchObject({ total: 2 });

    await signInAs(await makeUser({ presets: ['dean'], schoolId: other.school._id }));
    expect(await listOfferings(1, {})).toMatchObject({ total: 2, rows: [{ termCode: other.term.code }, {}] });
    expect(await getOfferingStats()).toMatchObject({ total: 2, draft: 2 });
    expect(await make(other)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    await expect(getTermPlan(id(other.term))).rejects.toMatchObject({ digest: expect.stringMatching(/;\/home;/) });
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
      ...{ actorId: registrar._id, after: { added: 1, dropped: 0, source: 'section' } },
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
      ...{ offeringId: (await classOf(u, marked))._id, studentId: asha._id, component: 'practice', criteria },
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
    expect(seen?.failures.map(({ what, why }) => `${what} ${why}`).sort()).toEqual(
      [attended, marked]
        .map(
          (course) =>
            `${asha.name} stays in ${course.code} · ${course.title} · ${u.term.code} · ${u.intake.name} A, where they have marks or attendance.`,
        )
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

  it('stays out where a teacher dropped them, and in where someone added them', async () => {
    const u = await university();
    const [maths, physics] = [await u.teaches(1), await u.teaches(1)];
    const [asha, guest] = [await u.student('A'), await makeUser()];
    await made(u);
    const dropped = await classOf(u, maths, 'A');
    const row = await Enrollment.findOne({ offeringId: dropped._id, studentId: asha._id }).lean();
    const drop = { offeringId: id(dropped), enrollmentId: String(row?._id), status: 'dropped' };
    expect(await setEnrollmentStatus(form(drop))).toMatchObject({ ok: true });
    // The guest is added by hand to a class of section B, then given section A.
    const added = await classOf(u, physics, 'B');
    expect(await addStudents(form({ offeringId: id(added), people: guest.email }))).toMatchObject({ ok: true });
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
    const late = await u.student('B');
    await seatNow(late);
    expect(await Promise.all([locked, closed, open].map(where))).toEqual([
      [1, 0],
      [1, 0],
      [0, 2],
    ]);
    expect((await SyncRun.findOne({ kind: 'classes_seat' }).sort({ _id: -1 }).lean())?.failures).toMatchObject([
      { key: late.name, message: expect.stringMatching(/^is not in .+ B\. Marks are locked/) },
    ]);
    // And after the term's last day, nothing.
    await change(asha, { intakeId: id(u.intake), section: 'A' });
    await seat(at('2027-01-05'));
    expect(await where(open)).toEqual([0, 2]);
  });
});

describe('who teaches them', () => {
  const list = (u: University, ...lines: string[]) => setTeachers(form({ termId: id(u.term), text: lines.join('\n') }));

  it('comes from one list: the classes without a teacher, filled in and pasted back', async () => {
    const u = await university();
    const [maths, choice] = [await u.teaches(1), await u.teaches(1, 'Electives')];
    await made(u);
    const employeeId = `E${n}`;
    const [ravi, meera] = [await u.teacher(), await u.teacher({ employeeId })];
    const { lines, total } = await listUnstaffed(id(u.term));
    const start = `${u.program.code}\t2026`;
    expect(total).toBe(3);
    expect(lines.split('\n').sort()).toEqual(
      [`${start}\tA\t${maths.code}\t`, `${start}\tB\t${maths.code}\t`, `${start}\t\t${choice.code}\t`].sort(),
    );

    const A = `${start}\tA\t${maths.code}`;
    const half = [
      `${A}\t${ravi.email.toUpperCase()}`,
      `${A}\t${employeeId.toLowerCase()}`,
      `${start}\t\t${choice.code}\t`,
    ];
    expect(await list(u, 'Programme\tBatch\tSection\tCourse\tTeacher', ...half)).toEqual(
      said(`1 class has its teachers. 2 classes of ${u.term.code} still have none.`),
    );
    const one = await classOf(u, maths);
    expect(one.facultyIds.map(String).sort()).toEqual(sorted([ravi, meera]));
    expect(await AuditLog.findOne({ action: 'offering.faculty_changed', entityId: id(one) }).lean()).toMatchObject({
      ...{ actorId: registrar._id, before: { facultyIds: [] } },
    });

    // The list says who teaches: whoever it leaves out of a class it names no longer does, and the same again is not a change.
    const last = [`${A}\t${employeeId}`, `${start}\tB\t${maths.code}\t${ravi.email}`];
    expect(await list(u, ...last, `${start},,${choice.code},${ravi.email}`.replace('\t', ','))).toEqual(
      said('3 classes have their teachers.'),
    );
    expect((await classOf(u, maths)).facultyIds).toEqual([meera._id]);
    const changes = () => AuditLog.countDocuments({ action: 'offering.faculty_changed', actorId: registrar._id });
    const before = await changes();
    expect(await list(u, ...last)).toEqual(said('2 classes have their teachers.'));
    expect(await changes()).toBe(before);
    expect(await listUnstaffed(id(u.term))).toEqual({ lines: '', total: 0 });
  });

  it('names every wrong line at once, and saves none', async () => {
    const [u, whole] = [await university(), await university([])];
    const maths = await u.teaches(1);
    await CurriculumEntry.create({
      ...{ programId: whole.program._id, courseId: maths._id, courseCode: maths.code ?? '', semester: 1 },
    });
    const both = [u, whole].map(({ intake }) => `${id(intake)}:1`);
    expect(await makeTermClasses(form({ termId: id(u.term), 'batches[]': both }))).toMatchObject({ ok: true });
    await work(u);
    const [ravi, student] = [await u.teacher(), await u.student('A')];
    const six = await Promise.all(Array.from({ length: 6 }, () => u.teacher()));
    const { code } = u.program;
    const [entry, wholeEntry] = [`${code}, 2026`, `${whole.program.code}, 2026`];
    const wrong = await list(
      u,
      `${entry}, A, ${maths.code}, ${ravi.email}`,
      `NOPE, 2026, A, ${maths.code}, ${ravi.email}`,
      `${code}, 2019, A, ${maths.code}, ${ravi.email}`,
      `${entry}, A, NONE101, ${ravi.email}`,
      `${entry}, C, ${maths.code}, ${ravi.email}`,
      `${entry}, , ${maths.code}, ${ravi.email}`,
      `${wholeEntry}, A, ${maths.code}, ${ravi.email}`,
      `${entry}, A, ${maths.code}, ${student.email}`,
      `${entry}, A, ${maths.code}, E404`,
      ...six.map((one) => `${entry}, B, ${maths.code}, ${one.email}`),
    );
    expect(wrong).toEqual({
      ok: false,
      code: 'VALIDATION',
      message: 'Nothing was changed. Put these lines right, then add them again.',
      fieldErrors: {
        text: [
          'Line 2: There is no programme NOPE.',
          `Line 3: ${code} has no batch of 2019.`,
          'Line 4: There is no course NONE101.',
          `Line 5: ${u.intake.name} C has no class of ${maths.code} in ${u.term.code}.`,
          `Line 6: ${maths.code} has a class for each section of ${u.intake.name}. Write the section.`,
          `Line 7: ${maths.code} has one class for the whole of ${whole.intake.name}. Leave the section empty.`,
          `Line 8: Nobody who teaches here has the e-mail ${student.email}.`,
          'Line 9: Nobody who teaches here has the employee id E404.',
          'Line 15: This class has 6 teachers on these lines. It can have 5.',
        ],
      },
    });
    expect((await classesOf(u)).flatMap((one) => one.facultyIds)).toEqual([]);
    // For a head of department, another department's classes are not there.
    await headOf(whole);
    expect(await list(u, `${entry}, A, ${maths.code}, ${ravi.email}`)).toMatchObject({
      fieldErrors: { text: [`Line 1: ${u.intake.name} A has no class of ${maths.code} in ${u.term.code}.`] },
    });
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
      ...{ ...waits, message: '4 classes wait for a teacher. Add the teachers first.' },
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
        ...{ userId: ravi._id, href: '/courses' },
        title: `Your classes of ${u.term.code} are open. Publish their course plans and calendars.`,
      },
    ]);
    expect(await AuditLog.findOne({ entityId: id(u.term), action: 'classes.opened' }).lean()).toMatchObject({
      ...{ entity: 'term', after: { term: u.term.code, classes: 3 } },
    });

    expect(await set(u, 'completed')).toEqual(said('3 classes closed.'));
    expect((await classesOf(u)).map((one) => one.status).sort()).toEqual([
      ...['completed', 'completed', 'completed', 'draft'],
    ]);
    expect(await AuditLog.exists({ entityId: id(u.term), action: 'classes.closed' })).not.toBeNull();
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
      ...{ kind: 'classes_remove', status: 'partial', rows: 3, applied: 2, failed: 1 },
      failures: [{ what: used.title, why: 'It already has lessons, so it is kept.' }],
    });
    expect(await told(registrar)).toMatchObject({
      title: `2 classes of ${u.term.code} were taken away. 1 class could not be.`,
    });
    // The two that went can be made again; what is there stays.
    expect(await make(u)).toEqual(said('Making 2 classes. You can leave this page: it goes on by itself.'));

    await Offering.updateMany({ termId: u.term._id }, { $set: { status: 'active' } });
    await SyncRun.updateMany({ termId: u.term._id }, { $set: { status: 'succeeded' } });
    expect(await removeTermClasses(form({ termId: id(u.term) }))).toMatchObject({ ok: false, code: 'CONFLICT' });
  });

  it('is its department’s part of it for a head of department', async () => {
    const [u, other] = [await university(), await university()];
    await Promise.all([u.teaches(1), other.teaches(1)]);
    const picks = [u, other].map(({ intake }) => `${id(intake)}:1`);
    await makeTermClasses(form({ termId: id(u.term), 'batches[]': picks }));
    await work(u);
    const teacher = await u.teacher();
    await Offering.updateMany({ termId: u.term._id }, { $set: { facultyIds: [teacher._id] } });
    await headOf(u);
    expect(await set(u, 'active')).toEqual(said('2 classes opened.'));
    const theirs = { termId: u.term._id, departmentId: other.department._id };
    expect(await Offering.distinct('status', theirs)).toEqual(['draft']);
    await signInAs(teacher);
    expect(await set(u, 'completed')).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });
});
