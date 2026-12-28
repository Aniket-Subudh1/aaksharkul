import 'server-only';
import { randomBytes } from 'node:crypto';
import { notFound } from 'next/navigation';
import { isValidObjectId, Types, type QueryFilter } from 'mongoose';
import { can, canAtRun, contentRole, offeringFacts, requireKeeper, runsOf } from '@/lib/auth/access';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { roomFor } from '@/lib/data/enrolment';
import { db } from '@/lib/db';
import { runPhase, type JoinState, type RunPhase } from '@/lib/domain/runs';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Listing } from '@/lib/models/listing';
import { Membership } from '@/lib/models/membership';
import { Offering, type OfferingDoc } from '@/lib/models/offering';
import { pageSize } from '@/lib/schemas/common';
import type { OFFERING_STATUSES } from '@/lib/schemas/structure';

// M23 (INS-01; §7.1): a workspace's batches, for whoever looks after them: the runs of its courses, with their dates.

const day = (date?: Date | null) => (date ? istDayKey(date) : null);

// What a run starts with when a person makes it, with a course or as another batch of one: a first part and its join
// link, open. The caller writes it.
export const newRun = (of: {
  courseId: Types.ObjectId;
  title: string;
  facultyIds: string[];
  startsOn?: Date;
  endsOn?: Date;
}) => ({
  _id: new Types.ObjectId(),
  ...of,
  category: 'skill' as const,
  credits: { theory: 0, practice: 0, project: 0 },
  modules: [{ _id: new Types.ObjectId(), title: 'Module 1', order: 0 }],
  status: 'draft' as const,
  joinToken: randomBytes(18).toString('base64url'),
  joinOpen: true,
});

// The runs the viewer sees here: those they teach or assist in, and those that a permission to see, run or keep them
// reaches. `{}` for every one of them. Not found for someone who has nothing to do with any, a student for one.
async function reader(): Promise<{ viewer: Viewer; reach: QueryFilter<OfferingDoc> }> {
  const viewer = await requireViewer('member');
  await requireModule('batches');
  await db();
  const reach = await runsOf(viewer, ['courses.view', 'courses.manage', 'batches.manage']);
  if (reach.$or && !viewer.permissions.has('courses.create') && !(await Offering.exists(reach))) notFound();
  return { viewer, reach };
}

export type RunRow = {
  id: string;
  title: string;
  course: { id: string; title: string };
  // YYYY-MM-DD in India; null where the run has no such day.
  startsOn: string | null;
  endsOn: string | null;
  phase: RunPhase;
  status: (typeof OFFERING_STATUSES)[number];
  students: number;
  teachers: string[];
  // Whether the viewer changes its name and dates and fills it (`requireKeeper`).
  keeps: boolean;
};

const FIELDS = {
  title: 1,
  courseId: 1,
  startsOn: 1,
  endsOn: 1,
  status: 1,
  facultyIds: 1,
  departmentId: 1,
  joinOpen: 1,
} as const;
type Found = { _id: Types.ObjectId } & Pick<OfferingDoc, Exclude<keyof typeof FIELDS, '_id'>>;

async function rowsOf(viewer: Viewer, runs: Found[]): Promise<RunRow[]> {
  const today = istDayKey(new Date());
  const [courses, teachers, students, keeps] = await Promise.all([
    Course.find({ _id: { $in: runs.map((run) => run.courseId) } }, { title: 1 }).lean(),
    Membership.find({ userId: { $in: runs.flatMap((run) => run.facultyIds) } }, { userId: 1, name: 1 }).lean(),
    Enrollment.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { offeringId: { $in: runs.map((run) => run._id) }, status: 'active' } },
      { $group: { _id: '$offeringId', n: { $sum: 1 } } },
    ]),
    Promise.all(
      runs.map(
        async (run) =>
          run.facultyIds.some((id) => id.equals(viewer.staffId)) ||
          (await canAtRun(viewer, 'batches.manage', run)) ||
          canAtRun(viewer, 'courses.manage', run),
      ),
    ),
  ]);
  const titleOf = new Map(courses.map((course) => [String(course._id), course.title]));
  const nameOf = new Map(teachers.map((member) => [String(member.userId), member.name]));
  const countOf = new Map(students.map((row) => [String(row._id), row.n]));
  return runs.map((run, i) => {
    const [startsOn, endsOn] = [day(run.startsOn), day(run.endsOn)];
    return {
      id: String(run._id),
      title: run.title,
      course: { id: String(run.courseId), title: titleOf.get(String(run.courseId)) ?? run.title },
      startsOn,
      endsOn,
      phase: runPhase(startsOn, endsOn, today),
      status: run.status,
      students: countOf.get(String(run._id)) ?? 0,
      teachers: run.facultyIds.flatMap((id) => nameOf.get(String(id)) ?? []),
      keeps: keeps[i],
    };
  });
}

// The runs in one phase today, as `runPhase` says of one.
const inPhase = (phase: RunPhase, today: Date): QueryFilter<OfferingDoc>[] =>
  phase === 'ended'
    ? [{ endsOn: { $lt: today } }]
    : phase === 'soon'
      ? [{ startsOn: { $gt: today } }]
      : [
          { $or: [{ startsOn: null }, { startsOn: { $lte: today } }] },
          { $or: [{ endsOn: null }, { endsOn: { $gte: today } }] },
        ];

// How many batches, and how many courses, one search finds by name.
const FOUND = 500;

// A page of batches: those on now or still to come, then the ended ones, in each the latest to start first and one
// without a first day last. Words are looked for in the batch's name and its course's.
export async function listRuns(filter: {
  q?: string;
  courseId?: string;
  phase?: RunPhase;
  page: number;
}): Promise<{ rows: RunRow[]; total: number }> {
  const { viewer, reach } = await reader();
  const q = filter.q?.trim();
  const named = q ? { $text: { $search: q } } : null;
  const [runs, courses] = named
    ? await Promise.all([
        Offering.find(named, { _id: 1 }).limit(FOUND).lean(),
        Course.find(named, { _id: 1 }).limit(FOUND).lean(),
      ])
    : [[], []];
  const today = istDateToDate(istDayKey(new Date()));
  const query: QueryFilter<OfferingDoc> = {
    $and: [
      reach,
      ...(named
        ? [{ $or: [{ _id: { $in: runs.map((run) => run._id) } }, { courseId: { $in: courses.map((c) => c._id) } }] }]
        : []),
      ...(filter.courseId && isValidObjectId(filter.courseId) ? [{ courseId: filter.courseId }] : []),
      ...(filter.phase ? inPhase(filter.phase, today) : []),
    ],
  };
  const parts: QueryFilter<OfferingDoc>[] = filter.phase
    ? [query]
    : [
        { $and: [query, { $or: [{ endsOn: null }, { endsOn: { $gte: today } }] }] },
        { $and: [query, { endsOn: { $lt: today } }] },
      ];
  const counts = await Promise.all(parts.map((part) => Offering.countDocuments(part)));
  const docs: Found[] = [];
  let skip = (filter.page - 1) * pageSize;
  for (const [i, part] of parts.entries()) {
    if (docs.length < pageSize && skip < counts[i]) {
      const found = Offering.find(part, FIELDS).sort({ startsOn: -1, _id: -1 });
      docs.push(
        ...(await found
          .skip(skip)
          .limit(pageSize - docs.length)
          .lean<Found[]>()),
      );
    }
    skip = Math.max(0, skip - counts[i]);
  }
  return { rows: await rowsOf(viewer, docs), total: counts.reduce((sum, n) => sum + n, 0) };
}

export type RunFacts = RunRow & {
  // Whether a new student may come in today, by the link, a file or a sale, and how many it holds at most.
  joining: JoinState;
  limit: number;
  joinOpen: boolean;
  // For whoever sells: whether the course's page sells this batch, another one, or is not made yet. Null otherwise.
  sale: 'here' | 'elsewhere' | 'none' | null;
  // Whether the viewer opens it, its lessons and people. The front desk keeps a batch without opening it.
  opens: boolean;
  // Whether they choose who teaches it.
  staffs: boolean;
};

// One batch, for its side panel and the Batch section of its Overview: not found where the list would not show it.
export async function getRunFacts(offeringId: string): Promise<RunFacts> {
  const { viewer, reach } = await reader();
  const run = isValidObjectId(offeringId)
    ? await Offering.findOne({ $and: [{ _id: offeringId }, reach] }, FIELDS).lean<Found>()
    : null;
  if (!run) notFound();
  const sells = can(viewer, 'store.manage', {});
  const [[row], room, access, staffs, page] = await Promise.all([
    rowsOf(viewer, [run]),
    roomFor(offeringId, { known: [], strangers: 1, now: new Date() }),
    contentRole(viewer, offeringId),
    canAtRun(viewer, 'courses.manage', run),
    sells ? Listing.findOne({ itemId: run.courseId }, { offeringId: 1 }).lean() : null,
  ]);
  return {
    ...row,
    joining: room.state,
    limit: room.limit,
    joinOpen: run.joinOpen,
    sale: !sells ? null : !page ? 'none' : page.offeringId?.equals(run._id) ? 'here' : 'elsewhere',
    opens: access !== null && access !== 'learn',
    staffs,
  };
}

export type FillSource = Pick<RunRow, 'id' | 'title' | 'students' | 'startsOn' | 'endsOn'>;
const FILLS = 200;

// INS-03: the batches whose students may be added to this one: those the viewer fills too and that have students, its
// own course's first, the latest to start first.
export async function listFillSources(offeringId: string): Promise<FillSource[]> {
  const viewer = await requireViewer('member');
  await requireModule('batches');
  await requireKeeper(viewer, offeringId);
  const [own, reach] = await Promise.all([
    offeringFacts(offeringId),
    runsOf(viewer, ['courses.manage', 'batches.manage']),
  ]);
  const runs = await Offering.find({ $and: [{ _id: { $ne: offeringId } }, reach] }, FIELDS)
    .sort({ startsOn: -1, _id: -1 })
    .limit(FILLS)
    .lean<Found[]>();
  const rows = (await rowsOf(viewer, runs)).filter((row) => row.keeps && row.students > 0);
  const same = (row: RunRow) => Number(row.course.id === String(own?.courseId));
  return rows
    .sort((a, b) => same(b) - same(a))
    .map(({ id, title, students, startsOn, endsOn }) => ({ id, title, students, startsOn, endsOn }));
}

export type RunCourse = { id: string; title: string; runs: number };

// The courses of the batches the viewer sees, for the list's filter; all that are taught here, for whoever sees every
// batch and may make one. `runs`: how many batches each has, which numbers the next one.
export async function listRunCourses(): Promise<RunCourse[]> {
  const { reach } = await reader();
  const query = reach.$or
    ? { _id: { $in: await Offering.distinct('courseId', reach) } }
    : { status: { $ne: 'archived' as const } };
  const courses = await Course.find(query, { title: 1 }).sort({ title: 1, _id: 1 }).limit(FOUND).lean();
  const counts = await Offering.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { courseId: { $in: courses.map((course) => course._id) } } },
    { $group: { _id: '$courseId', n: { $sum: 1 } } },
  ]);
  const countOf = new Map(counts.map((row) => [String(row._id), row.n]));
  return courses.map((course) => ({
    id: String(course._id),
    title: course.title,
    runs: countOf.get(String(course._id)) ?? 0,
  }));
}
