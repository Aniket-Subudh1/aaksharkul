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
    email: { type: String, required: true, lowercase: true, trim: true },
    status: { type: String, enum: ['invited', 'active', 'disabled'], required: true, default: 'invited' },
    passwordHash: { type: String, select: false },
    sessionVersion: { type: Number, required: true, default: 1 },
    github: { type: githubSchema },
    lastLoginAt: { type: Date },
  },
  { timestamps: true },
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ 'github.id': 1 }, { unique: true, partialFilterExpression: { 'github.id': { $type: 'number' } } });

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User: Model<UserDoc> = mongoose.models.User ?? mongoose.model('User', userSchema);
