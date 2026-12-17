import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import mongoose from 'mongoose';

// M19b T0 (EDG-07, EDG-10): what one page costs the server and the database, for a signed-in student of the load
// database. It reads only; the profiler it turns on for `--list` is the local load database's own.
//
//   1. The load database and its sessions, as for pages.js; the production build serving it on PORT (3100).
//   2. node tests/load/page-cost.mjs              a row for each page: size, time, CPU, database operations
//      node tests/load/page-cost.mjs --list home  every operation behind one view of that page
//
// MONGODB_URI names the load database (default: the local `lms_load`); it must be on this machine. Requests go one at
// a time, so the time is the server's own and not a queue's. Node's `fetch` drops the Host header: `http.request` here.
const PORT = Number(process.env.PORT || 3100);
const N = Number(process.env.N || 300);
const uri = new URL(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/lms_load?directConnection=true');
if (!['127.0.0.1', 'localhost'].includes(uri.hostname)) throw new Error('page-cost.mjs measures a local database only');

const sessions = JSON.parse(readFileSync(new URL('./.sessions.json', import.meta.url), 'utf8'));
const pages = {
  home: () => '/home',
  'my courses': () => '/courses',
  'course overview': (s) => `/courses/${s.offeringIds[0]}`,
  lessons: (s) => `/courses/${s.offeringIds[0]}/content`,
  assessments: (s) => `/courses/${s.offeringIds[0]}/assessments`,
  notifications: () => '/notifications',
  tests: () => '/tests',
};
const KINDS = ['find', 'aggregate', 'count', 'distinct', 'update', 'insert', 'delete', 'findAndModify', 'getMore'];

// The driver mongoose carries: `mongodb` is not a dependency of its own (03 §1).
const client = await mongoose.mongo.MongoClient.connect(uri.href);
const db = client.db();

function get(path, session) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const request = http.request(
      {
        host: '127.0.0.1',
        port: PORT,
        path,
        headers: { Host: `${session.host}:${PORT}`, Cookie: `lms_session=${session.cookie}` },
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () =>
          resolve({ status: response.statusCode, ms: performance.now() - started, body: Buffer.concat(chunks) }),
        );
      },
    );
    request.on('error', reject);
    request.end();
  });
}

async function counters() {
  const { metrics, network } = await client.db('admin').command({ serverStatus: 1 });
  return {
    ...Object.fromEntries(KINDS.map((kind) => [kind, Number(metrics.commands[kind]?.total ?? 0)])),
    // What crossed the wire, after any compression: what a dedicated Atlas plan bills.
    sent: Number(network.physicalBytesOut),
  };
}

function cpuSeconds(pid) {
  const [minutes, seconds] = execFileSync('ps', ['-o', 'time=', '-p', pid]).toString().trim().split(':');
  return Number(minutes) * 60 + Number(seconds);
}

async function table() {
  const pid = execFileSync('lsof', ['-nP', `-iTCP:${PORT}`, '-sTCP:LISTEN', '-t'])
    .toString()
    .trim()
    .split('\n')[0];
  const rows = [];
  for (const [name, path] of Object.entries(pages)) {
    for (let i = 0; i < 20; i++) await get(path(sessions[i]), sessions[i]);
    const before = await counters();
    const cpuBefore = cpuSeconds(pid);
    const times = [];
    let bytes = 0;
    let zipped = 0;
    let wrong = 0;
    for (let i = 0; i < N; i++) {
      const session = sessions[(i * 7 + 50) % sessions.length];
      const answer = await get(path(session), session);
      times.push(answer.ms);
      // A region that failed still answers 200: its error travels in the page's data as `E{"digest":…}`, quoted
      // inside a script.
      const text = answer.body.toString();
      if (answer.status !== 200 || text.includes('<title>Sign in</title>') || /E\{\\?"digest/.test(text)) wrong += 1;
      if (i < 20) {
        bytes += answer.body.length;
        zipped += gzipSync(answer.body).length;
      }
    }
    const cpu = ((cpuSeconds(pid) - cpuBefore) * 1000) / N;
    const after = await counters();
    const byKind = KINDS.map((kind) => [kind, (after[kind] - before[kind]) / N]).filter(([, count]) => count >= 0.05);
    rows.push({
      page: name,
      KB: Math.round(bytes / 20 / 1024),
      'KB gzip': Math.round(zipped / 20 / 1024),
      'ms (median)': Number(times.toSorted((a, b) => a - b)[Math.floor(N / 2)].toFixed(1)),
      'CPU ms': Number(cpu.toFixed(1)),
      operations: Number(byKind.reduce((sum, [, count]) => sum + count, 0).toFixed(1)),
      kinds: byKind.map(([kind, count]) => `${kind} ${count.toFixed(1)}`).join(', '),
      'KB from the database': Number(((after.sent - before.sent) / N / 1024).toFixed(1)),
      'not the page, or an error': wrong,
    });
  }
  console.table(rows);
}

async function clearProfile() {
  await db.command({ profile: 0 });
  const kept = await db.listCollections({ name: 'system.profile' }).toArray();
  if (kept.length) await db.collection('system.profile').drop();
}

async function list(name) {
  const session = sessions[11];
  const path = pages[name](session);
  await get(path, session);
  await get(path, session);
  const profile = db.collection('system.profile');
  await clearProfile();
  await db.command({ profile: 2 });
  await get(path, session);
  await new Promise((resolve) => setTimeout(resolve, 300));
  await db.command({ profile: 0 });
  const seen = new Map();
  const operations = await profile.find({ ns: { $not: /system\.profile/ } }).toArray();
  for (const { ns, op, command = {} } of operations) {
    const shape = command.find
      ? `find ${Object.keys(command.filter ?? {}).join('+')}`
      : command.aggregate
        ? `aggregate ${(command.pipeline ?? []).map((stage) => Object.keys(stage)[0]).join('>')}`
        : command.distinct
          ? `distinct ${command.key}`
          : op;
    const key = `${ns.split('.').slice(1).join('.')} · ${shape}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  await clearProfile();
  console.log(`${name}: ${operations.length} operations`);
  for (const [key, count] of [...seen].sort((a, b) => b[1] - a[1])) console.log(`${String(count).padStart(3)}× ${key}`);
}

const at = process.argv.indexOf('--list');
if (at === -1) await table();
else if (process.argv[at + 1] in pages) await list(process.argv[at + 1]);
else throw new Error(`--list takes one of: ${Object.keys(pages).join(', ')}`);
await client.close();
