import { statfs } from 'node:fs/promises';
import { hostname } from 'node:os';
import mongoose from 'mongoose';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { hasEdge } from '@/lib/integrations/edge';
import { log } from '@/lib/log';
import { computeQueue, reportWorker, syncQueue } from '@/lib/queue';
import { startComputeWorker } from './jobs/compute';
import { INGEST_MS } from './jobs/ingest-sittings';
import { startMailWorker } from './jobs/mail';
import { startMediaWorker } from './jobs/media';
import { startSyncWorker } from './jobs/sync';

await db();
const START = { mail: startMailWorker, media: startMediaWorker, sync: startSyncWorker, compute: startComputeWorker };
const queues = env().WORKER_QUEUES;
const workers = queues.map((queue) => START[queue](env().REDIS_URL));

const tz = 'Asia/Kolkata';
const SCHEDULE = [
  ['liveSweep', '5 * * * *'],
  ['assessmentSweep', '0 * * * *'],
  ['proctorRetention', '30 3 * * *'],
  ['internalMarksNightly', '0 2 * * *'],
  ['engagementNightly', '30 2 * * *'],
  // M22 (VID-07): the videos whose package is missing or not what the workspace asks for.
  ['packageSweep', '20 * * * *'],
  // M22b (VID-13): the videos that were sent and that no lesson took.
  ['uploadSweep', '0 4 * * *'],
  // T9: the daily summaries charts read, every half hour; the platform's ten minutes after the workspaces'.
  ['activityDay', '*/30 * * * *'],
  ['platformDay', '10,40 * * * *'],
  // M21 (STO-05): the orders a payment's confirmation never reached, every quarter hour.
  ['storeSweep', '*/15 * * * *'],
  // M21 (STO-16): each morning, whoever's paid access closes within a week is told.
  ['accessNotice', '0 9 * * *'],
  // M23 (INS-06): classes about to start and tests that opened; each batch's day, by e-mail.
  ['reminderCheck', '*/5 * * * *'],
  ['reminderDigest', '0 7 * * *'],
] as const;

// Idempotent: every start re-registers the same schedulers. BullMQ types a scheduler id as one of the queue's job names,
// so the scheduler is named after the job it adds. Only a worker that serves a queue schedules its jobs: another may
// not have the settings that say which there are.
if (queues.includes('compute')) {
  for (const [name, pattern] of SCHEDULE) {
    await computeQueue().upsertJobScheduler(name, { pattern, tz }, { name, data: {} });
  }
  // M20c: hand-ins from the edge. A run that fails is not repeated, as the next is seconds away, and a finished one
  // leaves nothing behind: there are 17,280 a day.
  if (hasEdge()) {
    await computeQueue().upsertJobScheduler(
      'ingestSittings',
      { every: INGEST_MS },
      { name: 'ingestSittings', data: {}, opts: { attempts: 1, removeOnComplete: true, removeOnFail: true } },
    );
  } else await computeQueue().removeJobScheduler('ingestSittings');
}
if (queues.includes('sync')) {
  await syncQueue().upsertJobScheduler(
    'githubNightly',
    { pattern: '30 1 * * *', tz },
    { name: 'githubNightly', data: {} },
  );
  // M25 (SIT-02): each night, every connected domain is looked at again.
  await syncQueue().upsertJobScheduler('siteNightly', { pattern: '20 4 * * *', tz }, { name: 'siteNightly', data: {} });
}
log.info('worker started', { queues: workers.map((w) => w.name) });

// M26 (LCH-03): that this worker is here, and how full its server's disk is, for the platform's alerts.
async function report(): Promise<void> {
  const { blocks, bavail } = await statfs('/');
  await reportWorker(hostname(), { queues: [...queues], usedPct: 100 * (1 - bavail / blocks), at: Date.now() });
}
const reportNow = () => void report().catch((error: unknown) => log.error('worker not reported', { error }));
reportNow();
setInterval(reportNow, 60_000).unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void Promise.all(workers.map((w) => w.close()))
      .then(() => mongoose.disconnect())
      .then(() => process.exit(0));
  });
}
