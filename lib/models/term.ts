import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { TERM_STATUSES } from '@/lib/schemas/structure';

const termSchema = new Schema(
  {
    workspaceId: workspaceKey,
    code: { type: String, required: true, trim: true, maxlength: 20 },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    academicYear: { type: String, required: true, trim: true, maxlength: 9 },
    startsOn: { type: Date, required: true },
    endsOn: { type: Date, required: true },
    status: { type: String, enum: TERM_STATUSES, required: true, default: 'upcoming' },
  },
  { timestamps: true },
);

tenantScoped(termSchema);
termSchema.index({ workspaceId: 1, code: 1 }, { unique: true });
termSchema.index({ workspaceId: 1, status: 1 });

export type TermDoc = InferSchemaType<typeof termSchema>;
export const Term: Model<TermDoc> = mongoose.models.Term ?? mongoose.model('Term', termSchema);
