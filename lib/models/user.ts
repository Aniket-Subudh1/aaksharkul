import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { STATE_CODES } from '@/lib/schemas/store';
import { PLATFORM_ROLES } from '@/lib/schemas/workspace';

const githubSchema = new Schema(
  {
    login: { type: String, required: true },
    id: { type: Number, required: true },
    linkedAt: { type: Date, required: true },
  },
  { _id: false },
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    // T7b (LRN-07): none for a student who signs in with an ID and a PIN.
    email: { type: String, lowercase: true, trim: true },
    status: { type: String, enum: ['invited', 'active', 'disabled'], required: true, default: 'invited' },
    passwordHash: { type: String, select: false },
    sessionVersion: { type: Number, required: true, default: 1 },
    github: { type: githubSchema },
    // M19 T9 (WSP-09): set only by scripts/create-superadmin.ts, with access to the database; never by a screen.
    platformRoles: { type: [{ type: String, enum: PLATFORM_ROLES }], default: [] },
    lastLoginAt: { type: Date },
    // M21 (D15, STO-04): asked at a checkout and filled in at the next. The mobile number with India's code before
    // it; a workspace sees it only where the person agreed (`memberships.phoneShared`). The State is for the invoice.
    phone: { type: String, match: /^91[6-9]\d{9}$/ },
    state: { type: String, enum: STATE_CODES },
  },
  { timestamps: true },
);

// Unique among accounts that have an e-mail; any number have none. M19b: the filter is a range, never `$type`, which the
// planner cannot match to `{ email: value }` and so never used: every sign-in read every account. The old names are in
// scripts/sync-indexes.ts.
userSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $gt: '' } }, name: 'email_1_set' });
userSchema.index({ platformRoles: 1 });
userSchema.index(
  { 'github.id': 1 },
  { unique: true, partialFilterExpression: { 'github.id': { $gt: 0 } }, name: 'github.id_1_set' },
);

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User: Model<UserDoc> = mongoose.models.User ?? mongoose.model('User', userSchema);
