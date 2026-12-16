import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { OTP_PURPOSES } from '@/lib/schemas/auth';

// A one-time code someone confirms by e-mail: a guest of a test link (M04b, TP-03) or, from M19 (WSP-01), a person
// signing up. Only the code's hash is kept, and for a sign-up the hash of the chosen password, so neither is ever stored
// in clear while the code is pending. A code works for 10 minutes and allows 5 tries.
const otpSchema = new Schema({
  purpose: { type: String, enum: OTP_PURPOSES, required: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  // The link a guest's code was asked for; none for a sign-up.
  linkId: {
    type: Schema.Types.ObjectId,
    required: function (this: { purpose: string }) {
      return this.purpose === 'guest';
    },
  },
  codeHash: { type: String, required: true },
  // The name typed, used when the account is created on confirmation.
  name: { type: String, required: true, trim: true, maxlength: 120 },
  passwordHash: { type: String },
  attempts: { type: Number, required: true, default: 0 },
  // When the code was sent; a sign-up's lasts 10 minutes from then, while its row stays for an hour so a new code can
  // be sent without typing everything again.
  sentAt: { type: Date },
  expiresAt: { type: Date, required: true },
});

otpSchema.index({ email: 1, purpose: 1, linkId: 1 }, { unique: true });
otpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type OtpDoc = InferSchemaType<typeof otpSchema>;
export const Otp: Model<OtpDoc> = mongoose.models.Otp ?? mongoose.model('Otp', otpSchema);
