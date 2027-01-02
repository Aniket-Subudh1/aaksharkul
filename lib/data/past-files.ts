import mongoose, { type Types } from 'mongoose';
import { db } from '@/lib/db';
import { lastClose } from '@/lib/domain/attempts';
import { papersOf, sheetsOf } from '@/lib/domain/sitting';
import { KEPT_DAYS } from '@/lib/domain/uploads';
import { deleteObjects, listObjects, type StoredObject } from '@/lib/integrations/storage';
import { Assessment } from '@/lib/models/assessment';
import { Setting } from '@/lib/models/setting';
import { Submission } from '@/lib/models/submission';
import { SETTINGS } from '@/lib/schemas/settings';
import { workspaceInScope } from '@/lib/tenancy';

const DAY_MS = 24 * 60 * 60_000;

// M27 (HON-06): the files of the workspace's tests that are past their time, a test or a part of one at a time. Nothing is
// deleted until `erase` is called, which writes it into the records too; the list of them alone changes nothing
// (scripts/past-files.ts).
export type PastFiles = {
  what: keyof typeof KEPT_DAYS;
  title: string;
  files: StoredObject[];
  erase: () => Promise<void>;
};

export async function* pastFiles(now: Date): AsyncGenerator<PastFiles> {
  await db();
  const workspaceId = await workspaceInScope();
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS);
  yield* pastPapers(workspaceId, before(KEPT_DAYS.paper));
  yield* pastAnswers(workspaceId, before(KEPT_DAYS.answers), now);
  const stored = await Setting.findOne({ key: 'proctoring' }, { value: 1 }).lean();
  const { snapshotRetentionDays } = SETTINGS.proctoring.schema.parse(stored?.value ?? {});
  yield* pastPictures(workspaceId, before(snapshotRetentionDays), before(KEPT_DAYS.pictures), now);
}

const WINDOWS = { closesAt: 1, lateUntil: 1, 'chances.closesAt': 1, 'extraTime.minutes': 1, minutes: 1, endedAt: 1 };
// Attempts still written, or handed in since.
const withinTime = (since: Date) => ({ submittedAt: { $not: { $lt: since } } });
const keysOf = (files: readonly StoredObject[]) => files.map(({ key }) => key);

// The locked papers, and what the edge draws from. The record goes with the files: a test that is opened again after this
// is packed anew, and one opened meanwhile is no longer `settledAt` this, and keeps them.
async function* pastPapers(workspaceId: string, before: Date): AsyncGenerator<PastFiles> {
  const settled = { 'pack.sha256': { $gt: '' }, 'pack.settledAt': { $lt: before } };
  for await (const test of Assessment.find(settled, { title: 1, pack: 1, ...WINDOWS })
    .lean()
    .cursor()) {
    if (lastClose(test) >= before) continue;
    const files = await listObjects(papersOf({ workspaceId, assessmentId: String(test._id) }), 'app');
    const erase = () =>
      mongoose.connection.transaction(async (session) => {
        const { matchedCount } = await Assessment.updateOne(
          { _id: test._id, 'pack.settledAt': test.pack?.settledAt },
          { $set: { pack: null } },
          { session, timestamps: false },
        );
        if (matchedCount > 0) await deleteObjects(keysOf(files));
      });
    yield { what: 'paper', title: test.title, files, erase };
  }
}

// The files in answers, those that were taken out of one again, and the sealed sheets. A file belongs to whichever attempt
// names it, so an old one stays while an attempt within its time does.
async function* pastAnswers(workspaceId: string, before: Date, now: Date): AsyncGenerator<PastFiles> {
  const past = { filesDeletedAt: null, submittedAt: { $lt: before } };
  for (const id of await Submission.distinct('assessmentId', past)) {
    const test = await Assessment.findById(id, { title: 1, resultsPublishedAt: 1 }).lean();
    if (!test || (test.resultsPublishedAt && test.resultsPublishedAt >= before)) continue;
    const sheets = sheetsOf({ workspaceId, assessmentId: String(id) });
    const stored = [
      ...(await listObjects(`${workspaceId}/submission/${id}/`, 'app')),
      ...(await listObjects(sheets, 'app')),
    ];
    const over = new Set((await Submission.distinct('_id', { ...past, assessmentId: id })).map(String));
    const held = stored.length > 0 ? await heldSince(id, before) : new Set<string>();
    const files = stored.filter(({ key, modifiedAt }) => {
      // A sheet is named by its attempt, and may have come some days after the hand-in (late answers).
      const name = key.startsWith(sheets) ? key.slice(sheets.length, sheets.length + 24) : key;
      return over.has(name) || (modifiedAt < before && !held.has(name));
    });
    const erase = async () => {
      await deleteObjects(keysOf(files));
      const gone = { $set: { filesDeletedAt: now, sheetKey: null } };
      await Submission.updateMany({ ...past, assessmentId: id }, gone, { timestamps: false });
    };
    yield { what: 'answers', title: test.title, files, erase };
  }
}

// A test's attempts that are still written or were handed in since, by id, and the files in their answers: those that
// came late too, and those they took the place of.
async function heldSince(assessmentId: Types.ObjectId, since: Date): Promise<Set<string>> {
  const held = new Set<string>();
  const wanted = { answers: 1, 'lateAnswers.answers': 1, 'lateAnswers.before': 1 };
  for await (const { _id, answers, lateAnswers } of Submission.find({ assessmentId, ...withinTime(since) }, wanted)
    .lean()
    .cursor()) {
    held.add(String(_id));
    const late = [...Object.values(lateAnswers?.answers ?? {}), ...Object.values(lateAnswers?.before ?? {})];
    for (const given of [...Object.values(answers ?? {}), ...late.map(({ answer }) => answer)]) {
      for (const { key } of given?.files ?? []) held.add(key);
    }
  }
  return held;
}

// The camera's pictures: those of attempts handed in before `shown`, once the results went out before it too, and in any
// case those of a year ago (`year`). An attempt has up to 240, so a hundred attempts at a time. A test whose last attempt
// is behind it is not looked at again.
async function* pastPictures(workspaceId: string, shown: Date, year: Date, now: Date): AsyncGenerator<PastFiles> {
  const watched = { 'proctoring.camera': true, snapshotsDeletedAt: null, opensAt: { $lt: shown } };
  const tests = Assessment.find(watched, { title: 1, resultsPublishedAt: 1, ...WINDOWS })
    .lean()
    .cursor();
  for await (const { _id: assessmentId, title, resultsPublishedAt, ...test } of tests) {
    const before = resultsPublishedAt && resultsPublishedAt < shown ? shown : year;
    const due = { assessmentId, submittedAt: { $lt: before }, 'proctor.snapshotsDeletedAt': null };
    const attempts = await Submission.distinct('_id', due);
    for (let at = 0; at < attempts.length; at += 100) {
      const ids = attempts.slice(at, at + 100);
      const files: StoredObject[] = [];
      for (const id of ids) files.push(...(await listObjects(`${workspaceId}/proctor-snapshot/${id}/`, 'app')));
      const erase = async () => {
        await deleteObjects(keysOf(files));
        const gone = { $set: { 'proctor.snapshots': [], 'proctor.snapshotsDeletedAt': now } };
        await Submission.updateMany({ _id: { $in: ids } }, gone, { timestamps: false });
      };
      yield { what: 'pictures', title, files, erase };
    }
    if (lastClose(test) >= before || (await Submission.exists({ assessmentId, ...withinTime(before) }))) continue;
    const erase = async () => {
      await Assessment.updateOne({ _id: assessmentId }, { $set: { snapshotsDeletedAt: now } }, { timestamps: false });
    };
    yield { what: 'pictures', title, files: [], erase };
  }
}
