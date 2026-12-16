'use server';

import { refresh } from 'next/cache';
import { z } from 'zod';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { QUEUE_NAMES, queueOf } from '@/lib/data/integrations';
import { AppError } from '@/lib/errors';
import { jobWorkspace, workspaceInScope } from '@/lib/tenancy';

// M07 T9: an admin tries a job that ran out of tries again, once its cause is fixed. M19: only a job of this
// workspace; the queues are the platform's (the superadmin's console takes them over in T9).
export const retryJob = action(
  { input: z.object({ queue: z.enum(QUEUE_NAMES), jobId: z.string().min(1).max(200) }), can: 'workspace.settings' },
  async ({ queue, jobId }, viewer) => {
    const job = await queueOf(queue).getJob(jobId);
    if (!job || jobWorkspace(job.data) !== (await workspaceInScope()) || !(await job.isFailed()))
      throw new AppError('NOT_FOUND', 'That job is no longer waiting for a retry.');
    await job.retry('failed');
    await writeAudit({ actorId: viewer.id, action: 'job.retried', entity: 'job', entityId: `${queue}:${jobId}` });
    refresh();
  },
);
