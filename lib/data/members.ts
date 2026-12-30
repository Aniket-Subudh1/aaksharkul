import 'server-only';
import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import { db } from '@/lib/db';
import { activeOn, openOn } from '@/lib/domain/membership';
import type { PersonDetails } from '@/lib/domain/people-file';
import { permissionsOf } from '@/lib/domain/permissions';
import { eitherWay, holderOf } from '@/lib/domain/student-id';
import type { AssessmentDoc } from '@/lib/models/assessment';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership, type MembershipDoc } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { TestGrant, type TestGrantDoc } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { MODULE_KEYS } from '@/lib/schemas/modules';
import type { Permission, PresetKey } from '@/lib/schemas/permissions';
import { workspaceInScope } from '@/lib/tenancy';

// M19 (WSP-05): the workspace's roles that give a permission (a preset's from code, a custom role's from its own
// list), and any presets named besides. A workspace has at most 28 roles. Who may teach or assist in a course, for
// example, is a member holding a role that gives `courses.create`, or the Assistant preset.
export async function rolesGranting(permission: Permission, ...presets: PresetKey[]): Promise<Types.ObjectId[]> {
  await db();
  const roles = await Role.find({}, { preset: 1, permissions: 1 }).limit(40).lean();
  return roles
    .filter(
      (role) => (role.preset && presets.includes(role.preset)) || permissionsOf([role], MODULE_KEYS).has(permission),
    )
    .map((role) => role._id);
}

// Whether someone may teach here now: a course's coordinator, and whoever takes over from a person who leaves (WSP-15).
export async function canTeach(userId: string): Promise<boolean> {
  const roleIds = { $in: await rolesGranting('courses.create') };
  return Boolean(await Membership.exists({ userId, roleIds, ...activeOn(new Date()) }));
}

// The workspace's roles of these presets: those enrolled by roll number or e-mail hold the Student preset, for example.
export async function presetRoles(...presets: PresetKey[]): Promise<Types.ObjectId[]> {
  await db();
  return (await Role.find({ preset: { $in: presets } }, { _id: 1 }).lean()).map((role) => role._id);
}

// Whom the typed IDs or roll numbers name, among this workspace's students. One student's ID may be another's roll
// number: the number is what a list has, so it goes first.
export async function studentsWithIds(ids: readonly string[]): Promise<Map<string, Types.ObjectId>> {
  if (ids.length === 0) return new Map();
  const found = await Membership.find(
    {
      ...activeOn(new Date()),
      roleIds: { $in: await presetRoles('student') },
      $or: [{ loginId: { $in: eitherWay(ids) } }, { rollNo: { $in: eitherWay(ids) } }],
    },
    { userId: 1, loginId: 1, rollNo: 1 },
  ).lean();
  const by = (key: 'loginId' | 'rollNo') =>
    new Map(found.flatMap((one) => (one[key] ? [[one[key], one.userId] as const] : [])));
  const holders = [by('rollNo'), by('loginId')];
  return new Map(
    ids.flatMap((id) => {
      const [userId] = holders.flatMap((one) => holderOf(one, id) ?? []);
      return userId ? [[id, userId] as const] : [];
    }),
  );
}

export type NewMember = { id: Types.ObjectId; invited: boolean };
export type NewPerson = {
  // A student without an e-mail has a name and the ID they sign in with instead (M24, UNI-01).
  email?: string;
  name?: string;
  loginId?: string | null;
  roleId: Types.ObjectId;
  details?: PersonDetails;
};

// People into this workspace, each with the account their e-mail has or one made for them (`invited` when they have to
// accept it), inside the caller's transaction. The caller leaves out whoever is a member already, and has checked the
// role, its own right to give it and the day's limit; it tells them once they are written (`enqueueInvitations`).
export async function makeMembers(
  people: readonly NewPerson[],
  addedBy: string,
  session: ClientSession,
): Promise<NewMember[]> {
  if (people.length === 0) return [];
  const emails = people.flatMap((person) => person.email ?? []);
  const accounts = await User.find({ email: { $in: emails } }, { email: 1, name: 1 }, { session }).lean();
  const known = new Map(accounts.map((account) => [account.email, account]));
  // Someone a test's link let in is here without a role: they become a full member.
  const guests = new Set(
    (
      await Membership.find(
        { userId: { $in: accounts.map((account) => account._id) }, candidate: true },
        { userId: 1 },
        { session },
      ).lean()
    ).map((guest) => String(guest.userId)),
  );
  const made = people.map(({ email, name, loginId, roleId, details }) => {
    const account = email ? known.get(email) : undefined;
    return {
      id: account?._id ?? new Types.ObjectId(),
      // Someone new gives their name when they accept; until then the list shows what comes before the @.
      name: account?.name ?? (name || (email ?? '').slice(0, email?.indexOf('@'))),
      email,
      account: account !== undefined,
      member: { roleIds: [roleId], addedBy, ...details, ...(loginId && { loginId }) },
    };
  });
  await User.insertMany(
    made
      .filter((one) => !one.account)
      .map(({ id, name, email }) => ({ _id: id, name, email, status: email ? 'invited' : 'active' })),
    { session },
  );
  const [joining, staying] = [false, true].map((guest) => made.filter((one) => guests.has(String(one.id)) === guest));
  await Membership.insertMany(
    joining.map(({ id, name, email, member }) => ({ userId: id, name, email, ...member })),
    { session },
  );
  if (staying.length > 0) {
    await Membership.bulkWrite(
      staying.map(({ id, member }) => ({
        updateOne: { filter: { userId: id }, update: { $set: { candidate: false, ...member } } },
      })),
      { session },
    );
  }
  return made.map(({ id, email, account }) => ({ id, invited: Boolean(email) && !account }));
}

// M20b (TST-02), M23 (INS-05): what a test or a series is given to without a grant. Everyone means every member with the
// Student role (someone a link let in is not one), a group whoever's membership holds it, and a batch whoever learns in
// that run now, while what they paid for is open.
export type GivenTo =
  | { everyone?: boolean | null; groupIds?: Types.ObjectId[] | null; batchIds?: Types.ObjectId[] | null }
  | null
  | undefined;

// The members whom everyone and the groups mean, as the clauses of an "or"; none when it is given to neither.
async function givenMembers(givenTo: GivenTo) {
  const groupIds = givenTo?.groupIds ?? [];
  return [
    ...(givenTo?.everyone ? [{ roleIds: { $in: await presetRoles('student') }, candidate: { $ne: true } }] : []),
    ...(groupIds.length > 0 ? [{ groupIds: { $in: groupIds } }] : []),
  ];
}

// A list read to its end, 500 at a time.
async function* pages<Row extends { _id: Types.ObjectId }>(read: (from: object) => Promise<Row[]>) {
  for (let page = await read({}); page.length > 0; page = await read({ _id: { $gt: page[page.length - 1]._id } })) {
    yield page;
  }
}

// The accounts a test or a series is given to, 500 at a time: the members it reaches, then who learns in its batches,
// then the people of its grants that are open (`grants` says which; none without it), members here all. Someone reached
// twice comes twice; the caller keeps each once. For the worker: it answers no viewer.
export async function* takersOf(
  givenTo: GivenTo,
  grants?: QueryFilter<TestGrantDoc>,
): AsyncGenerator<Types.ObjectId[]> {
  const now = new Date();
  const here = (ids: Types.ObjectId[]) => Membership.distinct('userId', { userId: { $in: ids }, ...activeOn(now) });
  const members = await givenMembers(givenTo);
  if (members.length > 0) {
    const read = (from: object) =>
      Membership.find({ ...activeOn(now), $or: members, ...from }, { userId: 1 })
        .sort({ _id: 1 })
        .limit(500)
        .lean();
    for await (const page of pages(read)) yield page.map((member) => member.userId);
  }
  for (const offeringId of givenTo?.batchIds ?? []) {
    const read = (from: object) =>
      Enrollment.find({ offeringId, status: 'active', ...openOn(now), ...from }, { studentId: 1 })
        .sort({ _id: 1 })
        .limit(500)
        .lean();
    for await (const page of pages(read)) yield here(page.map((enrolment) => enrolment.studentId));
  }
  if (grants) {
    const read = (from: object) =>
      TestGrant.find({ ...grants, ...openOn(now), ...from }, { userId: 1 })
        .sort({ _id: 1 })
        .limit(500)
        .lean();
    for await (const page of pages(read)) yield here(page.map((grant) => grant.userId));
  }
}

// What a test on its own is given to, by itself and by the published series that hold it, and the grants of both.
async function waysIn(test: { _id: Types.ObjectId } & Pick<AssessmentDoc, 'givenTo'>) {
  const series = await TestSeries.find({ testIds: test._id, status: 'published' }, { givenTo: 1 }).limit(100).lean();
  const given = [test.givenTo, ...series.map((one) => one.givenTo)];
  return {
    everyone: given.some((to) => to?.everyone),
    groupIds: given.flatMap((to) => to?.groupIds ?? []),
    batchIds: given.flatMap((to) => to?.batchIds ?? []),
    grants: { $or: [{ assessmentId: test._id }, { seriesId: { $in: series.map((one) => one._id) } }] },
  };
}

// How many people some members and the students of some batches are together, each counted once, by the database: a
// batch may hold 50,000.
export async function countPeople(
  members: QueryFilter<MembershipDoc>,
  batchIds: readonly Types.ObjectId[],
): Promise<number> {
  const now = new Date();
  if (batchIds.length === 0) return Membership.countDocuments({ ...activeOn(now), ...members });
  const workspaceId = new Types.ObjectId(await workspaceInScope());
  const [found] = await Enrollment.aggregate<{ n: number }>([
    { $match: { offeringId: { $in: batchIds }, status: 'active', ...openOn(now) } },
    { $project: { _id: '$studentId' } },
    {
      $unionWith: {
        coll: Membership.collection.name,
        pipeline: [{ $match: { workspaceId, ...activeOn(now), ...members } }, { $project: { _id: '$userId' } }],
      },
    },
    { $group: { _id: '$_id' } },
    { $count: 'n' },
  ]);
  return found?.n ?? 0;
}

// How many can take a test on its own now, second chances aside: those it or a published series that holds it is given
// to, and those with a grant of either (named, let in by a link, or bought).
export async function countTakers(test: { _id: Types.ObjectId } & Pick<AssessmentDoc, 'givenTo'>): Promise<number> {
  const { grants, batchIds, ...given } = await waysIn(test);
  const [members, granted] = await Promise.all([
    givenMembers(given),
    TestGrant.distinct('userId', { ...grants, ...openOn(new Date()) }),
  ]);
  return countPeople({ $or: [...members, { userId: { $in: granted } }] }, batchIds);
}

// M20c (EXM-06): of these people, at most 500, those who can take a test now, by what `assessmentAccess` asks of one: a
// course's active students; for a standalone test, those it, a published series that holds it or a second chance is
// given to.
export async function takersAmong(
  test: { _id: Types.ObjectId } & Pick<AssessmentDoc, 'offeringId' | 'givenTo' | 'chances'>,
  userIds: readonly Types.ObjectId[],
): Promise<Set<string>> {
  const now = new Date();
  const here = await Membership.distinct('userId', { userId: { $in: userIds }, ...activeOn(now) });
  const { offeringId } = test;
  if (offeringId) {
    const active = { offeringId, studentId: { $in: here }, status: 'active' as const };
    return new Set((await Enrollment.distinct('studentId', active)).map(String));
  }
  const { everyone, groupIds, batchIds, grants } = await waysIn(test);
  const chances = test.chances ?? [];
  const members = await givenMembers({
    everyone,
    groupIds: [...groupIds, ...chances.flatMap((chance) => chance.groupIds)],
  });
  const lists = await Promise.all([
    members.length > 0 ? Membership.distinct('userId', { userId: { $in: here }, $or: members }) : [],
    batchIds.length > 0
      ? Enrollment.distinct('studentId', {
          offeringId: { $in: batchIds },
          studentId: { $in: here },
          status: 'active',
          ...openOn(now),
        })
      : [],
    TestGrant.distinct('userId', { userId: { $in: here }, ...grants, ...openOn(now) }),
  ]);
  const named = new Set(chances.flatMap((chance) => chance.userIds.map(String)));
  return new Set([...lists.flat(), ...here.filter((id) => named.has(String(id)))].map(String));
}

// A membership read as the person it is about: the account's id as `_id`, with the name, e-mail and roll number this
// workspace keeps for them.
export const asPerson = <M extends { userId: Types.ObjectId }>({ userId, ...rest }: M) => ({ ...rest, _id: userId });
