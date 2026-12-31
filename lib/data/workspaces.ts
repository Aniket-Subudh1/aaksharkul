import 'server-only';
import { randomInt } from 'node:crypto';
import { cache } from 'react';
import mongoose, { Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import type { Viewer } from '@/lib/auth/session';
import { presetRoles } from '@/lib/data/members';
import { db, isDuplicateKey } from '@/lib/db';
import { activeOn } from '@/lib/domain/membership';
import { effectiveModules, withUses } from '@/lib/domain/modules';
import { presetsOf, visibleInSwitcher } from '@/lib/domain/permissions';
import { istDayKey } from '@/lib/domain/time';
import { slugFromName } from '@/lib/domain/workspace';
import { AppError } from '@/lib/errors';
import { formatDateTime, formatTime } from '@/lib/format';
import { Assessment } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Role } from '@/lib/models/role';
import { Workspace } from '@/lib/models/workspace';
import { KIND_MODULES, type ModuleKey, type WorkspaceKind, type WorkspaceUses } from '@/lib/schemas/modules';
import { PRESETS } from '@/lib/schemas/permissions';
import { SLUG_PATTERN } from '@/lib/schemas/workspace';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

const SUFFIX = 'abcdefghijklmnopqrstuvwxyz0123456789';
const suffix = () => Array.from({ length: 4 }, () => SUFFIX[randomInt(SUFFIX.length)]).join('');

// M19 (WSP-02): a new workspace and its owner, in one transaction: the workspace with its kind's modules, the presets of
// its kind, and the owner's membership holding the Owner preset. The address comes from the name (§10.1); a taken or
// unusable one gets four random letters, up to five tries.
export async function createWorkspaceFor(
  owner: { id: string; name: string; email: string },
  name: string,
  kind: WorkspaceKind = 'individual',
  // T9: the superadmin, when they make it for a customer.
  madeBy: string = owner.id,
  // M20b (TST-01): what it is for: the kind's modules, without tests or without courses when only one is chosen.
  uses: WorkspaceUses = 'both',
): Promise<{ id: string; slug: string }> {
  await db();
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = (attempt === 0 ? slugFromName(name) : null) ?? slugFromName(name, suffix());
    if (!slug || (await addressTaken(slug, new Date()))) continue;
    const workspaceId = new Types.ObjectId();
    try {
      await mongoose.connection.transaction(async (session) => {
        await Workspace.create(
          [
            {
              _id: workspaceId,
              name,
              slug,
              kind,
              modules: withUses(KIND_MODULES[kind], uses),
              joining: kind === 'university' ? 'added' : 'anyone',
              ownerId: owner.id,
              createdBy: madeBy,
            },
          ],
          { session },
        );
        const inIt = async () => {
          const roles = await Role.insertMany(
            presetsOf(kind).map((preset) => ({
              preset,
              name: PRESETS[preset].name,
              description: PRESETS[preset].line,
              createdBy: owner.id,
            })),
            { session },
          );
          await Membership.create(
            [
              {
                userId: owner.id,
                name: owner.name,
                email: owner.email,
                roleIds: roles.filter((role) => role.preset === 'owner').map((role) => role._id),
                addedBy: madeBy,
              },
            ],
            { session },
          );
          await writeAudit(
            {
              actorId: madeBy,
              action: 'workspace.create',
              entity: 'workspace',
              entityId: String(workspaceId),
              after: { name, slug, kind, uses },
            },
            session,
          );
        };
        await withWorkspace(String(workspaceId), inIt, madeBy === owner.id ? {} : { support: true });
      });
      return { id: String(workspaceId), slug };
    } catch (error) {
      // Another workspace took the address meanwhile: try another.
      if (!isDuplicateKey(error)) throw error;
    }
  }
  throw new AppError('CONFLICT', 'Could not find a free address for this name. Try a slightly different name.');
}

// M19 (§7.2, J6): the workspace a link names, for the account opening it. A member enters (the membership moves to the
// top of the switcher); anyone else gets the workspace's name, for the page that says they are not a member. Null when
// no active workspace has the address.
// M20 (SMP-01): the modules that have effect in a workspace, for what runs without a viewer: a link opened signed out,
// a background job. None for a workspace that does not exist.
export async function modulesOf(workspaceId: string): Promise<ModuleKey[]> {
  await db();
  const workspace = await Workspace.findById(workspaceId, { modules: 1 }).lean();
  return workspace ? effectiveModules(workspace.modules) : [];
}

export async function enterWorkspace(userId: string, slug: string): Promise<{ id: string } | { name: string } | null> {
  if (!SLUG_PATTERN.test(slug)) return null;
  await db();
  const workspace = await Workspace.findOne({ slug, status: 'active' }, { name: 1 }).lean();
  if (!workspace) return null;
  const id = String(workspace._id);
  const member = await withWorkspace(id, () =>
    Membership.findOneAndUpdate(
      { userId, ...activeOn(new Date()) },
      { $set: { lastUsedAt: new Date() } },
      { projection: { _id: 1 } },
    ).lean(),
  );
  return member ? { id } : { name: workspace.name };
}

// The name of the active workspace at an address, for the page that tells someone they are not a member of it: the
// name the link they followed already points to.
export async function getWorkspaceName(slug: string): Promise<string | null> {
  if (!SLUG_PATTERN.test(slug)) return null;
  await db();
  return (await Workspace.findOne({ slug, status: 'active' }, { name: 1 }).lean())?.name ?? null;
}

export type MyWorkspace = {
  id: string;
  slug: string;
  // M25: its own domain while one is connected.
  domain: string | null;
  name: string;
  kind: WorkspaceKind;
  roles: string[];
  // Holds the Student role there.
  learns: boolean;
  // In the switcher's list: not one where they only learn or only take a test.
  listed: boolean;
  // M20b (Q8): whether it runs courses; where it does not, what is about courses is not shown.
  courses: boolean;
  // M23 (INS-06): whether it may e-mail them reminders.
  reminderEmails: boolean;
};

// M19 (WSP-03, §10.3): the active workspaces an account is an active member of, the one used last first. Read once per
// request: the switcher, the notifications and My learning all start from it.
export const workspacesOf = cache(async (userId: string): Promise<MyWorkspace[]> => {
  await db();
  return acrossWorkspaces(async () => {
    const memberships = await Membership.find(
      { userId, ...activeOn(new Date()) },
      { workspaceId: 1, roleIds: 1, candidate: 1, reminderEmails: 1 },
    )
      .sort({ lastUsedAt: -1 })
      .limit(100)
      .lean();
    const [spaces, roles] = await Promise.all([
      Workspace.find(
        { _id: { $in: memberships.map((m) => m.workspaceId) }, status: 'active' },
        { slug: 1, name: 1, kind: 1, modules: 1, domain: 1 },
      ).lean(),
      Role.find({ _id: { $in: memberships.flatMap((m) => m.roleIds) } }, { preset: 1, name: 1 }).lean(),
    ]);
    const spaceOf = new Map(spaces.map((space) => [String(space._id), space]));
    const roleOf = new Map(roles.map((role) => [String(role._id), role]));
    return memberships.flatMap((m) => {
      const space = spaceOf.get(String(m.workspaceId));
      if (!space) return [];
      const roleIds = m.roleIds.map(String);
      return {
        id: String(space._id),
        slug: space.slug,
        domain: space.domain ?? null,
        name: space.name,
        kind: space.kind,
        roles: roleIds.flatMap((id) => roleOf.get(id)?.name ?? []),
        learns: roleIds.some((id) => roleOf.get(id)?.preset === 'student'),
        listed: visibleInSwitcher({ candidate: m.candidate, roleIds }, (id) => roleOf.get(id)?.preset),
        courses: space.modules.includes('courses'),
        reminderEmails: m.reminderEmails !== false,
      };
    });
  });
});

// Where sign-in lands (M19 §7.5): someone who only learns, wherever they are a member, on My learning; anyone else on
// Home.
export async function landingOf(userId: string): Promise<'/home' | '/learning'> {
  const mine = await workspacesOf(userId);
  return mine.length > 0 && mine.every((w) => w.learns && !w.listed) ? '/learning' : '/home';
}

// M20 (SMP-11): an address is taken while a workspace has it, or had it in the last 90 days (it still leads there);
// a workspace may take back its own.
export async function addressTaken(slug: string, now: Date, self?: string): Promise<boolean> {
  await db();
  const held = await Workspace.exists({
    ...(self && { _id: { $ne: self } }),
    $or: [{ slug }, { previousSlug: slug, previousSlugUntil: { $gt: now } }],
  });
  return held !== null;
}

export type Inside = { students: number; courses: number; tests: number };

// What keeps a workspace from being deleted: any student, course or test in it. For its Owner; the caller passes the
// viewer, as the worker reaches this file too and must not read a session.
export async function whatIsInside(viewer: Viewer): Promise<Inside> {
  if (!viewer.membership?.presets.includes('owner')) throw new AppError('FORBIDDEN', 'Only the Owner sees this.');
  await db();
  const [students, courses, tests] = await Promise.all([
    Membership.countDocuments({ roleIds: { $in: await presetRoles('student') } }),
    Course.countDocuments({}),
    Assessment.countDocuments({ offeringId: null }),
  ]);
  return { students, courses, tests };
}

// M20b (TST-01): what stands in the way of taking courses, or tests, out of a workspace, in words for its Owner; null
// when nothing does. Courses stay while a student is in one that is not finished; tests while one is open.
export async function inTheWayOf(taking: 'courses' | 'tests', now: Date): Promise<string | null> {
  await db();
  if (taking === 'tests') {
    const open = await Assessment.findOne(
      {
        offeringId: null,
        status: 'published',
        opensAt: { $lte: now },
        $or: [{ lateUntil: null, closesAt: { $gt: now } }, { lateUntil: { $gt: now } }],
      },
      { title: 1, closesAt: 1, lateUntil: 1 },
    )
      .sort({ closesAt: -1 })
      .lean();
    if (!open) return null;
    const until = open.lateUntil ?? open.closesAt;
    const when = istDayKey(until) === istDayKey(now) ? formatTime(until) : formatDateTime(until);
    return `${open.title} is open until ${when}. Try again after it closes.`;
  }
  // The courses not finished, a thousand at a time; a student in two of them is counted once.
  const students = new Set<string>();
  let courses = 0;
  let after: Types.ObjectId | null = null;
  for (;;) {
    const batch: { _id: Types.ObjectId }[] = await Offering.find(
      { status: { $ne: 'completed' }, ...(after ? { _id: { $gt: after } } : {}) },
      { _id: 1 },
    )
      .sort({ _id: 1 })
      .limit(1_000)
      .lean();
    if (batch.length === 0) break;
    after = batch[batch.length - 1]._id;
    const inThem = { offeringId: { $in: batch.map((offering) => offering._id) }, status: 'active' as const };
    const [who, where] = await Promise.all([
      Enrollment.distinct('studentId', inThem),
      Enrollment.distinct('offeringId', inThem),
    ]);
    for (const id of who) students.add(String(id));
    courses += where.length;
  }
  if (students.size === 0) return null;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return `${count(students.size, 'student is', 'students are')} in ${count(courses, 'course', 'courses')}. Take them out first.`;
}

// M20 (SMP-11): an empty workspace deleted by its Owner, in one transaction: every record that names it, in every
// collection, and the workspace itself. The entry that says so belongs to the account, as no workspace is left.
export async function deleteEmptyWorkspace(workspaceId: string, actorId: string, name: string): Promise<void> {
  await db();
  const id = new Types.ObjectId(workspaceId);
  const collections = await mongoose.connection.db?.collections();
  if (!collections) throw new Error('No database connection.');
  await mongoose.connection.transaction(async (session) => {
    for (const collection of collections) {
      if (collection.collectionName === 'workspaces') continue;
      await collection.deleteMany({ workspaceId: id }, { session });
    }
    await Workspace.deleteOne({ _id: id }, { session });
    await acrossWorkspaces(() =>
      writeAudit(
        { actorId, action: 'workspace.deleted', entity: 'workspace', entityId: workspaceId, before: { name } },
        session,
      ),
    );
  });
}
