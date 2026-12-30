import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { NO_ID, tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { GROUP_LIMITS, MEMBERSHIP_STATUSES, MOVE_KEEPS, WORKSPACE_LIMITS } from '@/lib/schemas/workspace';

const scopeIds = {
  type: [Schema.Types.ObjectId],
  default: [],
  validate: {
    validator: (ids: unknown[]) => ids.length <= WORKSPACE_LIMITS.scopeIds,
    message: `A scope names at most ${WORKSPACE_LIMITS.scopeIds} of each.`,
  },
};

// M19 (WSP-03, WSP-04, WSP-06): an account in a workspace. It holds the person's roles there, the part of the
// workspace their roles apply to, and the details this workspace keeps about them; another workspace never sees
// these. One per account and workspace.
const membershipSchema = new Schema(
  {
    workspaceId: workspaceKey,
    userId: { type: Schema.Types.ObjectId, required: true },
    // denorm: the account's name and e-mail, so People searches and sorts without reading accounts. No e-mail for a
    // student who signs in with an ID.
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, lowercase: true, trim: true },
    roleIds: {
      type: [Schema.Types.ObjectId],
      default: [],
      validate: {
        validator: (ids: unknown[]) => ids.length <= WORKSPACE_LIMITS.rolesPerMember,
        message: `A person holds at most ${WORKSPACE_LIMITS.rolesPerMember} roles.`,
      },
    },
    // Let in by a test's share link (01 §14): no roles; reaches only the tests granted to them.
    candidate: { type: Boolean, required: true, default: false },
    // Empty: the whole workspace. Otherwise the permissions of this membership apply only inside these (01 §7.4).
    scope: {
      type: new Schema({ schoolIds: scopeIds, departmentIds: scopeIds, batchIds: scopeIds }, { _id: false }),
      required: true,
      default: () => ({}),
    },
    // Suspended in this workspace only; the account itself is untouched.
    status: { type: String, enum: MEMBERSHIP_STATUSES, required: true, default: 'active' },
    // T8 (WSP-16): the end of their last day in India; after it they have no access, as if suspended. Read with
    // `activeOn` or `accessOf` (lib/domain/membership), never `status` alone, wherever a membership lets someone in.
    endsAt: { type: Date },
    // The workspace's details about the person, asked only when the structure module is on.
    rollNo: { type: String, trim: true, maxlength: 30 },
    employeeId: { type: String, trim: true, maxlength: 30 },
    departmentId: { type: Schema.Types.ObjectId },
    programId: { type: Schema.Types.ObjectId },
    intakeId: { type: Schema.Types.ObjectId },
    section: { type: String, trim: true, maxlength: 10 },
    // M24 (UNI-06): a student's national academic account, 12 digits. In full only for whoever keeps the people's
    // details and for the student (`maskApaar`).
    apaarId: { type: String, match: /^\d{12}$/ },
    // T7b (LRN-07): what a student types at the address instead of an e-mail (cleanLoginId), with a 6-digit PIN the
    // server drew, kept only as its argon2id hash.
    loginId: { type: String, maxlength: 30 },
    pinHash: { type: String, select: false },
    // T8 (WSP-17): the e-mail a student was asked to confirm as their new one; only the link sent to it last works.
    moveTo: { type: String },
    // This person's records here went to another account (§8.11): which, its e-mail half hidden, whose result stays
    // where both had one, and what is done, a row for each field of PERSON_FIELDS, so a job that stops goes on.
    moved: {
      type: new Schema(
        {
          to: { type: Schema.Types.ObjectId, required: true },
          email: { type: String, required: true },
          keep: { type: String, enum: MOVE_KEEPS, required: true },
          at: { type: Date, required: true },
          steps: {
            type: [
              {
                _id: false,
                field: { type: String, required: true },
                moved: { type: Number, required: true },
                clashes: { type: Number, required: true },
              },
            ],
            default: [],
          },
          finishedAt: { type: Date, default: null },
        },
        { _id: false },
      ),
      default: undefined,
    },
    // M20 (SMP-15): the groups a student is in, to write to and give tests to; at most 20.
    groupIds: {
      type: [Schema.Types.ObjectId],
      default: [],
      validate: { validator: (ids: unknown[]) => ids.length <= GROUP_LIMITS.perPerson, message: 'Too many groups.' },
    },
    // When the person last switched to this workspace; the switcher lists the most recent first.
    lastUsedAt: { type: Date, required: true, default: () => new Date() },
    addedBy: { type: Schema.Types.ObjectId, required: true },
    // M21 (STO-20, D23): the person agreed that this workspace sees their phone number.
    phoneShared: { type: Boolean, required: true, default: false },
    // M23 (INS-06): whether this workspace reminds the person by e-mail; the link in such an e-mail turns it off.
    reminderEmails: { type: Boolean, required: true, default: true },
    // M26 (LCH-09): since when e-mails to this address come back; none once the address is another.
    bouncedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// The viewer read on every request.
tenantScoped(membershipSchema);
membershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });
// An account's own workspaces: the switcher, My learning, sign-in.
membershipSchema.index({ userId: 1, lastUsedAt: -1 });
// M19b: each partial filter is a range, never `$type`, which the planner cannot match to an equality and so never used
// (an ID's sign-in read every membership of the workspace). The old names are in scripts/sync-indexes.ts.
membershipSchema.index(
  { workspaceId: 1, rollNo: 1 },
  { unique: true, partialFilterExpression: { rollNo: { $gt: '' } }, name: 'workspaceId_1_rollNo_1_set' },
);
membershipSchema.index(
  { workspaceId: 1, employeeId: 1 },
  { unique: true, partialFilterExpression: { employeeId: { $gt: '' } }, name: 'workspaceId_1_employeeId_1_set' },
);
membershipSchema.index(
  { workspaceId: 1, apaarId: 1 },
  { unique: true, partialFilterExpression: { apaarId: { $gt: '' } }, name: 'workspaceId_1_apaarId_1_set' },
);
// Signing in with an ID.
membershipSchema.index(
  { workspaceId: 1, loginId: 1 },
  { unique: true, partialFilterExpression: { loginId: { $gt: '' } }, name: 'workspaceId_1_loginId_1_set' },
);
// Whose records an account was given: a file's key goes on naming who uploaded it.
membershipSchema.index(
  { workspaceId: 1, 'moved.to': 1 },
  { partialFilterExpression: { 'moved.to': { $gt: NO_ID } }, name: 'workspaceId_1_moved.to_1_set' },
);
// People, newest first, and how many they are.
membershipSchema.index({ workspaceId: 1, candidate: 1, _id: -1 });
// Every member in turn, a candidate among them, 500 at a time for the worker.
membershipSchema.index({ workspaceId: 1, _id: -1 });
// The people holding a role.
membershipSchema.index({ workspaceId: 1, roleIds: 1 });
membershipSchema.index({ workspaceId: 1, departmentId: 1 });
// M26: the people whose e-mails come back, and an address wherever it is, when one does.
membershipSchema.index(
  { workspaceId: 1, bouncedAt: -1 },
  { partialFilterExpression: { bouncedAt: { $gt: new Date(0) } }, name: 'workspaceId_1_bouncedAt_-1_set' },
);
membershipSchema.index({ email: 1 }, { partialFilterExpression: { email: { $gt: '' } }, name: 'email_1_set' });
// M20: a group's people, a notice's readers.
membershipSchema.index({ workspaceId: 1, groupIds: 1 });
membershipSchema.index({ workspaceId: 1, intakeId: 1, section: 1 });
// People search. A text index with an equality prefix needs the workspace in every search.
membershipSchema.index({ workspaceId: 1, name: 'text', email: 'text', rollNo: 'text', loginId: 'text' });

export type MembershipDoc = InferSchemaType<typeof membershipSchema>;
export const Membership: Model<MembershipDoc> =
  mongoose.models.Membership ?? mongoose.model('Membership', membershipSchema);
