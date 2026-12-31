'use server';

import { refresh, updateTag } from 'next/cache';
import mongoose, { Types, type ClientSession } from 'mongoose';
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
import { cacheTags } from '@/lib/cache-tags';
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
import { formatCsvErrors, parseMembersCsv, type MemberImportRow } from '@/lib/domain/csv';
import { activeOn, endOfDay, holdsSentence, lastDayOf, needsHeir } from '@/lib/domain/membership';
import { detailsOf, differing, matchPeople, type PersonDetails, type Places } from '@/lib/domain/people-file';
import { covers, grantsOf, type Holding } from '@/lib/domain/permissions';
import { cleanLoginId, maskApaar } from '@/lib/domain/student-id';
import { istDayKey } from '@/lib/domain/time';
import { AppError, csvRejected } from '@/lib/errors';
import { formatDateTime, formatRupees, someOf } from '@/lib/format';
import { Intake } from '@/lib/models/intake';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Role, type RoleDoc } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { queueInternalMarks, queueSeats, queueTakenOut } from '@/lib/queue';
import { limit, tally } from '@/lib/rate-limit';
import type { WorkspaceKind } from '@/lib/schemas/modules';
import { PRESETS, type PresetKey } from '@/lib/schemas/permissions';
import {
  AddMembersInput,
  AddStaffInput,
  AddStudentsInput,
  ChangeMemberDetailsInput,
  ChangeMemberRolesInput,
  ImportMembersInput,
  IntakeRef,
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

// The roles of this workspace named, without the Owner's. `missing`: what is said, and at which box, when one is gone.
async function rolesNamed(roleIds: string[], missing: Record<string, string[]>) {
  const roles = await Role.find({ _id: { $in: roleIds } }, { name: 1, preset: 1, permissions: 1 }).lean();
  if (roles.length !== new Set(roleIds).size) throw invalid(missing);
  if (roles.some((role) => role.preset === 'owner')) {
    throw new AppError('FORBIDDEN', 'The Owner role passes only when the owner hands the workspace over.');
  }
  return roles;
}

// A Dean or a Head of department is limited to a school or a department (01 §7.4), which only Edit roles asks; added
// without one, they would oversee the whole workspace.
const needsScope = (role: { preset?: PresetKey | null }) => Boolean(role.preset && PRESETS[role.preset].scope);
const SCOPE_LATER = 'Add them with another role first, then give this one in Edit roles, where you choose its part.';

// The one role people are added with.
async function roleToGive(roleId: string) {
  const gone = { roleId: ['Choose a role of this workspace.'] };
  const [role] = await rolesNamed([roleId], gone);
  if (!role) throw invalid(gone);
  if (needsScope(role)) throw invalid({ roleId: [SCOPE_LATER] });
  return role;
}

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
  const role = await roleToGive(input.roleId);
  await requireCovers(viewer, { permissions: grantsOf([role]), scope: WHOLE }, `the role ${role.name}`);
  const { added, invited, already } = await addMembersByEmail(viewer, input.emails, role._id);
  refresh();
  return { message: addedMessage(added.length, added.length - invited.length, already.length) };
});

// What the sheet to print shows (J10 step 1), and where it opens. Nothing of it is kept: this answer is the only time the
// PINs are seen.
function sheetOf(viewer: Viewer, slips: GivenId[]) {
  const place = here(viewer);
  const { name, kind } = place;
  return {
    next: '/people/sheet',
    sheet: {
      school: { name, kind },
      address: new URL(workspaceUrl(place, '/')).host,
      madeBy: viewer.name,
      madeAt: formatDateTime(new Date()),
      slips: slips.map(({ name, loginId, pin }) => ({ name, loginId, pin })),
    },
  };
}
export type IdSheet = ReturnType<typeof sheetOf>['sheet'];

// J2 step 5: students without an e-mail, who sign in with an ID and a PIN.
export const makeIds = action({ input: MakeIdsInput, can: 'members.manage' }, async ({ rows }, viewer) => {
  requireWhole(viewer, ADDING);
  await db();
  const wrong: Record<string, string[]> = {};
  const people = rows.map(({ i, name, ownId: typed }) => {
    // An ID has a digit, so that a list pasted with its columns the other way round makes no ID of a name.
    const ownId = typed && /\d/.test(typed) ? cleanLoginId(typed) : null;
    if (typed && !ownId) {
      wrong[`ownId_${i}`] = ['Use 2 to 30 letters and digits, with at least one digit, like 21CS045.'];
    }
    return { i, name, ownId: ownId ?? undefined };
  });
  const held = await Membership.find(
    { loginId: { $in: people.flatMap((one) => one.ownId ?? []) } },
    { name: 1, loginId: 1 },
  ).lean();
  for (const { loginId, name } of held) {
    const row = people.find((one) => one.ownId === loginId);
    if (row) wrong[`ownId_${row.i}`] = [`${loginId} is already ${name}'s.`];
  }
  if (Object.keys(wrong).length > 0) throw invalid(wrong);
  const student = await Role.findOne({ preset: 'student' }, { preset: 1, permissions: 1 }).lean();
  if (!student) throw new AppError('INTERNAL', 'This workspace cannot take students right now.');
  await requireCovers(viewer, { permissions: grantsOf([student]), scope: WHOLE }, 'the role Student');
  await countNew(viewer, 'ids-ws', people.length);
  // A list refused as a whole (an ID someone has) is corrected and sent again, so it does not use up the day.
  const slips = await makeStudents(people, viewer.id).catch(async (error: unknown) => {
    await tally('ids-ws', here(viewer).id, DAY, -people.length);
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
  const wait = more === 1 ? '1 more student waits' : `${more.toLocaleString('en-IN')} more students wait`;
  return {
    ...sheetOf(viewer, slips),
    ...(more > 0 && { message: `The first ${slips.length} slips. ${wait} for theirs.` }),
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

// A person of a list, with the role they are given.
type Coming = MemberImportRow & {
  student: boolean;
  given: Pick<RoleDoc, 'name' | 'preset' | 'permissions'> & { _id: Types.ObjectId };
};

// What a list of people means here (`matchPeople`), and everything that is wrong with it, by row.
async function weigh(viewer: Viewer, rows: readonly Coming[], places: Places, above?: () => string) {
  const { errors, adding, met } = matchPeople(rows, await peopleNamed(rows), places, above);
  for (const { row, given } of adding) {
    if (needsScope(given)) errors.push({ row, at: 'role', message: `'${given.name}': ${SCOPE_LATER}` });
  }
  const changing = met.filter(({ details }) => Object.keys(details).length > 0);
  const beyond = await beyondViewer(
    viewer,
    changing.map(({ person }) => person),
  );
  for (const { row, person } of changing) {
    if (!beyond.has(person.userId)) continue;
    const who = person.userId === viewer.id ? 'Someone else has to change you.' : `You cannot change ${person.name}.`;
    errors.push({ row: row.row, at: 'name', message: `${who} Leave this row out.` });
  }
  return { errors, adding, changing, met };
}
type Weighed = Awaited<ReturnType<typeof weigh>>;

// Everyone of a list comes in, and what it says of those already here is put right; when one cannot, nobody does. Says
// what was done. A file leaves one line in the activity log, a list written on the page one a person.
async function bringIn(
  viewer: Viewer,
  { adding, changing, met }: Pick<Weighed, 'adding' | 'changing' | 'met'>,
  from: 'file' | 'page',
): Promise<string> {
  const same = met.length - changing.length;
  for (const role of new Set(adding.map((r) => r.given))) {
    await requireCovers(viewer, { permissions: grantsOf([role]), scope: WHOLE }, `the role ${role.name}`);
  }
  const withId = adding.filter((r) => r.loginId).length;
  const invited = adding.length - withId;
  // A list refused as a whole is sent again, so it does not use up the day.
  const uncount = (how: 'invite-ws' | 'ids-ws', people: number) => tally(how, here(viewer).id, DAY, -people);
  await countNew(viewer, 'invite-ws', invited);
  await countNew(viewer, 'ids-ws', withId).catch(async (error: unknown) => {
    await uncount('invite-ws', invited);
    throw error;
  });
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
    const summary = {
      actorId: viewer.id,
      action: 'member.import',
      entity: 'workspace',
      entityId: here(viewer).id,
      after: { added: adding.length, changed: changing.length, already: same },
    };
    const each = made.map(({ id }, i) => ({
      actorId: viewer.id,
      action: 'member.add',
      entity: 'user',
      entityId: String(id),
      after: { roleIds: [String(adding[i].given._id)], ...logged(adding[i].details) },
    }));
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
        ...(from === 'file' ? [summary] : each),
      ],
      session,
    );
    return made;
  };
  const made = await mongoose.connection.transaction(write).catch(async (error: unknown) => {
    await Promise.all([uncount('invite-ws', invited), uncount('ids-ws', withId)]);
    if (!isDuplicateKey(error)) throw error;
    const again = from === 'file' ? 'Import the file again.' : 'Press the button again.';
    throw new AppError('CONFLICT', `Someone else added or changed one of these people just now. ${again}`);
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
  // The page that opens after a list written there has the button that prints them.
  const print = from === 'file' ? 'choose their batch in the list to print their slips' : 'print their slips';
  return [
    addedMessage(adding.length, byEmail.filter((one) => !one.invited).length, same, changing.length),
    withId > 0 && `${counted(withId)} without an e-mail: ${print}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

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
  const [roles, listed, places] = await Promise.all([
    Role.find({}, { name: 1, preset: 1, permissions: 1 }).limit(40).lean(),
    roleOptions(viewer.workspace?.modules ?? []),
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
  const weighed = await weigh(viewer, rows, places);
  errors.push(...weighed.errors);
  // Whoever has a batch sits in its classes, so someone else's e-mail on a student's row must not give a teacher one.
  for (const { row, person, details } of weighed.changing) {
    if (!details.intakeId || person.roleIds.some((id) => student?._id.equals(id))) continue;
    const check = `Check the ${row.email ? 'e-mail' : 'roll number'}, or give them the role Student first.`;
    errors.push({ row: row.row, message: `${person.name} is here already, and not as a student. ${check}` });
  }
  for (const { row, student: studies, details } of weighed.adding) {
    if (details.intakeId && !studies) {
      errors.push({ row, message: 'Only a student has a batch. Leave it empty, or give the role Student.' });
    }
  }
  if (errors.length > 0) throw csvRejected(formatCsvErrors(errors.toSorted((a, b) => a.row - b.row)));
  const said = await bringIn(viewer, weighed, 'file');
  // Roles stay as they are. Whoever their row gives another is named, so that nobody counts on it.
  const kept = weighed.met.filter(
    ({ row, person }) => row.role && !person.roleIds.some((id) => id.equals(row.given._id)),
  );
  const how =
    kept.length === 1
      ? 'keeps the role they have: change it on their own page.'
      : 'keep the roles they have: change those on their own pages.';
  const batches = new Set(weighed.adding.flatMap((r) => (r.loginId ? [r.details.intakeId] : [])));
  const [batch] = batches;
  return {
    message: [
      said,
      kept.length > 0 && `${someOf(kept.map(({ person }) => person.name))} ${how}`,
      unread.length > 0 && `Not read: ${unread.join(', ')}.`,
    ]
      .filter(Boolean)
      .join(' '),
    ...(batch && batches.size === 1 && { next: `/people?batch=${batch}` }),
  };
});

// --- M24 (UNI-01): people written on the page, a row each ---

// How many students each section of a batch has, for whoever adds the next ones.
export const countSections = action(
  { input: IntakeRef, can: 'members.manage', module: 'structure' },
  async ({ intakeId }, viewer): Promise<Record<string, number>> => {
    requireWhole(viewer, ADDING);
    await db();
    const rows = await Membership.aggregate<{ _id: string | null; n: number }>([
      { $match: { intakeId: new Types.ObjectId(intakeId), ...activeOn(new Date()) } },
      { $group: { _id: '$section', n: { $sum: 1 } } },
    ]);
    return Object.fromEntries(rows.map(({ _id, n }) => [_id ?? '', n]));
  },
);

// Adding renames, moves and renumbers nobody and gives nobody here another role: someone who is here with another role or
// other details is named, and changed on their own page. What was missing of them is filled in. Each row goes by the
// number of its boxes, which is not the one the window shows, so nothing said here has it.
async function addWritten(viewer: Viewer, rows: readonly Coming[], places: Places): Promise<string> {
  const { errors, ...meant } = await weigh(viewer, rows, places, () => 'on a row above already');
  const roles = await Role.find({}, { name: 1 }).limit(40).lean();
  for (const { row, person, details } of meant.met) {
    const held = Object.entries(detailsOf(person)).filter(([, value]) => value);
    if (!person.roleIds.some((id) => id.equals(row.given._id))) {
      const as = roles.filter((role) => person.roleIds.some((id) => id.equals(role._id))).map((role) => role.name);
      const message = `${person.name} is here already, as ${as.join(', ')}. Change their roles on their own page.`;
      errors.push({ row: row.row, at: row.email ? 'email' : 'rollNo', message });
    } else if (held.some(([detail]) => detail in details)) {
      const message = `${person.name} is here already, with other details. Change them on their own page.`;
      errors.push({ row: row.row, at: 'name', message });
    }
  }
  if (errors.length > 0) {
    const wrong: Record<string, string[]> = {};
    for (const { row, at, message } of errors) (wrong[`${at}_${row}`] ??= []).push(message);
    throw new AppError('VALIDATION', 'Nobody is added yet. Put the marked rows right first.', wrong);
  }
  return bringIn(viewer, meant, 'page');
}

// The students of one section. They are found in their batch next, where their slips are printed.
export const addStudents = action(
  { input: AddStudentsInput, can: 'members.manage', module: 'structure' },
  async ({ intakeId, section, rows }, viewer) => {
    requireWhole(viewer, ADDING);
    await db();
    const [intake, role, places] = await Promise.all([
      Intake.findOne({ _id: intakeId, status: 'active' }, { programId: 1, startYear: 1, sections: 1 }).lean(),
      Role.findOne({ preset: 'student' }, { name: 1, preset: 1, permissions: 1 }).lean(),
      placesNamed(),
    ]);
    const programme = places.programs.find((one) => intake?.programId.equals(one.id))?.code;
    if (!intake || !role || !programme) throw invalid({ intakeId: ['Choose the batch again.'] });
    if (intake.sections.length > 0 && !(section && intake.sections.includes(section))) {
      throw invalid({ section: ['Choose their section.'] });
    }
    const where = { programme, batch: String(intake.startYear), ...(intake.sections.length > 0 && { section }) };
    const message = await addWritten(
      viewer,
      rows.map(({ i, ...row }) => ({ ...row, ...where, row: i, role: '', student: true, given: role })),
      places,
    );
    const next = new URLSearchParams({ batch: intakeId, ...(intake.sections.length > 0 && section && { section }) });
    return { message, next: `/people?${next}` };
  },
);

// Those who teach or work here, by e-mail.
export const addStaff = action(
  { input: AddStaffInput, can: 'members.manage', module: 'structure' },
  async ({ roleId, departmentId, rows }, viewer) => {
    requireWhole(viewer, ADDING);
    await db();
    const [role, places] = await Promise.all([roleToGive(roleId), placesNamed()]);
    const department = places.departments.find((one) => one.id === departmentId)?.code;
    if (departmentId && !department) throw invalid({ departmentId: ['Choose the department again.'] });
    const student = role.preset === 'student';
    const message = await addWritten(
      viewer,
      rows.map(({ i, ...row }) => ({ ...row, department, row: i, role: '', student, given: role })),
      places,
    );
    return { message, next: `/people?role=${roleId}` };
  },
);

// J5: a person's roles, and for a Dean or a Head of department the schools or departments they are limited to. M23 (J5):
// anyone else may be limited to batches, but not to a university's classes; where that is not asked, a limit already there
// stays, but for an Admin, who has none.
export const changeMemberRoles = action(
  { input: ChangeMemberRolesInput, can: 'members.manage' },
  async (input, viewer) => {
    await db();
    const member = await changeable(viewer, input.memberId);
    const roles = await rolesNamed(input['roleIds[]'], { 'roleIds[]': ['Choose roles of this workspace.'] });
    const presets = new Set(roles.flatMap((r) => (r.preset ? [r.preset] : [])));
    const byBatch = viewerHas(viewer, 'batches') && !viewerHas(viewer, 'structure');
    const scope = {
      schoolIds: presets.has('dean') ? input['schoolIds[]'] : [],
      departmentIds: presets.has('hod') ? input['departmentIds[]'] : [],
      batchIds: byBatch ? input['batchIds[]'] : presets.has('admin') ? [] : member.scope.batchIds.map(String),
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
    if (byBatch && batches !== new Set(scope.batchIds).size) {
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
    // Classes made for their section after their last day left them out.
    if (input.lastDay !== lastDay && viewerHas(viewer, 'structure')) await queueSeats([input.memberId], viewer.id);
    refresh();
  },
);

// J5: what the workspace keeps about a person; each identifier is one person's here. M24: a batch says the programme,
// which stays when neither is told, as no window asks for it; the activity log has what was there before.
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
    const programme = intake?.programId ?? programId ?? stored.programId;
    const changes = differing(held, detailsOf({ ...details, programId: programme }));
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
  const active = { studentId: memberId, status: 'active' as const };
  const left = await Enrollment.distinct('offeringId', active);
  await mongoose.connection.transaction(async (session) => {
    await Membership.deleteOne({ _id: member._id }, { session });
    if (heir) await putInPlace(memberId, heir.heirId, session);
    await takeOut(memberId, session);
    // What put them in a class is taken off with them where it was their section, so that `seatStudents` puts them back
    // if they are added again. Out of any other class they stay.
    await Enrollment.updateMany(
      { ...active, source: 'section' },
      { $set: { status: 'dropped' }, $unset: { source: 1 } },
      { session },
    );
    await Enrollment.updateMany(active, { $set: { status: 'dropped' } }, { session });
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
  for (const offeringId of left.map(String)) {
    // M06: a class's internal marks follow who is in it.
    await queueInternalMarks(offeringId);
    updateTag(cacheTags.classroom(offeringId));
  }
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
