import { z } from 'zod';
import { Email } from '@/lib/schemas/auth';
import { istDate, objectId, onceEach, readRows, richText } from '@/lib/schemas/common';
import { MODULE_KEYS, WORKSPACE_KINDS, WORKSPACE_USES } from '@/lib/schemas/modules';
import { isPermission, PERMISSION_KEYS, PRESET_KEYS, type Permission } from '@/lib/schemas/permissions';
import { csvFile } from '@/lib/schemas/structure';
import { uploadedFiles } from '@/lib/schemas/uploads';

// M19 (WSP-02, WSP-04, WSP-05): the limits of a workspace, its memberships and its roles.

export const WORKSPACE_STATUSES = ['active', 'suspended'] as const;
export const MEMBERSHIP_STATUSES = ['active', 'suspended'] as const;
// M19 T7b (LRN-05): who becomes a student by signing in at the workspace's address: anyone, or only people it added.
export const JOINING = ['anyone', 'added'] as const;
export type Joining = (typeof JOINING)[number];

export const WORKSPACE_LIMITS = {
  nameMin: 2,
  nameMax: 80,
  slugMin: 3,
  slugMax: 40,
  suspendedReason: 500,
  // Roles one person holds in a workspace.
  rolesPerMember: 5,
  // Custom roles a workspace may write, beside its presets (01 §7.3; GitHub caps them at 20 too).
  customRoles: 20,
  roleNameMin: 2,
  roleNameMax: 40,
  roleLine: 120,
  // Schools, departments or batches one membership is limited to (01 §7.4).
  scopeIds: 20,
} as const;

// Lowercase letters and digits, single hyphens inside: `asha-physics`, never `-asha` or `asha-`.
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Words a workspace's address may not be (M19 §10.1): the platform's own pages and names; from T7b, as the address is a
// web address, names the platform's own services may need, and bodies a student might take a page for. Only the whole
// address counts: `neet-physics` is free.
export const RESERVED_SLUGS: ReadonlySet<string> = new Set(
  [
    'about admin api app assets auth blog cdn dashboard docs help home learning login mail platform pricing privacy',
    'people settings signup static status support switch terms www aaksharkul devsomeware',
    'account accounts beta billing checkout connect customers demo dev edge files hop id imap live livekit marketplace media mx',
    'ns1 ns2 origin pay payments pop ftp sandbox secure sign-in site sites smtp sso staging stun test turn video',
    'aiims bank cbse cisce gate gov iit india jee nata neet nit nta razorpay rbi sbi ssc ugc uidai upi upsc',
  ].flatMap((words) => words.split(' ')),
);

// M19 (WSP-02): a workspace is made with its name. M20b (TST-01): and what it is for, courses and tests unless chosen.
const uses = z.enum(WORKSPACE_USES, 'Choose what you will do here.');
export const CreateWorkspaceInput = z.object({
  name: z
    .string()
    .trim()
    .min(WORKSPACE_LIMITS.nameMin, `Use at least ${WORKSPACE_LIMITS.nameMin} characters.`)
    .max(WORKSPACE_LIMITS.nameMax, `Use at most ${WORKSPACE_LIMITS.nameMax} characters.`),
  uses: uses.default('both'),
});
export const RenameWorkspaceInput = CreateWorkspaceInput.pick({ name: true });
export const SetUsesInput = z.object({ uses });

// --- M19 T8: People and Roles (J2, J4, J5) ---

const blank = (v: unknown) => (v === '' ? undefined : v);
const optionalId = z.preprocess(blank, objectId.optional());
const optionalText = (max: number) =>
  z.preprocess(blank, z.string().trim().max(max, `Use at most ${max} characters.`).optional());
// A group of check boxes with none ticked sends no field at all: an empty list, not a type error.
const noneTicked = (v: unknown) => v ?? [];
const ids = (max: number, message: string) => z.preprocess(noneTicked, z.array(objectId).max(max, message));

// One e-mail a line, up to 50; the first line that is not one is named.
export const AddMembersInput = z.object({
  emails: z
    .string()
    .max(8_000)
    .transform((text, ctx) => {
      const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim().toLowerCase())
        .filter(Boolean);
      const wrong = lines.findIndex((line) => !Email.safeParse(line).success);
      const message =
        lines.length === 0
          ? 'Type at least one e-mail address.'
          : lines.length > 50
            ? 'Add up to 50 at a time, or import a file.'
            : wrong >= 0
              ? `Line ${wrong + 1}: '${lines[wrong]}' is not an e-mail address.`
              : null;
      if (message) {
        ctx.addIssue({ code: 'custom', message });
        return z.NEVER;
      }
      return [...new Set(lines)];
    }),
  roleId: objectId,
});
export const ImportMembersInput = z.object({ file: csvFile });
// A row of the import: Student when the role is empty. Messages follow "Row N:".
export const MemberCsvRow = z.object({
  email: Email,
  name: z.string().trim().max(120, 'The name is longer than 120 characters.'),
  role: z.string().trim().max(WORKSPACE_LIMITS.roleNameMax, 'That is not a role here.'),
});

// M24 (UNI-06): 12 digits, however they are grouped. No check digit is published.
const ApaarId = z
  .string()
  .transform((text) => text.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\d{12}$/, 'An APAAR id has 12 digits.'));

// A spreadsheet saves a long number the way it shows it, "2.10301E+11": the digits it left out are gone.
const unshortened = (what: string) =>
  z
    .string()
    .refine(
      (text) => !/^\d(?:\.\d+)?E\+\d+$/i.test(text.trim()),
      `The spreadsheet has shortened the ${what}. Make that column text there and save the file again.`,
    );
const csvText = (what: string, max: number) =>
  unshortened(what).pipe(z.string().trim().max(max, `The ${what} is longer than ${max} characters.`).toUpperCase());
const optionalCell = <T extends z.ZodType>(schema: T) => z.preprocess(blank, schema.optional());

// M24 (UNI-01): a row where the workspace has the academic structure, for students and those who teach. Someone without
// an e-mail is known by their roll number.
export const PersonCsvRow = MemberCsvRow.extend({
  email: optionalCell(Email),
  rollNo: optionalCell(csvText('roll number', 30)),
  programme: optionalCell(csvText('programme', 20)),
  batch: optionalCell(csvText('batch', 80)),
  section: optionalCell(csvText('section', 10)),
  apaarId: optionalCell(unshortened('APAAR id').pipe(ApaarId)),
  employeeId: optionalCell(csvText('employee id', 30)),
  department: optionalCell(csvText('department', 20)),
}).refine((row) => row.email || row.rollNo, 'Give an e-mail or a roll number.');
export type PersonCsvRow = z.infer<typeof PersonCsvRow>;

// M24 (UNI-01): people written on the page, a row each (components/rows-input.tsx): the students of a section, or those
// who teach and work here.
const { name: rowName, rollNo, email, employeeId } = PersonCsvRow.shape;
const PersonRow = z.object({ name: rowName.min(1, 'Write the name.') });
// Students without an e-mail (J2 step 5): their name, and an ID where they have one of their own.
const ownId = optionalCell(z.string().transform((typed) => typed.toUpperCase().replace(/\s+/g, '')));
export const MakeIdsInput = z.looseObject({}).transform((raw, ctx) => {
  const rows = readRows(PersonRow.extend({ ownId }), raw, ctx);
  onceEach(rows, ['ownId'], ctx);
  return { rows };
});
const StudentRow = PersonRow.extend({ rollNo, email }).refine((row) => row.rollNo || row.email, {
  message: 'Give a roll number or an e-mail.',
  path: ['rollNo'],
});
const StaffRow = PersonRow.extend({ email: Email, employeeId });
export const IntakeRef = z.object({ intakeId: objectId });
export const AddStudentsInput = z
  .looseObject({ intakeId: objectId, section: optionalText(10) })
  .transform(({ intakeId, section, ...raw }, ctx) => {
    const rows = readRows(StudentRow, raw, ctx);
    onceEach(rows, ['rollNo', 'email'], ctx);
    return { intakeId, section, rows };
  });
// Whoever has no department is said to have none, so that nobody is left without one by oversight.
export const AddStaffInput = z
  .looseObject({
    roleId: objectId,
    departmentId: z.preprocess(
      blank,
      z.union([objectId, z.literal('none').transform(() => undefined)], 'Choose their department, or No department.'),
    ),
  })
  .transform(({ roleId, departmentId, ...raw }, ctx) => {
    const rows = readRows(StaffRow, raw, ctx);
    onceEach(rows, ['email', 'employeeId'], ctx);
    return { roleId, departmentId, rows };
  });

export const MemberRef = z.object({ memberId: objectId });
export const RemoveMemberInput = z.object({ memberId: objectId, heirId: objectId.optional() });
export const ChangeMemberRolesInput = z.object({
  memberId: objectId,
  'roleIds[]': z.preprocess(
    noneTicked,
    z
      .array(objectId)
      .min(1, 'Choose at least one role.')
      .max(WORKSPACE_LIMITS.rolesPerMember, `Choose at most ${WORKSPACE_LIMITS.rolesPerMember} roles.`),
  ),
  'schoolIds[]': ids(WORKSPACE_LIMITS.scopeIds, `Choose at most ${WORKSPACE_LIMITS.scopeIds} schools.`),
  'departmentIds[]': ids(WORKSPACE_LIMITS.scopeIds, `Choose at most ${WORKSPACE_LIMITS.scopeIds} departments.`),
  // M23 (INS-01): the batches they look after, of those the workspace runs; none is every one.
  'batchIds[]': ids(WORKSPACE_LIMITS.scopeIds, `Choose at most ${WORKSPACE_LIMITS.scopeIds} batches.`),
  // An empty box is no last day.
  lastDay: z.preprocess((value) => value || undefined, istDate.optional()),
});
export const ChangeMemberDetailsInput = z.object({
  memberId: objectId,
  rollNo: optionalText(30).transform((v) => v?.toUpperCase()),
  employeeId: optionalText(30).transform((v) => v?.toUpperCase()),
  departmentId: optionalId,
  programId: optionalId,
  intakeId: optionalId,
  section: optionalText(10).transform((v) => v?.toUpperCase()),
  apaarId: optionalCell(ApaarId),
});
// M24: the slips of a batch, or of one of its sections, for whoever has no e-mail and no PIN yet.
export const PrintSlipsInput = z.object({
  intakeId: objectId,
  section: optionalText(10).transform((v) => v?.toUpperCase()),
});
export const SetMemberStatusInput = z.object({
  memberId: objectId,
  status: z.enum(MEMBERSHIP_STATUSES),
  heirId: objectId.optional(),
});
// T8 (WSP-17): whose result stays where both accounts have one for the same thing; asked only when both may.
export const MOVE_KEEPS = ['new', 'old'] as const;
export const StartMoveInput = z.object({ memberId: objectId, email: Email, keep: z.enum(MOVE_KEEPS).optional() });
export const ConfirmMoveInput = z.object({ token: z.string().min(1).max(2_000) });
// T9 (WSP-09, WSP-10, WSP-18): the superadmin's console. The role is the account's own, outside every workspace; a list, so
// others can be added.
export const PLATFORM_ROLES = ['superadmin'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];
const reason = z
  .string()
  .trim()
  .min(3, 'Say why, in a few words.')
  .max(WORKSPACE_LIMITS.suspendedReason, `Use at most ${WORKSPACE_LIMITS.suspendedReason} characters.`);
export const WorkspaceRef = z.object({ workspaceId: objectId });
export const PlatformCreateInput = CreateWorkspaceInput.extend({ kind: z.enum(WORKSPACE_KINDS), ownerEmail: Email });
export const SetKindInput = z.object({ workspaceId: objectId, kind: z.enum(WORKSPACE_KINDS) });
export const SetModulesInput = z.object({
  workspaceId: objectId,
  'modules[]': z.preprocess(noneTicked, z.array(z.enum(MODULE_KEYS))),
});
export const WithReasonInput = z.object({ workspaceId: objectId, reason });
// M21 (STO-17): suspending says what happens to the students who paid; from a report's window it settles that report.
export const SuspendInput = z.object({
  workspaceId: objectId,
  reason,
  students: z.enum(['keep', 'refund'], 'Choose what happens to its students.'),
  complaintId: optionalId,
});
export const AskTransferInput = z.object({ workspaceId: objectId, email: Email, reason });
// M23 (INS-06): the page behind the stop link of a reminder e-mail.
export const ReminderEmailsInput = z.object({ token: z.string().min(1).max(2_000), on: z.stringbool() });
// The same on Profile: the workspaces the form showed, and those of them that are ticked.
export const OwnRemindersInput = z.object({
  'shown[]': ids(100, 'Reload the page and try again.'),
  'on[]': ids(100, 'Reload the page and try again.'),
});
export const KeepWorkspaceInput = z.object({ token: z.string().min(1).max(2_000) });
export const TransferOwnershipInput = z.object({
  memberId: objectId,
  password: z.string().min(1, 'Enter your password.').max(128),
});
export const SetJoiningInput = z.object({ joining: z.enum(JOINING) });

export const SaveRoleInput = z.object({
  roleId: optionalId,
  basedOn: z.enum(PRESET_KEYS),
  name: z
    .string()
    .trim()
    .min(WORKSPACE_LIMITS.roleNameMin, `Use at least ${WORKSPACE_LIMITS.roleNameMin} characters.`)
    .max(WORKSPACE_LIMITS.roleNameMax, `Use at most ${WORKSPACE_LIMITS.roleNameMax} characters.`),
  description: z
    .string()
    .trim()
    .min(1, 'Say in a few words who it is for.')
    .max(WORKSPACE_LIMITS.roleLine, `Use at most ${WORKSPACE_LIMITS.roleLine} characters.`),
  'permissions[]': z
    .array(z.custom<Permission>((v) => typeof v === 'string' && isPermission(v), 'That is not a permission.'))
    .max(PERMISSION_KEYS.length)
    .default([]),
});
export const RoleRef = z.object({ roleId: objectId });

// --- M20 T11b: the brand, the address and deleting an empty workspace (SMP-11) ---

// A field left empty, or not sent, is nothing.
const blankToNull = (value: unknown) =>
  value === undefined || (typeof value === 'string' && value.trim() === '') ? null : value;

export const SaveLogoInput = z.object({
  'logo[]': uploadedFiles(1).refine((files) => files.length === 1, 'Choose a picture.'),
});

export const SaveBrandInput = z.object({
  colour: z.preprocess(
    (value) => blankToNull(typeof value === 'string' ? value.toUpperCase() : value),
    z
      .string()
      .regex(/^#[0-9A-F]{6}$/, 'Choose a colour.')
      .nullable(),
  ),
  email: z.preprocess(blankToNull, Email.nullable()),
  // Ten digits, with or without +91, spaces or dashes; kept as +91 and the ten.
  whatsapp: z.preprocess(
    (value) =>
      blankToNull(typeof value === 'string' ? value.replace(/[\s-]/g, '').replace(/^(\+?91)(?=\d{10}$)/, '') : value),
    z
      .string()
      .regex(/^[6-9]\d{9}$/, 'Enter a mobile number of ten digits.')
      .transform((digits) => `+91${digits}`)
      .nullable(),
  ),
});

export const ChangeAddressInput = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(WORKSPACE_LIMITS.slugMin, `Use at least ${WORKSPACE_LIMITS.slugMin} characters.`)
    .max(WORKSPACE_LIMITS.slugMax, `Use at most ${WORKSPACE_LIMITS.slugMax} characters.`)
    .regex(SLUG_PATTERN, 'Use small letters and digits, with single hyphens between words.')
    .refine((slug) => !RESERVED_SLUGS.has(slug), 'This address is reserved. Choose another.'),
});

export const DeleteWorkspaceInput = z.object({ password: z.string().min(1, 'Enter your password.').max(128) });

// --- M20 T11c: groups and notices (SMP-14, SMP-15) ---

export const GROUP_LIMITS = { nameMin: 2, nameMax: 40, perWorkspace: 200, perPerson: 20, lines: 500 } as const;

export const SaveGroupInput = z.object({
  groupId: z.preprocess(blankToNull, objectId.nullable()),
  name: z
    .string()
    .trim()
    .min(GROUP_LIMITS.nameMin, `Use at least ${GROUP_LIMITS.nameMin} characters.`)
    .max(GROUP_LIMITS.nameMax, `Use at most ${GROUP_LIMITS.nameMax} characters.`),
});
export const GroupRef = z.object({ groupId: objectId });

// Students to put in a group: ticked in the search, or pasted one a line as e-mails or IDs.
export const AddToGroupInput = z.object({
  groupId: objectId,
  people: z
    .string()
    .max(30_000)
    .default('')
    .transform((text, ctx) => {
      const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (lines.length > GROUP_LIMITS.lines) {
        ctx.addIssue({ code: 'custom', message: `Add up to ${GROUP_LIMITS.lines} at a time.` });
        return z.NEVER;
      }
      return lines;
    }),
  'memberIds[]': z.preprocess((v) => v ?? [], z.array(objectId).max(GROUP_LIMITS.lines)),
});
export const TakeFromGroupInput = z.object({ groupId: objectId, memberId: objectId });

// A notice goes to everyone or to at most this many groups.
export const MAX_NOTICE_GROUPS = 10;

// A notice of the workspace, to everyone or to some groups.
export const PostNoticeInput = z
  .object({
    to: z.enum(['everyone', 'groups'], { error: 'Choose who it is for.' }),
    'groupIds[]': z.preprocess(
      (v) => v ?? [],
      z.array(objectId).max(MAX_NOTICE_GROUPS, `Choose up to ${MAX_NOTICE_GROUPS} groups.`),
    ),
    title: z.string().trim().min(3, 'Use at least 3 characters.').max(120, 'Use at most 120 characters.'),
    body: richText.refine((doc) => doc !== null, 'Write the notice.'),
  })
  .refine((notice) => notice.to === 'everyone' || notice['groupIds[]'].length > 0, {
    path: ['groupIds[]'],
    message: 'Choose at least one group.',
  });
