import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { z } from 'zod';
import { downloadToFile, listObjects } from '@/lib/integrations/storage';
import { log } from '@/lib/log';

// M19b (EDG-06): every week (infra/units/aaksharkul-copy-check.timer) the newest copy is downloaded, its sha256
// checked, and restored into a MongoDB started for the purpose on 127.0.0.1 in a temporary folder; every collection's
// documents are then counted against what mongodump counted when it made the copy. Nothing is written outside the
// temporary folder, and no other database is ever named. Any difference fails the run (exit 1).
const Summary = z.object({
  startedAt: z.string(),
  bytes: z.number(),
  sha256: z.string(),
  counts: z.record(z.string(), z.number()),
});

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    let tail = '';
    // Only what it says on stderr is read, so nothing else may wait in a pipe nobody empties.
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (tail = (tail + chunk).slice(-2000)));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${command} exited ${code}: ${tail}`))));
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function connect(uri: string): Promise<mongoose.Connection> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 1000 }).asPromise();
    } catch (error) {
      if (attempt >= 30) throw error;
    }
  }
}

const started = Date.now();
const copies = (await listObjects('db/', 'backup')).filter((o) => o.key.endsWith('.json')).map((o) => o.key);
const newest = copies.sort().at(-1);
if (!newest) throw new Error('no copy to check');
const name = newest.replace(/\.json$/, '');
const dir = await mkdtemp(join(tmpdir(), 'aaksharkul-copy-check-'));
let server: ChildProcess | undefined;
let connection: mongoose.Connection | undefined;
try {
  const summaryPath = join(dir, 'copy.json');
  const archive = join(dir, 'copy.archive.gz');
  await downloadToFile(newest, summaryPath, 'backup');
  await downloadToFile(`${name}.archive.gz`, archive, 'backup');
  const summary = Summary.parse(JSON.parse(await readFile(summaryPath, 'utf8')));
  if ((await sha256(archive)) !== summary.sha256)
    throw new Error(`${name}: the archive's sha256 differs from its summary`);

  const data = join(dir, 'db');
  await mkdir(data);
  const port = await freePort();
  const uri = `mongodb://127.0.0.1:${port}/?directConnection=true`;
  // Its log goes to a file in the temporary folder: a pipe nobody empties would stop it once full.
  const mongodLog = join(dir, 'mongod.log');
  server = spawn(
    'mongod',
    ['--dbpath', data, '--port', String(port), '--bind_ip', '127.0.0.1', '--logpath', mongodLog],
    {
      stdio: 'ignore',
    },
  );
  connection = await connect(uri);
  await run('mongorestore', [`--uri=${uri}`, `--archive=${archive}`, '--gzip', '--quiet']);

  const differ: string[] = [];
  for (const [namespace, expected] of Object.entries(summary.counts)) {
    const [database = '', ...rest] = namespace.split('.');
    const found = await connection.useDb(database).collection(rest.join('.')).countDocuments();
    if (found !== expected) differ.push(`${namespace}: ${found} restored, ${expected} copied`);
  }
  if (differ.length > 0) throw new Error(`${name}: ${differ.join('; ')}`);
  log.info('database copy restored and checked', {
    key: `${name}.archive.gz`,
    madeAt: summary.startedAt,
    bytes: summary.bytes,
    collections: Object.keys(summary.counts).length,
    documents: Object.values(summary.counts).reduce((sum, n) => sum + n, 0),
    seconds: Math.round((Date.now() - started) / 1000),
  });
} finally {
  await connection?.close();
  if (server && server.exitCode === null) {
    const stopped = new Promise((resolve) => server?.once('close', resolve));
    server.kill('SIGTERM');
    await stopped;
  }
  await rm(dir, { recursive: true, force: true });
}
