import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { log } from '@/lib/log';
import { forEachWorkspace, syncQueue } from '@/lib/queue';
import { CheckDomainJob, GithubNightlyJob, GithubProjectJob, SiteNightlyJob } from '@/lib/schemas/jobs';
import { jobWorkspace } from '@/lib/tenancy';
import { runInWorkspace } from '@/worker/gate';
import { githubNightly, githubProject } from './github';
import { checkDomain, siteNightly } from './sites';

type SyncData = GithubProjectJob | GithubNightlyJob | CheckDomainJob | SiteNightlyJob;
type SyncJob = Job<SyncData, void, 'githubProject' | 'githubNightly' | 'checkDomain' | 'siteNightly'>;

async function run(job: SyncJob): Promise<void> {
  // M19: a nightly run is per workspace; the scheduler's own run (no workspace) adds one for each active one that has
  // the module.
  const { name } = job;
  if ((name === 'githubNightly' || name === 'siteNightly') && !jobWorkspace(job.data)) {
    return forEachWorkspace(name, (workspaceId) =>
      syncQueue().add(name, {}, { jobId: `${name}-${workspaceId}-${job.timestamp}` }),
    );
  }
  return runInWorkspace(name, job.data, async () => {
    if (name === 'githubProject') return githubProject(GithubProjectJob.parse(job.data));
    if (name === 'checkDomain') return checkDomain(CheckDomainJob.parse(job.data), new Date());
    if (name === 'siteNightly') {
      SiteNightlyJob.parse(job.data);
      return siteNightly(new Date());
    }
    GithubNightlyJob.parse(job.data);
    return githubNightly();
  });
}

// Two jobs at a time and at most one new job a second: the nightly run queues a job for every project, and each job
// makes several calls to GitHub. A look at a domain asks the DNS and, once, the domain itself.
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
