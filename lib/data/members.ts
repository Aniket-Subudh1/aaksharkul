import 'server-only';
import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import { db } from '@/lib/db';
import { activeOn } from '@/lib/domain/membership';
import { permissionsOf } from '@/lib/domain/permissions';
import type { AssessmentDoc } from '@/lib/models/assessment';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { TestGrant, type TestGrantDoc } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { MODULE_KEYS } from '@/lib/schemas/modules';
import type { Permission, PresetKey } from '@/lib/schemas/permissions';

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

// Whom the typed IDs or roll numbers name, among this workspace's students. Roll numbers are stored as typed, and are
// usually written in capitals.
export async function studentsWithIds(ids: readonly string[]): Promise<Map<string, Types.ObjectId>> {
  if (ids.length === 0) return new Map();
  const capitals = ids.map((id) => id.toUpperCase());
  const found = await Membership.find(
    {
      ...activeOn(new Date()),
      roleIds: { $in: await presetRoles('student') },
      $or: [{ loginId: { $in: capitals } }, { rollNo: { $in: [...ids, ...capitals] } }],
    },
    { userId: 1, loginId: 1, rollNo: 1 },
  ).lean();
  const holder = new Map<string, Types.ObjectId>();
  for (const { userId, loginId, rollNo } of found) {
    for (const id of [loginId, rollNo?.toUpperCase()]) if (id) holder.set(id, userId);
  }
  return new Map(
    ids.flatMap((id) => {
      const userId = holder.get(id.toUpperCase());
      return userId ? [[id, userId] as const] : [];
    }),
  );
}

export type NewMember = { id: Types.ObjectId; email: string; invited: boolean };

// People into this workspace by e-mail, each with the account they have or one made for them (`invited`), inside the
// caller's transaction. The caller leaves out whoever is a member already, and has checked the role, its own right to
// give it and the day's limit; it tells them once they are written (`enqueueInvitations`).
export async function makeMembers(
  people: readonly { email: string; name?: string; roleId: Types.ObjectId }[],
  addedBy: string,
  session: ClientSession,
): Promise<NewMember[]> {
  if (people.length === 0) return [];
  const emails = people.map((person) => person.email);
  const accounts = await User.find({ email: { $in: emails } }, { email: 1, name: 1 }, { session }).lean();
  const known = new Map(accounts.map((account) => [account.email, account]));
  const made = people.map(({ email, name, roleId }) => {
    const account = known.get(email);
    return {
      id: account?._id ?? new Types.ObjectId(),
      // Someone new gives their name when they accept; until then the list shows what comes before the @.
      name: account?.name ?? (name || email.slice(0, email.indexOf('@'))),
      email,
      roleIds: [roleId],
      invited: !account,
    };
  });
  await User.insertMany(
    made.filter((one) => one.invited).map(({ id, name, email }) => ({ _id: id, name, email, status: 'invited' })),
    { session },
  );
  await Membership.insertMany(
    made.map(({ id, name, email, roleIds }) => ({ userId: id, name, email, roleIds, addedBy })),
    { session },
  );
  return made.map(({ id, email, invited }) => ({ id, email, invited }));
}

// M20b (TST-02, TST-07): the accounts a test or a series is given to, 500 at a time: every student of the workspace
// and the active members of its groups, then the people of its grants (`grants` says which; none without it). Someone
// in a group and named comes twice; the caller keeps each once. `among` leaves out everyone but those. For the worker:
// it answers no viewer.
export async function* takersOf(
  givenTo: { everyone?: boolean | null; groupIds?: Types.ObjectId[] | null } | null | undefined,
  grants?: QueryFilter<TestGrantDoc>,
  among: { userId?: { $in: readonly Types.ObjectId[] } } = {},
): AsyncGenerator<Types.ObjectId[]> {
  const everyone = Boolean(givenTo?.everyone);
  const groupIds = givenTo?.groupIds ?? [];
  const students = everyone ? await presetRoles('student') : [];
  const lists = [
    ...(everyone || groupIds.length > 0
      ? [
          (from: object) =>
            Membership.find(
              {
                ...activeOn(new Date()),
                $or: [
                  ...(everyone ? [{ roleIds: { $in: students }, candidate: { $ne: true } }] : []),
                  ...(groupIds.length > 0 ? [{ groupIds: { $in: groupIds } }] : []),
                ],
                ...among,
                ...from,
              },
              { userId: 1 },
            ),
        ]
      : []),
    ...(grants ? [(from: object) => TestGrant.find({ ...grants, ...among, ...from }, { userId: 1 })] : []),
  ];
  for (const list of lists) {
    let after: Types.ObjectId | null = null;
    for (;;) {
      const page: { _id: Types.ObjectId; userId: Types.ObjectId }[] = await list(after ? { _id: { $gt: after } } : {})
        .sort({ _id: 1 })
        .limit(500)
        .lean();
      if (page.length === 0) break;
      after = page[page.length - 1]._id;
      yield page.map((row) => row.userId);
    }
  }
}

// M20c (EXM-06): of these people, those who can take a test now, by what `assessmentAccess` asks of one: a course's
// active students; for a standalone test, those it, a published series that holds it or a second chance is given to.
export async function takersAmong(
  test: { _id: Types.ObjectId } & Pick<AssessmentDoc, 'offeringId' | 'givenTo' | 'chances'>,
  userIds: readonly Types.ObjectId[],
): Promise<Set<string>> {
  const here = await Membership.distinct('userId', { userId: { $in: userIds }, ...activeOn(new Date()) });
  const { offeringId } = test;
  if (offeringId) {
    const active = { offeringId, studentId: { $in: here }, status: 'active' as const };
    return new Set((await Enrollment.distinct('studentId', active)).map(String));
  }
  const series = await TestSeries.find({ testIds: test._id, status: 'published' }, { givenTo: 1 }).limit(100).lean();
  const given = [test.givenTo, ...series.map((one) => one.givenTo)];
  const chances = test.chances ?? [];
  const takers = takersOf(
    {
      everyone: given.some((to) => to?.everyone),
      groupIds: [...given.flatMap((to) => to?.groupIds ?? []), ...chances.flatMap((chance) => chance.groupIds)],
    },
    { $or: [{ assessmentId: test._id }, { seriesId: { $in: series.map((one) => one._id) } }] },
    { userId: { $in: here } },
  );
  const named = new Set(chances.flatMap((chance) => chance.userIds.map(String)));
  const can = new Set(here.map(String).filter((id) => named.has(id)));
  for await (const ids of takers) ids.forEach((id) => can.add(String(id)));
  return can;
}

// A membership read as the person it is about: the account's id as `_id`, with the name, e-mail and roll number this
// workspace keeps for them.
export const asPerson = <M extends { userId: Types.ObjectId }>({ userId, ...rest }: M) => ({ ...rest, _id: userId });
