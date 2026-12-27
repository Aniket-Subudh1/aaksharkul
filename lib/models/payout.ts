import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { IFSC_PATTERN, PAYOUT_STATUSES, STORE_LIMITS } from '@/lib/schemas/store';

// M21 (STO-10): what one workspace is sent in one run of payouts. `gross` is the sum of the shares of exactly the
// ledger lines it took; `net = gross − tds`, at the rate the accountant confirmed. The account is as it was when the
// payout was prepared; `sealed` holds its full number and the PAN, which only the payouts job opens.
const payoutSchema = new Schema(
  {
    workspaceId: workspaceKey,
    // The run's day in India, YYYY-MM-DD.
    batch: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    gross: { type: Number, required: true, min: 1 },
    tdsBps: { type: Number, required: true, min: 0 },
    tds: { type: Number, required: true, min: 0 },
    net: { type: Number, required: true, min: 0 },
    account: {
      type: new Schema(
        {
          holder: { type: String, required: true, maxlength: STORE_LIMITS.name },
          last4: { type: String, required: true, match: /^\d{4}$/ },
          ifsc: { type: String, required: true, match: IFSC_PATTERN },
          sealed: { type: String, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
    status: { type: String, enum: PAYOUT_STATUSES, required: true, default: 'prepared' },
    // The bank's reference (UTR) and the day it was paid.
    bankRef: { type: String, maxlength: STORE_LIMITS.bankRef },
    paidOn: { type: Date },
    failure: { type: String, maxlength: STORE_LIMITS.note },
    // The run's bank file.
    fileKey: { type: String, maxlength: 500 },
  },
  { timestamps: true },
);

tenantScoped(payoutSchema);
// The Payouts tab.
payoutSchema.index({ workspaceId: 1, _id: -1 });
// One payout a workspace a run.
payoutSchema.index({ workspaceId: 1, batch: 1 }, { unique: true });
// The console's run, across workspaces.
payoutSchema.index({ batch: 1, status: 1 });

export type PayoutDoc = InferSchemaType<typeof payoutSchema>;
export const Payout: Model<PayoutDoc> = mongoose.models.Payout ?? mongoose.model('Payout', payoutSchema);
