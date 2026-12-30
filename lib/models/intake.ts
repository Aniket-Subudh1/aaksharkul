import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

const intakeSchema = new Schema(
  {
    workspaceId: workspaceKey,
    programId: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    startYear: { type: Number, required: true },
    sections: { type: [{ type: String, trim: true, maxlength: 10 }], default: [] },
    status: { type: String, enum: ['active', 'graduated'], required: true, default: 'active' },
  },
  { timestamps: true },
);

tenantScoped(intakeSchema);
intakeSchema.index({ programId: 1, startYear: 1 }, { unique: true });
// A university's batches that study now, the latest to start first.
intakeSchema.index({ workspaceId: 1, status: 1, startYear: -1, name: 1 });

export type IntakeDoc = InferSchemaType<typeof intakeSchema>;
export const Intake: Model<IntakeDoc> = mongoose.models.Intake ?? mongoose.model('Intake', intakeSchema);
