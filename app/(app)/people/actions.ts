'use server';

import { refresh } from 'next/cache';
import mongoose, { Types } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { workspaceUrl } from '@/lib/auth/address';
import { forgetPinTries } from '@/lib/auth/learner-sign-in';
import { askMove } from '@/lib/auth/move';
import { verifyPassword } from '@/lib/auth/password';
import type { Viewer } from '@/lib/auth/session';
import { queueResetLink } from '@/lib/auth/tokens';
import { addBeside, putInPlace, takeOut, whatTheyHold } from '@/lib/data/handover';
import { canTeach, presetRoles } from '@/lib/data/members';
import { holdingOf, mayActOn, roleOptions, schoolsOfDepartments } from '@/lib/data/people';
import { giveIds, makeStudents, type GivenId } from '@/lib/data/student-ids';
import { db, isDuplicateKey } from '@/lib/db';
import { formatCsvErrors, parseMembersCsv } from '@/lib/domain/csv';
import { activeOn, endOfDay, holdsSentence, lastDayOf, needsHeir } from '@/lib/domain/membership';
import { covers, grantsOf, type Holding } from '@/lib/domain/permissions';
import { parseIdLines } from '@/lib/domain/student-id';
import { istDayKey } from '@/lib/domain/time';
import { AppError, csvRejected } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { Batch } from '@/lib/models/batch';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { limit, tally } from '@/lib/rate-limit';
import type { WorkspaceKind } from '@/lib/schemas/modules';
import { PRESETS, type PresetKey } from '@/lib/schemas/permissions';
import {
  AddMembersInput,
  ChangeMemberDetailsInput,
  ChangeMemberRolesInput,
  ImportMembersInput,
  MakeIdsInput,
  MemberRef,
  RemoveMemberInput,
  SetJoiningInput,
  SetMemberStatusInput,
  StartMoveInput,
  TransferOwnershipInput,
} from '@/lib/schemas/workspace';

// M19 T8 (J2, J5, §7.3): People. The people of a workspace are its memberships; an account is made only for an e-mail
// new to the platform, and everyone added is told (J3). Nobody gives, changes or takes away more than they hold, over a
// wider scope than theirs, nor acts on themselves (WSP-14); the Owner's role passes only by a transfer.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const INVITE_CHUNK = 500;
// §11: invitations carry a name a stranger chose, so a workspace sends a limited number a day.
const INVITES_A_DAY: Record<WorkspaceKind, number> = { individual: 100, institute: 10_000, university: 10_000 };
// An account each, with no e-mail to check them by.
const IDS_A_DAY: Record<WorkspaceKind, number> = { individual: 500, institute: 10_000, university: 10_000 };
const IMPORT_ROWS: Record<WorkspaceKind, number> = { individual: 500, institute: 5_000, university: 5_000 };
const WHOLE = { schoolIds: [], departmentIds: [], batchIds: [] };

const invalid = (fieldErrors: Record<string, string[]>) =>
  new AppError('VALIDATION', 'Please correct the highlighted fields.', fieldErrors);

// The e-mails go out through the worker, 500 people a job, naming who added them.
async function enqueueInvitations(userIds: string[], invitedBy: string): Promise<void> {
  const bucket = Math.floor(Date.now() / MINUTE);
  for (let i = 0; i < userIds.length; i += INVITE_CHUNK) {
    const chunk = userIds.slice(i, i + INVITE_CHUNK);
    await mailQueue().add(
      'fanout',
      { kind: 'invitation', userIds: chunk, invitedBy },
      {
        jobId: `invitation-${chunk[0]}-${bucket}`,
      },
    );
  }
}

// The workspace the action runs in, which `action` has already required.
function here(viewer: Viewer) {
  if (!viewer.workspace) throw new AppError('NOT_FOUND', 'Workspace not found.');
  return viewer.workspace;
}

// Counts the day's new people of this workspace, invited by e-mail or given an ID; a list that goes over is refused
// whole and not counted.
async function countNew(viewer: Viewer, how: 'invite-ws' | 'ids-ws', people: number): Promise<void> {
  if (people === 0) return;
  const { id, kind } = here(viewer);
  const most = (how === 'invite-ws' ? INVITES_A_DAY : IDS_A_DAY)[kind];
  if ((await tally(how, id, DAY, people)) <= most) return;
  await tally(how, id, DAY, -people);
  const does = how === 'invite-ws' ? 'invite' : 'give IDs to';
  throw new AppError(
    'RATE_LIMITED',
    `A workspace can ${does} ${most.toLocaleString('en-IN')} people a day. Add fewer, or go on tomorrow.`,
  );
}

const counted = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'person' : 'people'}`;

// What the modal says when people were added (J2 step 3).
const addedMessage = (added: number, hadAccounts: number, already: number) =>
  [
    `${counted(added)} added.`,
    hadAccounts > 0 && `${hadAccounts.toLocaleString('en-IN')} already had an account.`,
    already > 0 && `${counted(already)} ${already === 1 ? 'was' : 'were'} here already.`,
  ]
    .filter(Boolean)
    .join(' ');

// WSP-14: refused unless the viewer holds all of `needed`, over at least its scope.
async function requireCovers(viewer: Viewer, needed: Holding, what: string): Promise<void> {
  const actor = await holdingOf(viewer.id);
  if (!actor || !covers(actor, needed, await schoolsOfDepartments(actor.scope, needed.scope))) {
    throw new AppError('FORBIDDEN', `Only someone who can do everything ${what} allows can do this.`);
  }
}

// The roles of this workspace named, without the Owner's.
async function rolesNamed(roleIds: string[]) {
  const roles = await Role.find({ _id: { $in: roleIds } }, { name: 1, preset: 1, permissions: 1 }).lean();
  if (roles.length !== new Set(roleIds).size) throw invalid({ 'roleIds[]': ['Choose roles of this workspace.'] });
  if (roles.some((role) => role.preset === 'owner')) {
    throw new AppError('FORBIDDEN', 'The Owner role passes only when the owner hands the workspace over.');
  }
  return roles;
}

// A Dean or a Head of department is limited to a school or a department (01 §7.4), which only Edit roles asks; added
// without one, they would oversee the whole workspace.
const needsScope = (role: { preset?: PresetKey | null }) => Boolean(role.preset && PRESETS[role.preset].scope);
const SCOPE_LATER = 'Add them with another role first, then give this one in Edit roles, where you choose its part.';

// The person acted on: a member, not the viewer, and one the viewer may change.
async function changeable(viewer: Viewer, userId: string) {
  if (userId === viewer.id) throw new AppError('FORBIDDEN', 'You cannot change yourself here.');
  const [member, holding] = await Promise.all([
    Membership.findOne(
      { userId },
      { name: 1, email: 1, loginId: 1, status: 1, endsAt: 1, moved: 1, roleIds: 1, scope: 1 },
    ).lean(),
    holdingOf(userId),
  ]);
  if (!member || !holding) throw new AppError('NOT_FOUND', 'This person is not in this workspace.');
  // Their records went to another account; this one only goes on saying whose files are whose (§8.11).
  if (member.moved) throw new AppError('CONFLICT', `${member.name} was moved to ${member.moved.email}.`);
  if (holding.owner) throw new AppError('FORBIDDEN', 'The owner of the workspace can only hand it over.');
  if (!(await mayActOn(viewer, { ...holding, userId }))) {
    throw new AppError('FORBIDDEN', `Only someone with the same permissions can change ${member.name}.`);
  }
  return member;
}

// WSP-15: what someone who leaves has, and who takes it over: someone else here who may teach. Asked for whenever there
// is something to take over, whatever the screen showed when it was opened.
async function heirFor(
  member: { name: string },
  { memberId, heirId }: { memberId: string; heirId?: string },
  leaving: 'removed' | 'suspended',
) {
  const holds = await whatTheyHold(memberId);
  if (!needsHeir(holds, leaving)) return null;
  if (!heirId) {
    throw new AppError('VALIDATION', holdsSentence(member.name, holds), { heirId: ['Choose who takes over.'] });
  }
  if (heirId === memberId) throw invalid({ heirId: [`Choose someone other than ${member.name}.`] });
  if (!(await canTeach(heirId))) throw invalid({ heirId: ['Choose someone who can teach here.'] });
  return { heirId, holds };
}

// J2 steps 2 and 3: e-mails and one role. An e-mail new to the platform becomes an account waiting to be finished;
// someone already here is left as they are.
export const addMembers = action({ input: AddMembersInput, can: 'members.manage' }, async (input, viewer) => {
  await db();
  const [role] = await rolesNamed([input.roleId]);
  if (!role) throw invalid({ roleId: ['Choose a role of this workspace.'] });
  if (needsScope(role)) throw invalid({ roleId: [SCOPE_LATER] });
  await requireCovers(viewer, { permissions: grantsOf([role]), scope: WHOLE }, `the role ${role.name}`);
  const [accounts, members] = await Promise.all([
    User.find({ email: { $in: input.emails } }, { email: 1, name: 1 }).lean(),
    Membership.find({ email: { $in: input.emails } }, { email: 1 }).lean(),
  ]);
  const already = new Set(members.map((m) => m.email));
  const adding = input.emails.filter((email) => !already.has(email));
  await countNew(viewer, 'invite-ws', adding.length);
  const known = new Map(accounts.map((a) => [a.email, a]));
  const added = await mongoose.connection.transaction(async (session) => {
    const people: { id: Types.ObjectId; name: string; email: string }[] = [];
    for (const email of adding) {
      const account = known.get(email);
      // Someone new gives their name when they accept; until then the list shows what comes before the @.
      const name = account?.name ?? email.slice(0, email.indexOf('@'));
      const id = account?._id ?? (await User.create([{ name, email, status: 'invited' }], { session }))[0]?._id;
      if (!id) throw new AppError('INTERNAL', 'An account could not be made. Try again.');
      people.push({ id, name, email });
    }
    await Membership.insertMany(
      people.map(({ id, name, email }) => ({ userId: id, name, email, roleIds: [role._id], addedBy: viewer.id })),
      { session },
    );
    for (const { id } of people) {
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'member.add',
          entity: 'user',
          entityId: String(id),
          after: { roleIds: [String(role._id)] },
        },
        session,
      );
    }
    return people;
  });
  await enqueueInvitations(
    added.map((p) => String(p.id)),
    viewer.id,
  );
  refresh();
  return { message: addedMessage(added.length, added.filter((p) => known.has(p.email)).length, already.size) };
});

// What the sheet to print shows (J10 step 1), and where it opens. Nothing of it is kept: this answer is the only time the
// PINs are seen.
function sheetOf(viewer: Viewer, slips: GivenId[]) {
  const { name, kind, slug } = here(viewer);
  return {
    next: '/people/sheet',
    sheet: {
      school: { name, kind },
      address: new URL(workspaceUrl(slug, '/')).host,
      madeBy: viewer.name,
      madeAt: formatDateTime(new Date()),
      slips: slips.map(({ name, loginId, pin }) => ({ name, loginId, pin })),
    },
  };
}
export type IdSheet = ReturnType<typeof sheetOf>['sheet'];

// J2 step 5: students without an e-mail, who sign in with an ID and a PIN.
export const makeIds = action({ input: MakeIdsInput, can: 'members.manage' }, async ({ names }, viewer) => {
  const parsed = parseIdLines(names);
  if ('error' in parsed) throw invalid({ names: [parsed.error] });
  await db();
  const student = await Role.findOne({ preset: 'student' }, { preset: 1, permissions: 1 }).lean();
  if (!student) throw new AppError('INTERNAL', 'This workspace cannot take students right now.');
  await requireCovers(viewer, { permissions: grantsOf([student]), scope: WHOLE }, 'the role Student');
  await countNew(viewer, 'ids-ws', parsed.rows.length);
  // A list refused as a whole (an ID someone has) is corrected and sent again, so it does not use up the day.
  const slips = await makeStudents(parsed.rows, viewer.id).catch(async (error: unknown) => {
    await tally('ids-ws', here(viewer).id, DAY, -parsed.rows.length);
    throw error;
  });
  refresh();
  return { message: `${counted(slips.length)} added. Print their slips now.`, ...sheetOf(viewer, slips) };
});

// J5 (members.reset): a new PIN for a student, and an ID too for one without. The old PIN, and whoever is signed in with
// it, stops working now, and a lock from too many wrong tries is lifted.
export const giveNewPin = action({ input: MemberRef, can: 'members.reset' }, async ({ memberId }, viewer) => {
  await db();
  const member = await changeable(viewer, memberId);
  const [student] = await presetRoles('student');
  if (!student || !member.roleIds.some((id) => id.equals(student))) {
    throw new AppError('CONFLICT', 'Only a student signs in with an ID and a PIN.');
  }
  const slips = await mongoose.connection.transaction(async (session) => {
    const given = await giveIds([{ userId: memberId }], session);
    if (member.loginId) await User.updateOne({ _id: memberId }, { $inc: { sessionVersion: 1 } }, { session });
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'member.pin',
        entity: 'user',
        entityId: memberId,
        after: { loginId: given[0]?.loginId },
      },
      session,
    );
    return given;
  });
  await Promise.all(slips.map((s) => forgetPinTries(here(viewer).id, s.loginId)));
  refresh();
  return sheetOf(viewer, slips);
});

// J2 step 4: a CSV of e-mails, names and roles; nothing is saved until every row is right. People already here are left
// as they are.
export const importMembers = action({ input: ImportMembersInput, can: 'members.manage' }, async ({ file }, viewer) => {
  const { kind } = here(viewer);
  const parsed = parseMembersCsv(await file.text(), IMPORT_ROWS[kind]);
  if (!parsed.ok) throw csvRejected(formatCsvErrors(parsed.errors));
  await db();
  const [roles, listed] = await Promise.all([
    Role.find({}, { name: 1, preset: 1, permissions: 1 }).limit(40).lean(),
    roleOptions(),
  ]);
  const byName = new Map(roles.map((r) => [r.name.toLowerCase(), r]));
  const student = roles.find((r) => r.preset === 'student');
  const names = listed.filter((r) => r.preset !== 'owner').map((r) => r.name);
  const errors: { row: number; message: string }[] = [];
  const rows = parsed.rows.flatMap((row) => {
    const role = row.role ? byName.get(row.role.toLowerCase()) : student;
    if (!role || role.preset === 'owner') {
      errors.push({ row: row.row, message: `'${row.role}' is not a role here. Roles: ${names.join(', ')}.` });
      return [];
    }
    if (needsScope(role)) {
      errors.push({ row: row.row, message: `'${row.role}': ${SCOPE_LATER}` });
      return [];
    }
    return [{ ...row, role }];
  });
  if (errors.length > 0) throw csvRejected(formatCsvErrors(errors));
  for (const role of new Set(rows.map((r) => r.role))) {
    await requireCovers(viewer, { permissions: grantsOf([role]), scope: WHOLE }, `the role ${role.name}`);
  }
  const emails = rows.map((r) => r.email);
  const [accounts, members] = await Promise.all([
    User.find({ email: { $in: emails } }, { email: 1, name: 1 }).lean(),
    Membership.find({ email: { $in: emails } }, { email: 1 }).lean(),
  ]);
  const already = new Set(members.map((m) => m.email));
  const adding = rows.filter((r) => !already.has(r.email));
  await countNew(viewer, 'invite-ws', adding.length);
  const known = new Map(accounts.map((a) => [a.email, a]));
  const userIds = await mongoose.connection.transaction(async (session) => {
    const fresh = adding.filter((r) => !known.has(r.email));
    const made = await User.insertMany(
      fresh.map((r) => ({ name: r.name || r.email.slice(0, r.email.indexOf('@')), email: r.email, status: 'invited' })),
      { session },
    );
    const idOf = new Map([
      ...accounts.map((a): [string, Types.ObjectId] => [a.email ?? '', a._id]),
      ...made.map((u): [string, Types.ObjectId] => [u.email ?? '', u._id]),
    ]);
    await Membership.insertMany(
      adding.map((r) => ({
        userId: idOf.get(r.email),
        name: known.get(r.email)?.name ?? (r.name || r.email.slice(0, r.email.indexOf('@'))),
        email: r.email,
        roleIds: [r.role._id],
        addedBy: viewer.id,
      })),
      { session },
    );
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'member.import',
        entity: 'workspace',
        entityId: here(viewer).id,
        after: { added: adding.length, already: already.size },
      },
      session,
    );
    return adding.flatMap((r) => {
      const id = idOf.get(r.email);
      return id ? [String(id)] : [];
    });
  });
  await enqueueInvitations(userIds, viewer.id);
  refresh();
  return { message: addedMessage(userIds.length, adding.filter((r) => known.has(r.email)).length, already.size) };
});

// J5: a person's roles, and for a Dean or a Head of department the schools or departments they are limited to.
export const changeMemberRoles = action(
  { input: ChangeMemberRolesInput, can: 'members.manage' },
  async (input, viewer) => {
    await db();
    const member = await changeable(viewer, input.memberId);
    const roles = await rolesNamed(input['roleIds[]']);
    const presets = new Set(roles.flatMap((r) => (r.preset ? [r.preset] : [])));
    const scope = {
      schoolIds: presets.has('dean') ? input['schoolIds[]'] : [],
      departmentIds: presets.has('hod') ? input['departmentIds[]'] : [],
      batchIds: [],
    };
    if (presets.has('dean') && scope.schoolIds.length === 0) throw invalid({ 'schoolIds[]': ['Choose their school.'] });
    if (presets.has('hod') && scope.departmentIds.length === 0) {
      throw invalid({ 'departmentIds[]': ['Choose their department.'] });
    }
    const [schools, departments] = await Promise.all([
      School.countDocuments({ _id: { $in: scope.schoolIds } }),
      Department.countDocuments({ _id: { $in: scope.departmentIds } }),
    ]);
    if (schools !== scope.schoolIds.length || departments !== scope.departmentIds.length) {
      throw invalid({ 'roleIds[]': ['Choose schools and departments of this workspace.'] });
    }
    await requireCovers(viewer, { permissions: grantsOf(roles), scope }, 'these roles');
    const lastDay = member.endsAt ? lastDayOf(member.endsAt) : undefined;
    // A last day that has passed stays as it is while their roles change.
    if (input.lastDay && input.lastDay !== lastDay && input.lastDay < istDayKey(new Date())) {
      throw invalid({ lastDay: ['Choose today or a later day.'] });
    }
    const roleIds = roles.map((r) => r._id);
    await mongoose.connection.transaction(async (session) => {
      await Membership.updateOne(
        { _id: member._id },
        input.lastDay
          ? { $set: { roleIds, scope, endsAt: endOfDay(input.lastDay) } }
          : { $set: { roleIds, scope }, $unset: { endsAt: 1 } },
        { session },
      );
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'member.roles',
          entity: 'user',
          entityId: input.memberId,
          before: { roleIds: member.roleIds.map(String), scope: member.scope, lastDay },
          after: { roleIds: roleIds.map(String), scope, lastDay: input.lastDay },
        },
        session,
      );
    });
    refresh();
  },
);

// J5: what the workspace keeps about a person; each identifier is unique here.
export const changeMemberDetails = action(
  { input: ChangeMemberDetailsInput, can: 'members.manage' },
  async ({ memberId, ...details }, viewer) => {
    await db();
    const member = await changeable(viewer, memberId);
    const [department, program, batch] = await Promise.all([
      details.departmentId ? Department.exists({ _id: details.departmentId }) : true,
      details.programId ? Program.exists({ _id: details.programId }) : true,
      details.batchId ? Batch.findById(details.batchId, { sections: 1 }).lean() : null,
    ]);
    if (!department) throw invalid({ departmentId: ['Choose a department of this workspace.'] });
    if (!program) throw invalid({ programId: ['Choose a programme of this workspace.'] });
    if (details.batchId && !batch) throw invalid({ batchId: ['Choose a batch of this workspace.'] });
    if (batch && details.section && !batch.sections.includes(details.section)) {
      throw invalid({ section: [`${details.section} is not a section of that batch. Add it to the batch first.`] });
    }
    const set = Object.fromEntries(Object.entries(details).filter(([, value]) => value !== undefined));
    const unset = Object.fromEntries(
      Object.entries(details).flatMap(([key, value]) => (value === undefined ? [[key, 1]] : [])),
    );
    try {
      await mongoose.connection.transaction(async (session) => {
        await Membership.updateOne({ _id: member._id }, { $set: set, $unset: unset }, { session });
        await writeAudit(
          { actorId: viewer.id, action: 'member.details', entity: 'user', entityId: memberId, after: set },
          session,
        );
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      throw new AppError('CONFLICT', 'Someone in this workspace already has that roll number or employee id.');
    }
    refresh();
  },
);

// J5: suspended in this workspace only; the account and its other workspaces are untouched. Someone who teaches is joined
// by whoever takes over (WSP-15), and keeps everything for the day they are restored.
export const setMemberStatus = action(
  { input: SetMemberStatusInput, can: 'members.manage' },
  async ({ memberId, status, heirId }, viewer) => {
    await db();
    const member = await changeable(viewer, memberId);
    if (member.status === status) throw new AppError('CONFLICT', `${member.name} is already ${status} here.`);
    const heir = status === 'suspended' ? await heirFor(member, { memberId, heirId }, 'suspended') : null;
    await mongoose.connection.transaction(async (session) => {
      await Membership.updateOne({ _id: member._id }, { $set: { status } }, { session });
      if (heir) await addBeside(memberId, heir.heirId, session);
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'member.status',
          entity: 'user',
          entityId: memberId,
          before: { status: member.status },
          after: { status, ...(heir && { joinedBy: heir.heirId, holds: heir.holds }) },
        },
        session,
      );
    });
    refresh();
  },
);

// J5: out of the workspace now. Their hand-ins, marks and records stay; their enrolments here are dropped, and what they
// taught or owned becomes the new person's in the same step (WSP-15).
export const removeMember = action({ input: RemoveMemberInput, can: 'members.manage' }, async (input, viewer) => {
  const { memberId } = input;
  await db();
  const member = await changeable(viewer, memberId);
  const heir = await heirFor(member, input, 'removed');
  await mongoose.connection.transaction(async (session) => {
    await Membership.deleteOne({ _id: member._id }, { session });
    if (heir) await putInPlace(memberId, heir.heirId, session);
    await takeOut(memberId, session);
    await Enrollment.updateMany(
      { studentId: memberId, status: 'active' },
      { $set: { status: 'dropped' } },
      { session },
    );
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'member.remove',
        entity: 'user',
        entityId: memberId,
        before: { roleIds: member.roleIds.map(String), status: member.status },
        ...(heir && { after: { handedTo: heir.heirId, holds: heir.holds } }),
      },
      session,
    );
  });
  refresh();
});

// J5: a password reset link, at most three an hour for one person.
export const sendMemberReset = action({ input: MemberRef, can: 'members.reset' }, async ({ memberId }, viewer) => {
  await db();
  const member = await changeable(viewer, memberId);
  await limit('member-reset', String(member._id), 3, HOUR);
  const user = await User.findById(memberId, { name: 1, email: 1, status: 1, sessionVersion: 1 }).lean();
  if (!user) throw new AppError('NOT_FOUND', 'This person is not in this workspace.');
  if (user.status === 'disabled') throw new AppError('CONFLICT', 'This account is turned off.');
  if (!user.email) throw new AppError('CONFLICT', 'This person signs in with an ID and a PIN, and has no e-mail.');
  await queueResetLink({ id: memberId, name: user.name, email: user.email, sessionVersion: user.sessionVersion });
});

// J5 (WSP-17): writes to a student's new address; nothing changes until it is confirmed there (§8.11).
export const startMove = action(
  { input: StartMoveInput, can: 'members.manage' },
  async ({ memberId, email, keep }, viewer) => {
    await db();
    const member = await changeable(viewer, memberId);
    await limit('member-move', String(member._id), 5, HOUR);
    const { id, slug, name, kind } = here(viewer);
    await askMove({ id, slug, name, kind }, viewer.id, memberId, { email, keep });
    refresh();
  },
);

// J5: the Owner hands the workspace to someone in it, with their password; they become an Admin.
export const transferOwnership = action(
  { input: TransferOwnershipInput, can: 'members.manage' },
  async ({ memberId, password }, viewer) => {
    await db();
    if (memberId === viewer.id) throw new AppError('CONFLICT', 'You are the owner already.');
    const [mine, theirs, owner, admin, account] = await Promise.all([
      holdingOf(viewer.id),
      Membership.findOne({ userId: memberId, ...activeOn(new Date()) }, { name: 1, roleIds: 1 }).lean(),
      Role.findOne({ preset: 'owner' }, { _id: 1 }).lean(),
      Role.findOne({ preset: 'admin' }, { _id: 1 }).lean(),
      User.findById(viewer.id, { passwordHash: 1 }).lean(),
    ]);
    if (!mine?.owner || !owner || !admin) throw new AppError('FORBIDDEN', 'Only the owner hands the workspace over.');
    if (!theirs) throw new AppError('NOT_FOUND', 'Choose someone active in this workspace.');
    if (!account?.passwordHash || !(await verifyPassword(account.passwordHash, password))) {
      throw invalid({ password: ['That is not your password.'] });
    }
    const without = (roleIds: Types.ObjectId[], id: Types.ObjectId) => roleIds.filter((r) => !r.equals(id));
    const mineNow = [...without(mine.roleIds, owner._id).filter((r) => !r.equals(admin._id)), admin._id];
    const theirsNow = [owner._id, ...without(theirs.roleIds, owner._id)];
    await mongoose.connection.transaction(async (session) => {
      await Membership.updateOne({ userId: viewer.id }, { $set: { roleIds: mineNow } }, { session });
      // An owner has no last day.
      await Membership.updateOne(
        { _id: theirs._id },
        { $set: { roleIds: theirsNow }, $unset: { endsAt: 1 } },
        { session },
      );
      await Workspace.updateOne({ _id: here(viewer).id }, { $set: { ownerId: memberId } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'workspace.owner',
          entity: 'workspace',
          entityId: here(viewer).id,
          before: { owner: viewer.id },
          after: { owner: memberId },
        },
        session,
      );
    });
    refresh();
  },
);

// J2 step 6 (LRN-05): who becomes a student by signing in at the workspace's address.
export const setJoining = action({ input: SetJoiningInput, can: 'workspace.settings' }, async ({ joining }, viewer) => {
  await db();
  const before = await Workspace.findOneAndUpdate(
    { _id: here(viewer).id },
    { $set: { joining } },
    { projection: { joining: 1 } },
  ).lean();
  await writeAudit({
    actorId: viewer.id,
    action: 'workspace.joining',
    entity: 'workspace',
    entityId: here(viewer).id,
    before: { joining: before?.joining },
    after: { joining },
  });
  refresh();
});
