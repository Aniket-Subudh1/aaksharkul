import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { IFSC_PATTERN, STORE_LIMITS } from '@/lib/schemas/store';

// M21 (STO-14): the bank account a workspace's payouts go to, one a workspace. Screens show the last four digits;
// the full number and the PAN are sealed, and opened only by the payouts job for the bank file. Payouts to a changed
// account wait until `holdUntil`.
const payoutAccountSchema = new Schema(
  {
    workspaceId: workspaceKey,
    holder: { type: String, required: true, trim: true, maxlength: STORE_LIMITS.name },
    ifsc: { type: String, required: true, match: IFSC_PATTERN },
    last4: { type: String, required: true, match: /^\d{4}$/ },
    panLast4: { type: String, required: true, match: /^[A-Z0-9]{4}$/ },
    sealed: { type: String, required: true },
    changedAt: { type: Date, required: true },
    changedBy: { type: Schema.Types.ObjectId, required: true },
    holdUntil: { type: Date, required: true },
  },
  { versionKey: false },
);

tenantScoped(payoutAccountSchema);
payoutAccountSchema.index({ workspaceId: 1 }, { unique: true });

export type PayoutAccountDoc = InferSchemaType<typeof payoutAccountSchema>;
export const PayoutAccount: Model<PayoutAccountDoc> =
  mongoose.models.PayoutAccount ?? mongoose.model('PayoutAccount', payoutAccountSchema, 'payoutAccounts');
