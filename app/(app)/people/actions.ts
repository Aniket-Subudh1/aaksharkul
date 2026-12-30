'use server';

import { refresh } from 'next/cache';
import mongoose, { type ClientSession } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit, writeAudits } from '@/lib/audit';
import { peopleInScope, requireWhole } from '@/lib/auth/access';
import { workspaceUrl } from '@/lib/auth/address';
import { forgetPinTries } from '@/lib/auth/learner-sign-in';
import { askMove } from '@/lib/auth/move';
import { requireModule, viewerHas } from '@/lib/auth/modules';
import { verifyPassword } from '@/lib/auth/password';
import type { Viewer } from '@/lib/auth/session';
import { queueResetLink } from '@/lib/auth/tokens';
import { addBeside, putInPlace, takeOut, whatTheyHold } from '@/lib/data/handover';
import { addMembersByEmail, countNew } from '@/lib/data/invitations';
import { canTeach, makeMembers, presetRoles } from '@/lib/data/members';
import { enqueueInvitations } from '@/lib/data/notify';
import { standingPurchase } from '@/lib/data/orders';
import { passOwnership } from '@/lib/data/ownership';
import {
  beyondViewer,
  DETAIL_FIELDS,
  holdingOf,
  holdingOfViewer,
  mayActOn,
  mayReset,
  peopleNamed,
  placesNamed,
  roleOptions,
  schoolsOfDepartments,
} from '@/lib/data/people';
import { giveIds, makeStudents, waitingForSlips, type GivenId } from '@/lib/data/student-ids';
import { db, isDuplicateKey } from '@/lib/db';
import { formatCsvErrors, parseMembersCsv } from '@/lib/domain/csv';
import { activeOn, endOfDay, holdsSentence, lastDayOf, needsHeir } from '@/lib/domain/membership';
import { detailsOf, differing, matchPeople, type PersonDetails, type Places } from '@/lib/domain/people-file';
import { covers, grantsOf, type Holding } from '@/lib/domain/permissions';
import { maskApaar, parseIdLines } from '@/lib/domain/student-id';
import { istDayKey } from '@/lib/domain/time';
import { AppError, csvRejected } from '@/lib/errors';
import { formatDateTime, formatRupees } from '@/lib/format';
import { Intake } from '@/lib/models/intake';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { queueSeats, queueTakenOut } from '@/lib/queue';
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
  PrintSlipsInput,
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
const IMPORT_ROWS: Record<WorkspaceKind, number> = { individual: 500, institute: 5_000, university: 5_000 };
const WHOLE = { schoolIds: [], departmentIds: [], batchIds: [] };

const invalid = (fieldErrors: Record<string, string[]>) =>
  new AppError('VALIDATION', 'Please correct the highlighted fields.', fieldErrors);

// The workspace the action runs in, which `action` has already required.
function here(viewer: Viewer) {
  if (!viewer.workspace) throw new AppError('NOT_FOUND', 'Workspace not found.');
  return viewer.workspace;
}

const counted = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'person' : 'people'}`;

// What the modal says when people were added (J2 step 3); a file may also change those who are here (M24).
const addedMessage = (added: number, hadAccounts: number, already: number, changed = 0) =>
  [
    (added > 0 || changed === 0) && `${counted(added)} added.`,
    hadAccounts > 0 && `${hadAccounts.toLocaleString('en-IN')} already had an account.`,
    changed > 0 && `${counted(changed)} updated.`,
    already > 0 && `${counted(already)} ${already === 1 ? 'was' : 'were'} here already.`,
  ]
    .filter(Boolean)
    .join(' ');

// WSP-14: refused unless the viewer holds all of `needed`, over at least its scope.
async function requireCovers(viewer: Viewer, needed: Holding, what: string): Promise<void> {
  const actor = await holdingOfViewer(viewer);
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

// Who is added belongs to the whole workspace, not to the part someone looks after (M23): that is the batch's own list.
const ADDING = 'add people to all of it. Add students to one of your batches instead';

// The person acted on: a member the viewer's membership reaches, not the viewer, and one they may change, or, with
// `mayReset`, help to sign in again.
async function changeable(viewer: Viewer, userId: string, may = mayActOn) {
  if (userId === viewer.id) throw new AppError('FORBIDDEN', 'You cannot change yourself here.');
  const [reached, member, holding] = await Promise.all([
    peopleInScope(viewer, [userId]),
    Membership.findOne(
      { userId },
      { name: 1, email: 1, loginId: 1, status: 1, endsAt: 1, moved: 1, roleIds: 1, scope: 1 },
    ).lean(),
    holdingOf(userId),
  ]);
  if (!member || !holding || !reached.has(userId)) {
    throw new AppError('NOT_FOUND', 'This person is not in this workspace.');
  }
  // Their records went to another account; this one only goes on saying whose files are whose (§8.11).
  if (member.moved) throw new AppError('CONFLICT', `${member.name} was moved to ${member.moved.email}.`);
  if (holding.owner) throw new AppError('FORBIDDEN', 'The owner of the workspace can only hand it over.');
  if (!(await may(viewer, { ...holding, userId }))) {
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
  requireWhole(viewer, ADDING);
  await db();
  const [role] = await rolesNamed([input.roleId]);
  if (!role) throw invalid({ roleId: ['Choose a role of this workspace.'] });
  if (needsScope(role)) throw invalid({ roleId: [SCOPE_LATER] });
  await requireCovers(viewer, { permissions: grantsOf([role]), scope: WHOLE }, `the role ${role.name}`);
  const { added, invited, already } = await addMembersByEmail(viewer, input.emails, role._id);
  refresh();
  return { message: addedMessage(added.length, added.length - invited.length, already.length) };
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
  requireWhole(viewer, ADDING);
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
  const member = await changeable(viewer, memberId, mayReset);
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

// M24 (UNI-01): the slips of a batch, or of one of its sections, for those a file brought in without an e-mail: each has
// an ID and gets a first PIN. The next 200 by roll number; the rest wait for the next time. Two people printing the same
// section would each hold PINs that the other's replaced, so the later one is refused.
export const printSlips = action({ input: PrintSlipsInput, can: 'members.reset' }, async (place, viewer) => {
  await requireModule('structure');
  requireWhole(viewer, 'print the slips of a whole batch. Open one of your students and give a new PIN instead');
  await db();
  const [intake, { next, total }] = await Promise.all([
    Intake.findById(place.intakeId, { name: 1 }).lean(),
    waitingForSlips(place),
  ]);
  if (!intake) throw new AppError('NOT_FOUND', 'Batch not found.');
  if (next.length === 0) {
    throw new AppError('CONFLICT', 'Everyone here has a PIN or signs in by e-mail. For a lost slip, open the student.');
  }
  const slips = await mongoose.connection.transaction(async (session) => {
    const waiting = await Membership.countDocuments(
      { userId: { $in: next }, pinHash: { $exists: false } },
      { session },
    );
    if (waiting < next.length) throw new AppError('CONFLICT', 'Someone else printed these slips just now.');
    const given = await giveIds(
      next.map((userId) => ({ userId })),
      session,
    );
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'member.pins',
        entity: 'batch',
        entityId: place.intakeId,
        after: { section: place.section, loginIds: given.map((slip) => slip.loginId) },
      },
      session,
    );
    return given;
  });
  refresh();
  const more = total - slips.length;
  return {
    ...sheetOf(viewer, slips),
    ...(more > 0 && { message: `The first ${slips.length}. ${counted(more)} more wait for their slips.` }),
  };
});

const NO_PLACES: Places = { departments: [], programs: [], intakes: [] };
// An APAAR id is never in the activity log in full.
const logged = (details: PersonDetails) =>
  details.apaarId ? { ...details, apaarId: maskApaar(details.apaarId) } : details;
// Of what is held, what these changes replace.
const replaced = (held: PersonDetails, changes: PersonDetails) =>
  logged(Object.fromEntries(Object.entries(detailsOf(held)).filter(([detail]) => detail in changes)));
// Whether these changes put a student in other classes (UNI-10): those of a batch and a section.
const placedBy = (changes: PersonDetails) => 'intakeId' in changes || 'section' in changes;

// J2 step 4: a CSV of people, their names and roles; nothing is saved until every row is right. M24 (UNI-01): with the
// academic structure it also says where they belong, a student may have a roll number in place of an e-mail, and what it
// says of those already here is put right. Their names and roles stay as they are, and no PIN is made: `printSlips`.
export const importMembers = action({ input: ImportMembersInput, can: 'members.manage' }, async ({ file }, viewer) => {
  requireWhole(viewer, ADDING);
  const { kind } = here(viewer);
  const structure = viewerHas(viewer, 'structure');
  const { rows: read, errors, unread } = parseMembersCsv(await file.text(), { maxRows: IMPORT_ROWS[kind], structure });
  if (read.length === 0) throw csvRejected(formatCsvErrors(errors));
  await db();
  const [roles, listed, known, places] = await Promise.all([
    Role.find({}, { name: 1, preset: 1, permissions: 1 }).limit(40).lean(),
    roleOptions(viewer.workspace?.modules ?? []),
    peopleNamed(read),
    structure ? placesNamed() : NO_PLACES,
  ]);
  const byName = new Map(roles.map((r) => [r.name.toLowerCase(), r]));
  const student = roles.find((r) => r.preset === 'student');
  const names = listed.filter((r) => r.preset !== 'owner').map((r) => r.name);
  const rows = read.flatMap((row) => {
    const role = row.role ? byName.get(row.role.toLowerCase()) : student;
    if (!role || role.preset === 'owner') {
      errors.push({ row: row.row, message: `'${row.role}' is not a role here. Roles: ${names.join(', ')}.` });
      return [];
    }
    return [{ ...row, given: role, student: role.preset === 'student' }];
  });
  const { adding, changing, same, ...matched } = matchPeople(rows, known, places);
  errors.push(...matched.errors);
  for (const { row, role, given } of adding) {
    if (needsScope(given)) errors.push({ row, message: `'${role}': ${SCOPE_LATER}` });
  }
  const beyond = await beyondViewer(
    viewer,
    changing.map(({ person }) => person),
  );
  for (const { row, person } of changing) {
    if (!beyond.has(person.userId)) continue;
    const who = person.userId === viewer.id ? 'Someone else has to change you.' : `You cannot change ${person.name}.`;
    errors.push({ row, message: `${who} Leave this row out.` });
  }
  if (errors.length > 0) throw csvRejected(formatCsvErrors(errors.toSorted((a, b) => a.row - b.row)));
  for (const role of new Set(adding.map((r) => r.given))) {
    await requireCovers(viewer, { permissions: grantsOf([role]), scope: WHOLE }, `the role ${role.name}`);
  }
  const withId = adding.filter((r) => r.loginId).length;
  await countNew(viewer, 'invite-ws', adding.length - withId);
  await countNew(viewer, 'ids-ws', withId);
  const write = async (session: ClientSession) => {
    const made = await makeMembers(
      adding.map(({ given, ...person }) => ({ ...person, roleId: given._id })),
      viewer.id,
      session,
    );
    if (changing.length > 0) {
      await Membership.bulkWrite(
        changing.map(({ person, details }) => ({
          updateOne: { filter: { userId: person.userId }, update: { $set: details } },
        })),
        { session },
      );
    }
    await writeAudits(
      [
        ...changing.map(({ person, details }) => ({
          actorId: viewer.id,
          action: 'member.details',
          entity: 'user',
          entityId: person.userId,
          before: replaced(person, details),
          after: logged(details),
        })),
        {
          actorId: viewer.id,
          action: 'member.import',
          entity: 'workspace',
          entityId: here(viewer).id,
          after: { added: adding.length, changed: changing.length, already: same },
        },
      ],
      session,
    );
    return made;
  };
  const made = await mongoose.connection.transaction(write).catch((error: unknown) => {
    if (!isDuplicateKey(error)) throw error;
    throw new AppError(
      'CONFLICT',
      'Someone else added or changed one of these people just now. Import the file again.',
    );
  });
  const byEmail = made.filter((_, i) => adding[i].email);
  await enqueueInvitations(
    byEmail.map((one) => String(one.id)),
    viewer.id,
  );
  const placed = [
    ...made.flatMap(({ id }, i) => (placedBy(adding[i].details) ? [String(id)] : [])),
    ...changing.flatMap(({ person, details }) => (placedBy(details) ? [person.userId] : [])),
  ];
  await queueSeats(placed, viewer.id);
  refresh();
  const notes = [
    withId > 0 && `${counted(withId)} without an e-mail: print their slips.`,
    unread.length > 0 && `Not read: ${unread.join(', ')}.`,
  ].filter(Boolean);
  const said = addedMessage(adding.length, byEmail.filter((one) => !one.invited).length, same, changing.length);
  return { message: [said, ...notes].join(' ') };
});

// J5: a person's roles, and for a Dean or a Head of department the schools or departments they are limited to. M23 (J5):
// anyone else may be limited to batches; while the workspace runs none, a limit already there stays.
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
      batchIds: viewerHas(viewer, 'batches') ? input['batchIds[]'] : member.scope.batchIds.map(String),
    };
    if (presets.has('admin') && scope.batchIds.length > 0) {
      throw invalid({
        'batchIds[]': ['An Admin runs the whole workspace. Take the batches away, or choose another role.'],
      });
    }
    if (presets.has('dean') && scope.schoolIds.length === 0) throw invalid({ 'schoolIds[]': ['Choose their school.'] });
    if (presets.has('hod') && scope.departmentIds.length === 0) {
      throw invalid({ 'departmentIds[]': ['Choose their department.'] });
    }
    const [schools, departments, batches] = await Promise.all([
      School.countDocuments({ _id: { $in: scope.schoolIds } }),
      Department.countDocuments({ _id: { $in: scope.departmentIds } }),
      Offering.countDocuments({ _id: { $in: scope.batchIds } }),
    ]);
    if (schools !== scope.schoolIds.length || departments !== scope.departmentIds.length) {
      throw invalid({ 'roleIds[]': ['Choose schools and departments of this workspace.'] });
    }
    if (viewerHas(viewer, 'batches') && batches !== new Set(scope.batchIds).size) {
      throw invalid({ 'batchIds[]': ['Choose batches of this workspace.'] });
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

// J5: what the workspace keeps about a person; each identifier is one person's here. M24: a batch says the programme, and
// the activity log has what was there before.
export const changeMemberDetails = action(
  { input: ChangeMemberDetailsInput, can: 'members.manage' },
  async ({ memberId, ...details }, viewer) => {
    await db();
    const member = await changeable(viewer, memberId);
    const { rollNo, employeeId, apaarId, departmentId, programId, intakeId, section } = details;
    const own = [
      ...(rollNo ? [{ rollNo }] : []),
      ...(employeeId ? [{ employeeId }] : []),
      ...(apaarId ? [{ apaarId }] : []),
    ];
    const [stored, department, program, intake, holder] = await Promise.all([
      Membership.findById(member._id, DETAIL_FIELDS).lean(),
      departmentId ? Department.exists({ _id: departmentId }) : true,
      programId ? Program.exists({ _id: programId }) : true,
      intakeId ? Intake.findById(intakeId, { name: 1, programId: 1, sections: 1 }).lean() : null,
      own.length > 0
        ? Membership.findOne({ userId: { $ne: memberId }, $or: own }, { ...DETAIL_FIELDS, name: 1 }).lean()
        : null,
    ]);
    if (!stored) throw new AppError('NOT_FOUND', 'This person is not in this workspace.');
    if (!department) throw invalid({ departmentId: ['Choose a department of this workspace.'] });
    if (!program) throw invalid({ programId: ['Choose a programme of this workspace.'] });
    if (intakeId && !intake) throw invalid({ intakeId: ['Choose a batch of this workspace.'] });
    if (intake && programId && String(intake.programId) !== programId) {
      throw invalid({ intakeId: [`${intake.name} is a batch of another programme.`] });
    }
    if (section && !intake) throw invalid({ section: ['Choose the batch of this section.'] });
    if (intake && section && !intake.sections.includes(section)) {
      throw invalid({ section: [`${section} is not a section of that batch. Add it to the batch first.`] });
    }
    if (holder) {
      const theirs = (what: string) => [`${what} is already ${holder.name}'s.`];
      throw invalid({
        ...(rollNo && holder.rollNo === rollNo && { rollNo: theirs('This roll number') }),
        ...(employeeId && holder.employeeId === employeeId && { employeeId: theirs('This employee id') }),
        ...(apaarId && holder.apaarId === apaarId && { apaarId: theirs('This APAAR id') }),
      });
    }
    const held = detailsOf(stored);
    const changes = differing(held, detailsOf({ ...details, programId: intake?.programId ?? programId }));
    if (Object.keys(changes).length === 0) return;
    try {
      await mongoose.connection.transaction(async (session) => {
        await Membership.updateOne({ _id: member._id }, { $set: changes }, { session });
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'member.details',
            entity: 'user',
            entityId: memberId,
            before: replaced(held, changes),
            after: logged(changes),
          },
          session,
        );
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      throw new AppError('CONFLICT', 'Someone else was given one of these just now. Try again.');
    }
    if (placedBy(changes)) await queueSeats([memberId], viewer.id);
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
    if (status === 'suspended') await queueTakenOut({ userIds: [memberId] });
    // Classes made for their section meanwhile left them out.
    else if (viewerHas(viewer, 'structure')) await queueSeats([memberId], viewer.id);
    refresh();
  },
);

// J5: out of the workspace now. Their hand-ins, marks and records stay; their enrolments here are dropped, and what they
// taught or owned becomes the new person's in the same step (WSP-15).
export const removeMember = action({ input: RemoveMemberInput, can: 'members.manage' }, async (input, viewer) => {
  const { memberId } = input;
  await db();
  const member = await changeable(viewer, memberId);
  // M21 (STO-17): a student who paid is refunded first; the refund takes them out of what they bought.
  const paid = await standingPurchase([memberId]);
  if (paid) {
    throw new AppError(
      'CONFLICT',
      `${member.name} paid ${formatRupees(paid.amount)} for ${paid.title}. Refund it first.`,
    );
  }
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
  await queueTakenOut({ userIds: [memberId] });
  refresh();
});

// J5: a password reset link, at most three an hour for one person.
export const sendMemberReset = action({ input: MemberRef, can: 'members.reset' }, async ({ memberId }, viewer) => {
  await db();
  const member = await changeable(viewer, memberId, mayReset);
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
    const [mine, theirs, account] = await Promise.all([
      holdingOfViewer(viewer),
      Membership.exists({ userId: memberId, ...activeOn(new Date()) }),
      User.findById(viewer.id, { passwordHash: 1 }).lean(),
    ]);
    if (!mine?.owner) throw new AppError('FORBIDDEN', 'Only the owner hands the workspace over.');
    if (!theirs) throw new AppError('NOT_FOUND', 'Choose someone active in this workspace.');
    if (!account?.passwordHash || !(await verifyPassword(account.passwordHash, password))) {
      throw invalid({ password: ['That is not your password.'] });
    }
    await mongoose.connection.transaction((session) =>
      passOwnership({ from: viewer.id, to: memberId, by: viewer.id }, session),
    );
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
