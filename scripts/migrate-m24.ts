import { intakeName } from '@/lib/domain/setup';
import { log } from '@/lib/log';
import { Attainment } from '@/lib/models/attainment';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { Intake } from '@/lib/models/intake';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { SyncRun } from '@/lib/models/sync-run';

// M24 (§13): what exists, copied to its new names. `sync-indexes.ts` calls this first, so every deploy does, while the
// release before still serves. The old names stay beside the new ones until the next part, so that release can come back.

// The unique index of the release before, which `sync-indexes.ts` drops straight after. While it is there, what exists
// has not been moved; once it is gone nothing is copied again, so a batch someone has taken off a person stays off.
export const OLD_CLASS_INDEXES = [
  'courseId_1_termId_1_batchId_1_section_1_set',
  'courseId_1_termId_1_batchId_1_section_1',
];

// A university's yearly batch is an intake: `batches` become `intakes` with the same ids, and what names one by
// `batchId` names it by `intakeId` too. Each is called by its programme's code and its years (`intakeName`), where someone
// has said how long the programme takes. Across workspaces, on the driver's own collections: no model has the old names.
export async function moveIntakes(): Promise<void> {
  await Offering.createCollection();
  const indexes = await Offering.collection.indexes();
  if (!indexes.some(({ name }) => name && OLD_CLASS_INDEXES.includes(name))) return;
  const batches = await Offering.db.collection('batches').find().toArray();
  if (batches.length > 0) {
    const programs = await Program.collection
      .find({ _id: { $in: batches.map((batch) => batch.programId) }, durationSemesters: { $gt: 0 } })
      .toArray();
    await Intake.collection.bulkWrite(
      batches.map(({ _id, ...batch }) => {
        const program = programs.find((p) => p._id.equals(batch.programId));
        const name = program && intakeName(program.code, batch.startYear, program.durationSemesters);
        const update = { $setOnInsert: { ...batch, ...(name && { name }) } };
        return { updateOne: { filter: { _id }, update, upsert: true } };
      }),
    );
  }
  log.info('batches copied to intakes', { batches: batches.length });
  for (const { collection } of [Offering, Membership, GradeSheet, Attainment, SyncRun]) {
    const { modifiedCount } = await collection.updateMany(
      { batchId: { $exists: true }, intakeId: { $exists: false } },
      [{ $set: { intakeId: '$batchId' } }],
    );
    log.info('batchId copied to intakeId', { collection: collection.collectionName, records: modifiedCount });
  }
}
