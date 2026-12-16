import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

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
    lastLoginAt: { type: Date },
  },
  { timestamps: true },
);

// Named apart from the old `email_1`, which was unique over every account and so allowed only one with no e-mail.
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } }, name: 'email_1_present' },
);
userSchema.index({ 'github.id': 1 }, { unique: true, partialFilterExpression: { 'github.id': { $type: 'number' } } });

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User: Model<UserDoc> = mongoose.models.User ?? mongoose.model('User', userSchema);
