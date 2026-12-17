import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { OTP_PURPOSES } from '@/lib/schemas/auth';

// A one-time code someone confirms by e-mail: a guest of a test link (M04b, TP-03), from M19 (WSP-01) a person
// signing up, from T7b a student signing in at a workspace's address, and from T8 someone changing their e-mail. Only the code's hash is kept, and for a
// sign-up the hash of the chosen password, so neither is ever stored in clear while the code is pending. A code works
// for 10 minutes and allows 5 tries.
const otpSchema = new Schema({
  purpose: { type: String, enum: OTP_PURPOSES, required: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  // What the code was asked for: a guest's test link, a learner's workspace, the account whose e-mail changes; none for a
  // sign-up.
  contextId: {
    type: Schema.Types.ObjectId,
    required: function (this: { purpose: string }) {
      return this.purpose !== 'signup';
    },
  },
  codeHash: { type: String, required: true },
  // T8: the code sent to the old address of someone who has no password.
  oldCodeHash: { type: String },
  // The name typed, used when the account is created on confirmation; a learner gives it with the code instead.
  name: {
    type: String,
    trim: true,
    maxlength: 120,
    required: function (this: { purpose: string }) {
      return this.purpose !== 'learner';
    },
  },
  // T7b: the learner said the computer is shared, so the session it makes ends with the browser.
  shared: { type: Boolean },
  passwordHash: { type: String },
  attempts: { type: Number, required: true, default: 0 },
  // When the code was sent; a sign-up's lasts 10 minutes from then, while its row stays for an hour so a new code can
  // be sent without typing everything again.
  sentAt: { type: Date },
  expiresAt: { type: Date, required: true },
});

otpSchema.index({ email: 1, purpose: 1, contextId: 1 }, { unique: true });
otpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type OtpDoc = InferSchemaType<typeof otpSchema>;
export const Otp: Model<OtpDoc> = mongoose.models.Otp ?? mongoose.model('Otp', otpSchema);
