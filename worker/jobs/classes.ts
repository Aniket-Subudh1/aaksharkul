import mongoose, { type ClientSession, type Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import {
  classesUnder,
  givePolicy,
  makeClass,
  policiesNow,
  removeClass,
  studentsOf,
  termBatches,
} from '@/lib/data/classes';
import { assertUnlocked, enrol, noRoom } from '@/lib/data/enrolment';
import { assertHandRoom, byHand } from '@/lib/data/hand-limit';
import { rolesGranting } from '@/lib/data/members';
import { notify } from '@/lib/data/notify';
import { isDuplicateKey } from '@/lib/db';
import { classTitle, toJoin, toLeave, type Seat } from '@/lib/domain/classes';
import { activeOn } from '@/lib/domain/membership';
import { termStatus } from '@/lib/domain/setup';
import { AppError } from '@/lib/errors';
import { log } from '@/lib/log';
import { Attendance } from '@/lib/models/attendance';
import { Course } from '@/lib/models/course';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Project } from '@/lib/models/project';
import { RubricMark } from '@/lib/models/rubric-mark';
import { Submission } from '@/lib/models/submission';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { queueInternalMarks, queueSeats } from '@/lib/queue';
import { CLASS_RUNS, type ClassRunKind, type SeatStudentsJob, type TermClassesJob } from '@/lib/schemas/jobs';

type Step = { title: string; work: () => Promise<void> };
type Run = { _id: Types.ObjectId; by: string; term: { _id: Types.ObjectId; code: string }; policyId: string };

const FAILURES_KEPT = 500;
const count = (n: number) => n.toLocaleString('en-IN');
const classes = (n: number) => `${count(n)} class${n === 1 ? '' : 'es'}`;

// Each class a transaction of its own, with its students and its place in the count.
async function makeSteps(run: Run, { batches: picks, departments }: TermClassesJob): Promise<Step[]> {
  const semesterOf = new Map(picks.map((pick) => [pick.intakeId, pick.semester]));
  const { batches } = await termBatches(String(run.term._id), departments, [...semesterOf.keys()]);
  const missing = batches.flatMap(({ intake, program, missing }) =>
    missing(semesterOf.get(String(intake._id)) ?? 0).map((one) => ({ ...one, intake, program })),
  );
  const [courses, marking] = await Promise.all([
    Course.find(
      { _id: { $in: missing.map((one) => one.courseId) } },
      { code: 1, title: 1, credits: 1, 'modules.title': 1 },
    ).lean(),
    policiesNow(),
  ]);
  const courseOf = new Map(courses.map((course) => [String(course._id), course]));
  return missing.flatMap(({ courseId, section, elective, intake, program: { departmentId } }) => {
    const course = courseOf.get(courseId);
    if (!course || !departmentId) return [];
    const work = async () => {
      const students = elective ? [] : await studentsOf(intake._id, section);
      await assertHandRoom(students);
      await mongoose.connection.transaction(async (session) => {
        const made = { course, term: run.term, intake, departmentId, section, elective, marking, students };
        await makeClass(made, run.by, session);
        await SyncRun.updateOne({ _id: run._id }, { $inc: { 'stats.applied': 1 } }, { session });
      });
    };
    return [{ title: classTitle(course, run.term, intake, section), work }];
  });
}

async function removeSteps(run: Run, { departments }: TermClassesJob): Promise<Step[]> {
  const drafts = await Offering.find(
    { termId: run.term._id, status: 'draft', ...(departments && { departmentId: { $in: departments } }) },
    { title: 1 },
  )
    .sort({ _id: 1 })
    .lean();
  return drafts.map(({ _id, title }) => ({
    title,
    work: async () => {
      // Whoever chose the course was added by a person, whose work it would undo.
      if (await Enrollment.exists({ offeringId: _id, status: 'active', source: { $ne: 'section' } })) {
        throw new AppError('CONFLICT', 'It has students someone added, so it is kept.');
      }
      await removeClass(_id, run.by);
      await SyncRun.updateOne({ _id: run._id }, { $inc: { 'stats.applied': 1 } });
    },
  }));
}

// Those that a marking policy counts for and that are marked by other rules (M24, UNI-09), unless their marks are locked.
async function giveSteps(run: Run): Promise<Step[]> {
  const found = await classesUnder(run.policyId, [run.term._id]);
  if (!found) return [];
  const { policy, classes } = found;
  return classes
    .filter((one) => !one.same && !one.locked)
    .map(({ id, title }) => ({
      title,
      work: async () => {
        await givePolicy(id, policy, run.by);
        await SyncRun.updateOne({ _id: run._id }, { $inc: { 'stats.applied': 1 } });
      },
    }));
}

// What each kind of run does to a class, and how whoever asked is told of it: what became of `n` classes, and of those
// left as they were.
type Doing = {
  steps: (run: Run, job: TermClassesJob) => Promise<Step[]>;
  logged: string;
  done: (n: number) => string;
  left: (n: number) => string;
};
const is = (n: number) => (n === 1 ? 'is' : 'are');
const was = (n: number) => (n === 1 ? 'was' : 'were');
const DOING: Record<ClassRunKind, Doing> = {
  classes_make: {
    steps: makeSteps,
    logged: 'classes made',
    done: (n) => `${is(n)} made`,
    left: (n) => `${was(n)} not made`,
  },
  classes_remove: {
    steps: removeSteps,
    logged: 'classes taken away',
    done: (n) => `${is(n)} taken away`,
    left: (n) => `${was(n)} kept`,
  },
  policy_give: {
    steps: giveSteps,
    logged: 'marking policy given',
    done: (n) => `${n === 1 ? 'has' : 'have'} the marking policy now`,
    left: () => 'kept their own',
  },
};

// `compute/termClasses` (M24, UNI-10; §8.2): a term's classes made, those that were never opened taken away, or a marking
// policy given to those it counts for. What is done already is not done again, so a run that stopped halfway goes on
// where it was. What refuses one class (more students than it holds, lessons in one to take away, marks a policy has no
// place for) is said on the run, and the next is still tried.
export async function termClasses(job: TermClassesJob, lastTry: boolean): Promise<void> {
  const found = await SyncRun.findOne({ _id: job.runId, status: 'running' }).lean();
  const kind = CLASS_RUNS.find((one) => one === found?.kind);
  const term = found && (await Term.findById(found.termId, { code: 1, name: 1 }).lean());
  if (!found?.actorId || !term || !kind) return;
  const run = { _id: found._id, by: String(found.actorId), term, policyId: String(found.policyId) };
  const doing = DOING[kind];
  const making = kind === 'classes_make';
  const href =
    kind === 'policy_give' ? `/settings/marking-policy?policy=${run.policyId}` : `/classes?term=${String(term._id)}`;
  const tell = (title: string) => notify([run.by], { kind: 'classes.done', title, href });
  try {
    const steps = await doing.steps(run, job);
    const { applied } = found.stats;
    await SyncRun.updateOne(
      { _id: run._id },
      { $set: { 'stats.rows': applied + steps.length, 'stats.failed': 0, failures: [] } },
    );
    for (const { title, work } of steps) {
      try {
        await work();
      } catch (error) {
        // Someone made this one by hand meanwhile.
        if (isDuplicateKey(error)) continue;
        if (!(error instanceof AppError)) throw error;
        const failures = { $each: [{ key: title, message: error.message }], $slice: FAILURES_KEPT };
        await SyncRun.updateOne({ _id: run._id }, { $inc: { 'stats.failed': 1 }, $push: { failures } });
      }
    }
    const ended = await SyncRun.findOneAndUpdate(
      { _id: run._id },
      [
        {
          $set: {
            finishedAt: '$$NOW',
            'stats.skipped': { $subtract: ['$stats.rows', { $add: ['$stats.applied', '$stats.failed'] }] },
            status: {
              $switch: {
                branches: [
                  { case: { $eq: ['$stats.failed', 0] }, then: 'succeeded' },
                  { case: { $gt: ['$stats.applied', 0] }, then: 'partial' },
                ],
                default: 'failed',
              },
            },
          },
        },
      ],
      { updatePipeline: true, returnDocument: 'after', projection: { stats: 1 } },
    ).lean();
    if (!ended) return;
    const { applied: done, failed } = ended.stats;
    log.info(doing.logged, { runId: job.runId, classes: done, failed });
    if (making) {
      // Whoever was given a batch or section while this ran may have missed the class made at that moment.
      const intakeId = { $in: job.batches.map((batch) => batch.intakeId) };
      const late = await Membership.distinct('userId', { intakeId, updatedAt: { $gte: found.startedAt } });
      await queueSeats(late.map(String), run.by);
    }
    const missed = failed > 0 && `${count(failed)} ${doing.left(failed)}: open to see why.`;
    const next = making && done > 0 && `Now choose who teaches ${done === 1 ? 'it' : 'them'}.`;
    const title = `${classes(done)} of ${term.name} ${doing.done(done)}.`;
    await tell([title, missed || next].filter(Boolean).join(' '));
  } catch (error) {
    if (lastTry) {
      const message = 'Something went wrong here. Start it again: what is done already stays.';
      const { modifiedCount } = await SyncRun.updateOne(
        { _id: run._id, status: 'running' },
        {
          $set: { status: 'failed', finishedAt: new Date() },
          $push: { failures: { $each: [{ message }], $slice: FAILURES_KEPT } },
        },
      );
      if (modifiedCount > 0) {
        await tell(`The classes of ${term.name} stopped halfway. Start again: what is done already stays.`);
      }
    }
    throw error;
  }
}

// Those of these students who have something in the class: attendance, an answer, a mark, a place in a project, or the
// course finished. Having opened a lesson is not one.
async function withRecords(offeringId: string, studentIds: Types.ObjectId[]): Promise<Set<string>> {
  const theirs = { offeringId, studentId: { $in: studentIds } };
  const found = await Promise.all([
    Attendance.distinct('studentId', theirs),
    Submission.distinct('studentId', theirs),
    RubricMark.distinct('studentId', theirs),
    EndSemMark.distinct('studentId', theirs),
    Enrollment.distinct('studentId', { ...theirs, completedAt: { $ne: null } }),
    Project.distinct('memberIds', { offeringId, memberIds: { $in: studentIds } }),
  ]);
  return new Set(found.flat().map(String));
}

// A class's list changed, in one transaction with its line in the activity log; then what is worked out from the list.
async function change(
  offeringId: string,
  by: string,
  counts: { added: number; dropped: number },
  studentIds: Types.ObjectId[],
  write: (session: ClientSession) => Promise<unknown>,
): Promise<void> {
  await mongoose.connection.transaction(async (session) => {
    await write(session);
    await writeAudit(
      {
        actorId: by,
        action: 'enrollment.changed',
        entity: 'offering',
        entityId: offeringId,
        offeringId,
        after: { ...counts, source: 'section', students: studentIds.map(String) },
      },
      session,
    );
  });
  await queueInternalMarks(offeringId);
  await expireTags([cacheTags.classroom(offeringId)]);
}

// `compute/seatStudents` (M24, UNI-10; §8.2): students into the classes of their batch and section, and out of those that
// are no longer theirs, in every term that is not over. It works from what is true now, so it can run twice. Nobody
// leaves a class that has marks or attendance of theirs: they are named to `actorId`, and take no second class of that
// course.
export async function seatStudents({ studentIds, actorId }: SeatStudentsJob, now: Date): Promise<void> {
  const [students, terms, rows] = await Promise.all([
    Membership.find(
      { userId: { $in: studentIds }, ...activeOn(now) },
      { userId: 1, name: 1, intakeId: 1, section: 1 },
    ).lean(),
    Term.find({}, { startsOn: 1, endsOn: 1 }).lean(),
    Enrollment.find({ studentId: { $in: studentIds } }, { offeringId: 1, studentId: 1, status: 1, source: 1 }).lean(),
  ]);
  const found = await Offering.find(
    {
      termId: { $in: terms.filter((term) => termStatus(term, now) !== 'closed').map((term) => term._id) },
      status: { $ne: 'completed' },
      $or: [
        { intakeId: { $in: students.flatMap((student) => student.intakeId ?? []) } },
        { _id: { $in: rows.map((row) => row.offeringId) } },
      ],
    },
    { title: 1, courseId: 1, termId: 1, intakeId: 1, section: 1, elective: 1, lockedAt: 1 },
  ).lean();
  const open = found.map((one) => ({
    id: String(one._id),
    title: one.title,
    locked: Boolean(one.lockedAt),
    section: one.section ?? null,
    courseId: String(one.courseId),
    termId: String(one.termId),
    elective: Boolean(one.elective),
    intakeId: one.intakeId ? String(one.intakeId) : null,
  }));
  const seats = new Map<string, Seat[]>();
  for (const { studentId, offeringId, status, source } of rows) {
    // They left the university, not this class (`removeMember`): here again, they belong in it again.
    if (status === 'dropped' && !source) continue;
    const seat = { classId: String(offeringId), active: status === 'active', bySection: source === 'section' };
    seats.set(String(studentId), [...(seats.get(String(studentId)) ?? []), seat]);
  }
  // The students who leave, or join, each class.
  const byClass = (pick: typeof toLeave) => {
    const moves = students.flatMap(({ userId, name, intakeId, section }) => {
      const place = { intakeId: intakeId ? String(intakeId) : null, section: section ?? null };
      return pick(place, open, seats.get(String(userId)) ?? []).map((one) => ({ one, userId, name }));
    });
    return Map.groupBy(moves, ({ one }) => one);
  };
  // A line for each class of each student.
  const failures: { classId: string; userId: string; key: string; message: string }[] = [];
  let moved = 0;

  for (const [one, leaving] of byClass(toLeave)) {
    const ids = leaving.map(({ userId }) => userId);
    const kept = one.locked ? new Set(ids.map(String)) : await withRecords(one.id, ids);
    const why = one.locked ? 'its marks are locked' : 'they have marks, attendance or work there';
    for (const { userId, name } of leaving) {
      if (!kept.has(String(userId))) continue;
      const message = `Still in ${one.title}: ${why}.`;
      failures.push({ classId: one.id, userId: String(userId), key: name, message });
    }
    const free = ids.filter((id) => !kept.has(String(id)));
    if (free.length === 0) continue;
    await change(one.id, actorId, { added: 0, dropped: free.length }, free, (session) =>
      Enrollment.deleteMany({ offeringId: one.id, studentId: { $in: free }, source: 'section' }, { session }),
    );
    for (const id of free.map(String)) seats.set(id, seats.get(id)?.filter((seat) => seat.classId !== one.id) ?? []);
    moved += free.length;
  }

  for (const [one, joining] of byClass(toJoin)) {
    const ids = joining.map(({ userId }) => userId);
    try {
      await assertUnlocked(one.id);
      await assertHandRoom(ids);
      await change(one.id, actorId, { added: ids.length, dropped: 0 }, ids, async (session) => {
        const room = await enrol(one.id, ids, byHand('section'), session, { now });
        if (room.state !== 'open') throw noRoom(room);
      });
      moved += ids.length;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const message = `Not in ${one.title} yet. ${error.message}`;
      for (const { userId, name } of joining) {
        failures.push({ classId: one.id, userId: String(userId), key: name, message });
      }
    }
  }

  log.info('students seated', { students: students.length, moved, failed: failures.length });
  if (failures.length === 0) return;
  // The list is on People. A head of department whose making of classes seated these cannot open it, and whoever changed
  // the section hears the same from their own change.
  const reading = await rolesGranting('members.manage');
  if (await Membership.exists({ userId: actorId, roleIds: { $nin: reading } })) return;
  const run = await SyncRun.create({
    kind: 'classes_seat',
    actorId,
    status: 'partial',
    startedAt: now,
    finishedAt: new Date(),
    stats: { rows: moved + failures.length, applied: moved, failed: failures.length },
    failures: failures.slice(0, FAILURES_KEPT).map(({ key, message }) => ({ key, message })),
  });
  const people = new Set(failures.map((one) => one.userId)).size;
  const same = new Set(failures.map((one) => one.classId)).size;
  const who = people === 1 ? failures[0].key : `${count(people)} students`;
  await notify([actorId], {
    kind: 'classes.done',
    title: `${classes(same)} of ${who.slice(0, 60)} did not change with the section. Open to see why.`,
    href: `/people?seats=${String(run._id)}`,
  });
}
