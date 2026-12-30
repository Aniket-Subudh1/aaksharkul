import 'server-only';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { STALE_RUN_MS } from '@/lib/data/exams';
import { githubConfigured, installUrl } from '@/lib/integrations/github';
import { Intake } from '@/lib/models/intake';
import { Project } from '@/lib/models/project';
import { SyncRun } from '@/lib/models/sync-run';
import { User } from '@/lib/models/user';
import { computeQueue, mailQueue, mediaQueue, syncQueue } from '@/lib/queue';
import { jobWorkspace } from '@/lib/tenancy';

export const QUEUE_NAMES = ['mail', 'media', 'sync', 'compute'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];
export const queueOf = (name: QueueName) =>
  ({ mail: mailQueue, media: mediaQueue, sync: syncQueue, compute: computeQueue })[name]();

export type GithubState = {
  ready: boolean;
  installUrl: string | null;
  linked: number;
  failing: { id: string; offeringId: string; title: string; repo: string; error: string }[];
  runs: { succeeded: number; failed: number; total: number };
};

// Settings' GitHub section (M07 P5): whether the App is set up, and the projects whose last sync failed.
export async function getGithub(): Promise<GithubState> {
  await requireViewer('workspace.settings');
  await requireModule('projects');
  await db();
  const ready = githubConfigured();
  const [linked, failing, runs] = await Promise.all([
    Project.countDocuments({ repo: { $ne: null } }),
    Project.find({ 'repo.syncError': { $type: 'string' } }, { offeringId: 1, title: 1, repo: 1 })
      .limit(50)
      .lean(),
    SyncRun.find({ kind: 'github' }, { status: 1 }).sort({ startedAt: -1 }).limit(50).lean(),
  ]);
  return {
    ready,
    installUrl: ready ? installUrl() : null,
    linked,
    failing: failing.flatMap((p) =>
      p.repo?.syncError
        ? [
            {
              id: String(p._id),
              offeringId: String(p.offeringId),
              title: p.title,
              repo: `${p.repo.owner}/${p.repo.name}`,
              error: p.repo.syncError,
            },
          ]
        : [],
    ),
    runs: {
      succeeded: runs.filter((r) => r.status === 'succeeded').length,
      failed: runs.filter((r) => r.status === 'failed').length,
      total: runs.length,
    },
  };
}

// M08 T8: the exchange with the exam section, bulk locks and grade-sheet runs.
const EXAM_KINDS = [
  'exam_push_csv',
  'exam_pull_csv',
  'exam_push_api',
  'exam_pull_api',
  'marks_lock',
  'grade_sheets',
] as const;
const isExamKind = (kind: string): kind is (typeof EXAM_KINDS)[number] => EXAM_KINDS.some((k) => k === kind);

export type ExamRun = {
  id: string;
  kind: (typeof EXAM_KINDS)[number];
  intake: { id: string; name: string } | null;
  termId: string | null;
  at: Date;
  by: string;
  status: 'running' | 'stopped' | 'succeeded' | 'partial' | 'failed';
  stats: { rows: number | null; applied: number; skipped: number; failed: number };
};

// Settings' Exam section: the latest fifty of those runs.
export async function listExamRuns(): Promise<ExamRun[]> {
  await requireViewer('workspace.settings');
  await requireModule('evaluation');
  await db();
  const runs = await SyncRun.find(
    { kind: { $in: EXAM_KINDS } },
    { kind: 1, intakeId: 1, termId: 1, startedAt: 1, updatedAt: 1, actorId: 1, status: 1, stats: 1 },
  )
    .sort({ startedAt: -1 })
    .limit(50)
    .lean();
  const [intakes, actors] = await Promise.all([
    Intake.find({ _id: { $in: runs.flatMap((r) => r.intakeId ?? []) } }, { name: 1 }).lean(),
    User.find({ _id: { $in: runs.flatMap((r) => r.actorId ?? []) } }, { name: 1 }).lean(),
  ]);
  const intakeOf = new Map(intakes.map((b) => [String(b._id), b.name]));
  const actorOf = new Map(actors.map((a) => [String(a._id), a.name]));
  return runs.flatMap(({ kind, ...run }) =>
    isExamKind(kind)
      ? [
          {
            id: String(run._id),
            kind,
            intake: run.intakeId ? { id: String(run.intakeId), name: intakeOf.get(String(run.intakeId)) ?? '—' } : null,
            termId: run.termId ? String(run.termId) : null,
            at: run.startedAt,
            by: actorOf.get(String(run.actorId)) ?? 'an administrator',
            status:
              run.status === 'running' && Date.now() - run.updatedAt.getTime() > STALE_RUN_MS ? 'stopped' : run.status,
            stats: {
              rows: run.stats.rows ?? null,
              applied: run.stats.applied,
              skipped: run.stats.skipped,
              failed: run.stats.failed,
            },
          },
        ]
      : [],
  );
}

export type FailedJob = {
  queue: QueueName;
  id: string;
  name: string;
  reason: string;
  attempts: number;
  at: Date | null;
};

// Settings' list of background work that ran out of tries: this workspace's among each queue's latest twenty. The
// queues are the platform's, and the superadmin's console shows them whole.
export async function listFailedJobs(): Promise<FailedJob[]> {
  const viewer = await requireViewer('workspace.settings');
  const failed = await Promise.all(
    QUEUE_NAMES.map(async (name) => ({ name, jobs: await queueOf(name).getFailed(0, 19) })),
  );
  return failed.flatMap(({ name, jobs }) =>
    jobs.flatMap((job) =>
      job?.id && jobWorkspace(job.data) === viewer.workspace?.id
        ? [
            {
              queue: name,
              id: job.id,
              name: job.name,
              reason: (job.failedReason ?? '').slice(0, 200),
              attempts: job.attemptsMade,
              at: job.finishedOn ? new Date(job.finishedOn) : null,
            },
          ]
        : [],
    ),
  );
}
