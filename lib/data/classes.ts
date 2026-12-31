import 'server-only';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { enrol, noRoom } from '@/lib/data/enrolment';
import { byHand } from '@/lib/data/hand-limit';
import { modulesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { courseMode } from '@/lib/domain/catalog';
import { classesToMake, classTitle } from '@/lib/domain/classes';
import { policyFor } from '@/lib/domain/marking';
import { activeOn } from '@/lib/domain/membership';
import { AppError } from '@/lib/errors';
import { deleteObjects } from '@/lib/integrations/storage';
import { Announcement } from '@/lib/models/announcement';
import { Assessment } from '@/lib/models/assessment';
import { Course, type CourseDoc } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Enrollment } from '@/lib/models/enrollment';
import { Intake } from '@/lib/models/intake';
import { InternalMark } from '@/lib/models/internal-mark';
import { Lesson } from '@/lib/models/lesson';
import { LiveSession } from '@/lib/models/live-session';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Membership } from '@/lib/models/membership';
import { Offering, type OfferingDoc } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Project } from '@/lib/models/project';
import { RubricMark } from '@/lib/models/rubric-mark';
import { Term } from '@/lib/models/term';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';
import { workspaceInScope } from '@/lib/tenancy';

// M24 (UNI-10): a university's classes made and taken away, by one person or a whole term at a time. The worker calls
// this too, so it imports nothing from next/* or the session: the caller has checked who asks, and names the departments
// they look after (null: all of them).

type Id = string | Types.ObjectId;

// The batches that study now, each with the courses of a given semester and the classes it has yet to get for them in a
// term; whether any of them has a class there already (`begun`); and how many courses of their programmes nobody has
// said the semester of, which get none. Terms may overlap, as where first-years begin later: what a batch has in one is
// not made again in the other.
export async function termBatches(termId: string, departments: string[] | null, intakeIds?: readonly string[]) {
  await db();
  const [programs, term] = await Promise.all([
    // A class lies in a department, so a programme that has none yet gets no classes.
    Program.find(
      { departmentId: departments ? { $in: departments } : { $ne: null } },
      { code: 1, departmentId: 1, durationSemesters: 1, baskets: 1 },
    ).lean(),
    Term.findById(termId, { startsOn: 1, endsOn: 1 }).lean(),
  ]);
  const programId = { $in: programs.map((program) => program._id) };
  const [intakes, entries, beside] = await Promise.all([
    Intake.find(
      { programId, status: 'active', ...(intakeIds && { _id: { $in: intakeIds } }) },
      { programId: 1, name: 1, startYear: 1, sections: 1 },
    ).lean(),
    CurriculumEntry.find({ programId }, { programId: 1, courseId: 1, semester: 1, basket: 1 }).lean(),
    term ? Term.find({ startsOn: { $lte: term.endsOn }, endsOn: { $gte: term.startsOn } }, { _id: 1 }).lean() : [],
  ]);
  const [there, archived] = await Promise.all([
    Offering.find(
      { termId: { $in: beside.map((one) => one._id) }, intakeId: { $in: intakes.map((intake) => intake._id) } },
      { termId: 1, intakeId: 1, courseId: 1, section: 1 },
    ).lean(),
    Course.find({ _id: { $in: entries.map((entry) => entry.courseId) }, status: 'archived' }, { _id: 1 }).lean(),
  ]);
  const gone = new Set(archived.map((course) => String(course._id)));
  const taught = entries.filter((entry) => !gone.has(String(entry.courseId)));
  const coursesOf = Map.groupBy(taught, (entry) => String(entry.programId));
  const classesOf = Map.groupBy(there, (one) => String(one.intakeId));
  const programOf = new Map(programs.map((program) => [String(program._id), program]));
  const batches = intakes.flatMap((intake) => {
    const program = programOf.get(String(intake.programId));
    if (!program) return [];
    const chosen = new Set(program.baskets.flatMap(({ name, scope }) => (scope === 'choice' ? [name] : [])));
    const courses = (coursesOf.get(String(program._id)) ?? []).map(({ courseId, semester, basket }) => ({
      courseId: String(courseId),
      semester,
      elective: Boolean(basket && chosen.has(basket)),
    }));
    const has = (classesOf.get(String(intake._id)) ?? []).map(({ courseId, section }) => ({
      courseId: String(courseId),
      section: section ?? null,
    }));
    const coursesIn = (semester: number) => courses.filter((course) => course.semester === semester);
    const missing = (semester: number) => classesToMake(intake.sections, coursesIn(semester), has);
    // A programme from before its length was asked for may not have one.
    return [{ intake, program, semesters: program.durationSemesters ?? 12, coursesIn, missing }];
  });
  return {
    batches: batches.toSorted(
      (a, b) => a.program.code.localeCompare(b.program.code) || b.intake.startYear - a.intake.startYear,
    ),
    begun: there.some((one) => one.termId?.equals(termId)),
    noSemester: taught.filter((entry) => !entry.semester).length,
  };
}

// The batch's students, or one section's: those not yet signed in too, but nobody suspended here. One more than a class
// holds, which `enrol` then refuses.
export async function studentsOf(intakeId: Id, section: string | null): Promise<Types.ObjectId[]> {
  const students = await Membership.find(
    { ...activeOn(new Date()), intakeId, ...(section !== null && { section }) },
    { userId: 1 },
  )
    .limit(MAX_ENROLLMENTS + 1)
    .lean();
  return students.map((student) => student.userId);
}

// The marking policies a class made now takes its copy from, and whether marks are kept here: where they are, no class
// with credits is made without one.
export async function policiesNow() {
  const [policies, modules] = await Promise.all([
    MarkingPolicy.find({}, { name: 1, fromYear: 1, programIds: 1, courseIds: 1, rules: 1, version: 1 })
      .sort({ _id: 1 })
      .lean(),
    modulesOf(await workspaceInScope()),
  ]);
  return {
    marked: modules.includes('evaluation'),
    policies: policies.map(({ programIds, courseIds, fromYear, ...policy }) => ({
      ...policy,
      fromYear: fromYear ?? null,
      programIds: programIds.map(String),
      courseIds: courseIds.map(String),
    })),
  };
}
type PoliciesNow = Awaited<ReturnType<typeof policiesNow>>;

type NewClass = {
  course: Pick<CourseDoc, 'code' | 'title' | 'credits'> & {
    _id: Types.ObjectId;
    modules: readonly { title: string }[];
  };
  term: { _id: Types.ObjectId; code: string };
  intake: { _id: Types.ObjectId; name: string; programId: Types.ObjectId; startYear: number };
  departmentId: Types.ObjectId;
  section: string | null;
  elective: boolean;
  facultyIds?: Types.ObjectId[];
  projectMode?: OfferingDoc['projectMode'];
  marking: PoliciesNow;
  students: readonly Types.ObjectId[];
};

const LIMIT = { modules: 40, moduleTitle: 160 };

// The words for batches no marking policy counts for, before any class of theirs is made.
export const noPolicy = (batches: string, one: boolean): AppError =>
  new AppError(
    'CONFLICT',
    `No marking policy counts for ${batches} yet, so ${one ? 'its' : 'their'} classes would have no marks. Add one in Settings first.`,
  );

// One class as a draft with its students, in the caller's transaction. It keeps its own copy of the course's credits and
// of the marking policy that counts for it (none for a course without credits), and starts with the course's modules.
export async function makeClass(made: NewClass, by: string, session: ClientSession): Promise<string> {
  const {
    course,
    term,
    intake,
    departmentId,
    section,
    elective,
    facultyIds = [],
    projectMode,
    marking,
    students,
  } = made;
  const credit = courseMode(course.credits) === 'credit';
  const one = { startYear: intake.startYear, programId: String(intake.programId), courseId: String(course._id) };
  const policy = credit ? policyFor(marking.policies, one) : null;
  if (credit && !policy && marking.marked) throw noPolicy(intake.name, true);
  // Written to as it is read, so that whoever renames the batch meanwhile waits for this class, and renames it too.
  const held = await Intake.findByIdAndUpdate(
    intake._id,
    { $currentDate: { updatedAt: true } },
    { session, projection: { name: 1 } },
  ).lean();
  const title = classTitle(course, term, held ?? intake, section);
  const [offering] = await Offering.create(
    [
      {
        courseId: course._id,
        termId: term._id,
        intakeId: intake._id,
        section,
        elective,
        programId: intake.programId,
        departmentId,
        facultyIds,
        title,
        status: 'draft',
        category: credit ? 'ugc' : 'skill',
        credits: course.credits,
        policy: policy && { policyId: policy._id, name: policy.name, version: policy.version, rules: policy.rules },
        projectMode: course.credits.project > 0 ? (projectMode ?? 'tracker') : null,
        modules: course.modules
          .slice(0, LIMIT.modules)
          .map((module, order) => ({ title: module.title.slice(0, LIMIT.moduleTitle), order })),
      },
    ],
    { session },
  );
  const offeringId = String(offering._id);
  const room = await enrol(offeringId, students, byHand('section'), session, { now: new Date() });
  if (room.state !== 'open') throw noRoom(room);
  await writeAudit(
    {
      actorId: by,
      action: 'offering.created',
      entity: 'offering',
      entityId: offeringId,
      offeringId,
      after: { title, students: students.length },
    },
    session,
  );
  return offeringId;
}

const list = new Intl.ListFormat('en-IN', { type: 'conjunction' });

// A class nobody has opened, taken away for good with its enrolments, while nothing has been added to it. A draft was
// never open to students and cannot be locked, so only what teachers may add is asked for; internal marks rows are
// recomputed copies, so they go too.
export async function removeClass(offeringId: Id, by: string): Promise<void> {
  const offering = await Offering.findById(offeringId, {
    title: 1,
    status: 1,
    coverKey: 1,
    'plan.changedAt': 1,
  }).lean();
  if (!offering) throw new AppError('NOT_FOUND', 'Class not found.');
  if (offering.status !== 'draft') {
    throw new AppError(
      'CLOSED',
      'Only a class that was never opened can be deleted. This one is kept with its records.',
    );
  }
  const found = await Promise.all([
    Lesson.exists({ offeringId }),
    LiveSession.exists({ offeringId }),
    Assessment.exists({ offeringId }),
    Project.exists({ offeringId }),
    RubricMark.exists({ offeringId }),
    Announcement.exists({ offeringId, deletedAt: null }),
  ]);
  const added = ['lessons', 'live classes', 'assessments', 'projects', 'marks', 'announcements'].filter(
    (_, i) => found[i],
  );
  if (offering.plan.changedAt) added.push('a course plan');
  if (added.length > 0) throw new AppError('CONFLICT', `It already has ${list.format(added)}, so it is kept.`);
  await mongoose.connection.transaction(async (session) => {
    const removed = await Offering.deleteOne({ _id: offeringId, status: 'draft' }, { session });
    if (removed.deletedCount === 0) throw new AppError('CONFLICT', 'The class changed meanwhile. Reload the page.');
    const enrolments = await Enrollment.deleteMany({ offeringId }, { session });
    await InternalMark.deleteMany({ offeringId }, { session });
    await writeAudit(
      {
        actorId: by,
        action: 'offering.deleted',
        entity: 'offering',
        entityId: String(offeringId),
        offeringId: String(offeringId),
        before: { title: offering.title, enrolments: enrolments.deletedCount },
      },
      session,
    );
  });
  if (offering.coverKey) await deleteObjects([offering.coverKey]);
}
