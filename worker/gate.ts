import { modulesOf } from '@/lib/data/workspaces';
import { jobRuns } from '@/lib/domain/modules';
import { log } from '@/lib/log';
import type { JobName } from '@/lib/schemas/jobs';
import { inJobWorkspace, jobWorkspace } from '@/lib/tenancy';

// M20 (SMP-01): a job runs in the workspace its payload names, and only while that workspace has a module listing it.
// Otherwise it is skipped: it completes without running and is never retried. The workspace's own jobs (`core`: mail,
// moving records, deleting snapshots on time) run whatever the modules, and cost no read.
export async function runInWorkspace(name: JobName, data: unknown, fn: () => Promise<void>): Promise<void> {
  const workspaceId = jobWorkspace(data);
  if (workspaceId && !jobRuns(name, ['core']) && !jobRuns(name, await modulesOf(workspaceId))) {
    log.info('job.skipped', { job: name, workspaceId, reason: 'module off' });
    return;
  }
  return inJobWorkspace(data, fn);
}
