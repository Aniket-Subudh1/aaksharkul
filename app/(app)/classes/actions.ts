'use server';

import { refresh } from 'next/cache';
import mongoose, { type Types } from 'mongoose';
import { action } from '@/lib/action';
import { canAtRun, scopeDepartments, scopeFilter } from '@/lib/auth/access';
import type { Viewer } from '@/lib/auth/session';
import { writeAudit, writeAudits } from '@/lib/audit';
import { makeClass, policyNow, removeClass, studentsOf, termBatches } from '@/lib/data/classes';
import { STALE_RUN_MS } from '@/lib/data/exams';
import { assertHandRoom } from '@/lib/data/hand-limit';
import { rolesGranting } from '@/lib/data/members';
import { notify } from '@/lib/data/notify';
import { assertUnlocked } from '@/lib/data/offerings';
import { getSettings } from '@/lib/data/settings';
import { db, isDuplicateKey } from '@/lib/db';
import { activeOn } from '@/lib/domain/membership';
import { AppError } from '@/lib/errors';
import { someOf } from '@/lib/format';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { queueInternalMarks, queueTermClasses } from '@/lib/queue';
import type { TermClassesJob } from '@/lib/schemas/jobs';
import { OfferingRef } from '@/lib/schemas/marks';
import {
  CreateOfferings,
  MakeTermClasses,
  SetOfferingStatus,
  SetTeachers,
  SetTermStatus,
  TermRef,
  UpdateOfferingFaculty,
} from '@/lib/schemas/structure';

const MOST_TEACHERS = 5;
const classes = (n: number) => `${n.toLocaleString('en-IN')} class${n === 1 ? '' : 'es'}`;

// Whoever may be given a class: members whose roles let them teach (`courses.create`), or assistants.
const teachers = async () => ({
  ...activeOn(new Date()),
  roleIds: { $in: await rolesGranting('courses.create', 'assistant') },
});

// "Suresh Menon no longer teaches here.", of someone chosen who cannot be given a class now.
async function goneWords(userId: string): Promise<string> {
  const person = await Membership.findOne({ userId }, { name: 1 }).lean();
  return `${person?.name ?? 'Someone you chose'} no longer teaches here.`;
}

// Teachers ticked by name plus any typed emails (other departments): 1 to 5 of them. Whoever is on the class already
// (`there`) may stay, also while they are suspended here.
async function resolveFaculty(
  ids: string[],
  emails: string[],
  there: readonly Types.ObjectId[] = [],
): Promise<Types.ObjectId[]> {
  const staying = there.filter((one) => ids.includes(String(one)));
  const coming = ids.filter((id) => !staying.some((one) => one.equals(id)));
  const members = await Membership.find(
    { ...(await teachers()), $or: [{ userId: { $in: coming } }, { email: { $in: emails } }] },
    { userId: 1, email: 1 },
  ).lean();
  const unknown = emails.filter((e) => !members.some((m) => m.email === e));
  const gone = coming.find((id) => !members.some((m) => m.userId.equals(id)));
  if (unknown.length > 0 || gone) {
    const message = gone ? await goneWords(gone) : `No teacher in this workspace has the e-mail ${unknown.join(', ')}.`;
    throw new AppError('VALIDATION', message, { otherFaculty: [message] });
  }
  const all = [...staying, ...members.map((m) => m.userId).filter((id) => !staying.some((one) => one.equals(id)))];
  if (all.length > MOST_TEACHERS) throw new AppError('VALIDATION', 'A class has at most 5 teachers.');
  return all;
}

// One offering per ticked section, in one transaction with its students (AC-M01b-06); a course that students choose
// starts without any (M24). The programme and its department come from the batch (A-56); the course must be in that
// programme's curriculum.
export const createOfferings = action(
  { input: CreateOfferings, can: 'courses.manage', module: 'structure' },
  async (input, viewer) => {
    await db();
    const [intake, course, term] = await Promise.all([
      Intake.findById(input.intakeId, { programId: 1, name: 1, sections: 1 }).lean(),
      Course.findById(input.courseId, { code: 1, title: 1, credits: 1, status: 1, 'modules.title': 1 }).lean(),
      Term.findById(input.termId, { code: 1 }).lean(),
    ]);
    if (!intake) throw new AppError('VALIDATION', 'Choose an existing batch.');
    if (!term) throw new AppError('VALIDATION', 'Choose an existing term.');
    if (!course || course.status === 'archived') {
      throw new AppError('VALIDATION', 'Choose an existing course that is not archived.');
    }
    const program = await Program.findById(intake.programId, { code: 1, departmentId: 1 }).lean();
    if (!program) throw new AppError('VALIDATION', "The batch's programme no longer exists.");
    const departmentId = program.departmentId;
    if (!departmentId) {
      throw new AppError('VALIDATION', `Set the department of ${program.code} first, on its programme page.`);
    }
    // M14 (ROL-02), M19: a scoped `courses.manage` (a head of department) offers courses inside its scope only.
    if (!(await canAtRun(viewer, 'courses.manage', { departmentId }))) {
      throw new AppError('FORBIDDEN', `${program.code} belongs to another department.`);
    }
    if (!(await CurriculumEntry.exists({ programId: program._id, courseId: course._id }))) {
      throw new AppError(
        'VALIDATION',
        `${course.code} is not in ${program.code}'s curriculum. Add it on the programme page first.`,
      );
    }
    const sections = input['sections[]'].includes('*') ? [null] : input['sections[]'];
    const unknown = sections.filter((section) => section !== null && !intake.sections.includes(section));
    if (unknown.length > 0) {
      const message = `${unknown.join(', ')} ${unknown.length === 1 ? 'is not a section' : 'are not sections'} of that batch.`;
      throw new AppError('VALIDATION', message, { 'sections[]': [message] });
    }
    const project = course.credits.project > 0;
    if (project && input.projectMode === undefined) {
      throw new AppError('VALIDATION', 'Choose how projects are tracked: this course has project credits.', {
        projectMode: ['Choose GitHub or Tracker.'],
      });
    }
    const taken = await Offering.find(
      { courseId: course._id, termId: term._id, intakeId: intake._id, section: { $in: sections } },
      { section: 1 },
    ).lean();
    if (taken.length > 0) {
      const which = taken.map((o) => (o.section ? `section ${o.section}` : 'the whole batch')).join(', ');
      throw new AppError(
        'CONFLICT',
        `This course is already offered to ${which} in ${term.code}. Nothing was created.`,
      );
    }

    const { elective, projectMode } = input;
    const [facultyIds, policy, students] = await Promise.all([
      resolveFaculty(input['faculty[]'], input.otherFaculty),
      policyNow(),
      Promise.all(sections.map((section) => (elective ? [] : studentsOf(intake._id, section)))),
    ]);
    // M21 (STO-19): a batch's students are added by hand. (A University has no limit by hand.)
    await assertHandRoom(students.flat());
    const made = { course, term, intake, departmentId, elective, facultyIds, projectMode, policy };
    try {
      await mongoose.connection.transaction(async (session) => {
        for (const [i, section] of sections.entries()) {
          await makeClass({ ...made, section, students: students[i] }, viewer.id, session);
        }
      });
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new AppError('CONFLICT', 'This course was just offered to one of those sections. Nothing was created.');
      }
      throw error;
    }
    refresh();
    return { created: sections.length, message: `${classes(sections.length)} made.` };
  },
);

// Who teaches a run: a university's class, and an institute's batch (M23 §6.2).
export const updateOfferingFaculty = action(
  { input: UpdateOfferingFaculty, can: 'courses.manage', module: 'courses' },
  async ({ offeringId, 'faculty[]': ids, otherFaculty }, viewer) => {
    await db();
    const offering = await Offering.findById(offeringId, { departmentId: 1, facultyIds: 1 }).lean();
    if (!offering || !(await canAtRun(viewer, 'courses.manage', offering))) {
      throw new AppError('NOT_FOUND', 'Course not found.');
    }
    const facultyIds = await resolveFaculty(ids, otherFaculty, offering.facultyIds);
    // M14: who teaches a class decides who marks it, so the change is audited.
    await mongoose.connection.transaction(async (session) => {
      await Offering.updateOne({ _id: offeringId }, { $set: { facultyIds } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'offering.faculty_changed',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          before: { facultyIds: offering.facultyIds.map(String) },
          after: { facultyIds: facultyIds.map(String) },
        },
        session,
      );
    });
    refresh();
  },
);

// draft → active → completed, one step at a time. A class without a teacher is not opened.
const STEPS = {
  active: { from: 'draft', refused: 'Only a class that was not opened yet can be opened.' },
  completed: { from: 'active', refused: 'Only an open class can be closed.' },
} as const;

export const setOfferingStatus = action(
  { input: SetOfferingStatus, can: 'courses.manage', module: 'structure' },
  async ({ offeringId, status }, viewer) => {
    await db();
    const current = await Offering.findById(offeringId, { departmentId: 1 }).lean();
    if (!current || !(await canAtRun(viewer, 'courses.manage', current))) {
      throw new AppError('NOT_FOUND', 'Class not found.');
    }
    const { from, refused } = STEPS[status];
    const offering = await Offering.findOneAndUpdate(
      { _id: offeringId, status: from, ...(status === 'active' && { facultyIds: { $ne: [] } }) },
      { $set: { status } },
      { returnDocument: 'after', projection: { facultyIds: 1, title: 1, plan: 1 } },
    ).lean();
    if (!offering) {
      const now = await Offering.findById(offeringId, { status: 1 }).lean();
      if (!now) throw new AppError('NOT_FOUND', 'Class not found.');
      throw new AppError('CONFLICT', now.status === from ? 'Say who teaches it. Then it can be opened.' : refused);
    }
    // CRS-06: the system requests the plan from the faculty when teaching starts without one.
    if (status === 'active' && !offering.plan.publishedAt) {
      await notify(offering.facultyIds.map(String), {
        kind: 'plan.requested',
        title: `Publish the course plan and calendar for ${offering.title}`,
        href: `/courses/${offeringId}/plan`,
      });
    }
    refresh();
    return { message: status === 'active' ? 'Its students can see it now.' : 'The class is closed.' };
  },
);

// A class made by mistake (wrong course, term or section) is removed for good while it is a draft with nothing in it.
export const deleteOffering = action(
  { input: OfferingRef, can: 'courses.manage', module: 'structure' },
  async ({ offeringId }, viewer) => {
    await db();
    const offering = await Offering.findById(offeringId, { departmentId: 1 }).lean();
    if (!offering || !(await canAtRun(viewer, 'courses.manage', offering))) {
      throw new AppError('NOT_FOUND', 'Class not found.');
    }
    await removeClass(offeringId, viewer.id);
    refresh();
    return { message: 'The class is deleted.' };
  },
);

// M06 (CE-07, AC-M06-04): an offering keeps the evaluation policy it was created with; an admin copies today's
// Settings onto one offering, while its marks are unlocked. Audited with the copies before and after.
export const refreshEvaluation = action(
  { input: OfferingRef, can: 'evaluation.manage', module: 'structure' },
  async ({ offeringId }, viewer) => {
    await db();
    const offering = await Offering.findById(offeringId, { category: 1, evaluation: 1, departmentId: 1 }).lean();
    if (!offering || !(await canAtRun(viewer, 'evaluation.manage', offering))) {
      throw new AppError('NOT_FOUND', 'Class not found.');
    }
    if (offering.category !== 'ugc')
      throw new AppError('VALIDATION', 'A course without credits has no marking policy.');
    await assertUnlocked(offeringId);
    const evaluation = await getSettings('evaluation');
    await mongoose.connection.transaction(async (session) => {
      await Offering.updateOne({ _id: offeringId }, { $set: { evaluation } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'offering.evaluation_refreshed',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          before: offering.evaluation ?? null,
          after: evaluation,
        },
        session,
      );
    });
    await queueInternalMarks(offeringId);
    refresh();
    return { message: 'This class has today’s marking policy now.' };
  },
);

// --- M24 (UNI-10): a term's classes, all at once ---

async function termOf(termId: string) {
  await db();
  const term = await Term.findById(termId, { code: 1, name: 1 }).lean();
  if (!term) throw new AppError('NOT_FOUND', 'Term not found.');
  return term;
}

// The classes the viewer runs, as a filter; nobody without any gets here.
async function classesRun(viewer: Viewer) {
  const own = await scopeFilter(viewer, 'courses.manage');
  if (!own) throw new AppError('FORBIDDEN', 'You do not look after any classes here.');
  return own;
}

// A term's classes are made or taken away one run at a time, so nobody takes away what another is making.
async function startRun(
  kind: 'classes_make' | 'classes_remove',
  termId: string,
  viewer: Viewer,
  work: Omit<TermClassesJob, 'runId'>,
): Promise<void> {
  const running = await SyncRun.exists({
    kind: { $in: ['classes_make', 'classes_remove'] },
    termId,
    intakeId: null,
    status: 'running',
    updatedAt: { $gt: new Date(Date.now() - STALE_RUN_MS) },
  });
  if (running) {
    throw new AppError(
      'CONFLICT',
      "This term's classes are being made or taken away right now. Try again in a minute.",
    );
  }
  const run = await SyncRun.create({ kind, termId, actorId: viewer.id, startedAt: new Date() });
  try {
    await queueTermClasses({ runId: String(run._id), ...work });
  } catch (error) {
    // Nothing will come of this run, so it must not keep the next one waiting.
    await SyncRun.deleteOne({ _id: run._id });
    throw error;
  }
  refresh();
}

// The classes each batch has yet to get for the courses of its semester. The worker makes them, each with its section's
// students and without a teacher.
export const makeTermClasses = action(
  { input: MakeTermClasses, can: 'courses.manage', module: 'structure' },
  async ({ termId, 'batches[]': picks }, viewer) => {
    await termOf(termId);
    const departments = await scopeDepartments(viewer, 'courses.manage');
    const { batches } = await termBatches(
      termId,
      departments,
      picks.map((pick) => pick.intakeId),
    );
    const byId = new Map(batches.map((batch) => [String(batch.intake._id), batch]));
    const counts = picks.map(({ intakeId, semester }) => {
      const batch = byId.get(intakeId);
      if (!batch || semester > batch.semesters) {
        throw new AppError('CONFLICT', 'The batches changed meanwhile. Reload the page and try again.');
      }
      return batch.missing(semester).length;
    });
    const total = counts.reduce((sum, n) => sum + n, 0);
    if (total === 0) {
      throw new AppError('CONFLICT', 'Nothing to make: these semesters have their classes already, or no courses yet.');
    }
    await startRun('classes_make', termId, viewer, { departments, batches: picks });
    return { message: `Making ${classes(total)}. You can leave this page: it goes on by itself.` };
  },
);

// The term's classes that were never opened and hold nothing, with their enrolments. One that holds something is kept,
// and the run says what.
export const removeTermClasses = action(
  { input: TermRef, can: 'courses.manage', module: 'structure' },
  async ({ termId }, viewer) => {
    await termOf(termId);
    const departments = await scopeDepartments(viewer, 'courses.manage');
    const drafts = await Offering.countDocuments({
      termId,
      status: 'draft',
      ...(departments && { departmentId: { $in: departments } }),
    });
    if (drafts === 0)
      throw new AppError('CONFLICT', 'Every class of this term has been opened, so none is taken away.');
    await startRun('classes_remove', termId, viewer, { departments, batches: [] });
    return { message: `Taking away ${classes(drafts)}. You can leave this page: it goes on by itself.` };
  },
);

// A term's classes opened to their students, or closed at its end. One without a teacher is not opened. CRS-06: whoever
// teaches one that has no plan yet is asked for it, once for all of theirs.
export const setTermStatus = action(
  { input: SetTermStatus, can: 'courses.manage', module: 'structure' },
  async ({ termId, status }, viewer) => {
    const term = await termOf(termId);
    const opening = status === 'active';
    const { from } = STEPS[status];
    const waiting = { ...(await classesRun(viewer)), termId, status: from };
    // Read where it is changed, so that of two people who press at once one opens a class and asks for its plan.
    const { changed, left } = await mongoose.connection.transaction(async (session) => {
      const found = await Offering.find(waiting, { facultyIds: 1, 'plan.publishedAt': 1 }, { session }).lean();
      const ready = opening ? found.filter((one) => one.facultyIds.length > 0) : found;
      const without = found.length - ready.length;
      if (ready.length === 0) {
        const why = opening ? 'There is no class to open.' : 'No class of this term is open.';
        const wait = `${classes(without)} ${without === 1 ? 'waits' : 'wait'} for a teacher. Add the teachers first.`;
        throw new AppError('CONFLICT', without > 0 ? wait : why);
      }
      await Offering.updateMany({ _id: { $in: ready.map((one) => one._id) } }, { $set: { status } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: opening ? 'classes.opened' : 'classes.closed',
          entity: 'term',
          entityId: termId,
          after: { term: term.code, classes: ready.length },
        },
        session,
      );
      return { changed: ready, left: without };
    });
    if (opening) {
      const unplanned = changed.filter((one) => !one.plan.publishedAt);
      await notify(
        unplanned.flatMap((one) => one.facultyIds.map(String)),
        {
          kind: 'plan.requested',
          title: `Your classes of ${term.name} are open. Publish their course plans and calendars.`,
          href: '/courses',
        },
      );
    }
    refresh();
    const without = left > 0 ? ` ${classes(left)} without a teacher ${left === 1 ? 'was' : 'were'} not.` : '';
    return { message: `${classes(changed.length)} ${opening ? 'opened' : 'closed'}.${without}` };
  },
);

// Who teaches the term's classes that have nobody yet, chosen for several at once. A class that got a teacher meanwhile
// stays as it is; one that has them is changed on its own (`updateOfferingFaculty`).
export const setTeachers = action(
  { input: SetTeachers, can: 'courses.manage', module: 'structure' },
  async ({ termId, given }, viewer) => {
    const term = await termOf(termId);
    const own = await classesRun(viewer);
    const waiting = { ...own, termId, status: { $ne: 'completed' as const }, facultyIds: [] };
    const [open, teaching] = await Promise.all([
      Offering.find({ ...waiting, _id: { $in: given.map((one) => one.offeringId) } }, { _id: 1 }).lean(),
      Membership.find({ ...(await teachers()), userId: { $in: given.map((one) => one.userId) } }, { userId: 1 }).lean(),
    ]);
    const gone = given.filter((one) => !teaching.some((person) => person.userId.equals(one.userId)));
    if (gone.length > 0) {
      // Their boxes may be those of a batch that is not in view, so the first of them is said with its batches.
      const [{ userId }] = gone;
      const theirs = gone.filter((one) => one.userId === userId).map((one) => one.offeringId);
      const intakes = await Offering.distinct('intakeId', { ...own, _id: { $in: theirs } });
      const batches = await Intake.find({ _id: { $in: intakes } }, { name: 1 })
        .sort({ name: 1 })
        .lean();
      const where = batches.length > 0 ? ` for ${someOf(batches.map((one) => one.name))}` : '';
      throw new AppError(
        'VALIDATION',
        `Nothing is saved yet. ${await goneWords(userId)} Choose someone else${where}.`,
        Object.fromEntries(gone.map((one) => [one.box, ['Choose someone else.']])),
      );
    }
    const giving = given.filter((one) => open.some(({ _id }) => _id.equals(one.offeringId)));
    // M14: who teaches a class decides who marks it, so each one is in the activity log.
    await mongoose.connection.transaction(async (session) => {
      const { modifiedCount } = await Offering.bulkWrite(
        giving.map(({ offeringId, userId }) => ({
          updateOne: { filter: { _id: offeringId, facultyIds: [] }, update: { $set: { facultyIds: [userId] } } },
        })),
        { session },
      );
      if (modifiedCount < giving.length) {
        throw new AppError('CONFLICT', 'Someone else gave one of these classes a teacher just now. Save again.');
      }
      await writeAudits(
        giving.map(({ offeringId, userId }) => ({
          actorId: viewer.id,
          action: 'offering.faculty_changed',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          before: { facultyIds: [] },
          after: { facultyIds: [userId] },
        })),
        session,
      );
    });
    refresh();
    const others = given.filter((one) => !giving.includes(one)).map((one) => one.offeringId);
    const [left, had] = await Promise.all([
      Offering.countDocuments(waiting),
      Offering.countDocuments({ ...own, termId, _id: { $in: others }, facultyIds: { $ne: [] } }),
    ]);
    const closed = others.length - had;
    return {
      message: [
        giving.length > 0 && `${classes(giving.length)} ${giving.length === 1 ? 'has its' : 'have their'} teacher.`,
        had > 0 && `${classes(had)} had one already.`,
        closed > 0 && `${classes(closed)} ${closed === 1 ? 'was' : 'were'} closed or taken away meanwhile.`,
        left > 0 && `${classes(left)} of ${term.name} still ${left === 1 ? 'has' : 'have'} none.`,
      ]
        .filter(Boolean)
        .join(' '),
    };
  },
);
