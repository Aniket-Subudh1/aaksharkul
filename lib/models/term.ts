import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

const termSchema = new Schema(
  {
    workspaceId: workspaceKey,
    code: { type: String, required: true, trim: true, maxlength: 20 },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    // Worked out from the first day (`academicYearOf`).
    academicYear: { type: String, required: true, trim: true, maxlength: 9 },
    startsOn: { type: Date, required: true },
    endsOn: { type: Date, required: true },
  },
  { timestamps: true },
);

tenantScoped(termSchema);
termSchema.index({ workspaceId: 1, code: 1 }, { unique: true });
// The terms of every filter, newest first.
termSchema.index({ workspaceId: 1, startsOn: -1 });

export type TermDoc = InferSchemaType<typeof termSchema>;
export const Term: Model<TermDoc> = mongoose.models.Term ?? mongoose.model('Term', termSchema);
