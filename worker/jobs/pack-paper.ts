import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { handInAttempts } from '@/lib/data/attempts';
import { packContents } from '@/lib/data/papers';
import { endedIn } from '@/lib/domain/attempts';
import { lock, sitsAtEdge } from '@/lib/domain/pack';
import { paperFile } from '@/lib/domain/sitting';
import { packKeyOf, paperKeyName, tellRoom } from '@/lib/integrations/edge';
import { putObject } from '@/lib/integrations/storage';
import { log } from '@/lib/log';
import { Assessment } from '@/lib/models/assessment';
import { Submission } from '@/lib/models/submission';
import { queuePack, queuePackBefore } from '@/lib/queue';
import type { PackPaperJob } from '@/lib/schemas/jobs';
import type { RoomOpening } from '@/lib/schemas/sitting';

// `compute/packPaper` (M20c, EXM-01): a published test's paper into the bucket, locked, and the test's room on
// Cloudflare told everything it goes by. In this order, so that a test says it has a pack only once a student could
// sit it. Until then, and for a test the edge does not take, it is taken through our server. Run again, it packs only
// what changed, and tells the room the same.

const readTest = (id: string) => Assessment.findById(id).lean();
type Test = NonNullable<Awaited<ReturnType<typeof readTest>>>;
type Packed = NonNullable<Test['pack']>;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

// The files, each named by what it holds; null when the paper cannot be packed.
async function store(test: Test): Promise<Packed | null> {
  const contents = await packContents(test);
  if (!contents) return null;
  const file = { workspaceId: String(test.workspaceId), assessmentId: String(test._id) };
  const text = JSON.stringify(contents.pack);
  const name = sha256(text);
  // Packed again, a test keeps its key: who has opened its page holds a paper and an attempt's id made with it.
  const keyName = test.pack ? (test.pack.keyName ?? null) : await paperKeyName();
  const key = await packKeyOf(file.assessmentId, name, keyName);
  const put = async (kind: 'pack' | 'small', words: Parameters<typeof lock>[0]) => {
    const locked = await lock(words, key, new Uint8Array(randomBytes(12)));
    await putObject(paperFile(file, name, kind), locked, 'application/octet-stream');
    return locked.byteLength;
  };
  const kept = test.pack?.sha256 === name ? test.pack : null;
  const bytes = kept?.bytes ?? (await put('pack', text));
  const small = kept?.small ?? (await put('small', gzipSync(text, { level: 9 })));
  const drawn = contents.pool && JSON.stringify(contents.pool);
  const pool = drawn && sha256(drawn);
  if (pool && pool !== test.pack?.pool) await putObject(paperFile(file, pool, 'pool'), drawn, 'application/json');
  return { sha256: name, bytes, small, pool, keyName, packedAt: new Date(), settledAt: null };
}

const windowsOf = (test: Test): RoomOpening['windows'] =>
  [{ _id: null, opensAt: test.opensAt, closesAt: test.lateUntil ?? test.closesAt }, ...test.chances].map(
    ({ _id, opensAt, closesAt }) => ({
      chanceId: _id && String(_id),
      opensAt: opensAt.getTime(),
      closesAt: closesAt.getTime(),
      endedAt: endedIn(closesAt, test.endedAt)?.getTime() ?? null,
    }),
  );

// Those who began on our server, in the moment before the test was packed, when their teacher ends it for everyone.
async function endHere(test: Test, endedAt: Date): Promise<void> {
  const running = { assessmentId: test._id, status: 'in_progress' as const, startedAt: { $lte: endedAt } };
  const ids = (await Submission.distinct('_id', { ...running, deadlineAt: { $gt: endedAt } })).map(String);
  for (let at = 0; at < ids.length; at += 500) await handInAttempts(ids.slice(at, at + 500), endedAt, 'teacher');
}

export async function packPaper({ assessmentId }: PackPaperJob): Promise<void> {
  // Taken before the test is read: of two runs, the one that read later is the one the room keeps.
  const at = Date.now();
  const test = await readTest(assessmentId);
  if (!test || test.status === 'draft') return;
  const windows = windowsOf(test);
  const takes = sitsAtEdge(test);
  let next = takes ? await store(test) : null;
  // A bank that has become too short changes nothing for a test that has opened: it goes on with what was packed.
  if (!next && takes && test.pack && windows.some((window) => window.opensAt <= at)) {
    log.warn('a test goes on with the bank as it was packed', { assessmentId });
    next = test.pack;
  }
  const paper = next ?? test.pack;
  if (!paper) return;
  // A second chance may open a test whose sheets were all in: they are waited for again before anyone can begin.
  if (test.pack?.settledAt) {
    await Assessment.updateOne({ _id: test._id }, { $set: { 'pack.settledAt': null } }, { timestamps: false });
  }
  await tellRoom(assessmentId, {
    t: 'open',
    at,
    paper: {
      pack: paper.sha256,
      pool: paper.pool ?? null,
      key: await packKeyOf(assessmentId, paper.sha256, paper.keyName),
    },
    // A test the edge no longer takes: nobody starts there, whatever ticket they hold.
    windows: next ? windows : windows.map((window) => ({ ...window, endedAt: window.endedAt ?? at })),
    durationMin: test.durationMin ?? null,
    sections: test.sections.map((s) => ({ id: String(s._id), durationMin: s.durationMin ?? null, locked: s.locked })),
    minutes: test.minutes ?? 0,
    people: test.extraTime.map((entry) => ({ studentId: String(entry.userId), minutes: entry.minutes })),
    messages: (test.messages ?? []).map(({ text, at }) => ({ text, at: at.getTime() })),
  });
  if (test.endedAt) await endHere(test, test.endedAt);
  if (next?.pool) await queuePackBefore(assessmentId, test.opensAt);
  const same = (['sha256', 'small', 'pool'] as const).every((name) => next?.[name] === test.pack?.[name]);
  if (same) return;
  // Not a change to the test as its readers know it, so `updatedAt` stays.
  const written = await Assessment.updateOne(
    { _id: test._id, updatedAt: test.updatedAt },
    { $set: { pack: next } },
    { timestamps: false },
  );
  // The test was changed meanwhile: what was packed may be old.
  if (written.matchedCount === 0) await queuePack(assessmentId);
  else log.info('paper packed', { assessmentId, bytes: next?.small ?? 0, draws: Boolean(next?.pool) });
}
