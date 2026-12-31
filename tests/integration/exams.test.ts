import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import mongoose, { type Types } from 'mongoose';
import {
  computeGradeSheets,
  importEndSem,
  lockCompleteCourses,
  lockOffering,
  publishGradeSheets,
  saveExamMarks,
  unlockOffering,
  unpublishGradeSheets,
} from '@/app/(app)/exams/actions';
import { requestExport } from '@/app/(app)/exports/actions';
import { givePolicy } from '@/lib/data/classes';
import { getExamGrid, getExamIntake, getExamsTerm, getIntakeSheet, getMyResults } from '@/lib/data/exams';
import { recomputeInternalMarks } from '@/lib/data/internal-marks';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { Department } from '@/lib/models/department';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { Enrollment } from '@/lib/models/enrollment';
import { ExportFile } from '@/lib/models/export-file';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { InternalMark } from '@/lib/models/internal-mark';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Notification } from '@/lib/models/notification';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Role } from '@/lib/models/role';
import { RubricMark } from '@/lib/models/rubric-mark';
import { School } from '@/lib/models/school';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { User } from '@/lib/models/user';
import { computeQueue, mailQueue, queueLockOffering, redis } from '@/lib/queue';
import { FIRST_RULES, type MarkingRules } from '@/lib/schemas/marking';
import { startComputeWorker } from '@/worker/jobs/compute';
import {
  enroll,
  form,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeProgram,
  makeUser,
  markedBy,
  marksPage,
  newId,
  RULES,
  signInAs,
} from '../factories';

// The worker's files land here instead of storage.
const { objects } = vi.hoisted(() => ({ objects: new Map<string, string>() }));
vi.mock('@/lib/integrations/storage', () => ({
  uploadFromFile: async (key: string, path: string) => {
    const { readFile } = await import('node:fs/promises');
    objects.set(key, await readFile(path, 'utf8'));
  },
}));

const FULL = {
  practiceConcept: 4,
  practicePlanning: 8,
  practiceResult: 7.5,
  practiceRecord: 9,
  practiceConduct: 4,
  practiceViva: 8,
};
const REASON = 'The exam section needs the file today.';
const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const c = (theory: number, practice: number, project: number) => ({ theory, practice, project });

let worker: ReturnType<typeof startComputeWorker>;
let queueEvents: QueueEvents;
let n = 0;

beforeAll(async () => {
  await db();
  await Promise.all(
    [
      Assessment,
      AuditLog,
      Intake,
      Course,
      EndSemMark,
      Enrollment,
      GradeSheet,
      InternalMark,
      Notification,
      Offering,
      RubricMark,
      SyncRun,
      Term,
      User,
    ].map(async (m) => {
      await m.createCollection();
      await m.createIndexes();
    }),
  );
  worker = startComputeWorker(env().REDIS_URL);
  queueEvents = new QueueEvents('compute', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
  await queueEvents.waitUntilReady();
});

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await Promise.all([worker.close(), queueEvents.close(), computeQueue().close(), mailQueue().close()]);
  await redis().quit();
});

// A term, a batch of three students and an admin.
async function world() {
  const i = ++n;
  const admin = await makeUser({ presets: ['admin'] });
  const term = await Term.create({
    code: `2026-ODD-${i}`,
    name: `Odd semester ${i}`,
    academicYear: '2026-27',
    startsOn: new Date(Date.UTC(2026, 6, i)),
    endsOn: new Date(Date.UTC(2026, 11, 15)),
  });
  const programId = newId();
  const intake = await Intake.create({
    programId,
    name: `B.Tech CSE ${2000 + i}`,
    startYear: 2000 + i,
    sections: ['A'],
  });
  const students = await Promise.all(
    [1, 2, 3].map((s) =>
      makeUser({ intakeId: intake._id, programId, rollNo: `R${i}0${s}`, name: `Student ${i}.${s}` }),
    ),
  );
  return { admin, term, intake, students, ids: { termId: String(term._id), intakeId: String(intake._id) } };
}
type World = Awaited<ReturnType<typeof world>>;

// A credit course of the batch this term with every student enrolled, marked by these rules (null: by none yet).
async function course(w: World, credits: ReturnType<typeof c>, code?: string, rules: MarkingRules | null = RULES) {
  const made = await makeCourse({ credits, ...(code ? { code } : {}) });
  const offering = await makeOffering({
    courseId: made._id,
    termId: w.term._id,
    intakeId: w.intake._id,
    programId: w.intake.programId,
    credits,
    policy: rules && markedBy(rules),
  });
  await Promise.all(w.students.map((s) => enroll(offering._id, s._id)));
  return { code: made.code ?? '', offering, id: String(offering._id) };
}

const rubric = (offeringId: Types.ObjectId, studentId: Types.ObjectId, criteria: Partial<typeof FULL>) =>
  RubricMark.create({ offeringId, studentId, component: 'practice', criteria, updatedBy: newId() });
const NO_VIVA = { practiceConcept: 4, practicePlanning: 8, practiceResult: 7.5, practiceRecord: 9, practiceConduct: 4 };

async function finished(jobId: string) {
  const job = await computeQueue().getJob(jobId);
  await job?.waitUntilFinished(queueEvents);
}
// Lets somebody else do something in the moment when the next change is about to be written.
function meanwhile(others: () => Promise<unknown>) {
  const real = mongoose.connection.transaction.bind(mongoose.connection);
  vi.spyOn(mongoose.connection, 'transaction').mockImplementationOnce(async (...args) => {
    await others();
    return real(...args);
  });
}
const csvFile = (text: string) => new File([text], 'marks.csv', { type: 'text/csv' });
const ask = (w: World) => requestExport(form({ kind: 'examExchange', format: 'csv', ...w.ids }));
// The exam section's file: its record, and what is in it.
async function exported(w: World) {
  const asked = await ask(w);
  if (!asked.ok) throw new Error(asked.message);
  await finished(`export-${asked.data.exportId}`);
  const file = await ExportFile.findById(asked.data.exportId).lean();
  return { file, text: objects.get(file?.key ?? '') ?? '' };
}

describe('locking (T3, CE-12, AC-M08-01)', () => {
  it('needs a reason while marks are incomplete, then locks with the audit entry and refuses changes', async () => {
    const w = await world();
    const { offering, id } = await course(w, c(0, 2, 0));
    await rubric(offering._id, w.students[0]._id, FULL);
    await rubric(offering._id, w.students[1]._id, FULL);
    await rubric(offering._id, w.students[2]._id, NO_VIVA);
    await signInAs(w.admin);
    // The recompute behind the lock works the marks out; the batch page reads them from there.
    expect(await lockOffering(form({ offeringId: id, overrideReason: '' }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { overrideReason: [expect.stringContaining('1 student’s internal marks are incomplete')] },
    });
    expect((await Offering.findById(id).lean())?.lockedAt).toBeUndefined();
    const listed = await getExamIntake(w.ids.intakeId, { termId: w.ids.termId, page: 1 });
    expect(listed.courses[0]).toMatchObject({
      students: 3,
      complete: 2,
      incomplete: [{ rollNo: w.students[2].rollNo, why: 'Practical internal missing: Viva' }],
      locked: null,
    });
    expect(await lockOffering(form({ offeringId: id, overrideReason: 'too short' }))).toMatchObject({
      code: 'VALIDATION',
    });
    expect(await lockOffering(form({ offeringId: id, overrideReason: REASON }))).toMatchObject({
      ok: true,
      data: { incomplete: 1 },
    });
    expect((await Offering.findById(id).lean())?.lockedBy).toEqual(w.admin._id);
    expect(await AuditLog.findOne({ action: 'marks.locked', entityId: id }).lean()).toMatchObject({
      reason: REASON,
      after: { incomplete: 1 },
    });
    expect(await lockOffering(form({ offeringId: id }))).toMatchObject({ code: 'CONFLICT' });
  });

  it('locks a complete course without a reason; a student or teacher cannot lock', async () => {
    const w = await world();
    const { offering, id } = await course(w, c(0, 2, 0));
    await Promise.all(w.students.map((s) => rubric(offering._id, s._id, FULL)));
    await signInAs(w.students[0]);
    expect(await lockOffering(form({ offeringId: id }))).toMatchObject({ code: 'FORBIDDEN' });
    await signInAs(w.admin);
    expect(await lockOffering(form({ offeringId: id }))).toMatchObject({ ok: true, data: { incomplete: 0 } });
    expect((await AuditLog.findOne({ action: 'marks.locked', entityId: id }).lean())?.reason).toBeUndefined();
  });

  it('locks every class of the batch that is ready in the worker, and says which it left', async () => {
    const w = await world();
    const [done, open] = [await course(w, c(0, 2, 0)), await course(w, c(0, 2, 0))];
    for (const { offering, id } of [done, open]) {
      await Promise.all(w.students.map((s) => rubric(offering._id, s._id, FULL)));
      await recomputeInternalMarks(id, new Date());
    }
    // Two marks of the second are gone before its turn comes.
    await RubricMark.deleteMany({ offeringId: open.id, studentId: { $ne: w.students[0]._id } });
    await signInAs(w.admin);
    expect(await lockCompleteCourses(w.ids)).toMatchObject({ ok: true, data: { queued: 2 } });
    const run = await SyncRun.findOne({ kind: 'marks_lock', intakeId: w.intake._id }).lean();
    await Promise.all([done.id, open.id].map((id) => finished(`lock-${String(run?._id)}-${id}`)));
    expect((await Offering.findById(done.id).lean())?.lockedAt).toBeInstanceOf(Date);
    expect((await Offering.findById(open.id).lean())?.lockedAt).toBeUndefined();
    expect(await SyncRun.findById(run?._id).lean()).toMatchObject({
      status: 'partial',
      stats: { rows: 2, applied: 1, failed: 1 },
      failures: [{ message: expect.stringContaining('2 students’ internal marks are incomplete') }],
    });
    // By now it is known not to be ready.
    expect(await lockCompleteCourses(w.ids)).toMatchObject({
      code: 'CONFLICT',
      message: 'No class of this batch is ready to lock.',
    });
  });

  it('locks more classes than any page shows, those without students too', async () => {
    const w = await world();
    const mine = { termId: w.term._id, intakeId: w.intake._id, credits: c(0, 2, 0) };
    const many = await Promise.all(Array.from({ length: 52 }, () => makeOffering(mine)));
    const open = await course(w, c(0, 2, 0));
    await signInAs(w.admin);
    expect(await lockCompleteCourses(w.ids)).toMatchObject({ ok: true, data: { queued: 52 } });
    const run = await SyncRun.findOne({ kind: 'marks_lock', intakeId: w.intake._id }).lean();
    await Promise.all(many.map(({ _id }) => finished(`lock-${String(run?._id)}-${String(_id)}`)));
    expect(await SyncRun.findById(run?._id).lean()).toMatchObject({
      status: 'succeeded',
      stats: { rows: 52, applied: 52 },
    });
    expect(await Offering.countDocuments({ ...mine, lockedAt: { $ne: null } })).toBe(52);
    expect((await Offering.findById(open.id).lean())?.lockedAt).toBeUndefined();
  });

  it('looks again at a class that is given another policy while it is being locked', async () => {
    const w = await world();
    const { id } = await course(w, c(3, 0, 0));
    const typed = (key: string, name: string, max: number) => ({
      ...{ key, name, max, source: 'entered' as const },
      ...{ best: null, bands: [] },
    });
    const rulesOf = (...parts: ReturnType<typeof typed>[]): MarkingRules => ({
      ...FIRST_RULES,
      theory: { ...FIRST_RULES.theory, parts, externalMax: 100 - parts.reduce((sum, one) => sum + one.max, 0) },
    });
    const midTerm = typed('midTerm', 'Mid-term', 30);
    const policy = await MarkingPolicy.create({
      ...{ name: `Regulations ${n}`, version: 2, updatedBy: w.admin._id },
      rules: rulesOf(midTerm, typed('quiz', 'Quizzes', 10)),
    });
    const own = { policyId: policy._id, name: policy.name, version: 1, rules: rulesOf(midTerm) };
    await Offering.updateOne({ _id: id }, { $set: { policy: own } });
    await Promise.all(
      w.students.map((s) =>
        RubricMark.create({
          ...{ offeringId: id, studentId: s._id, component: 'theory', updatedBy: w.admin._id },
          criteria: { midTerm: 28 },
        }),
      ),
    );
    await signInAs(w.admin);
    // By its first policy nothing is missing; by the one it is given in that moment, the quizzes are.
    const forAll = { fromYear: null, programIds: [], courseIds: [] };
    meanwhile(() => givePolicy(id, { ...policy.toObject(), ...forAll }, String(w.admin._id)));
    expect(await lockOffering(form({ offeringId: id, overrideReason: '' }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { overrideReason: [expect.stringContaining('3 students’ internal marks are incomplete')] },
    });
    const now = await Offering.findById(id).lean();
    expect([now?.lockedAt, now?.policy?.version]).toEqual([undefined, 2]);
    expect(await AuditLog.countDocuments({ action: 'marks.locked', entityId: id })).toBe(0);
  });

  it('unlocks with a reason, audited, and works the marks out again', async () => {
    const w = await world();
    const { offering, id } = await course(w, c(0, 2, 0));
    await Promise.all(w.students.map((s) => rubric(offering._id, s._id, FULL)));
    await signInAs(w.admin);
    await lockOffering(form({ offeringId: id }));
    expect(await unlockOffering(form({ offeringId: id, reason: 'short' }))).toMatchObject({ code: 'VALIDATION' });
    expect(await unlockOffering(form({ offeringId: id, reason: 'A viva mark was entered wrongly.' }))).toMatchObject({
      ok: true,
    });
    expect((await Offering.findById(id).lean())?.lockedAt).toBeUndefined();
    expect(await AuditLog.findOne({ action: 'marks.unlocked', entityId: id }).lean()).toMatchObject({
      reason: 'A viva mark was entered wrongly.',
      after: { lockedAt: null },
    });
    expect(await unlockOffering(form({ offeringId: id, reason: 'Once more, by mistake.' }))).toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('keeps a locked course’s results back from the hourly sweep until it is unlocked', async () => {
    const w = await world();
    const { offering, id } = await course(w, c(0, 2, 0));
    const test = await makeAssessment({
      offeringId: offering._id,
      opensAt: new Date(Date.now() - 7_200_000),
      closesAt: new Date(Date.now() - 3_600_000),
      results: { release: 'on_close', setBy: w.admin._id },
    });
    await Offering.updateOne({ _id: id }, { $set: { lockedAt: new Date() } });
    const sweep = async () => {
      const job = await computeQueue().add('assessmentSweep', {}, { jobId: `test-sweep-${crypto.randomUUID()}` });
      await job.waitUntilFinished(queueEvents);
    };
    await sweep();
    expect((await Assessment.findById(test._id).lean())?.status).toBe('published');
    await Offering.updateOne({ _id: id }, { $unset: { lockedAt: 1 } });
    await sweep();
    expect((await Assessment.findById(test._id).lean())?.status).toBe('results_published');
  });
});

describe('the exam section’s file (T4, T5, AC-M08-02, AC-M08-03)', () => {
  it('exports only locked courses, one row per enrolment, with the run, lastPushedAt and the audit entry', async () => {
    const w = await world();
    const locked = await course(w, c(0, 2, 0));
    const open = await course(w, c(0, 2, 0));
    await Promise.all(w.students.map((s) => rubric(locked.offering._id, s._id, FULL)));
    await signInAs(w.students[0]);
    expect(await ask(w)).toMatchObject({ code: 'FORBIDDEN' });
    await signInAs(w.admin);
    expect((await exported(w)).file).toMatchObject({
      status: 'failed',
      failure: 'No course of this batch is locked yet. Lock the courses first.',
    });
    await lockOffering(form({ offeringId: locked.id }));
    const { file, text } = await exported(w);
    expect(file).toMatchObject({
      status: 'ready',
      rows: 3,
      fileName: `Marks for the exam section - ${w.intake.name} - ${w.term.code}.csv`,
    });
    const lines = text.split('\r\n');
    expect(lines[0]).toBe(
      'rollno,name,coursecode,termcode,theoryinternal,practiceinternal,projectinternal,theoryexternal,practiceexternal,projectexternal',
    );
    expect(lines.slice(1)).toEqual(
      w.students.map((s) => `${s.rollNo},${s.name},${locked.code},${w.term.code},,40.5,,,,`),
    );
    expect(lines.join()).not.toContain(open.code);
    const run = await SyncRun.findOne({ kind: 'exam_push_csv', intakeId: w.intake._id }).lean();
    expect(run).toMatchObject({ status: 'succeeded', stats: { rows: 3, applied: 3 } });
    expect((await Offering.findById(locked.id).lean())?.lastPushedAt).toBeInstanceOf(Date);
    expect(await AuditLog.findOne({ action: 'ce.exported', entityId: w.ids.intakeId }).lean()).toMatchObject({
      after: { offerings: 1, rows: 3, syncRunId: String(run?._id) },
    });
  });

  it('takes the export back filled in, all or nothing, naming each wrong row', async () => {
    const w = await world();
    const { offering, id, code } = await course(w, c(0, 2, 0));
    await Promise.all(w.students.map((s) => rubric(offering._id, s._id, FULL)));
    await signInAs(w.admin);
    await lockOffering(form({ offeringId: id }));
    const lines = (await exported(w)).text.split('\r\n');
    const filled = [lines[0], ...lines.slice(1).map((line, i) => line.replace(/,,,,$/, i === 1 ? ',,,AB,' : ',,,45,'))];
    const wrong = [...filled, `R9999,Nobody,${code},${w.term.code},,,,,40,`];
    const rejected = await importEndSem(form({ ...w.ids, file: csvFile(wrong.join('\n')) }));
    expect(rejected).toMatchObject({ code: 'VALIDATION' });
    expect(!rejected.ok && rejected.fieldErrors?.file).toEqual(['Row 5: No student has the roll number R9999.']);
    expect(await EndSemMark.countDocuments({ offeringId: id })).toBe(0);
    const extra = [
      ...filled.slice(0, 2),
      filled[1].replace(/,45,$/, ',45,30').replace(w.students[0].rollNo ?? '', w.students[1].rollNo ?? ''),
    ];
    const lacking = await importEndSem(form({ ...w.ids, file: csvFile(extra.join('\n')) }));
    expect(!lacking.ok && lacking.fieldErrors?.file).toEqual([
      `Row 3: projectexternal has a mark, but ${code} has no project part.`,
    ]);
    expect(
      await SyncRun.findOne({ kind: 'exam_pull_csv', intakeId: w.intake._id, status: 'failed' })
        .sort({ startedAt: 1 })
        .lean(),
    ).toMatchObject({
      stats: { rows: 4, applied: 0, failed: 1 },
      failures: [{ row: 5, key: `R9999 · ${code}`, message: 'No student has the roll number R9999.' }],
    });

    // The first student's number in small letters.
    const small = filled.map((line, i) => (i === 1 ? line.replace(/^[^,]*/, (rollNo) => rollNo.toLowerCase()) : line));
    expect(await importEndSem(form({ ...w.ids, file: csvFile(small.join('\n')) }))).toMatchObject({
      ok: true,
      data: { rows: 3 },
    });
    expect(
      (await EndSemMark.findOne({ offeringId: id, studentId: w.students[1]._id }).lean())?.externals,
    ).toMatchObject([{ component: 'practice', marks: null, max: 50, absent: true }]);
    expect(await AuditLog.findOne({ action: 'endsem.imported', entityId: w.ids.intakeId }).lean()).toMatchObject({
      after: { rows: 3 },
    });
  });
});

describe('two students whose numbers differ in their letters alone', () => {
  it('writes each one’s marks on whoever has the number as the file has it', async () => {
    const w = await world();
    const { offering, id } = await course(w, c(0, 2, 0));
    const [small] = w.students;
    const number = small.rollNo ?? '';
    const typed = number.toLowerCase();
    await Membership.updateOne({ userId: small._id }, { rollNo: typed });
    const big = await makeUser({ presets: ['student'], rollNo: number, intakeId: w.intake._id });
    await enroll(offering._id, big._id, 'active');
    await Promise.all([...w.students, big].map((one) => rubric(offering._id, one._id, FULL)));
    await signInAs(w.admin);
    await lockOffering(form({ offeringId: id }));
    const [head, ...lines] = (await exported(w)).text.split('\r\n');
    const file = (of: string, marks: number) => {
      const line = lines.find((one) => one.startsWith(`${of},`))?.replace(/,,,,$/, `,,,${marks},`);
      return form({ ...w.ids, file: csvFile([head, line].join('\n')) });
    };
    expect(await importEndSem(file(typed, 41))).toMatchObject({ ok: true, data: { rows: 1 } });
    expect(await importEndSem(file(number, 32))).toMatchObject({ ok: true, data: { rows: 1 } });
    const marks = async (studentId: Types.ObjectId) =>
      (await EndSemMark.findOne({ offeringId: id, studentId }).lean())?.externals.map((one) => one.marks);
    expect([await marks(small._id), await marks(big._id)]).toEqual([[41], [32]]);
  });
});

describe('grade sheets (T6, AC-M08-04, AC-M08-05)', () => {
  // The worked example for student 1; student 2 lacks an attendance part; student 3 is AB in DECT0901's practice.
  async function sheets(w: World) {
    const dect = await course(w, c(1, 2, 2), `DECT${n}901`);
    const demo1535 = await course(w, c(3, 0, 1), `DEMO${n}535`);
    const demo1014 = await course(w, c(1.5, 0, 1.5), `DEMO${n}014`);
    const now = new Date();
    await Offering.updateMany(
      { _id: { $in: [dect, demo1535, demo1014].map((x) => x.offering._id) } },
      { $set: { lockedAt: now } },
    );
    const internal = (offering: Types.ObjectId, studentId: Types.ObjectId, components: object, complete = true) =>
      InternalMark.create({
        offeringId: offering,
        studentId,
        components,
        complete,
        parts: complete ? [] : [{ key: 'attendance', marks: null, max: 5, count: 0 }],
        trend: 'insufficient',
        computedAt: now,
      });
    const [a, b, s3] = w.students;
    for (const student of [a, b, s3]) {
      await internal(dect.offering._id, student._id, { theory: 30, practice: student === s3 ? 45 : 44, project: 47 });
      await internal(demo1535.offering._id, student._id, { theory: 30, project: 40 });
      await internal(
        demo1014.offering._id,
        student._id,
        { theory: student === b ? null : 25, project: 30 },
        student !== b,
      );
    }
    const row = (s: typeof a, code: string, t: string, p: string, pj: string) =>
      `${s.rollNo},${code},${w.term.code},${t},${p},${pj}`;
    const csv = [
      'rollno,coursecode,termcode,theoryexternal,practiceexternal,projectexternal',
      ...[a, b, s3].flatMap((s) => [
        row(s, dect.code, '57', s === s3 ? 'AB' : '45', '45'),
        row(s, demo1535.code, '44', '', '40'),
        row(s, demo1014.code, '35', '', '31'),
      ]),
    ].join('\n');
    await signInAs(w.admin);
    expect(await importEndSem(form({ ...w.ids, file: csvFile(csv) }))).toMatchObject({ ok: true });
    expect(await computeGradeSheets(w.ids)).toMatchObject({ ok: true, data: { started: true } });
    const run = await SyncRun.findOne({ kind: 'grade_sheets', intakeId: w.intake._id }).sort({ startedAt: -1 }).lean();
    await finished(`gs-${String(run?._id)}`);
    return { dect, demo1535, demo1014 };
  }

  it('reproduce the worked example, list the incomplete student, and give Ab for AB', async () => {
    const w = await world();
    const { demo1014 } = await sheets(w);
    const [a, b, s3] = w.students;
    const sheetOf = (s: typeof a) => GradeSheet.findOne({ termId: w.term._id, studentId: s._id }).lean();
    const first = await sheetOf(a);
    expect(first).toMatchObject({ status: 'draft', credits: 12, sgpa: 8.58, intakeId: w.intake._id });
    expect(first?.rows.map((r) => [r.pct, r.grade, r.gradePoint])).toEqual([
      [90, 'O', 10],
      [61, 'B+', 7],
      [76, 'A', 8],
    ]);
    expect(await sheetOf(b)).toMatchObject({
      status: 'incomplete',
      rows: [],
      missing: [`${demo1014.code}: theory internal missing (Attendance)`],
    });
    const third = await sheetOf(s3);
    expect(third).toMatchObject({ status: 'draft', sgpa: 4.42 });
    expect(third?.rows.at(0)).toMatchObject({ pct: 73, grade: 'Ab', gradePoint: 0 });
    expect(await SyncRun.findOne({ kind: 'grade_sheets', intakeId: w.intake._id }).lean()).toMatchObject({
      status: 'succeeded',
      stats: { rows: 3, applied: 2, failed: 1 },
    });
  });

  it('ask to be worked out again once a file has brought another mark', async () => {
    const w = await world();
    const { dect } = await sheets(w);
    const [a, , s3] = w.students;
    const again = `rollno,coursecode,termcode,theoryexternal,practiceexternal,projectexternal\n${a.rollNo},${dect.code},${w.term.code},50,45,45`;
    expect(await importEndSem(form({ ...w.ids, file: csvFile(again) }))).toMatchObject({ ok: true });
    const sheetOf = (s: typeof a) => GradeSheet.findOne({ termId: w.term._id, studentId: s._id }).lean();
    expect(await sheetOf(a)).toMatchObject({
      ...{ status: 'incomplete', rows: [], credits: 0, sgpa: null },
      missing: ['End-semester marks changed after these were worked out.'],
    });
    expect(await sheetOf(s3)).toMatchObject({ status: 'draft' });
    expect(await publishGradeSheets(w.ids)).toMatchObject({ ok: true, data: { published: 1 } });
  });

  it('publish to the ready students only, who see their own; then freeze their marks and the lock', async () => {
    const w = await world();
    const { dect } = await sheets(w);
    const [a, b, s3] = w.students;
    await signInAs(a);
    expect(await getMyResults()).toEqual([]);
    await signInAs(w.admin);
    expect(await publishGradeSheets(w.ids)).toMatchObject({ ok: true, data: { published: 2 } });
    expect(await Notification.countDocuments({ kind: 'gradeSheet.published', userId: { $in: [a._id, s3._id] } })).toBe(
      2,
    );
    expect(await Notification.exists({ kind: 'gradeSheet.published', userId: b._id })).toBeNull();
    expect(await AuditLog.findOne({ action: 'gradesheet.published', entityId: w.ids.intakeId }).lean()).toMatchObject({
      after: { sheets: 2 },
    });
    await signInAs(a);
    const mine = await getMyResults();
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ student: { rollNo: a.rollNo }, sgpa: 8.58, status: 'published' });
    await signInAs(b);
    expect(await getMyResults()).toEqual([]);

    await signInAs(w.admin);
    const again = `rollno,coursecode,termcode,theoryexternal,practiceexternal,projectexternal\n${a.rollNo},${dect.code},${w.term.code},50,45,45`;
    const refused = await importEndSem(form({ ...w.ids, file: csvFile(again) }));
    expect(!refused.ok && refused.fieldErrors?.file?.[0]).toContain('grade sheet for');
    expect(await unlockOffering(form({ offeringId: dect.id, reason: 'A mark needs a correction.' }))).toMatchObject({
      code: 'CONFLICT',
    });
    expect(await unpublishGradeSheets(form({ ...w.ids, reason: 'A mark needs a correction.' }))).toMatchObject({
      ok: true,
      data: { unpublished: 2 },
    });
    expect(await unlockOffering(form({ offeringId: dect.id, reason: 'A mark needs a correction.' }))).toMatchObject({
      ok: true,
    });
    // Drafts that include the unlocked course cannot be published as they are.
    expect(await GradeSheet.findOne({ termId: w.term._id, studentId: a._id }).lean()).toMatchObject({
      status: 'incomplete',
      missing: [`${dect.code} was unlocked after these were worked out.`],
    });
    expect(await publishGradeSheets(w.ids)).toMatchObject({ code: 'CONFLICT' });
  });
});

describe('classes marked by rules of their own (M24, UNI-09)', () => {
  const rulesWith = (change: (rules: MarkingRules) => void) => {
    const rules = structuredClone(RULES);
    change(rules);
    return rules;
  };
  const HEAD = 'rollno,coursecode,termcode,theoryexternal,practiceexternal,projectexternal';
  const send = (w: World, rows: [student: number, code: string, practice: string | number][]) => {
    const lines = rows.map(([i, code, practice]) => `${w.students[i].rollNo},${code},${w.term.code},,${practice},`);
    return importEndSem(form({ ...w.ids, file: csvFile([HEAD, ...lines].join('\n')) }));
  };
  const refusedFor = async (sent: ReturnType<typeof send>) => {
    const result = await sent;
    return result.ok ? [] : (result.fieldErrors?.file ?? []);
  };
  const sheetsNow = async (w: World) => {
    expect(await computeGradeSheets(w.ids)).toMatchObject({ ok: true, data: { started: true } });
    const run = await SyncRun.findOne({ kind: 'grade_sheets', intakeId: w.intake._id }).sort({ startedAt: -1 }).lean();
    await finished(`gs-${String(run?._id)}`);
    return Promise.all(w.students.map((s) => GradeSheet.findOne({ termId: w.term._id, studentId: s._id }).lean()));
  };

  it('take marks out of what the exam’s paper is, and none where there is no exam', async () => {
    const w = await world();
    const papers = rulesWith((rules) => (rules.practice.paperMax = 100));
    const noExam = rulesWith(({ practice }) => {
      practice.externalMax = 0;
      practice.parts = practice.parts.map((part) => ({ ...part, max: 2 * part.max }));
    });
    const big = await course(w, c(0, 2, 0), undefined, papers);
    const lab = await course(w, c(0, 2, 0), undefined, noExam);
    for (const { offering } of [big, lab]) {
      await Promise.all(w.students.map((s) => rubric(offering._id, s._id, FULL)));
    }
    await signInAs(w.admin);
    await lockOffering(form({ offeringId: lab.id }));
    expect((await exported(w)).file?.failure).toBe(
      'None of the locked courses has an exam, so there is nothing to send.',
    );
    await lockOffering(form({ offeringId: big.id }));
    const { text } = await exported(w);
    expect(text).toContain(big.code);
    expect(text).not.toContain(lab.code);
    expect((await getExamIntake(w.ids.intakeId, { termId: w.ids.termId, page: 1 })).courses).toMatchObject(
      [big, lab]
        .toSorted((a, b) => a.code.localeCompare(b.code))
        .map(({ code }) => ({ code, exam: code === big.code })),
    );

    expect(await refusedFor(send(w, [[0, big.code, 101]]))).toEqual(['Row 2: practiceexternal 101 is more than 100.']);
    expect(await refusedFor(send(w, [[0, lab.code, 40]]))).toEqual([
      `Row 2: practiceexternal has a mark, but ${lab.code} has no practical exam.`,
    ]);
    const all = [0, 1, 2].map((i): [number, string, number] => [i, big.code, 71]);
    expect(await send(w, all)).toMatchObject({ ok: true, data: { rows: 3 } });
    // 40.5 + 71 of 100 brought down to 50, 35.5, are 76; the laboratory’s 40.5 of 100 are its whole mark.
    const [sheet] = await sheetsNow(w);
    expect(sheet).toMatchObject({ status: 'draft', credits: 4, sgpa: 6 });
    const rowOf = (code: string) => sheet?.rows.find((row) => row.courseCode === code);
    expect(rowOf(big.code)).toMatchObject({
      pct: 76,
      grade: 'A',
      components: [{ internal: 40.5, internalMax: 50, external: 35.5, externalMax: 50, marks: 76 }],
    });
    expect(rowOf(lab.code)).toMatchObject({
      pct: 41,
      grade: 'P',
      components: [{ internal: 40.5, internalMax: 100, external: null, externalMax: 0, absent: false }],
    });
  });

  it('ask no exam of whoever is below the least internal marks, whose sheet says so', async () => {
    const w = await world();
    const rules = rulesWith((own) => (own.practice.pass = { internal: 40, exam: 35, together: 40 }));
    const { offering, id, code } = await course(w, c(0, 2, 0), undefined, rules);
    const [a, b, low] = w.students;
    await Promise.all([a, b].map((s) => rubric(offering._id, s._id, FULL)));
    // 19 of 50; the least is 20.
    await rubric(offering._id, low._id, { ...FULL, practicePlanning: 2, practiceRecord: 0.5, practiceResult: 0.5 });
    await signInAs(w.admin);
    expect(await lockOffering(form({ offeringId: id }))).toMatchObject({ ok: true, data: { incomplete: 0 } });
    expect((await InternalMark.findOne({ offeringId: id, studentId: low._id }).lean())?.components).toMatchObject({
      practice: 19,
    });
    const blank = (i: number): [number, string, string] => [i, code, ''];
    expect(await refusedFor(send(w, [[0, code, 45], blank(1), blank(2)]))).toEqual([
      'Row 3: practiceexternal is empty: give the mark, or AB.',
    ]);
    expect(await send(w, [[0, code, 45], [1, code, 17], blank(2)])).toMatchObject({ ok: true, data: { rows: 3 } });
    const page = await getExamIntake(w.ids.intakeId, { termId: w.ids.termId, page: 1 });
    expect(page.courses).toMatchObject([{ students: 3, endSem: 3 }]);
    const rows = (await sheetsNow(w)).map((sheet) => sheet?.rows.at(0));
    expect(rows).toMatchObject([
      { pct: 86, grade: 'A+', below: [] },
      // 40.5 + 17 are 58, a B, but 35 % of the exam’s 50 are 17.5.
      { pct: 58, grade: 'F', gradePoint: 0, below: [{ component: 'practice', on: 'exam', least: 17.5 }] },
      { pct: 19, grade: 'F', gradePoint: 0, below: [{ component: 'practice', on: 'internal', least: 20 }] },
    ]);
  });

  it('keep what a mark was when a file puts another in its place', async () => {
    const w = await world();
    const { offering, code } = await course(w, c(0, 2, 0));
    await signInAs(w.admin);
    const given = (first: number): [number, string, number][] => [
      [0, code, first],
      [1, code, 40],
      [2, code, 41],
    ];
    const told = async () =>
      (await AuditLog.find({ action: 'endsem.imported', entityId: w.ids.intakeId }).sort({ _id: 1 }).lean()).map(
        ({ after }) => Object(after).replaced,
      );
    const changed = () => AuditLog.find({ action: 'endsem.changed', offeringId: offering._id }).lean();
    await send(w, given(45));
    await send(w, given(45));
    expect(await changed()).toEqual([]);
    await send(w, given(47));
    expect(await told()).toEqual([0, 0, 1]);
    const mark = (marks: number) => ({ externals: [{ component: 'practice', marks, max: 50, absent: false }] });
    expect(await changed()).toMatchObject([
      { actorId: w.admin._id, entity: 'student', entityId: w.students[0]._id, before: mark(45), after: mark(47) },
    ]);
  });

  it('wait while the batch’s grade sheets are worked out', async () => {
    const w = await world();
    const { id, code } = await course(w, c(0, 2, 0));
    await Offering.updateOne({ _id: id }, { $set: { lockedAt: new Date() } });
    const run = await SyncRun.create({
      kind: 'grade_sheets',
      termId: w.term._id,
      intakeId: w.intake._id,
      status: 'running',
      actorId: w.admin._id,
      startedAt: new Date(),
    });
    await signInAs(w.admin);
    const wait = {
      code: 'CONFLICT',
      message: 'The grade sheets are being worked out. Try again when that has finished.',
    };
    const unlock = () => unlockOffering(form({ offeringId: id, reason: 'A mark needs a correction.' }));
    expect(await send(w, [[0, code, 45]])).toMatchObject(wait);
    expect(await unlock()).toMatchObject(wait);
    expect(await publishGradeSheets(w.ids)).toMatchObject(wait);
    // Asked for again, they are not worked out twice.
    expect(await computeGradeSheets(w.ids)).toMatchObject({ ok: true, data: { started: false } });
    expect(await SyncRun.countDocuments({ kind: 'grade_sheets', intakeId: w.intake._id })).toBe(1);
    await SyncRun.updateOne({ _id: run._id }, { $set: { status: 'succeeded', finishedAt: new Date() } });
    expect(await send(w, [[0, code, 45]])).toMatchObject({ ok: true });
    expect(await unlock()).toMatchObject({ ok: true });
  });

  it('have nothing to lock, to take or to grade before they have any', async () => {
    const w = await world();
    const { id, code } = await course(w, c(0, 2, 0), undefined, null);
    await signInAs(w.admin);
    const why = 'This class has no marking policy yet, so it has no marks to lock.';
    expect(await lockOffering(form({ offeringId: id, overrideReason: REASON }))).toMatchObject({
      code: 'CONFLICT',
      message: why,
    });
    expect(await lockCompleteCourses(w.ids)).toMatchObject({
      code: 'CONFLICT',
      message: 'No class of this batch is ready to lock.',
    });
    // Nor does the worker lock one that has none.
    const run = await SyncRun.create({
      ...{ kind: 'marks_lock', ...w.ids, status: 'running', actorId: w.admin._id },
      ...{ startedAt: new Date(), stats: { rows: 1 } },
    });
    const syncRunId = String(run._id);
    // Nothing is started beside a run that is going.
    expect(await lockCompleteCourses(w.ids)).toMatchObject({
      code: 'CONFLICT',
      message: 'This batch’s courses are being locked. Wait for that to finish.',
    });
    await queueLockOffering({ offeringId: id, syncRunId, actorId: String(w.admin._id) });
    await finished(`lock-${syncRunId}-${id}`);
    expect(await SyncRun.findById(syncRunId).lean()).toMatchObject({ failures: [{ message: why }] });
    expect((await Offering.findById(id).lean())?.lockedAt).toBeUndefined();
    expect(await refusedFor(send(w, [[0, code, 45]]))).toEqual([
      `Row 2: ${code} has no marking policy yet, so nothing says what its exam is out of.`,
    ]);
    for (const sheet of await sheetsNow(w)) {
      expect(sheet).toMatchObject({ status: 'incomplete', missing: [`${code}: no marking policy yet`] });
    }
  });
});

describe('a term in the exam section (M24, J3)', () => {
  it('counts a batch as sent once each class with an exam is in a file made since it was locked', async () => {
    const w = await world();
    const noExam = structuredClone(RULES);
    noExam.theory.externalMax = 0;
    const { id } = await course(w, c(3, 0, 0));
    await course(w, c(3, 0, 0), undefined, noExam);
    // One that belongs to no batch.
    await makeOffering({ termId: w.term._id, credits: c(3, 0, 0), intakeId: null });
    await signInAs(w.admin);
    const sent = async (lockedAt: string, lastPushedAt: string | null) => {
      const at = { lockedAt: new Date(lockedAt), lastPushedAt: lastPushedAt && new Date(lastPushedAt) };
      await Offering.updateOne({ _id: id }, { $set: at });
      const { totals, rows } = await getExamsTerm(w.ids.termId, 1);
      expect(totals).toMatchObject({ intakes: 1, classes: 2, locked: 1, sent: rows[0].sent ? 1 : 0, due: 3 });
      return rows[0].sent;
    };
    expect(await sent('2026-12-01T10:00:00Z', null)).toBe(false);
    expect(await sent('2026-12-01T10:00:00Z', '2026-12-01T10:00:01Z')).toBe(true);
    // Unlocked and locked again, it waits for a new file.
    expect(await sent('2026-12-02T10:00:00Z', '2026-12-01T10:00:01Z')).toBe(false);
  });

  it('counts a batch without any exam once all its classes are locked', async () => {
    const w = await world();
    const noExam = structuredClone(RULES);
    noExam.theory.externalMax = 0;
    const classes = [await course(w, c(3, 0, 0), undefined, noExam), await course(w, c(3, 0, 0), undefined, noExam)];
    await signInAs(w.admin);
    const over = async () => {
      const { totals, rows } = await getExamsTerm(w.ids.termId, 1);
      return [totals.sent, totals.back, rows[0].sent, rows[0].back];
    };
    expect(await over()).toEqual([0, 0, false, false]);
    await Offering.updateOne({ _id: classes[0].id }, { $set: { lockedAt: new Date() } });
    expect(await over()).toEqual([0, 0, false, false]);
    await Offering.updateOne({ _id: classes[1].id }, { $set: { lockedAt: new Date() } });
    expect(await over()).toEqual([1, 1, true, true]);
  });
});

describe('exam marks typed on the page (M24, J3)', () => {
  const ALL = { theory: 30, practice: 40 };
  // A locked class with a theory and a practical exam, whose students have these internal marks.
  async function locked(w: World, internals: { theory: number; practice: number }[] = [ALL, ALL, ALL], rules = RULES) {
    const made = await course(w, c(2, 1, 0), undefined, rules);
    await Offering.updateOne({ _id: made.id }, { $set: { lockedAt: new Date() } });
    await InternalMark.insertMany(
      w.students.map((s, i) => ({
        offeringId: made.offering._id,
        studentId: s._id,
        components: internals[i],
        complete: true,
        parts: [],
        trend: 'insufficient',
        computedAt: new Date(),
      })),
    );
    return made;
  }
  const PAPERS = [
    { key: 'theory', max: 60 },
    { key: 'practice', max: 50 },
  ] as const;
  type Boxes = Record<(typeof PAPERS)[number]['key'], string[]>;
  // What the boxes of the class's page say, one of its students after the other.
  const opened = async (w: World, offeringId: string): Promise<Boxes> => {
    const rows = (await getExamGrid(offeringId, 1))?.rows ?? [];
    const under = (key: string) =>
      w.students.map((s) => String(rows.find((row) => row.id === String(s._id))?.marks[key] ?? ''));
    return { theory: under('theory'), practice: under('practice') };
  };
  // One page of the class, opened just before unless it says what it was opened with.
  const type = async (w: World, offeringId: string, boxes: Boxes, was?: Boxes) => {
    const before = was ?? (await opened(w, offeringId));
    const lines = (from: Boxes) => w.students.map((_, i) => PAPERS.map(({ key }) => from[key][i]));
    return saveExamMarks(form({ offeringId, ...marksPage(PAPERS, w.students, lines(boxes), lines(before)) }));
  };
  const box = (w: World, i: number, component: string) => `mark-${String(w.students[i]._id)}-${component}`;
  const marksOf = async (w: World, offeringId: string) => {
    const rows = await EndSemMark.find({ offeringId }).lean();
    return w.students.map((s) => rows.find((row) => row.studentId.equals(s._id)) ?? null);
  };
  const changes = (offeringId: string) =>
    AuditLog.find({ action: 'endsem.changed', offeringId }).sort({ _id: 1 }).lean();
  const sheetsNow = async (w: World) => {
    expect(await computeGradeSheets(w.ids)).toMatchObject({ ok: true, data: { started: true } });
    const run = await SyncRun.findOne({ kind: 'grade_sheets', intakeId: w.intake._id }).sort({ startedAt: -1 }).lean();
    await finished(`gs-${String(run?._id)}`);
    return Promise.all(w.students.map((s) => GradeSheet.findOne({ termId: w.term._id, studentId: s._id }).lean()));
  };
  const exam = (component: string, marks: number | null, max: number) => ({
    component,
    marks,
    max,
    absent: marks === null,
  });

  it('are kept one paper at a time, and nothing is graded before both are here', async () => {
    const w = await world();
    const { id, code, offering } = await locked(w);
    await signInAs(w.admin);
    const term = () => getExamsTerm(w.ids.termId, 1);
    const grid = () => getExamGrid(id, 1);
    expect(await grid()).toMatchObject({
      papers: [
        { component: 'theory', max: 60 },
        { component: 'practice', max: 50 },
      ],
      rows: w.students.map((s) => ({ id: String(s._id), rollNo: s.rollNo, kept: false, marks: {} })),
      total: 3,
    });
    expect(await type(w, id, { theory: ['41.5', 'ab', ''], practice: ['44', '', ''] })).toMatchObject({ ok: true });
    expect(await computeQueue().getJob(`att-${id}`)).toBeDefined();
    const [a, b, none] = await marksOf(w, id);
    expect(a).toMatchObject({ whole: true, source: 'typed', syncRunId: null });
    expect(a?.externals).toMatchObject([exam('theory', 41.5, 60), exam('practice', 44, 50)]);
    expect(b).toMatchObject({ whole: false, externals: [exam('theory', null, 60)] });
    expect(none).toBeNull();
    expect((await grid())?.rows.map((row) => row.marks)).toEqual([
      { theory: 41.5, practice: 44 },
      { theory: 'AB' },
      {},
    ]);
    // Only the first student's are all here.
    const batch = () => getExamIntake(w.ids.intakeId, { termId: w.ids.termId, page: 1 });
    expect((await batch()).courses).toMatchObject([{ endSem: 1, students: 3 }]);
    expect(await term()).toMatchObject({ totals: { back: 0 }, rows: [{ marks: { done: 1, of: 3 } }] });
    // 30 + 41.5 and 40 + 44, weighted 2 to 1, are 75.67, so 76.
    const sheets = await sheetsNow(w);
    expect(sheets[0]).toMatchObject({ status: 'draft', rows: [{ pct: 76, grade: 'A' }] });
    expect(sheets.slice(1)).toMatchObject([
      { status: 'incomplete', missing: [`${code}: no practical external mark`] },
      { status: 'incomplete', missing: [`${code}: no end-semester marks`] },
    ]);

    expect(await type(w, id, { theory: ['42', 'AB', '50'], practice: ['44', '30', '25'] })).toMatchObject({ ok: true });
    expect(await term()).toMatchObject({ totals: { back: 1 }, rows: [{ marks: { done: 3, of: 3 } }] });
    expect(await GradeSheet.findOne({ termId: w.term._id, studentId: w.students[0]._id }).lean()).toMatchObject({
      status: 'incomplete',
      missing: ['End-semester marks changed after these were worked out.'],
    });
    const [one, two, three] = w.students.map((s) => s._id);
    const [first, second] = [exam('theory', 41.5, 60), exam('practice', 44, 50)];
    expect(await changes(id)).toMatchObject([
      { entityId: one, actorId: w.admin._id, before: { externals: [] }, after: { externals: [first, second] } },
      { entityId: two, before: { externals: [] }, after: { externals: [exam('theory', null, 60)] } },
      {
        entityId: one,
        before: { externals: [first, second] },
        after: { externals: [exam('theory', 42, 60), second] },
      },
      {
        entityId: two,
        before: { externals: [exam('theory', null, 60)] },
        after: { externals: [exam('theory', null, 60), exam('practice', 30, 50)] },
      },
      { entityId: three, before: { externals: [] } },
    ]);
    // What is the same is not written again, and a box that is emptied takes its mark away.
    const same = { theory: ['42', 'ab', '50'], practice: ['44.00', '30', '25'] };
    const written = await marksOf(w, id);
    expect(await type(w, id, same)).toMatchObject({ ok: true });
    expect(await marksOf(w, id)).toEqual(written);
    expect(await changes(id)).toHaveLength(5);
    expect(await type(w, id, { theory: ['42', '', ''], practice: ['44', '30', ''] })).toMatchObject({ ok: true });
    expect(await marksOf(w, id)).toMatchObject([
      { whole: true },
      { whole: false, externals: [exam('practice', 30, 50)] },
      null,
    ]);
    expect((await changes(id)).slice(5)).toMatchObject([
      { entityId: two },
      { entityId: three, after: { externals: [] } },
    ]);
    // A file takes their place, whole.
    const file = `rollno,coursecode,termcode,theoryexternal,practiceexternal,projectexternal\n${w.students[1].rollNo},${code},${w.term.code},33,30,`;
    expect(await importEndSem(form({ ...w.ids, file: csvFile(file) }))).toMatchObject({ ok: true });
    expect(await EndSemMark.findOne({ offeringId: offering._id, studentId: two }).lean()).toMatchObject({
      whole: true,
      source: 'csv',
    });
  });

  it('say at each box what is wrong with it, and then save none', async () => {
    const w = await world();
    const { id } = await locked(w);
    await signInAs(w.admin);
    const words = ['Type a mark with at most two decimals, or AB.'];
    expect(await type(w, id, { theory: ['61', '45', 'absent'], practice: ['50', '7.125', ''] })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: {
        [box(w, 0, 'theory')]: ['This paper is out of 60.'],
        [box(w, 2, 'theory')]: words,
        [box(w, 1, 'practice')]: words,
      },
    });
    expect(await EndSemMark.countDocuments({ offeringId: id })).toBe(0);
    expect(await changes(id)).toEqual([]);
  });

  it('wait for none of whoever is below the least internal marks', async () => {
    const w = await world();
    const rules = structuredClone(RULES);
    rules.practice.pass = { internal: 40, exam: 35, together: null };
    // 19 of 50; the least is 20.
    const { id } = await locked(w, [ALL, ALL, { theory: 30, practice: 19 }], rules);
    await signInAs(w.admin);
    expect((await getExamGrid(id, 1))?.rows.map((row) => row.kept)).toEqual([false, false, true]);
    expect(await type(w, id, { theory: ['40', '41', ''], practice: ['30', '31', ''] })).toMatchObject({ ok: true });
    expect(await marksOf(w, id)).toMatchObject([{ whole: true }, { whole: true }, { whole: true, externals: [] }]);
    // No mark of theirs has changed, so nothing is kept of them.
    expect(await changes(id)).toHaveLength(2);
    expect(await getExamsTerm(w.ids.termId, 1)).toMatchObject({ totals: { back: 1 } });
    expect((await sheetsNow(w))[2]).toMatchObject({ status: 'draft', rows: [{ grade: 'F' }] });
  });

  it('change none of a published grade sheet, and a late one beside it is still taken', async () => {
    const w = await world();
    const { id } = await locked(w);
    await signInAs(w.admin);
    await type(w, id, { theory: ['40', '41', ''], practice: ['30', '31', ''] });
    await sheetsNow(w);
    expect(await publishGradeSheets(w.ids)).toMatchObject({ ok: true, data: { published: 2 } });
    const before = await marksOf(w, id);
    expect(await type(w, id, { theory: ['40', '41', '42'], practice: ['30', '32', '33'] })).toMatchObject({
      code: 'CONFLICT',
      message: 'Nothing was saved, as some of these grade sheets are published.',
      fieldErrors: {
        [box(w, 1, 'practice')]: ['This grade sheet is published. Unpublish the batch’s grade sheets first.'],
      },
    });
    expect(await marksOf(w, id)).toEqual(before);
    expect(await type(w, id, { theory: ['40', '41', '42'], practice: ['30', '31', '33'] })).toMatchObject({ ok: true });
    expect((await marksOf(w, id))[2]).toMatchObject({ whole: true });
    expect(await GradeSheet.countDocuments({ termId: w.term._id, status: 'published' })).toBe(2);
  });

  it('are taken for a locked class alone, as its page showed it, and not while sheets are worked out', async () => {
    const w = await world();
    const { id, offering } = await locked(w);
    await signInAs(w.admin);
    const page = { theory: ['40', '41', '42'], practice: ['30', '31', '32'] };
    const conflict = (message: string) => ({ code: 'CONFLICT', message: expect.stringContaining(message) });
    // A page from when it had an exam of a project too.
    const three = marksPage(
      [...PAPERS, { key: 'project', max: 50 }],
      w.students,
      w.students.map(() => ['40', '30', '20']),
    );
    expect(await saveExamMarks(form({ offeringId: id, ...three }))).toMatchObject({
      code: 'VALIDATION',
      message: expect.stringContaining('marks have changed since you opened the page'),
    });
    const run = await SyncRun.create({
      kind: 'grade_sheets',
      termId: w.term._id,
      intakeId: w.intake._id,
      status: 'running',
      startedAt: new Date(),
    });
    expect(await type(w, id, page)).toMatchObject(conflict('being worked out'));
    await SyncRun.deleteOne({ _id: run._id });
    await Enrollment.updateOne({ offeringId: id, studentId: w.students[1]._id }, { $set: { status: 'dropped' } });
    expect(await type(w, id, page)).toMatchObject(conflict('class list has changed'));
    expect((await getExamGrid(id, 1))?.total).toBe(2);
    await Enrollment.updateOne({ offeringId: id, studentId: w.students[1]._id }, { $set: { status: 'active' } });
    await Offering.updateOne({ _id: offering._id }, { $unset: { lockedAt: 1 } });
    expect(await getExamGrid(id, 1)).toBeNull();
    expect(await type(w, id, page)).toMatchObject(conflict('Lock this class’s internal marks first.'));
    expect(await EndSemMark.countDocuments({ offeringId: id })).toBe(0);
    await Offering.updateOne({ _id: offering._id }, { $set: { lockedAt: new Date() } });
    expect(await type(w, id, page)).toMatchObject({ ok: true });
    expect(await EndSemMark.countDocuments({ offeringId: id })).toBe(3);
    // One that ends without an exam has nothing to type.
    const rules = structuredClone(RULES);
    for (const kind of [rules.theory, rules.practice]) kind.externalMax = 0;
    expect(await getExamGrid((await locked(w, undefined, rules)).id, 1)).toBeNull();
  });

  const given = async (w: World, offeringId: string) =>
    (await marksOf(w, offeringId)).map((row) => row?.externals.map((one) => one.marks) ?? []);

  it('bring back nothing that has changed since the page was opened', async () => {
    const w = await world();
    const { id, code } = await locked(w);
    await signInAs(w.admin);
    const empty = await opened(w, id);
    await type(w, id, { theory: ['41', '42', ''], practice: ['31', '32', ''] });
    // The page of somebody else is still the empty one: they type the third student's marks.
    expect(await type(w, id, { theory: ['', '', '43'], practice: ['', '', '33'] }, empty)).toMatchObject({ ok: true });
    expect(await given(w, id)).toEqual([
      [41, 31],
      [42, 32],
      [43, 33],
    ]);
    // 41 is put right to 57 while another page still says 41.
    const old = await opened(w, id);
    await type(w, id, { ...old, theory: ['57', '42', '43'] });
    expect(await type(w, id, { ...old, practice: ['31', '32', '34'] }, old)).toMatchObject({ ok: true });
    const now = [
      [57, 31],
      [42, 32],
      [43, 34],
    ];
    expect(await given(w, id)).toEqual(now);
    expect(await type(w, id, { ...old, theory: ['45', '42', '43'] }, old)).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { [box(w, 0, 'theory')]: ['Changed to 57 meanwhile. Type 57 to go on, or reload the page.'] },
    });
    expect(await given(w, id)).toEqual(now);
    // What a file brought stays as well.
    const lines = w.students.map((s) => `${s.rollNo},${code},${w.term.code},50,40,`);
    const file = ['rollno,coursecode,termcode,theoryexternal,practiceexternal,projectexternal', ...lines].join('\n');
    expect(await importEndSem(form({ ...w.ids, file: csvFile(file) }))).toMatchObject({ ok: true });
    expect(await type(w, id, old, old)).toMatchObject({ ok: true });
    expect(await given(w, id)).toEqual(lines.map(() => [50, 40]));
  });

  it('are all kept when two pages are saved at the same moment', async () => {
    const w = await world();
    const { id } = await locked(w);
    await signInAs(w.admin);
    const empty = await opened(w, id);
    const pages = [
      { theory: ['41', '', '43'], practice: ['', '', ''] },
      { theory: ['', '', ''], practice: ['31', '32', ''] },
    ];
    expect(await Promise.all(pages.map((page) => type(w, id, page, empty)))).toMatchObject([
      { ok: true },
      { ok: true },
    ]);
    expect(await given(w, id)).toEqual([[41, 31], [32], [43]]);
  });

  it('are taken out of what the paper is out of, and not out of what it was when the page was opened', async () => {
    const w = await world();
    const { id, offering } = await locked(w);
    await signInAs(w.admin);
    const page = await opened(w, id);
    await Offering.updateOne({ _id: offering._id }, { $set: { 'policy.rules.theory.paperMax': 100 } });
    expect(await type(w, id, { ...page, theory: ['45', '', ''] }, page)).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { [box(w, 0, 'theory')]: ['This paper is out of 100 now, not 60. Reload the page.'] },
    });
    expect(await EndSemMark.countDocuments({ offeringId: id })).toBe(0);
  });

  it('are waited for by who may sit the exam when the class is locked again', async () => {
    const w = await world();
    const rules = structuredClone(FIRST_RULES);
    rules.theory.parts[0].source = 'entered';
    // 16 of 40 in theory, and 20 of 50 in the practical.
    for (const kind of [rules.theory, rules.practice]) kind.pass = { ...kind.pass, internal: 40 };
    const { id, offering } = await course(w, c(2, 1, 0), undefined, rules);
    const [[theory], [lab]] = [rules.theory.parts, rules.practice.parts];
    const internals = (marks: number[]) =>
      Promise.all(
        w.students.flatMap((s, i) => [
          RubricMark.updateOne(
            { offeringId: offering._id, studentId: s._id, component: 'theory' },
            { $set: { criteria: { [theory.key]: marks[i] }, updatedBy: w.admin._id } },
            { upsert: true },
          ),
          RubricMark.updateOne(
            { offeringId: offering._id, studentId: s._id, component: 'practice' },
            { $set: { criteria: { [lab.key]: 40 }, updatedBy: w.admin._id } },
            { upsert: true },
          ),
        ]),
      );
    const wholes = async () => (await marksOf(w, id)).map((row) => row?.whole);
    const back = async () =>
      (await getExamIntake(w.ids.intakeId, { termId: w.ids.termId, page: 1 })).courses.map((one) => one.endSem);
    await signInAs(w.admin);
    await internals([30, 30, 15]);
    expect(await lockOffering(form({ offeringId: id }))).toMatchObject({ ok: true });
    // The second student's practical mark is still to come; the third may not sit the exam.
    expect(await type(w, id, { theory: ['45', '41', ''], practice: ['35', '', ''] })).toMatchObject({ ok: true });
    expect([await wholes(), await back()]).toEqual([[true, false, true], [2]]);
    // Two marks were the wrong way round: now it is the second who may not.
    expect(await unlockOffering(form({ offeringId: id, reason: 'Two marks were exchanged.' }))).toMatchObject({
      ok: true,
    });
    await internals([30, 15, 30]);
    expect(await lockOffering(form({ offeringId: id }))).toMatchObject({ ok: true });
    expect([await wholes(), await back()]).toEqual([[true, true, false], [2]]);
  });

  it('are counted for those who are in the class, not for who has left it', async () => {
    const w = await world();
    const { id } = await locked(w);
    await signInAs(w.admin);
    await type(w, id, { theory: ['41', '42', ''], practice: ['31', '32', ''] });
    await Enrollment.updateOne({ offeringId: id, studentId: w.students[0]._id }, { $set: { status: 'dropped' } });
    const { courses } = await getExamIntake(w.ids.intakeId, { termId: w.ids.termId, page: 1 });
    expect(courses).toMatchObject([{ endSem: 1, students: 2 }]);
    expect(await getExamsTerm(w.ids.termId, 1)).toMatchObject({
      totals: { back: 0 },
      rows: [{ back: false, marks: { done: 1, of: 2 } }],
    });
  });

  it('wait, as every other change does, for the grade sheets that are asked for in the same moment', async () => {
    const w = await world();
    const { id, code } = await locked(w);
    await signInAs(w.admin);
    const page = { theory: ['40', '41', '42'], practice: ['30', '31', '32'] };
    await type(w, id, page);
    await sheetsNow(w);
    const file = `rollno,coursecode,termcode,theoryexternal,practiceexternal,projectexternal\n${w.students[0].rollNo},${code},${w.term.code},50,30,`;
    for (const change of [
      () => type(w, id, { ...page, theory: ['50', '41', '42'] }),
      () => importEndSem(form({ ...w.ids, file: csvFile(file) })),
      () => unlockOffering(form({ offeringId: id, reason: 'A mark needs a correction.' })),
      () => publishGradeSheets(w.ids),
    ]) {
      const run = new SyncRun({ kind: 'grade_sheets', ...w.ids, status: 'running', startedAt: new Date() });
      meanwhile(() => run.save());
      expect(await change()).toMatchObject({
        code: 'CONFLICT',
        message: 'The grade sheets are being worked out. Try again when that has finished.',
      });
      await run.deleteOne();
    }
    expect((await given(w, id))[0]).toEqual([40, 30]);
    expect((await Offering.findById(id).lean())?.lockedAt).toBeInstanceOf(Date);
    expect(await GradeSheet.countDocuments({ termId: w.term._id, status: 'draft' })).toBe(3);
  });

  it('are on the grade sheets that are asked for while they are being saved', async () => {
    const w = await world();
    const { id } = await locked(w);
    await signInAs(w.admin);
    const page = { theory: ['21', '41', '42'], practice: ['30', '31', '32'] };
    await type(w, id, page);
    // 21 is put right to 51. Before that is written, somebody asks for the sheets, and there is time to work them out.
    const write = EndSemMark.bulkWrite.bind(EndSemMark);
    const asked: ReturnType<typeof computeGradeSheets>[] = [];
    vi.spyOn(EndSemMark, 'bulkWrite').mockImplementationOnce(async (...args: Parameters<typeof write>) => {
      asked.push(computeGradeSheets(w.ids));
      await new Promise((done) => setTimeout(done, 300));
      return write(...args);
    });
    expect(await type(w, id, { ...page, theory: ['51', '41', '42'] })).toMatchObject({ ok: true });
    expect(await Promise.all(asked)).toMatchObject([{ ok: true, data: { started: true } }]);
    const run = await SyncRun.findOne({ kind: 'grade_sheets', intakeId: w.intake._id }).lean();
    await finished(`gs-${String(run?._id)}`);
    expect(await GradeSheet.findOne({ termId: w.term._id, studentId: w.students[0]._id }).lean()).toMatchObject({
      status: 'draft',
      rows: [
        {
          components: [
            { component: 'theory', external: 51 },
            { component: 'practice', external: 30 },
          ],
        },
      ],
    });
  });
});

describe('the marks of a part of the university (M24, J6)', () => {
  // Two batches that sit one term, each of a department and a school of its own, with a class, a sheet that is ready and
  // one that is published.
  async function twoParts() {
    const [mine, other] = [await world(), await world()];
    const parts = [mine, { ...other, term: mine.term, ids: { ...other.ids, termId: mine.ids.termId } }].map(
      async (w) => {
        const code = `P${w.intake.startYear}`;
        const school = await School.create({ code, name: `School ${code}` });
        const department = await Department.create({ code, name: `Department ${code}`, schoolId: school._id });
        const { _id: programId } = await makeProgram({ departmentId: department._id });
        await w.intake.set({ programId }).save();
        const made = await course(w, c(0, 2, 0));
        await Offering.updateOne({ _id: made.id }, { $set: { departmentId: department._id } });
        await Promise.all(w.students.map((s) => rubric(made.offering._id, s._id, FULL)));
        const [ready, published] = w.students;
        const sheet = {
          termId: w.term._id,
          intakeId: w.intake._id,
          programId,
          rows: [],
          credits: 0,
          computedAt: new Date(),
        };
        await GradeSheet.create({ ...sheet, studentId: ready._id, status: 'draft' });
        await GradeSheet.create({ ...sheet, studentId: published._id, status: 'published' });
        return { ...w, school, department, made };
      },
    );
    return Promise.all(parts);
  }
  type Part = Awaited<ReturnType<typeof twoParts>>[number];
  // The exam mark of the class's third student, whose sheet is not published.
  const typed = (w: Part) =>
    form({ offeringId: w.made.id, ...marksPage([{ key: 'practice', max: 50 }], [w.students[2]], [['39']]) });

  it('are seen by its Dean and its Head of department, who change none of them and find no other', async () => {
    const [mine, other] = await twoParts();
    const people = [
      await makeUser({ presets: ['dean'], schoolId: mine.school._id }),
      await makeUser({ presets: ['hod'], departmentId: mine.department._id }),
    ];
    for (const person of people) {
      await signInAs(person);
      expect(await getExamsTerm(mine.ids.termId, 1)).toMatchObject({
        canManage: false,
        // A sheet for two of the three, as one who is in no class gets none.
        totals: { intakes: 1, classes: 1, locked: 0, sent: 0, back: 0, published: 1, due: 2 },
        rows: [{ id: mine.ids.intakeId, classes: 1, sent: false, marks: { done: 0, of: 3 } }],
        total: 1,
      });
      const [batch, sheet] = [
        (w: Part) => getExamIntake(w.ids.intakeId, { termId: w.ids.termId, page: 1 }),
        (w: Part) => getIntakeSheet(w.ids.intakeId, String(w.students[0]._id), w.ids.termId),
      ];
      expect(await batch(mine)).toMatchObject({
        canManage: false,
        courses: [{ id: mine.made.id }],
        sheets: { due: 2 },
      });
      expect(await sheet(mine)).toMatchObject({ student: { rollNo: mine.students[0].rollNo } });
      await expect(batch(other)).rejects.toThrow(NOT_FOUND);
      await expect(sheet(other)).rejects.toThrow(NOT_FOUND);
      expect(await lockOffering(form({ offeringId: mine.made.id }))).toMatchObject({ code: 'FORBIDDEN' });
      expect(await saveExamMarks(typed(mine))).toMatchObject({ code: 'FORBIDDEN' });
      expect(await ask(mine)).toMatchObject({ code: 'FORBIDDEN' });
    }
    // Locked, the class has exam marks to type, but not by them.
    await Offering.updateOne({ _id: mine.made.id }, { $set: { lockedAt: new Date() } });
    for (const person of people) {
      await signInAs(person);
      expect(await getExamGrid(mine.made.id, 1)).toBeNull();
    }
    await signInAs(mine.admin);
    expect(await getExamsTerm(mine.ids.termId, 1)).toMatchObject({
      canManage: true,
      totals: { intakes: 2, classes: 2, locked: 1, published: 2, due: 4 },
      total: 2,
    });
    expect(await getExamGrid(mine.made.id, 1)).toMatchObject({ total: 3 });
    // Who sees nobody's marks is sent home.
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(getExamsTerm(mine.ids.termId, 1)).rejects.toThrow('NEXT_REDIRECT');
  });

  it('are kept by whoever keeps those of its department, who changes nothing of another', async () => {
    const [mine, other] = await twoParts();
    const officer = await makeUser({ presets: [] });
    const role = await Role.create({
      name: `Exam officer ${n}`,
      description: 'Keeps the marks of a department',
      permissions: ['evaluation.manage'],
      createdBy: officer._id,
    });
    const scope = { schoolIds: [], departmentIds: [mine.department._id], batchIds: [] };
    await Membership.updateOne({ userId: officer._id }, { $set: { roleIds: [role._id], scope } });
    await signInAs(officer);
    const reason = 'A mark needs a correction.';
    const file = (w: Part) => {
      const rows = w.students.slice(2).map((s) => `${s.rollNo},${w.made.code},${w.term.code},,40,`);
      const head = 'rollno,coursecode,termcode,theoryexternal,practiceexternal,projectexternal';
      return csvFile([head, ...rows].join('\n'));
    };
    const steps: ((w: Part) => Promise<unknown>)[] = [
      (w) => lockOffering(form({ offeringId: w.made.id })),
      (w) => saveExamMarks(typed(w)),
      (w) => unlockOffering(form({ offeringId: w.made.id, reason })),
      (w) => lockCompleteCourses(w.ids),
      (w) => importEndSem(form({ ...w.ids, file: file(w) })),
      (w) => publishGradeSheets(w.ids),
      (w) => unpublishGradeSheets(form({ ...w.ids, reason })),
      (w) => computeGradeSheets(w.ids),
    ];

    const stored = () =>
      Promise.all([
        Offering.find({ _id: other.made.id }).lean(),
        GradeSheet.find({ intakeId: other.intake._id }).sort({ _id: 1 }).lean(),
        SyncRun.countDocuments({ intakeId: other.intake._id }),
      ]);
    const was = await stored();
    for (const step of steps) expect(await step(other)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await ask(other)).toMatchObject({ code: 'FORBIDDEN' });
    expect(await stored()).toEqual(was);

    for (const step of steps) expect(await step(mine)).toMatchObject({ ok: true });
    const run = await SyncRun.findOne({ kind: 'grade_sheets', intakeId: mine.intake._id }).lean();
    await finished(`gs-${String(run?._id)}`);
    expect((await getExamIntake(mine.ids.intakeId, { termId: mine.ids.termId, page: 1 })).canManage).toBe(true);
    // Both classes locked, the marks of one can be typed.
    await Offering.updateMany({ _id: { $in: [mine.made.id, other.made.id] } }, { $set: { lockedAt: new Date() } });
    expect(await getExamGrid(mine.made.id, 1)).toMatchObject({ total: 3 });
    expect(await getExamGrid(other.made.id, 1)).toBeNull();
  });
});
