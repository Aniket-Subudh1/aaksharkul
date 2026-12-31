import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import type { Types } from 'mongoose';
import {
  computeGradeSheets,
  importEndSem,
  lockCompleteCourses,
  lockOffering,
  publishGradeSheets,
  unlockOffering,
  unpublishGradeSheets,
} from '@/app/(app)/admin/exams/actions';
import { GET as exportInternalMarks } from '@/app/api/exports/internal-marks/route';
import { getExamIntake, getExamsTerm, getIntakeSheet, getMyResults } from '@/lib/data/exams';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { Department } from '@/lib/models/department';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { Enrollment } from '@/lib/models/enrollment';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { InternalMark } from '@/lib/models/internal-mark';
import { Notification } from '@/lib/models/notification';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Role } from '@/lib/models/role';
import { RubricMark } from '@/lib/models/rubric-mark';
import { School } from '@/lib/models/school';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { User } from '@/lib/models/user';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import type { MarkingRules } from '@/lib/schemas/marking';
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
  newId,
  RULES,
  signInAs,
} from '../factories';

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
const csvFile = (text: string) => new File([text], 'marks.csv', { type: 'text/csv' });
const exported = async (w: World) =>
  exportInternalMarks(
    new Request(`http://localhost/api/exports/internal-marks?termId=${w.ids.termId}&intakeId=${w.ids.intakeId}`),
  );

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

  it('locks every complete course of the batch in the worker and says which it left', async () => {
    const w = await world();
    const done = await course(w, c(0, 2, 0));
    const open = await course(w, c(0, 2, 0));
    await Promise.all(w.students.map((s) => rubric(done.offering._id, s._id, FULL)));
    await rubric(open.offering._id, w.students[0]._id, FULL);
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
    expect(await lockCompleteCourses(w.ids)).toMatchObject({ ok: true, data: { queued: 1 } });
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
    expect((await exported(w)).status).toBe(404);
    await signInAs(w.admin);
    expect((await exported(w)).status).toBe(400);
    await lockOffering(form({ offeringId: locked.id }));
    const response = await exported(w);
    expect(response.headers.get('Content-Disposition')).toMatch(
      /^attachment; filename="internal-marks-2026-odd-\d+-b-tech-cse-\d+\.csv"$/,
    );
    const lines = (await response.text()).split('\r\n');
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
    const lines = (await (await exported(w)).text()).split('\r\n');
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
    const [head, ...lines] = (await (await exported(w)).text()).split('\r\n');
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
    const nothing = await exported(w);
    expect([nothing.status, await nothing.text()]).toEqual([
      400,
      'None of the locked courses has an exam, so there is nothing to send.',
    ]);
    await lockOffering(form({ offeringId: big.id }));
    const file = await (await exported(w)).text();
    expect(file).toContain(big.code);
    expect(file).not.toContain(lab.code);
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
    expect(await lockCompleteCourses(w.ids)).toMatchObject({ ok: true, data: { queued: 1 } });
    const run = await SyncRun.findOne({ kind: 'marks_lock', intakeId: w.intake._id }).lean();
    await finished(`lock-${String(run?._id)}-${id}`);
    expect(await SyncRun.findById(run?._id).lean()).toMatchObject({ failures: [{ message: why }] });
    expect((await Offering.findById(id).lean())?.lockedAt).toBeUndefined();
    expect(await refusedFor(send(w, [[0, code, 45]]))).toEqual([
      `Row 2: ${code} has no marking policy yet, so nothing says what its exam is out of.`,
    ]);
    for (const sheet of await sheetsNow(w)) {
      expect(sheet).toMatchObject({ status: 'incomplete', missing: [`${code}: no marking policy yet`] });
    }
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
        totals: { intakes: 1, courses: 1, locked: 0, ready: 1, published: 1 },
        rows: [{ id: mine.ids.intakeId, courses: 1 }],
        total: 1,
      });
      const [batch, sheet] = [
        (w: Part) => getExamIntake(w.ids.intakeId, { termId: w.ids.termId, page: 1 }),
        (w: Part) => getIntakeSheet(w.ids.intakeId, String(w.students[0]._id), w.ids.termId),
      ];
      expect(await batch(mine)).toMatchObject({ canManage: false, courses: [{ id: mine.made.id }] });
      expect(await sheet(mine)).toMatchObject({ student: { rollNo: mine.students[0].rollNo } });
      await expect(batch(other)).rejects.toThrow(NOT_FOUND);
      await expect(sheet(other)).rejects.toThrow(NOT_FOUND);
      expect(await lockOffering(form({ offeringId: mine.made.id }))).toMatchObject({ code: 'FORBIDDEN' });
      expect((await exported(mine)).status).toBe(404);
    }
    await signInAs(mine.admin);
    expect(await getExamsTerm(mine.ids.termId, 1)).toMatchObject({
      canManage: true,
      totals: { intakes: 2, courses: 2, ready: 2, published: 2 },
      total: 2,
    });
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
    expect((await exported(other)).status).toBe(404);
    expect(await stored()).toEqual(was);

    for (const step of steps) expect(await step(mine)).toMatchObject({ ok: true });
    const run = await SyncRun.findOne({ kind: 'grade_sheets', intakeId: mine.intake._id }).lean();
    await finished(`gs-${String(run?._id)}`);
    expect((await getExamIntake(mine.ids.intakeId, { termId: mine.ids.termId, page: 1 })).canManage).toBe(true);
  });
});
