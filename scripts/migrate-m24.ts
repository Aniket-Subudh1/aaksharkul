import { isDuplicateKey } from '@/lib/db';
import { intakeName } from '@/lib/domain/setup';
import { log } from '@/lib/log';
import { Attainment } from '@/lib/models/attainment';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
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

// The unique index of the release before, which `sync-indexes.ts` drops straight after. While it is there, that release
// alone has served, so whatever differs from its names is copied from them. Once it is gone, only what has no new name is:
// that release wrote it since, in the last moments before a switch or after it came back. A batch someone has taken off a
// person has a new name, null, and stays off. So it is where that release was deployed once more after this one: it builds
// its index again, and this release's stands beside it.
export const OLD_CLASS_INDEXES = [
  'courseId_1_termId_1_batchId_1_section_1_set',
  'courseId_1_termId_1_batchId_1_section_1',
];
const CLASS_INDEX = 'courseId_1_termId_1_intakeId_1_section_1_both_set';

// Across workspaces, on the driver's own collections: no model has the old names.
export async function moveToM24(): Promise<void> {
  await Offering.createCollection();
  const names = (await Offering.collection.indexes()).map(({ name }) => name ?? '');
  const first = names.some((name) => OLD_CLASS_INDEXES.includes(name)) && !names.includes(CLASS_INDEX);
  await moveIntakes(first);
  await raiseNumbers();
  await markSeats(first);
  if (first) await keepLeastAttendance();
}

// A university's yearly batch is an intake: `batches` become `intakes` with the same ids, and what names one by
// `batchId` names it by `intakeId` too. Each is called by its programme's code and its years (`intakeName`), where someone
// has said how long the programme takes.
async function moveIntakes(first: boolean): Promise<void> {
  // Someone added the same one again on this release: the older keeps its old name alone, and the deploy goes on.
  const unlessHere = (error: unknown) => {
    if (first || !isDuplicateKey(error)) throw error;
    log.warn('a batch or a class of the release before is here already', { error });
    return null;
  };
  const batches = await Offering.db.collection('batches').find().toArray();
  if (batches.length > 0) {
    const programs = await Program.collection
      .find({ _id: { $in: batches.map((batch) => batch.programId) }, durationSemesters: { $gt: 0 } })
      .toArray();
    const copies = batches.map(({ _id, ...batch }) => {
      const program = programs.find((p) => p._id.equals(batch.programId));
      const name = program && intakeName(program.code, batch.startYear, program.durationSemesters);
      const update = { [first ? '$set' : '$setOnInsert']: { ...batch, ...(name && { name }) } };
      return { updateOne: { filter: { _id }, update, upsert: true } };
    });
    await Intake.collection.bulkWrite(copies, { ordered: false }).catch(unlessHere);
  }
  log.info('batches copied to intakes', { batches: batches.length });
  const behind = first
    ? { batchId: { $exists: true }, $expr: { $ne: ['$batchId', '$intakeId'] } }
    : { batchId: { $in: await Intake.collection.distinct('_id') }, intakeId: { $exists: false } };
  for (const { collection } of [Offering, Membership, GradeSheet, Attainment, SyncRun]) {
    // Each by itself: one update of them all would stop at a class that is here already, and leave those after it behind.
    const rows = await collection.find(behind, { projection: { _id: 1 } }).toArray();
    const update = [{ $set: { intakeId: '$batchId' } }];
    const copies = rows.map(({ _id }) => ({ updateOne: { filter: { ...behind, _id }, update } }));
    if (copies.length > 0) await collection.bulkWrite(copies, { ordered: false }).catch(unlessHere);
    log.info('batchId copied to intakeId', { collection: collection.collectionName, records: copies.length });
  }
}

// Roll numbers and employee ids were kept as typed. Every list reads them in capitals now, and would add whoever has one in
// small letters a second time. One that someone else has in capitals already stays.
async function raiseNumbers(): Promise<void> {
  for (const key of ['rollNo', 'employeeId']) {
    const typed = await Membership.collection
      .find({ [key]: /\p{Ll}/u }, { projection: { workspaceId: 1, [key]: 1 } })
      .toArray();
    let raised = 0;
    for (const { _id, workspaceId, [key]: number } of typed) {
      const capitals = { [key]: String(number).toUpperCase() };
      if (await Membership.collection.findOne({ workspaceId, ...capitals }, { projection: { _id: 1 } })) continue;
      await Membership.collection.updateOne({ _id }, { $set: capitals });
      raised += 1;
    }
    const left = typed.length - raised;
    // A deploy keeps warnings alone in its log.
    log[left > 0 ? 'warn' : 'info']('numbers put in capitals', { field: key, people: raised, left });
  }
}

// Whoever is in a class of their own batch and section came in with it, as far as the release before can say: from now on
// a change of section takes them along (UNI-10). Anyone else there was added by a person, and stays. So does everyone in
// a class of a course students choose: they are there because they chose it, whatever their section. After the first time
// these are the classes that the release before has made since, as every class of this one says whether students choose it.
async function markSeats(first: boolean): Promise<void> {
  const classes = await Offering.collection
    .find(
      { intakeId: { $type: 'objectId' }, ...(!first && { elective: { $exists: false } }) },
      { projection: { workspaceId: 1, intakeId: 1, courseId: 1, section: 1 } },
    )
    .toArray();
  const chosen = await chosenCourses();
  const isElective = (one: (typeof classes)[number]) => chosen.has(`${one.intakeId} ${one.courseId}`);
  const electives = classes.filter(isElective).map(({ _id }) => _id);
  await Offering.collection.updateMany({ _id: { $in: electives } }, { $set: { elective: true } });
  let seats = 0;
  for (const { _id, workspaceId, intakeId, section } of classes.filter((one) => !isElective(one))) {
    const place = { workspaceId, intakeId, ...(section && { section }) };
    const students = await Membership.collection.distinct('userId', place);
    const { modifiedCount } = await Enrollment.collection.updateMany(
      { offeringId: _id, studentId: { $in: students }, source: { $in: ['copy', null] } },
      { $set: { source: 'section' } },
    );
    seats += modifiedCount;
    // A row that says nothing is of someone who left the university (`seatStudents`): one who is here was added by a person.
    const unsaid = { offeringId: _id, source: null };
    const members = { workspaceId, userId: { $in: await Enrollment.collection.distinct('studentId', unsaid) } };
    const here = { $in: await Membership.collection.distinct('userId', members) };
    await Enrollment.collection.updateMany({ ...unsaid, studentId: here }, { $set: { source: 'single' } });
    await Offering.collection.updateOne({ _id }, { $set: { elective: false } });
  }
  log.info('enrolments of a section marked', {
    classes: classes.length,
    electives: electives.length,
    enrolments: seats,
  });
}

// The courses each intake's students choose from, those in a basket of that kind, as "intake course".
async function chosenCourses(): Promise<Set<string>> {
  const programs = await Program.collection
    .find({ 'baskets.scope': 'choice' }, { projection: { baskets: 1 } })
    .toArray();
  const programId = { $in: programs.map(({ _id }) => _id) };
  const [intakes, entries] = await Promise.all([
    Intake.collection.find({ programId }, { projection: { programId: 1 } }).toArray(),
    CurriculumEntry.collection.find({ programId }, { projection: { programId: 1, courseId: 1, basket: 1 } }).toArray(),
  ]);
  const chosen = new Set<string>();
  for (const { _id, baskets } of programs) {
    const names = new Set(
      baskets.flatMap((basket: { name: string; scope?: string }) => (basket.scope === 'choice' ? basket.name : [])),
    );
    const courses = entries.filter((entry) => entry.programId.equals(_id) && names.has(entry.basket));
    for (const intake of intakes.filter((one) => one.programId.equals(_id))) {
      for (const { courseId } of courses) chosen.add(`${intake._id} ${courseId}`);
    }
  }
  return chosen;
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
          update: { $set: kept },
          upsert: true,
        },
      };
    }),
  );
  log.info('least attendance kept', { workspaces: universities.length });
}
