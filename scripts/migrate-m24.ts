import { intakeName } from '@/lib/domain/setup';
import { log } from '@/lib/log';
import { Attainment } from '@/lib/models/attainment';
import { Enrollment } from '@/lib/models/enrollment';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { Intake } from '@/lib/models/intake';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Setting } from '@/lib/models/setting';
import { SyncRun } from '@/lib/models/sync-run';
import { Workspace } from '@/lib/models/workspace';

// M24 (§13): what exists, copied to its new names. `sync-indexes.ts` calls this first, so every deploy does, while the
// release before still serves. The old names stay beside the new ones until the next part, so that release can come back.

// The unique index of the release before, which `sync-indexes.ts` drops straight after. While it is there, what exists
// has not been moved; once it is gone nothing is copied again, so a batch someone has taken off a person stays off.
export const OLD_CLASS_INDEXES = [
  'courseId_1_termId_1_batchId_1_section_1_set',
  'courseId_1_termId_1_batchId_1_section_1',
];

// Across workspaces, on the driver's own collections: no model has the old names.
export async function moveToM24(): Promise<void> {
  await Offering.createCollection();
  const indexes = await Offering.collection.indexes();
  if (!indexes.some(({ name }) => name && OLD_CLASS_INDEXES.includes(name))) return;
  await moveIntakes();
  await markSeats();
  await keepLeastAttendance();
}

// A university's yearly batch is an intake: `batches` become `intakes` with the same ids, and what names one by
// `batchId` names it by `intakeId` too. Each is called by its programme's code and its years (`intakeName`), where someone
// has said how long the programme takes.
async function moveIntakes(): Promise<void> {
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

// Whoever is in a class of their own batch and section came in with it, as far as the release before can say: from now on
// a change of section takes them along (UNI-10). Anyone else there was added by a person, and stays.
async function markSeats(): Promise<void> {
  const classes = await Offering.collection
    .find({ intakeId: { $type: 'objectId' } }, { projection: { workspaceId: 1, intakeId: 1, section: 1 } })
    .toArray();
  let seats = 0;
  for (const { _id, workspaceId, intakeId, section } of classes) {
    const place = { workspaceId, intakeId, ...(section && { section }) };
    const students = await Membership.collection.distinct('userId', place);
    const { modifiedCount } = await Enrollment.collection.updateMany(
      { offeringId: _id, studentId: { $in: students }, source: { $in: ['copy', null] } },
      { $set: { source: 'section' } },
    );
    seats += modifiedCount;
  }
  log.info('enrolments of a section marked', { classes: classes.length, enrolments: seats });
}

// The least attendance was a part of the marking policy, 75 % unless changed; it is a setting of its own, and none unless
// set (UNI-05). A university that exists keeps the one in effect, so nobody's flag changes with the release.
async function keepLeastAttendance(): Promise<void> {
  const universities = await Workspace.collection
    .find({ modules: 'structure' }, { projection: { ownerId: 1 } })
    .toArray();
  if (universities.length === 0) return;
  const policies = await Setting.collection
    .find({ workspaceId: { $in: universities.map(({ _id }) => _id) }, key: 'evaluation' })
    .toArray();
  const at = new Date();
  await Setting.collection.bulkWrite(
    universities.map(({ _id, ownerId }) => {
      const policy = policies.find((one) => one.workspaceId.equals(_id));
      const minPct = policy?.value.attendanceMinPct ?? 75;
      const kept = { value: { minPct }, updatedBy: policy?.updatedBy ?? ownerId, createdAt: at, updatedAt: at };
      return {
        updateOne: {
          filter: { workspaceId: _id, key: 'attendanceRule' },
          update: { $setOnInsert: kept },
          upsert: true,
        },
      };
    }),
  );
  log.info('least attendance kept', { workspaces: universities.length });
}
