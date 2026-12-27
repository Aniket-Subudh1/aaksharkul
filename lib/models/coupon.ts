import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { STORE_LIMITS } from '@/lib/schemas/store';

// M21 (STO-07): a workspace's discount code. A sale with one is the workspace's own (D13).
const couponSchema = new Schema(
  {
    workspaceId: workspaceKey,
    code: { type: String, required: true, match: /^[A-Z0-9]{4,20}$/ },
    percent: { type: Number, required: true, min: 1, max: 100 },
    // Null: every thing the workspace sells.
    listingId: { type: Schema.Types.ObjectId, default: null },
    maxUses: { type: Number, default: null, min: 1, max: STORE_LIMITS.couponUses },
    // Counted when an order that used it is paid.
    uses: { type: Number, required: true, default: 0, min: 0 },
    // The end of the day chosen, in India.
    endsAt: { type: Date },
    active: { type: Boolean, required: true, default: true },
    createdBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);

tenantScoped(couponSchema);
couponSchema.index({ workspaceId: 1, code: 1 }, { unique: true });
couponSchema.index({ workspaceId: 1, _id: -1 });

export type CouponDoc = InferSchemaType<typeof couponSchema>;
export const Coupon: Model<CouponDoc> = mongoose.models.Coupon ?? mongoose.model('Coupon', couponSchema);
