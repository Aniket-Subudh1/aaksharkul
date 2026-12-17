import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { log } from '@/lib/log';
import { forEachWorkspace, syncQueue } from '@/lib/queue';
import { GithubNightlyJob, GithubProjectJob } from '@/lib/schemas/jobs';
import { jobWorkspace } from '@/lib/tenancy';
import { runInWorkspace } from '@/worker/gate';
import { githubNightly, githubProject } from './github';

type SyncData = GithubProjectJob | GithubNightlyJob;
type SyncJob = Job<SyncData, void, 'githubProject' | 'githubNightly'>;

async function run(job: SyncJob): Promise<void> {
  // M19: the nightly run is per workspace; the scheduler's own run (no workspace) adds one for each active one.
  if (job.name === 'githubNightly' && !jobWorkspace(job.data)) {
    return forEachWorkspace('githubNightly', (workspaceId) =>
      syncQueue().add('githubNightly', {}, { jobId: `githubNightly-${workspaceId}-${job.timestamp}` }),
    );
  }
  return runInWorkspace(job.name, job.data, async () => {
    if (job.name === 'githubProject') return githubProject(GithubProjectJob.parse(job.data));
    GithubNightlyJob.parse(job.data);
    return githubNightly();
  });
}

// Two jobs at a time and at most one new job a second: the nightly run queues a job for every project, and each job
// makes several calls to GitHub.
export function startSyncWorker(redisUrl: string): Worker<SyncData, void, SyncJob['name']> {
  const worker = new Worker<SyncData, void, SyncJob['name']>('sync', run, {
    connection: new Redis(redisUrl, { maxRetriesPerRequest: null }),
    concurrency: 2,
    limiter: { max: 1, duration: 1000 },
  });
  worker.on('failed', (job, error) => {
    log.error('job failed', { queue: 'sync', id: job?.id, attemptsMade: job?.attemptsMade, error });
  });
  return worker;
}
