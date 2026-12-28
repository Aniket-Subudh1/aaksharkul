import 'server-only';
import { notFound } from 'next/navigation';
import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import { requireManage, requireMark, requireSeries, runsOf } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { assertHandRoom } from '@/lib/data/hand-limit';
import { countPeople, presetRoles, type GivenTo } from '@/lib/data/members';
import { db } from '@/lib/db';
import { activeOn, openOn } from '@/lib/domain/membership';
import { cleanLoginId, contactOf } from '@/lib/domain/student-id';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { wordsFor } from '@/lib/domain/words';
import { AppError } from '@/lib/errors';
import { Assessment } from '@/lib/models/assessment';
import { Enrollment } from '@/lib/models/enrollment';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Submission } from '@/lib/models/submission';
import { TestGrant, type TestGrantDoc } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { NO_ID } from '@/lib/models/tenant';
import type { SERIES_GIVEN_TO } from '@/lib/schemas/series';
import { GIVEN_TO, TEST_LIMITS, type GiveTest } from '@/lib/schemas/tests';
import type { Person } from '@/lib/data/meetings';

const PAGE = 10;

// M20b (TST-02, TST-03): who takes a standalone test and who helps with it, for its page.
export type WhoTakes = {
  to: (typeof GIVEN_TO)[number];
  groups: { id: string; name: string }[];
  // M23 (INS-05): the batches whose students take it.
  batches: { id: string; name: string }[];
  // People given the test by name, ten a page.
  people: { rows: { id: string; name: string; contact: string }[]; total: number };
  // People a share link let in.
  byLink: number;
  // How many students it is given to now, each counted once: "48 students can take it."
  students: number;
  helpers: { id: string; name: string }[];
  // M20b (TST-06): the second chances given, the latest first; one that someone has used cannot be taken back.
  chances: {
    id: string;
    opensAt: Date;
    closesAt: Date;
    reason: string;
    people: number;
    groups: string[];
    used: boolean;
  }[];
};

// What something is given to without a link: whether to every student, its groups and batches, the people named (ten a
// page), and how many students that is now, each counted once.
async function givenSummary(givenTo: GivenTo, named: QueryFilter<TestGrantDoc>, page: number) {
  const groupIds = givenTo?.groupIds ?? [];
  const batchIds = givenTo?.batchIds ?? [];
  const everyone = Boolean(givenTo?.everyone);
  const [groups, batches, grants, total, students] = await Promise.all([
    Group.find({ _id: { $in: groupIds } }, { name: 1 })
      .sort({ name: 1 })
      .lean(),
    batchIds.length > 0
      ? Offering.find({ _id: { $in: batchIds } }, { title: 1 })
          .sort({ title: 1, _id: 1 })
          .lean()
      : [],
    TestGrant.find(named, { userId: 1 })
      .sort({ grantedAt: -1, _id: -1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .lean(),
    TestGrant.countDocuments(named),
    presetRoles('student'),
  ]);
  const everyNamed = everyone ? [] : await TestGrant.distinct('userId', named);
  const [people, count] = await Promise.all([
    Membership.find(
      { userId: { $in: grants.map((g) => g.userId) } },
      { userId: 1, name: 1, email: 1, loginId: 1 },
    ).lean(),
    countPeople(
      everyone
        ? { roleIds: { $in: students }, candidate: { $ne: true } }
        : { $or: [{ groupIds: { $in: groupIds } }, { userId: { $in: everyNamed } }] },
      batchIds,
    ),
  ]);
  const personOf = new Map(people.map((m) => [String(m.userId), m]));
  return {
    everyone,
    groups: groups.map((g) => ({ id: String(g._id), name: g.name })),
    batches: batches.map((run) => ({ id: String(run._id), name: run.title })),
    people: {
      total,
      rows: grants.flatMap((g) => {
        const member = personOf.get(String(g.userId));
        return member ? [{ id: String(member.userId), name: member.name, contact: contactOf(member) }] : [];
      }),
    },
    students: count,
  };
}

// For whoever manages the test or helps with it. A course's test is for the course's students, so it has none of this.
export async function whoTakes(assessmentId: string, page: number): Promise<WhoTakes> {
  const viewer = await requireViewer('member');
  const { offeringId } = await requireMark(viewer, assessmentId);
  if (offeringId) notFound();
  await db();
  const test = await Assessment.findById(assessmentId, { givenTo: 1, helperIds: 1, chances: 1 }).lean();
  if (!test) notFound();
  const [given, byLink, helpers, chances] = await Promise.all([
    givenSummary(test.givenTo, { assessmentId: test._id, by: { $gt: NO_ID } }, page),
    TestGrant.countDocuments({ assessmentId: test._id, linkId: { $gt: NO_ID } }),
    Membership.find({ userId: { $in: test.helperIds ?? [] } }, { userId: 1, name: 1 })
      .sort({ name: 1 })
      .lean(),
    chancesOf(test),
  ]);
  return {
    to: given.everyone
      ? 'everyone'
      : given.groups.length + given.batches.length + given.people.total > 0
        ? 'chosen'
        : 'link',
    groups: given.groups,
    batches: given.batches,
    people: given.people,
    byLink,
    students: given.students,
    helpers: helpers.map((m) => ({ id: String(m.userId), name: m.name })),
    chances,
  };
}

// A test's second chances as its page lists them, the latest first; one somebody has used cannot be taken back.
async function chancesOf(test: {
  _id: Types.ObjectId;
  chances?:
    | {
        _id: Types.ObjectId;
        userIds: Types.ObjectId[];
        groupIds: Types.ObjectId[];
        opensAt: Date;
        closesAt: Date;
        reason?: string | null;
      }[]
    | null;
}): Promise<WhoTakes['chances']> {
  const chances = test.chances ?? [];
  if (chances.length === 0) return [];
  const [groups, used] = await Promise.all([
    Group.find({ _id: { $in: chances.flatMap((chance) => chance.groupIds) } }, { name: 1 }).lean(),
    Submission.distinct('chanceId', { assessmentId: test._id, chanceId: { $in: chances.map((chance) => chance._id) } }),
  ]);
  const groupName = new Map(groups.map((g) => [String(g._id), g.name]));
  return chances
    .map((chance) => ({
      id: String(chance._id),
      opensAt: chance.opensAt,
      closesAt: chance.closesAt,
      reason: chance.reason ?? '',
      people: chance.userIds.length,
      groups: chance.groupIds.flatMap((id) => groupName.get(String(id)) ?? []),
      used: used.some((id) => String(id) === String(chance._id)),
    }))
    .sort((a, b) => b.opensAt.getTime() - a.opensAt.getTime());
}

// M20b (TST-06): a test's second chances, a course's test's too, for whoever manages it or helps with it.
export async function listChances(assessmentId: string): Promise<WhoTakes['chances']> {
  const viewer = await requireViewer('member');
  await requireMark(viewer, assessmentId);
  await db();
  const test = await Assessment.findById(assessmentId, { chances: 1 }).lean();
  if (!test) notFound();
  return chancesOf(test);
}

type Given = { assessmentId: string } | { seriesId: string };

// Whoever says who takes a test, or a series.
async function requireGiver(thing: Given): Promise<Viewer> {
  const viewer = await requireViewer('member');
  if ('assessmentId' in thing) await requireManage(viewer, thing.assessmentId);
  else await requireSeries(viewer, thing.seriesId);
  await db();
  return viewer;
}

// Everyone named on a test or a series, for the modal that changes who takes it: every one of them, since what the
// modal sends replaces the list. At most TEST_LIMITS.named.
export async function namedPeople(thing: Given): Promise<Person[]> {
  await requireGiver(thing);
  const grants = await TestGrant.find({ ...thing, by: { $gt: NO_ID } }, { userId: 1 })
    .limit(TEST_LIMITS.named)
    .lean();
  const people = await Membership.find(
    { userId: { $in: grants.map((g) => g.userId) } },
    { userId: 1, name: 1, email: 1, loginId: 1 },
  )
    .sort({ name: 1 })
    .lean();
  return people.map((m) => ({ id: String(m.userId), name: m.name, detail: contactOf(m), staff: false }));
}

// M20b (TST-07): who takes a series, for whoever manages it: every test of it is theirs to take.
export type WhoTakesSeries = Pick<WhoTakes, 'groups' | 'batches' | 'people' | 'students'> & {
  to: (typeof SERIES_GIVEN_TO)[number];
};

export async function whoTakesSeries(seriesId: string, page: number): Promise<WhoTakesSeries> {
  const viewer = await requireViewer('member');
  await requireSeries(viewer, seriesId);
  const series = await TestSeries.findById(seriesId, { givenTo: 1 }).lean();
  if (!series) notFound();
  const { everyone, ...given } = await givenSummary(series.givenTo, { seriesId: series._id }, page);
  return { to: everyone ? 'everyone' : 'chosen', ...given };
}

// M23 (INS-05): the runs whose students someone may be given a test by, as a filter: those the viewer teaches or assists
// in, and those they look after or see in their scope.
const givableRuns = (viewer: Viewer) =>
  runsOf(viewer, ['tests.manage', 'batches.manage', 'courses.manage', 'courses.view']);

export type RunToGive = { id: string; title: string; students: number; startsOn: string | null; endsOn: string | null };
const GIVES = 200;

// M23 (INS-05): the batches the modal that changes who takes it offers: those on now or still to come that the viewer
// may give it to, the latest to start first; and before them every batch it is given to already, ended or somebody
// else's too, since what the modal sends replaces the list. None where batches are off.
export async function runsToGive(thing: Given): Promise<RunToGive[]> {
  const viewer = await requireGiver(thing);
  if (!viewerHas(viewer, 'batches')) return [];
  const given =
    'assessmentId' in thing
      ? await Assessment.findById(thing.assessmentId, { 'givenTo.batchIds': 1 }).lean()
      : await TestSeries.findById(thing.seriesId, { 'givenTo.batchIds': 1 }).lean();
  const already = given?.givenTo?.batchIds ?? [];
  const now = new Date();
  const fields = { title: 1, startsOn: 1, endsOn: 1 } as const;
  const ahead = { $or: [{ endsOn: null }, { endsOn: { $gte: istDateToDate(istDayKey(now)) } }] };
  const [chosen, offered] = await Promise.all([
    already.length > 0
      ? Offering.find({ _id: { $in: already } }, fields)
          .sort({ startsOn: -1, _id: -1 })
          .lean()
      : [],
    Offering.find({ $and: [{ _id: { $nin: already } }, ahead, await givableRuns(viewer)] }, fields)
      .sort({ startsOn: -1, _id: -1 })
      .limit(GIVES)
      .lean(),
  ]);
  const runs = [...chosen, ...offered];
  const counts = await Enrollment.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { offeringId: { $in: runs.map((run) => run._id) }, status: 'active', ...openOn(now) } },
    { $group: { _id: '$offeringId', n: { $sum: 1 } } },
  ]);
  const studentsOf = new Map(counts.map((row) => [String(row._id), row.n]));
  return runs.map((run) => ({
    id: String(run._id),
    title: run.title,
    students: studentsOf.get(String(run._id)) ?? 0,
    startsOn: run.startsOn ? istDayKey(run.startsOn) : null,
    endsOn: run.endsOn ? istDayKey(run.endsOn) : null,
  }));
}

// Whom a form gives a test or a series to: everyone, or the groups, batches and people chosen, or nobody. All of them
// are this workspace's, found by the query and never taken from the form's word; a batch is one the viewer may give to,
// or one it was given to already (`before`). Where batches are off the form does not ask, and those stay as they are.
export async function whomToGive(
  viewer: Viewer,
  input: Pick<GiveTest, 'to' | 'groupIds[]' | 'batchIds[]' | 'userIds[]' | 'names'>,
  before: GivenTo,
): Promise<{ everyone: boolean; groupIds: Types.ObjectId[]; batchIds: Types.ObjectId[]; people: string[] }> {
  if (input.to !== 'chosen') return { everyone: input.to === 'everyone', groupIds: [], batchIds: [], people: [] };
  const asked = input['groupIds[]'];
  const groups = asked.length > 0 ? await Group.find({ _id: { $in: asked } }, { _id: 1 }).lean() : [];
  if (groups.length !== asked.length) {
    throw new AppError('VALIDATION', 'Choose groups of this workspace.', {
      'groupIds[]': ['Choose groups of this workspace.'],
    });
  }
  const already = before?.batchIds ?? [];
  let batchIds = already;
  if (viewerHas(viewer, 'batches')) {
    const chosen = input['batchIds[]'];
    batchIds = already.filter((id) => chosen.includes(String(id)));
    const added = chosen.filter((id) => !already.some((had) => String(had) === id));
    const found =
      added.length > 0
        ? await Offering.find({ $and: [{ _id: { $in: added } }, await givableRuns(viewer)] }, { _id: 1 }).lean()
        : [];
    if (found.length !== added.length) {
      const { run } = wordsFor(viewer.workspace?.kind ?? 'institute');
      const message = `Choose only a ${run} you look after.`;
      throw new AppError('VALIDATION', message, { 'batchIds[]': [message] });
    }
    batchIds = [...batchIds, ...found.map((run) => run._id)];
  }
  const people = await studentsNamed(input['userIds[]'], input.names);
  if (people.length > TEST_LIMITS.named) {
    const message = `Name at most ${TEST_LIMITS.named} people, or give it to a group.`;
    throw new AppError('VALIDATION', message, { names: [message] });
  }
  // M21 (STO-19): someone given a test by name counts as added by hand.
  await assertHandRoom(people);
  return { everyone: false, groupIds: groups.map((group) => group._id), batchIds, people };
}

// The same as the activity log keeps it.
export const givenCounts = (givenTo: GivenTo, people: number) => ({
  everyone: Boolean(givenTo?.everyone),
  groups: givenTo?.groupIds?.length ?? 0,
  batches: givenTo?.batchIds?.length ?? 0,
  people,
});

// The grants by name of a test or a series brought in line with the people now named, inside the caller's transaction:
// one for each person newly named, none for someone no longer named. A grant someone holds another way (a link they
// came through) stays as it is. Answers how many were named before.
export async function nameGrants(
  thing: { assessmentId: Types.ObjectId } | { seriesId: Types.ObjectId },
  people: readonly string[],
  by: string,
  now: Date,
  session: ClientSession,
): Promise<number> {
  // One after the other: a transaction takes one operation at a time.
  const named = await TestGrant.find({ ...thing, by: { $gt: NO_ID } }, { userId: 1 }, { session }).lean();
  const holders = await TestGrant.find({ ...thing, userId: { $in: people } }, { userId: 1 }, { session }).lean();
  const holds = new Set(holders.map((g) => String(g.userId)));
  const dropped = named.filter((g) => !people.includes(String(g.userId)));
  const added = people.filter((id) => !holds.has(id));
  if (dropped.length > 0) await TestGrant.deleteMany({ _id: { $in: dropped.map((g) => g._id) } }, { session });
  if (added.length > 0) {
    await TestGrant.insertMany(
      added.map((userId) => ({ ...thing, userId, by, grantedAt: now })),
      { session },
    );
  }
  return named.length;
}

// The students of this workspace a form names: by the picker's accounts, and by a pasted list of e-mails and
// IDs. Found by the query, never taken from the form's word; a line or an id that is no student here is refused.
export async function studentsNamed(userIds: readonly string[], names: readonly string[]): Promise<string[]> {
  const typed = names.map((line) =>
    line.includes('@') ? { email: line.toLowerCase() } : { loginId: cleanLoginId(line) },
  );
  const students = { roleIds: { $in: await presetRoles('student') }, ...activeOn(new Date()) };
  const [byLine, ticked] = await Promise.all([
    typed.length > 0
      ? Membership.find(
          {
            ...students,
            $or: [
              { email: { $in: typed.flatMap((t) => ('email' in t ? [t.email] : [])) } },
              { loginId: { $in: typed.flatMap((t) => ('loginId' in t && t.loginId ? [t.loginId] : [])) } },
            ],
          },
          { userId: 1, email: 1, loginId: 1 },
        ).lean()
      : [],
    userIds.length > 0 ? Membership.find({ ...students, userId: { $in: userIds } }, { userId: 1 }).lean() : [],
  ]);
  const wrong = typed.findIndex((t) =>
    'email' in t
      ? !byLine.some((m) => m.email === t.email)
      : !t.loginId || !byLine.some((m) => m.loginId === t.loginId),
  );
  if (wrong >= 0) {
    const message = `Line ${wrong + 1}: '${names[wrong]}' is not a student here.`;
    throw new AppError('VALIDATION', message, { names: [message] });
  }
  if (ticked.length !== userIds.length) {
    throw new AppError('VALIDATION', 'Choose students of this workspace.', {
      'userIds[]': ['Choose students of this workspace.'],
    });
  }
  return [...new Set([...byLine, ...ticked].map((m) => String(m.userId)))];
}
