import { isDeepStrictEqual } from 'node:util';
import type { mongo, Types } from 'mongoose';
import { behindMarks, type BehindMarks } from '@/lib/data/internal-marks';
import type { Credits } from '@/lib/domain/catalog';
import { computeInternalMarks, reviewAverages, type ComponentMarks } from '@/lib/domain/evaluation';
import { gradeSheetRow, type External } from '@/lib/domain/grades';
import { reviewParts } from '@/lib/domain/marking';
import { OLD_REVIEW_KEYS, oldGrade, oldInternalMarks, rulesFrom } from '@/lib/domain/old-marking';
import { log } from '@/lib/log';
import { Attainment } from '@/lib/models/attainment';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { InternalMark } from '@/lib/models/internal-mark';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Setting } from '@/lib/models/setting';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { Workspace } from '@/lib/models/workspace';
import type { MarkingRules } from '@/lib/schemas/marking';
import { OldGrades, OldPolicy } from '@/lib/schemas/old-marking';
import { withWorkspace } from '@/lib/tenancy';

// M24 (§13): what exists, moved to where this release keeps it. `sync-indexes.ts` calls this first, so every deploy does,
// while the release before still serves. What that release reads stays beside the new until the next part, so that it can
// come back.
export async function moveToM24(): Promise<void> {
  await dropOldNames();
  await moveMarking();
}

// The names of the release before the last: a batch is an intake now, and a term's state follows from its days. What has no
// intake keeps its old name, as nothing else says which batch it was of.
async function dropOldNames(): Promise<void> {
  let left = 0;
  for (const { collection } of [Offering, Membership, GradeSheet, Attainment, SyncRun]) {
    await collection.updateMany(
      { batchId: { $exists: true }, intakeId: { $exists: true } },
      { $unset: { batchId: 1 } },
    );
    left += await collection.countDocuments({ batchId: { $ne: null } });
  }
  await Term.collection.updateMany({ status: { $exists: true } }, { $unset: { status: 1 } });
  if (left > 0) log.warn('records without a batch of this release', { records: left });
  else await Offering.db.collection('batches').drop();
}

const NAME = 'Marking rules';
type Moved = { _id: Types.ObjectId; title: string; credits: Credits; policy: OldPolicy; rules: MarkingRules };

// One marking policy and one table of grades for a whole workspace become its first marking policy, and each class’s copy of
// the one, with the grades, becomes the rules of the class (UNI-09). Nobody’s mark changes: every class’s are worked out as
// the release before does and as this one does, from the same tests, classes and typed marks, before anything is written, and
// one difference stops the deploy.
//
// A class that says nothing of its rules is one of the release before: every class of this one names them, or null.
async function moveMarking(): Promise<void> {
  const [workspaces, settings, withMarks, classes] = await Promise.all([
    Workspace.collection.find({}, { projection: { modules: 1, ownerId: 1 } }).toArray(),
    Setting.collection.find({ key: { $in: ['evaluation', 'grading'] } }).toArray(),
    InternalMark.collection.distinct('workspaceId'),
    Offering.collection
      .find(
        { policy: { $exists: false } },
        { projection: { workspaceId: 1, category: 1, title: 1, credits: 1, evaluation: 1 } },
      )
      .toArray(),
  ]);
  const moves = workspaces.flatMap(({ _id: workspaceId, modules, ownerId }) => {
    const theirs = settings.filter((one) => workspaceId.equals(one.workspaceId));
    const marks = modules.includes('evaluation') || withMarks.some((id) => workspaceId.equals(id));
    if (!marks && theirs.length === 0) return [];
    const kept = (key: string) => theirs.find((one) => one.key === key);
    const policy = OldPolicy.parse(kept('evaluation')?.value ?? {});
    const grades = OldGrades.parse(kept('grading')?.value ?? {});
    const credit = classes
      .filter((one) => workspaceId.equals(one.workspaceId) && one.category === 'ugc')
      .map(({ _id, title, credits, evaluation }): Moved => {
        // As the release before reads them: the class’s own copy, or the setting where it has none that can be read.
        const copy = OldPolicy.safeParse(evaluation);
        const own = copy.success ? copy.data : policy;
        return { _id, title, credits, policy: own, rules: rulesFrom(own, grades) };
      });
    const unread = theirs.filter((one) => !one.moved).map((one) => one._id);
    if (credit.length === 0 && unread.length === 0) return [];
    const updatedBy: Types.ObjectId = kept('evaluation')?.updatedBy ?? kept('grading')?.updatedBy ?? ownerId;
    return [{ workspaceId: String(workspaceId), rules: rulesFrom(policy, grades), credit, unread, updatedBy }];
  });

  const wrong: string[] = [];
  for (const { workspaceId, credit } of moves) {
    for (const one of credit) if (await differs(workspaceId, one)) wrong.push(`${one.title} (${String(one._id)})`);
  }
  if (wrong.length > 0)
    throw new Error(`Marks would change in ${wrong.length} classes: ${wrong.slice(0, 20).join('; ')}`);

  for (const { workspaceId, rules, credit, unread, updatedBy } of moves) {
    await withWorkspace(workspaceId, async () => {
      if (!(await MarkingPolicy.exists({}))) await MarkingPolicy.create({ name: NAME, rules, updatedBy });
      const policies = await MarkingPolicy.find({}, { name: 1, version: 1, rules: 1 }).lean();
      for (const one of credit) {
        const same = policies.find((policy) => isDeepStrictEqual(policy.rules, one.rules));
        const from = same
          ? { policyId: same._id, name: same.name, version: same.version }
          : { policyId: null, name: `Earlier ${NAME.toLowerCase()}`, version: 0 };
        await Offering.collection.updateOne(
          { _id: one._id, policy: { $exists: false } },
          { $set: { policy: { ...from, rules: one.rules } } },
        );
      }
      await Setting.collection.updateMany({ _id: { $in: unread } }, { $set: { moved: true } });
    });
  }
  // The others have no marks to work out. Should their workspace keep marks one day, someone gives them rules then.
  await Offering.collection.updateMany(
    { _id: { $in: classes.map(({ _id }) => _id) }, policy: { $exists: false } },
    { $set: { policy: null } },
  );
  log.info('marking policies moved', { workspaces: moves.length, classes: moves.flatMap((one) => one.credit).length });
}

// Whether anybody’s internal marks, percentage, grade or points in this class would be others than the release before gives.
async function differs(workspaceId: string, one: Moved): Promise<boolean> {
  const students = await withWorkspace(workspaceId, () => behindMarks(one._id));
  const [stored, exams] = await Promise.all(
    [InternalMark, EndSemMark].map(({ collection }) => collection.find({ offeringId: one._id }).toArray()),
  );
  const of = (rows: typeof stored, studentId: Types.ObjectId) => rows.find((row) => studentId.equals(row.studentId));
  let stale = 0;
  for (const student of students) {
    const [before, now] = [marksBefore(one, student), marksNow(one, student)];
    if (!isDeepStrictEqual(now, before)) return true;
    const row = of(stored, student.studentId);
    const externals: External[] | undefined = of(exams, student.studentId)?.externals;
    // A grade sheet is made of the marks as they were last worked out.
    if (externals && !sameGrade(one, row?.components ?? before.components, externals)) return true;
    if (row && !isDeepStrictEqual(keptOf(row), before)) stale++;
  }
  // Someone’s marks changed since they were last worked out, or the class was locked before. The release before would show
  // the same, so it is no reason to stop.
  if (stale > 0)
    log.warn('marks kept from before are not what they would be now', { class: one.title, students: stale });
  return false;
}

// What the release before kept of a student in a class: the parts of theory, and the rest as sums.
type Marks = ReturnType<typeof oldInternalMarks>;
const keptOf = ({ parts, attendancePct, components, complete, internalPct }: mongo.BSON.Document) => ({
  parts,
  attendancePct: attendancePct ?? null,
  components,
  complete,
  internalPct: internalPct ?? null,
});

const marksBefore = ({ credits, policy }: Moved, { counted, attendance, entered, reviews }: BehindMarks): Marks =>
  oldInternalMarks({
    credits,
    policy,
    counted,
    attendance,
    rubrics: { practice: entered.practice ?? {}, project: reviewAverages(reviews, OLD_REVIEW_KEYS) },
  });

function marksNow({ credits, rules }: Moved, { counted, attendance, entered, reviews }: BehindMarks): Marks {
  const keys = reviewParts(rules).map((part) => part.key);
  const reviewed = reviewAverages(reviews, keys);
  const marks = computeInternalMarks({ credits, rules, counted, attendance, entered, reviewed });
  const theory = marks.parts.filter((part) => part.component === 'theory');
  return { ...marks, parts: theory.map(({ key, marks, max, count }) => ({ key, marks, max, count })) };
}

function sameGrade({ credits, rules }: Moved, internals: ComponentMarks, externals: readonly External[]): boolean {
  const before = oldGrade(credits, internals, externals, rules.grades);
  const now = gradeSheetRow({ courseCode: '', credits, rules, locked: true, internals, externals });
  if (!before || !now.ok) return !before && !now.ok;
  const { pct, grade, gradePoint } = now.row;
  return isDeepStrictEqual({ pct, grade, gradePoint }, before);
}
