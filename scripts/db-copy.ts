import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from '@/lib/env';
import { deleteObjects, listObjects, uploadFromFile } from '@/lib/integrations/storage';
import { log } from '@/lib/log';

// M19b (EDG-06): a copy of the database in the bucket of copies, every six hours (infra/units/aaksharkul-copy.timer).
// `mongodump` reads with a user that may only read; the archive goes up with its sha256 and the documents of every
// collection as mongodump counted them, which `db-copy-check.ts` restores against. No `--oplog`: Atlas Free and Flex
// refuse it, so a copy is as of the minutes it took. Copies older than 30 days are removed. M26 adds the locked bucket.
const KEEP_DAYS = 30;
// One upload, without parts. R2 takes up to 5 GiB that way (not verified); M26 adds parts before a copy grows near it.
const MAX_BYTES = 4.5 * 1024 ** 3;
const DONE = /done dumping `([^`]+)` \((\d+) documents?\)/;

function dump(config: string, archive: string): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const counts: Record<string, number> = {};
    let tail = '';
    // A line can arrive in two pieces: only whole lines are read, the rest waits for the next piece.
    let partial = '';
    const run = spawn('mongodump', [`--config=${config}`, `--archive=${archive}`, '--gzip'], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    run.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (partial + chunk).split('\n');
      partial = lines.pop() ?? '';
      for (const line of lines) {
        const done = DONE.exec(line);
        if (done?.[1] && done[2]) counts[done[1]] = Number(done[2]);
      }
      tail = (tail + chunk).slice(-2000);
    });
    run.on('error', reject);
    run.on('close', (code) => (code === 0 ? resolve(counts) : reject(new Error(`mongodump exited ${code}: ${tail}`))));
  });
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

const uri = env().BACKUP_MONGODB_URI;
if (!uri) throw new Error('BACKUP_MONGODB_URI is not set');
// Only the app's database is copied, so the address must name it: without one mongodump copies every database, and Atlas
// refuses `admin` to anything below a dedicated plan. The address itself is never written out: it holds the password.
if (new URL(uri).pathname.length <= 1) throw new Error('BACKUP_MONGODB_URI must name the database, as in …/test');
const started = new Date();
// db/2026-12-17T18: one name a run, in the order the copies were made.
const name = `db/${started.toISOString().slice(0, 13)}`;
const dir = await mkdtemp(join(tmpdir(), 'aaksharkul-copy-'));
try {
  // The address holds the password, so it goes to mongodump in a file only this user can read, never on its command line.
  const config = join(dir, 'source.yaml');
  await writeFile(config, `uri: ${JSON.stringify(uri)}\n`, { mode: 0o600 });
  const archive = join(dir, 'copy.archive.gz');
  const counts = await dump(config, archive);
  const { size } = await stat(archive);
  if (size > MAX_BYTES) throw new Error(`the copy is ${size} bytes, more than one upload takes`);
  const summary = {
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    bytes: size,
    sha256: await sha256(archive),
    counts,
  };
  await uploadFromFile(`${name}.archive.gz`, archive, 'application/gzip', 'backup');
  const summaryPath = join(dir, 'copy.json');
  await writeFile(summaryPath, JSON.stringify(summary, null, 2));
  await uploadFromFile(`${name}.json`, summaryPath, 'application/json', 'backup');
  const cutoff = Date.now() - KEEP_DAYS * 86_400_000;
  const old = (await listObjects('db/', 'backup')).filter((o) => o.modifiedAt.getTime() < cutoff).map((o) => o.key);
  await deleteObjects(old, 'backup');
  log.info('database copied', {
    key: `${name}.archive.gz`,
    bytes: size,
    collections: Object.keys(counts).length,
    documents: Object.values(counts).reduce((sum, n) => sum + n, 0),
    seconds: Math.round((Date.now() - started.getTime()) / 1000),
    removed: old.length,
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}
