import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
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
  },
  { timestamps: true },
);

// Named apart from the old `email_1`, which was unique over every account and so allowed only one with no e-mail.
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } }, name: 'email_1_present' },
);
userSchema.index({ platformRoles: 1 });
userSchema.index({ 'github.id': 1 }, { unique: true, partialFilterExpression: { 'github.id': { $type: 'number' } } });

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User: Model<UserDoc> = mongoose.models.User ?? mongoose.model('User', userSchema);
