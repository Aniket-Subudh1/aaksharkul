'use server';

import { refresh } from 'next/cache';
import { isDeepStrictEqual } from 'node:util';
import mongoose, { Types, type ClientSession } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit, writeAudits } from '@/lib/audit';
import { canAtRun, intakeInScope } from '@/lib/auth/access';
import type { Viewer } from '@/lib/auth/session';
import { getExamIntake, STALE_RUN_MS } from '@/lib/data/exams';
import { lockOffering as lock, NO_POLICY } from '@/lib/data/locks';
import { notify } from '@/lib/data/notify';
import { db } from '@/lib/db';
import { checkEndSemRow, formatCsvErrors, parseEndSemCsv } from '@/lib/domain/csv';
import { barred, paperMaxima, papersOf, typedExams, type External } from '@/lib/domain/grades';
import { markingOf } from '@/lib/domain/marking';
import { eitherWay, holderOf } from '@/lib/domain/student-id';
import { AppError, csvRejected } from '@/lib/errors';
import { Course } from '@/lib/models/course';
import { EndSemMark, type EndSemMarkDoc } from '@/lib/models/end-sem-mark';
import { Enrollment } from '@/lib/models/enrollment';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { Intake } from '@/lib/models/intake';
import { InternalMark } from '@/lib/models/internal-mark';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { queueAttainment, queueGradeSheets, queueInternalMarks, queueLockOffering } from '@/lib/queue';
import {
  IntakeTerm,
  ImportEndSem,
  LockOffering,
  UnlockOffering,
  UnpublishGradeSheets,
  type Component,
} from '@/lib/schemas/exams';
import { SaveExamMarks } from '@/lib/schemas/marks';

// M08: the exam section's batch page, /exams/<intakeId> (decision 1, mock-ups E1 B–E4). M24: for whoever keeps the
// marks of that part of the university; a batch or a class of another part is not there for them.

async function intakeTerm(viewer: Viewer, termId: string, intakeId: string) {
  await db();
  const [term, intake] = await Promise.all([
    Term.findById(termId, { code: 1, name: 1 }).lean(),
    intakeInScope(viewer, 'evaluation.manage', intakeId),
  ]);
  if (!term || !intake) throw new AppError('NOT_FOUND', 'That batch or term no longer exists.');
  return { term, intake };
}

async function theirClass(viewer: Viewer, offeringId: string) {
  await db();
  const offering = await Offering.findById(offeringId, {
    lockedAt: 1,
    courseId: 1,
    termId: 1,
    intakeId: 1,
    departmentId: 1,
    credits: 1,
    policy: 1,
  }).lean();
  if (!offering || !(await canAtRun(viewer, 'evaluation.manage', offering))) {
    throw new AppError('NOT_FOUND', 'Course not found.');
  }
  return offering;
}

type Id = Types.ObjectId | string | null | undefined;

// A run of `kind` for the batch and term that is still going (one that has not moved for 2 hours has stopped).
const running = (kind: 'marks_lock' | 'grade_sheets', termId: Id, intakeId: Id, session: ClientSession | null = null) =>
  SyncRun.exists({
    kind,
    termId,
    intakeId,
    status: 'running',
    updatedAt: { $gt: new Date(Date.now() - STALE_RUN_MS) },
  }).session(session);

// The grade sheets of a batch are worked out from marks that stay as they are meanwhile. Whoever changes one of these marks
// and whoever starts the run writes the batch first, so that of two at the same moment one waits, and then sees what the
// other did.
async function sheetsBusy(termId: Id, intakeId: Id, session: ClientSession) {
  await Intake.updateOne({ _id: intakeId }, { $set: { updatedAt: new Date() } }, { session });
  return running('grade_sheets', termId, intakeId, session);
}

async function assertSheetsAtRest(termId: Id, intakeId: Id, session: ClientSession) {
  if (await sheetsBusy(termId, intakeId, session)) {
    throw new AppError('CONFLICT', 'The grade sheets are being worked out. Try again when that has finished.');
  }
}

// A draft that no longer matches its marks goes back to incomplete until the sheets are worked out again.
const stale = (why: string) => ({ status: 'incomplete', rows: [], credits: 0, sgpa: null, missing: [why] });
const EXAMS_CHANGED = 'End-semester marks changed after these were worked out.';

// A student's exam marks as they are stored, to set beside new ones.
const examsOf = (row: Pick<EndSemMarkDoc, 'externals'>): External[] =>
  row.externals.map((e) => ({ component: e.component, marks: e.marks ?? null, max: e.max, absent: e.absent }));

// T3: one course, with a reason when some students' marks are incomplete (M08 decision 2).
export const lockOffering = action(
  { input: LockOffering, can: 'evaluation.manage' },
  async ({ offeringId, overrideReason }, viewer) => {
    await theirClass(viewer, offeringId);
    const result = await lock(offeringId, viewer.id, new Date(), overrideReason);
    if (result.outcome === 'already') throw new AppError('CONFLICT', 'This course is already locked.');
    if (result.outcome === 'no policy') throw new AppError('CONFLICT', NO_POLICY);
    if (result.outcome === 'incomplete') {
      const message = `${result.total} student${result.total === 1 ? '’s' : 's’'} internal marks are incomplete. Give a reason to lock anyway: they get no grade sheet until their marks are filled in.`;
      throw new AppError('VALIDATION', message, { overrideReason: [message] });
    }
    refresh();
    return { incomplete: result.incomplete };
  },
);

// T3: every class of the batch this term that the page calls ready, one job each. One whose marks are incomplete by then
// stays unlocked.
export const lockCompleteCourses = action(
  { input: IntakeTerm, can: 'evaluation.manage' },
  async ({ termId, intakeId }, viewer) => {
    await intakeTerm(viewer, termId, intakeId);
    if (await running('marks_lock', termId, intakeId)) {
      throw new AppError('CONFLICT', 'This batch’s courses are being locked. Wait for that to finish.');
    }
    const { courses } = await getExamIntake(intakeId, { termId, page: 1 });
    const ready = courses.filter((one) => one.ready);
    if (ready.length === 0) throw new AppError('CONFLICT', 'No class of this batch is ready to lock.');
    const run = await SyncRun.create({
      kind: 'marks_lock',
      termId,
      intakeId,
      status: 'running',
      actorId: viewer.id,
      startedAt: new Date(),
      stats: { rows: ready.length },
    });
    for (const { id } of ready) {
      await queueLockOffering({ offeringId: id, syncRunId: String(run._id), actorId: viewer.id });
    }
    refresh();
    return { queued: ready.length };
  },
);

// T3: refused while a published sheet includes the course. Drafts that include it go back to incomplete.
export const unlockOffering = action(
  { input: UnlockOffering, can: 'evaluation.manage' },
  async ({ offeringId, reason }, viewer) => {
    const offering = await theirClass(viewer, offeringId);
    if (!offering.lockedAt) throw new AppError('CONFLICT', 'This course is not locked.');
    const code = (await Course.findById(offering.courseId, { code: 1 }).lean())?.code ?? 'A course';
    const unlocked = await mongoose.connection.transaction(async (session) => {
      await assertSheetsAtRest(offering.termId, offering.intakeId, session);
      if (await GradeSheet.exists({ 'rows.offeringId': offering._id, status: 'published' }).session(session)) {
        throw new AppError('CONFLICT', 'Published grade sheets include this course. Unpublish them first.');
      }
      const written = await Offering.updateOne(
        { _id: offering._id, lockedAt: offering.lockedAt },
        { $unset: { lockedAt: 1, lockedBy: 1 } },
        { session },
      );
      if (written.modifiedCount === 0) return false;
      const drafts = await GradeSheet.updateMany(
        { 'rows.offeringId': offering._id, status: 'draft' },
        { $set: stale(`${code} was unlocked after these were worked out.`) },
        { session },
      );
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'marks.unlocked',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          reason,
          before: { lockedAt: offering.lockedAt },
          after: { lockedAt: null, draftsReset: drafts.modifiedCount },
        },
        session,
      );
      return true;
    });
    if (!unlocked) throw new AppError('CONFLICT', 'This course is not locked.');
    // Anything held back while it was locked (attendance corrections, results by rule) is worked in now.
    await queueInternalMarks(offeringId);
    refresh();
  },
);

type Failure = { row: number; key: string | null; message: string };

// T5: the export with its external columns filled in, all or nothing. Every row must match an active
// enrolment in a credit course of this batch this term; a failed upload is kept as a run so the page lists its rows.
export const importEndSem = action(
  { input: ImportEndSem, can: 'evaluation.manage' },
  async ({ termId, intakeId, file }, viewer) => {
    const startedAt = new Date();
    const { term, intake } = await intakeTerm(viewer, termId, intakeId);
    const rejected = async (failures: Failure[], rows: number | null) => {
      await SyncRun.create({
        kind: 'exam_pull_csv',
        termId,
        intakeId,
        status: 'failed',
        actorId: viewer.id,
        startedAt,
        finishedAt: new Date(),
        stats: { rows, failed: failures.length },
        failures: failures.slice(0, 500).map((f) => ({ row: f.row || null, key: f.key, message: f.message })),
      });
      return csvRejected(formatCsvErrors(failures));
    };
    const parsed = parseEndSemCsv(await file.text());
    if (!parsed.ok)
      throw await rejected(
        parsed.errors.map((e) => ({ ...e, key: null })),
        null,
      );
    const { rows } = parsed;

    const [students, courses, offerings] = await Promise.all([
      Membership.find({ rollNo: { $in: eitherWay(rows.map((r) => r.rollNo)) } }, { userId: 1, rollNo: 1 })
        .lean()
        .then((members) => members.map((m) => ({ _id: m.userId, rollNo: m.rollNo }))),
      Course.find({ code: { $in: [...new Set(rows.map((r) => r.courseCode))] } }, { code: 1 }).lean(),
      Offering.find(
        { intakeId, termId, category: 'ugc', status: { $ne: 'draft' } },
        { courseId: 1, credits: 1, policy: 1 },
      ).lean(),
    ]);
    const studentOf = new Map(students.flatMap((s) => (s.rollNo ? [[s.rollNo, s._id] as const] : [])));
    const courseOf = new Map(courses.map((c) => [c.code, c._id]));
    // Each class with its own marking rules, and what they let the exam's papers be marked out of.
    const offeringOf = new Map(
      offerings.map((o) => {
        const rules = markingOf(o);
        return [String(o._id), { ...o, rules, maxima: rules && paperMaxima(rules) }] as const;
      }),
    );
    const [enrolments, published, internals] = await Promise.all([
      Enrollment.find(
        {
          offeringId: { $in: offerings.map((o) => o._id) },
          studentId: { $in: students.map((s) => s._id) },
          status: 'active',
        },
        { offeringId: 1, studentId: 1 },
      ).lean(),
      GradeSheet.distinct('studentId', { termId, studentId: { $in: students.map((s) => s._id) }, status: 'published' }),
      InternalMark.find(
        { offeringId: { $in: offerings.map((o) => o._id) }, studentId: { $in: students.map((s) => s._id) } },
        { offeringId: 1, studentId: 1, components: 1 },
      ).lean(),
    ]);
    const internalOf = new Map(
      internals.map((row) => [`${String(row.offeringId)}:${String(row.studentId)}`, row.components]),
    );
    // A student's offerings of each course in this batch, by `<studentId>:<courseId>`.
    const enrolled = new Map<string, NonNullable<ReturnType<typeof offeringOf.get>>[]>();
    for (const e of enrolments) {
      const offering = offeringOf.get(String(e.offeringId));
      if (!offering) continue;
      const key = `${String(e.studentId)}:${String(offering.courseId)}`;
      enrolled.set(key, [...(enrolled.get(key) ?? []), offering]);
    }
    const sealed = new Set(published.map(String));

    const failures: Failure[] = [];
    const marks: { offeringId: Types.ObjectId; studentId: Types.ObjectId; externals: External[] }[] = [];
    const syncRunId = new Types.ObjectId();
    const touched = new Set<string>();
    // M09 (EXM-06): each offering the file wrote to has its attainment worked out again.
    const offeringsTouched = new Set<string>();
    for (const row of rows) {
      const key = `${row.rollNo} · ${row.courseCode}`;
      const fail = (message: string) => failures.push({ row: row.row, key, message });
      if (row.termCode !== term.code) {
        fail(`This row is for term ${row.termCode}; this page is for ${term.code}.`);
        continue;
      }
      const studentId = holderOf(studentOf, row.rollNo);
      const courseId = courseOf.get(row.courseCode);
      if (!studentId) {
        fail(`No student has the roll number ${row.rollNo}.`);
        continue;
      }
      if (!courseId) {
        fail(`No course has the code ${row.courseCode}.`);
        continue;
      }
      const matches = enrolled.get(`${String(studentId)}:${String(courseId)}`) ?? [];
      if (matches.length !== 1) {
        fail(
          matches.length === 0
            ? `${row.rollNo} is not enrolled in ${row.courseCode} in ${intake.name} this term.`
            : `${row.rollNo} is in two classes of ${row.courseCode}. Take them out of one first.`,
        );
        continue;
      }
      if (sealed.has(String(studentId))) {
        fail(`${row.rollNo}’s grade sheet for ${term.code} is published. Unpublish the batch’s grade sheets first.`);
        continue;
      }
      const [{ _id: offeringId, credits, rules, maxima }] = matches;
      if (!rules || !maxima) {
        fail(`${row.courseCode} has no marking policy yet, so nothing says what its exam is out of.`);
        continue;
      }
      const checked = checkEndSemRow(row, {
        code: row.courseCode,
        credits,
        maxima,
        barred: barred(credits, rules, internalOf.get(`${String(offeringId)}:${String(studentId)}`) ?? null),
      });
      if (!checked.ok) {
        fail(checked.message);
        continue;
      }
      touched.add(String(studentId));
      offeringsTouched.add(String(offeringId));
      marks.push({ offeringId, studentId, externals: checked.externals });
    }
    if (failures.length > 0) throw await rejected(failures, rows.length);

    await mongoose.connection.transaction(async (session) => {
      await assertSheetsAtRest(termId, intakeId, session);
      if (await GradeSheet.exists({ termId, studentId: { $in: [...touched] }, status: 'published' }).session(session)) {
        throw new AppError(
          'CONFLICT',
          'Grade sheets of these students were published meanwhile. Unpublish them first.',
        );
      }
      const before = await EndSemMark.find(
        { offeringId: { $in: [...offeringsTouched] }, studentId: { $in: [...touched] } },
        { offeringId: 1, studentId: 1, externals: 1 },
      )
        .session(session)
        .lean();
      const given = new Map(marks.map((one) => [`${String(one.offeringId)}:${String(one.studentId)}`, one.externals]));
      // A mark that takes another's place is told apart; the first ones are in the file's own entry.
      const replaced = before.flatMap(({ offeringId, studentId, externals }) => {
        const after = given.get(`${String(offeringId)}:${String(studentId)}`);
        const was = examsOf({ externals });
        return !after || isDeepStrictEqual(was, after) ? [] : [{ offeringId, studentId, was, after }];
      });
      await writeAudits(
        replaced.map(({ offeringId, studentId, was, after }) => ({
          actorId: viewer.id,
          action: 'endsem.changed',
          entity: 'student',
          entityId: String(studentId),
          offeringId: String(offeringId),
          before: { externals: was },
          after: { externals: after, syncRunId: String(syncRunId) },
        })),
        session,
      );
      await SyncRun.create(
        [
          {
            _id: syncRunId,
            kind: 'exam_pull_csv',
            termId,
            intakeId,
            status: 'succeeded',
            actorId: viewer.id,
            startedAt,
            finishedAt: new Date(),
            stats: { rows: rows.length, applied: rows.length },
          },
        ],
        { session },
      );
      await EndSemMark.bulkWrite(
        marks.map(({ offeringId, studentId, externals }) => ({
          updateOne: {
            filter: { offeringId, studentId },
            update: { $set: { externals, whole: true, source: 'csv', syncRunId, importedAt: startedAt } },
            upsert: true,
          },
        })),
        { session },
      );
      await GradeSheet.updateMany(
        { termId, studentId: { $in: [...touched] }, status: 'draft' },
        { $set: stale(EXAMS_CHANGED) },
        { session },
      );
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'endsem.imported',
          entity: 'batch',
          entityId: intakeId,
          after: { termId, rows: rows.length, replaced: replaced.length, syncRunId: String(syncRunId) },
        },
        session,
      );
    });
    for (const offeringId of offeringsTouched) await queueAttainment(offeringId);
    refresh();
    return { rows: rows.length };
  },
);

// M24 (J3): one page of a class's exam marks, typed from the exam section's list. Only the students whose marks changed are
// audited, each with what they had, since there is no file to look it up in.
export const saveExamMarks = action({ input: SaveExamMarks, can: 'evaluation.manage' }, async (input, viewer) => {
  const { offeringId, 'student[]': students } = input;
  const offering = await theirClass(viewer, offeringId);
  const { termId, intakeId, credits, lockedAt } = offering;
  const rules = markingOf(offering);
  if (!lockedAt || !rules) throw new AppError('CONFLICT', 'Lock this class’s internal marks first.');
  const [enrolled, internals] = await Promise.all([
    Enrollment.countDocuments({ offeringId, status: 'active', studentId: { $in: students } }),
    InternalMark.find({ offeringId, studentId: { $in: students } }, { studentId: 1, components: 1 }).lean(),
  ]);
  if (enrolled !== students.length) {
    throw new AppError('CONFLICT', 'The class list has changed since you opened it. Reload the page and try again.');
  }
  const papers = papersOf(credits, rules);
  const kept = new Set(
    internals.filter((row) => barred(credits, rules, row.components)).map((row) => String(row.studentId)),
  );

  const written = await mongoose.connection.transaction(async (session) => {
    await assertSheetsAtRest(termId, intakeId, session);
    const stored = await EndSemMark.find(
      { offeringId, studentId: { $in: students } },
      { studentId: 1, externals: 1, whole: 1 },
    )
      .session(session)
      .lean();
    const before = new Map(
      stored.map((row) => [String(row.studentId), { externals: examsOf(row), whole: row.whole ?? true }]),
    );
    const had = (studentId: string) => before.get(studentId) ?? { externals: [], whole: false };
    const saved = typedExams(
      input,
      papers,
      (studentId) => had(studentId).externals,
      (studentId) => kept.has(studentId),
    );
    if ('refused' in saved) throw new AppError('VALIDATION', saved.refused, saved.wrong);
    const rows = saved.rows.filter(({ studentId, ...now }) => !isDeepStrictEqual(had(studentId), now));
    if (rows.length === 0) return 0;
    // Each student with another mark than before, and the first box that says so.
    const changed = rows.flatMap(({ studentId, externals }) => {
      const was = had(studentId).externals;
      const markIn = (marks: readonly External[], component: Component) => marks.find((e) => e.component === component);
      const paper = papers.find(
        ({ component }) => !isDeepStrictEqual(markIn(was, component), markIn(externals, component)),
      );
      return paper ? [{ studentId, was, externals, box: `mark-${studentId}-${paper.component}` }] : [];
    });
    const theirs = { termId, studentId: { $in: changed.map((one) => one.studentId) } };
    const published = (await GradeSheet.distinct('studentId', { ...theirs, status: 'published' }).session(session)).map(
      String,
    );
    if (published.length > 0) {
      const why = ['This grade sheet is published. Unpublish the batch’s grade sheets first.'];
      throw new AppError(
        'CONFLICT',
        'Nothing was saved, as some of these grade sheets are published.',
        Object.fromEntries(changed.filter((one) => published.includes(one.studentId)).map((one) => [one.box, why])),
      );
    }
    await EndSemMark.bulkWrite(
      rows.map(({ studentId, externals, whole }) => {
        const filter = { offeringId, studentId };
        // Nothing of theirs is left.
        if (externals.length === 0 && !whole) return { deleteOne: { filter } };
        const $set = { externals, whole, source: 'typed' as const, syncRunId: null, importedAt: new Date() };
        return { updateOne: { filter, update: { $set }, upsert: true } };
      }),
      { session },
    );
    await GradeSheet.updateMany({ ...theirs, status: 'draft' }, { $set: stale(EXAMS_CHANGED) }, { session });
    await writeAudits(
      changed.map(({ studentId, was, externals }) => ({
        actorId: viewer.id,
        action: 'endsem.changed',
        entity: 'student',
        entityId: studentId,
        offeringId,
        before: { externals: was },
        after: { externals },
      })),
      session,
    );
    return rows.length;
  });
  if (written > 0) await queueAttainment(offeringId);
  refresh();
});

// T6: the batch's sheets worked out in the worker. Asking again while a run is going does nothing.
export const computeGradeSheets = action(
  { input: IntakeTerm, can: 'evaluation.manage' },
  async ({ termId, intakeId }, viewer) => {
    await intakeTerm(viewer, termId, intakeId);
    if (!(await Offering.exists({ intakeId, termId, category: 'ugc', status: { $ne: 'draft' } }))) {
      throw new AppError('VALIDATION', 'This batch has no credit course this term.');
    }
    const started = await mongoose.connection.transaction(async (session) => {
      if (await sheetsBusy(termId, intakeId, session)) return null;
      const at = { status: 'running' as const, actorId: viewer.id, startedAt: new Date() };
      const [run] = await SyncRun.create([{ kind: 'grade_sheets', termId, intakeId, ...at }], { session });
      return String(run._id);
    });
    if (!started) return { started: false };
    await queueGradeSheets({ termId, intakeId, syncRunId: started, actorId: viewer.id });
    refresh();
    return { started: true };
  },
);

// T6: every draft of the batch published at once with its audit entry; then each student is told (in-app only).
export const publishGradeSheets = action(
  { input: IntakeTerm, can: 'evaluation.manage' },
  async ({ termId, intakeId }, viewer) => {
    const { term } = await intakeTerm(viewer, termId, intakeId);
    const now = new Date();
    const drafts = await mongoose.connection.transaction(async (session) => {
      await assertSheetsAtRest(termId, intakeId, session);
      const ready = await GradeSheet.find({ termId, intakeId, status: 'draft' }, { studentId: 1 })
        .session(session)
        .lean();
      if (ready.length === 0) {
        throw new AppError('CONFLICT', 'No grade sheet is ready to publish. Work them out first.');
      }
      await GradeSheet.updateMany(
        { _id: { $in: ready.map((d) => d._id) } },
        { $set: { status: 'published', publishedAt: now, publishedBy: new Types.ObjectId(viewer.id) } },
        { session },
      );
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'gradesheet.published',
          entity: 'batch',
          entityId: intakeId,
          after: { termId, sheets: ready.length },
        },
        session,
      );
      return ready;
    });
    await notify(
      drafts.map((d) => String(d.studentId)),
      { kind: 'gradeSheet.published', title: `Your grade sheet for ${term.name} is published`, href: '/results' },
    );
    // M09 (EXM-06): the batch's credit courses this term are worked out again with their final marks.
    const credit = await Offering.find(
      { intakeId, termId, category: 'ugc', status: { $ne: 'draft' } },
      { _id: 1 },
    ).lean();
    for (const offering of credit) await queueAttainment(String(offering._id));
    refresh();
    return { published: drafts.length };
  },
);

// T6: published sheets go back to drafts, so students no longer see them and end-sem marks can change again.
export const unpublishGradeSheets = action(
  { input: UnpublishGradeSheets, can: 'evaluation.manage' },
  async ({ termId, intakeId, reason }, viewer) => {
    await intakeTerm(viewer, termId, intakeId);
    const count = await mongoose.connection.transaction(async (session) => {
      const written = await GradeSheet.updateMany(
        { termId, intakeId, status: 'published' },
        { $set: { status: 'draft', publishedAt: null, publishedBy: null } },
        { session },
      );
      if (written.modifiedCount === 0) return 0;
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'gradesheet.unpublished',
          entity: 'batch',
          entityId: intakeId,
          reason,
          after: { termId, sheets: written.modifiedCount },
        },
        session,
      );
      return written.modifiedCount;
    });
    if (count === 0) throw new AppError('CONFLICT', 'No grade sheet of this batch is published.');
    refresh();
    return { unpublished: count };
  },
);
