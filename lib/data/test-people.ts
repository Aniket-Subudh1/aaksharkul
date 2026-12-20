import 'server-only';
import { notFound } from 'next/navigation';
import type { ClientSession, QueryFilter, Types } from 'mongoose';
import { requireMark, requireSeries } from '@/lib/auth/access';
import { requireViewer } from '@/lib/auth/session';
import { presetRoles } from '@/lib/data/members';
import { db } from '@/lib/db';
import { activeOn } from '@/lib/domain/membership';
import { cleanLoginId, contactOf } from '@/lib/domain/student-id';
import { AppError } from '@/lib/errors';
import { Assessment } from '@/lib/models/assessment';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { Submission } from '@/lib/models/submission';
import { TestGrant, type TestGrantDoc } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { NO_ID } from '@/lib/models/tenant';
import type { SERIES_GIVEN_TO } from '@/lib/schemas/series';
import { GIVEN_TO } from '@/lib/schemas/tests';

const PAGE = 10;

// M20b (TST-02, TST-03): who takes a standalone test and who helps with it, for its page.
export type WhoTakes = {
  to: (typeof GIVEN_TO)[number];
  groups: { id: string; name: string }[];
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

// What something is given to without a link: whether to every student, its groups, the people named (ten a page), and
// how many students that is now, each counted once.
async function givenSummary(
  givenTo: { everyone?: boolean | null; groupIds?: Types.ObjectId[] | null } | null | undefined,
  named: QueryFilter<TestGrantDoc>,
  page: number,
) {
  const groupIds = givenTo?.groupIds ?? [];
  const everyone = Boolean(givenTo?.everyone);
  const [groups, grants, total, students] = await Promise.all([
    Group.find({ _id: { $in: groupIds } }, { name: 1 })
      .sort({ name: 1 })
      .lean(),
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
    Membership.countDocuments({
      ...activeOn(new Date()),
      ...(everyone
        ? { roleIds: { $in: students }, candidate: { $ne: true } }
        : { $or: [{ groupIds: { $in: groupIds } }, { userId: { $in: everyNamed } }] }),
    }),
  ]);
  const personOf = new Map(people.map((m) => [String(m.userId), m]));
  return {
    everyone,
    groups: groups.map((g) => ({ id: String(g._id), name: g.name })),
    people: {
      total,
      rows: grants.flatMap((g) => {
        const member = personOf.get(String(g.userId));
        return member ? [{ id: String(member._id), name: member.name, contact: contactOf(member) }] : [];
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
  const chances = test.chances ?? [];
  const [given, byLink, helpers, chanceGroups, used] = await Promise.all([
    givenSummary(test.givenTo, { assessmentId: test._id, by: { $gt: NO_ID } }, page),
    TestGrant.countDocuments({ assessmentId: test._id, linkId: { $gt: NO_ID } }),
    Membership.find({ userId: { $in: test.helperIds ?? [] } }, { userId: 1, name: 1 })
      .sort({ name: 1 })
      .lean(),
    Group.find({ _id: { $in: chances.flatMap((chance) => chance.groupIds) } }, { name: 1 }).lean(),
    Submission.distinct('chanceId', { assessmentId: test._id, chanceId: { $in: chances.map((chance) => chance._id) } }),
  ]);
  const groupName = new Map(chanceGroups.map((g) => [String(g._id), g.name]));
  return {
    to: given.everyone ? 'everyone' : given.groups.length + given.people.total > 0 ? 'chosen' : 'link',
    groups: given.groups,
    people: given.people,
    byLink,
    students: given.students,
    helpers: helpers.map((m) => ({ id: String(m._id), name: m.name })),
    chances: chances
      .map((chance) => ({
        id: String(chance._id),
        opensAt: chance.opensAt,
        closesAt: chance.closesAt,
        reason: chance.reason ?? '',
        people: chance.userIds.length,
        groups: chance.groupIds.flatMap((id) => groupName.get(String(id)) ?? []),
        used: used.some((id) => String(id) === String(chance._id)),
      }))
      .sort((a, b) => b.opensAt.getTime() - a.opensAt.getTime()),
  };
}

// M20b (TST-07): who takes a series, for whoever manages it: every test of it is theirs to take.
export type WhoTakesSeries = Pick<WhoTakes, 'groups' | 'people' | 'students'> & {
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

// The students of this workspace a form names: by the picker's membership ids, and by a pasted list of e-mails and
// IDs. Found by the query, never taken from the form's word; a line or an id that is no student here is refused.
export async function studentsNamed(memberIds: readonly string[], names: readonly string[]): Promise<string[]> {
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
    memberIds.length > 0 ? Membership.find({ ...students, _id: { $in: memberIds } }, { userId: 1 }).lean() : [],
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
  if (ticked.length !== memberIds.length) {
    throw new AppError('VALIDATION', 'Choose students of this workspace.', {
      'memberIds[]': ['Choose students of this workspace.'],
    });
  }
  return [...new Set([...byLine, ...ticked].map((m) => String(m.userId)))];
}
