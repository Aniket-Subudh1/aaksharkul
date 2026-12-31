import 'server-only';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { enrol, noRoom } from '@/lib/data/enrolment';
import { byHand } from '@/lib/data/hand-limit';
import { givenMarks } from '@/lib/data/internal-marks';
import { modulesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { courseMode } from '@/lib/domain/catalog';
import { classesToMake, classTitle } from '@/lib/domain/classes';
import { inTheWay, type HeldMarks } from '@/lib/domain/evaluation';
import { markingOf, policyFor } from '@/lib/domain/marking';
import { activeOn } from '@/lib/domain/membership';
import { AppError } from '@/lib/errors';
import { someOf } from '@/lib/format';
import { deleteObjects } from '@/lib/integrations/storage';
import { Announcement } from '@/lib/models/announcement';
import { Assessment } from '@/lib/models/assessment';
import { Course, type CourseDoc } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { EndSemMark } from '@/lib/models/end-sem-mark';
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
import { queueAttainment, queueInternalMarks } from '@/lib/queue';
import { COMPONENT_WORD } from '@/lib/schemas/exams';
import { KeptRules } from '@/lib/schemas/marking';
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
type Policy = PoliciesNow['policies'][number];

// Those of these classes, before they are made, that would have no marks: their course has credits, and no marking policy
// counts for their batch. None of them where marks are not kept here.
export async function unmarkedOf<
  One extends { courseId: string; intake: { startYear: number; programId: Types.ObjectId } },
>(classes: readonly One[]): Promise<One[]> {
  const { marked, policies } = await policiesNow();
  if (!marked) return [];
  const bare = classes.filter(
    ({ courseId, intake: { startYear, programId } }) =>
      !policyFor(policies, { startYear, programId: String(programId), courseId }),
  );
  if (bare.length === 0) return [];
  const courses = await Course.find(
    { _id: { $in: [...new Set(bare.map((one) => one.courseId))] } },
    { credits: 1 },
  ).lean();
  const graded = new Set(courses.flatMap((one) => (courseMode(one.credits) === 'credit' ? [String(one._id)] : [])));
  return bare.filter((one) => graded.has(one.courseId));
}

// What a class keeps of a policy.
const copyOf = ({ _id, name, version, rules }: Policy) => ({ policyId: _id, name, version, rules });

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
        policy: policy && copyOf(policy),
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

// The classes of these terms that a policy counts for, by name: whether each is marked by it as it is now, and whether
// its marks are locked. Null: the policy is gone.
export async function classesUnder(policyId: string, termIds: readonly Id[]) {
  const { policies } = await policiesNow();
  const policy = policies.find((one) => String(one._id) === policyId);
  if (!policy) return null;
  const { fromYear, programIds, courseIds, version } = policy;
  const intakes = await Intake.find(
    {
      ...(fromYear !== null && { startYear: { $gte: fromYear } }),
      ...(programIds.length > 0 && { programId: { $in: programIds } }),
    },
    { programId: 1, startYear: 1 },
  ).lean();
  const intakeOf = new Map(intakes.map((intake) => [String(intake._id), intake]));
  const found = await Offering.find(
    {
      intakeId: { $in: intakes.map((intake) => intake._id) },
      termId: { $in: termIds },
      category: 'ugc',
      ...(courseIds.length > 0 && { courseId: { $in: courseIds } }),
    },
    { title: 1, termId: 1, intakeId: 1, courseId: 1, lockedAt: 1, 'policy.policyId': 1, 'policy.version': 1 },
  )
    .sort({ title: 1, _id: 1 })
    .lean();
  const classes = found.flatMap(({ _id, title, termId, intakeId, courseId, lockedAt, policy: has }) => {
    const intake = intakeOf.get(String(intakeId));
    if (!intake) return [];
    const { startYear, programId } = intake;
    // One that names the programme or the course, or begins later, may go before it.
    if (policyFor(policies, { startYear, programId: String(programId), courseId: String(courseId) }) !== policy)
      return [];
    const same = policy._id.equals(has?.policyId ?? undefined) && has?.version === version;
    return [{ id: String(_id), title, termId: String(termId), locked: Boolean(lockedAt), same }];
  });
  return { policy, classes };
}

// A class that is there already marked by a policy from now on, its marks worked out again. It keeps its own rules while
// its marks are locked, and where something of its marks would lose its place, which is said.
export async function givePolicy(offeringId: string, policy: Policy, by: string): Promise<void> {
  const offering = await Offering.findById(offeringId, { credits: 1, policy: 1 }).lean();
  if (!offering) throw new AppError('NOT_FOUND', 'Class not found.');
  const [tests, given, exams] = await Promise.all([
    Assessment.distinct('countsToward', { offeringId, countsToward: { $ne: null } }),
    givenMarks(offeringId),
    EndSemMark.aggregate<HeldMarks['exams'][number]>([
      { $match: { offeringId: offering._id } },
      { $unwind: '$externals' },
      { $group: { _id: { component: '$externals.component', max: '$externals.max' } } },
      { $replaceRoot: { newRoot: '$_id' } },
    ]),
  ]);
  const from = offering.policy?.policyId;
  const way = inTheWay(
    { tests, given: [...given.values()], exams },
    markingOf(offering),
    KeptRules.parse(policy.rules),
    offering.credits,
    !from || policy._id.equals(from),
  );
  const why = [
    ...(way.gone.length > 0 ? [`Its tests or marks for ${someOf(way.gone)} have no place in this policy.`] : []),
    ...way.outOf.map(
      ({ name, was, now }) => `Its marks for ${name} are out of ${was}; in this policy they are out of ${now}.`,
    ),
    ...way.exams.map(
      ({ component, max, paper }) =>
        `Its ${COMPONENT_WORD[component]} exam was marked out of ${max}; in this policy ${paper > 0 ? `it is out of ${paper}` : 'there is none'}.`,
    ),
  ];
  if (why.length > 0) throw new AppError('CONFLICT', why.join(' '));
  const after = copyOf(policy);
  await mongoose.connection.transaction(async (session) => {
    const before = await Offering.findOneAndUpdate(
      { _id: offeringId, lockedAt: null },
      { $set: { policy: after } },
      { session, projection: { policy: 1 } },
    ).lean();
    if (!before) throw new AppError('CONFLICT', 'Its marks were locked meanwhile, so it keeps its own rules.');
    await writeAudit(
      {
        actorId: by,
        action: 'offering.policy_given',
        entity: 'offering',
        entityId: offeringId,
        offeringId,
        before: { policy: before.policy ?? null },
        after: { policy: after },
      },
      session,
    );
  });
  await Promise.all([queueInternalMarks(offeringId), queueAttainment(offeringId)]);
}
