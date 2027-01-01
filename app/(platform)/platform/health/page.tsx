import type { Metadata } from 'next';
import { connection } from 'next/server';
import { platformRetryJob } from '../actions';
import { ActionForm } from '@/components/action-form';
import { requirePlatform } from '@/lib/auth/session';
import { allVideoBytes, queueHealth, readProblems, type QueueName } from '@/lib/data/platform';
import { cn } from '@/lib/cn';
import { accountStorageCents, FREE_BYTES } from '@/lib/domain/cost';
import { formatBytes, formatDateTime, formatDollars } from '@/lib/format';

export const metadata: Metadata = { title: 'Health' };

const count = new Intl.NumberFormat('en-IN');

const QUEUE: Record<QueueName, { name: string; line: string }> = {
  mail: { name: 'Mail', line: 'Codes, invitations, notices' },
  compute: { name: 'Compute', line: 'Marking, ranks, daily counts' },
  media: { name: 'Media', line: 'Lighter copies of videos' },
  sync: { name: 'Sync', line: 'GitHub projects' },
};

// What each kind of job does, in words; a job not listed shows its own name.
const JOB: Partial<Record<string, string>> = {
  send: 'Send an e-mail',
  fanout: 'Send notices',
  push: 'Send app notices',
  pushSend: 'Send app notices',
  finalizeLiveSession: 'Close a live class',
  liveControl: 'Change a live class',
  liveSweep: 'Check live classes',
  assessmentSweep: 'Close tests on time',
  gradeCode: 'Mark code',
  testStats: 'Work out a test’s ranks',
  activityDay: 'Count the day’s learning',
  platformDay: 'Count the platform’s day',
  moveRecords: 'Move a student’s records',
  draftQuestions: 'Draft questions',
  makeTestFile: 'Make a test’s file',
  makeExport: 'Make a file to download',
  proctorRetention: 'Remove old papers, answer files and photos',
  releaseFiles: 'Remove files no lesson uses',
  uploadSweep: 'Remove videos no lesson took and old files',
  internalMarks: 'Work out internal marks',
  internalMarksNightly: 'Work out internal marks',
  attainment: 'Work out attainment',
  engagementSnapshot: 'Work out engagement',
  engagementNightly: 'Work out engagement',
  lockOffering: 'Lock a course’s marks',
  gradeSheets: 'Make grade sheets',
  githubProject: 'Read new commits',
  githubNightly: 'Read new commits',
};

// M19 T9 (J8 step 4): the platform's background work, and the jobs that ran out of tries, to retry once fixed.
export default async function HealthPage() {
  await connection();
  await requirePlatform();
  const [{ queues, failed }, problems, videoBytes] = await Promise.all([
    queueHealth(),
    readProblems(new Date()),
    allVideoBytes(),
  ]);
  const videoCents = accountStorageCents(videoBytes);
  return (
    <>
      <section className="surface p-5">
        <h2 className="font-semibold">Needs attention</h2>
        {problems.length === 0 ? (
          <p className="text-muted-foreground mt-1 text-sm">Nothing. Everything works.</p>
        ) : (
          <ul className="text-destructive mt-2 grid gap-1.5 text-sm font-medium">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
      </section>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {queues.map((q) => (
          <section key={q.name} className="surface grid gap-3.5 p-5">
            <div>
              <h2 className="font-semibold">{QUEUE[q.name].name}</h2>
              <p className="text-muted-foreground mt-0.5 text-sm">{QUEUE[q.name].line}</p>
            </div>
            <dl className="flex gap-6">
              {(
                [
                  ['Waiting', q.waiting],
                  ['Running', q.running],
                  ['Failed', q.failed],
                ] as const
              ).map(([label, n]) => (
                <div key={label} className="grid gap-0.5">
                  <dt className="text-muted-foreground text-xs">{label}</dt>
                  <dd
                    className={cn(
                      'text-2xl font-semibold tracking-[-0.03em] tabular-nums',
                      label === 'Failed' && n > 0 && 'text-destructive',
                    )}
                  >
                    {count.format(n)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <section className="surface p-5">
        <h2 className="font-semibold">Videos</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          {videoBytes === 0
            ? 'None yet.'
            : `${formatBytes(videoBytes)} in storage${videoCents > 0 ? `, about ${formatDollars(videoCents)} a month` : ''}. The first ${formatBytes(FREE_BYTES)} are free.`}
        </p>
      </section>
      <section className="surface p-5">
        <header className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Failed jobs</h2>
          <span className="text-muted-foreground text-xs">Each queue’s latest 20 that ran out of tries</span>
        </header>
        {failed.length === 0 ? (
          <p className="text-muted-foreground py-6 text-center text-sm">No job has failed. Everything ran.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[48rem] border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-muted-foreground text-[0.8125rem] [&>th]:border-b [&>th]:px-3 [&>th]:pb-2.5 [&>th]:text-left [&>th]:font-normal">
                  <th scope="col">Job</th>
                  <th scope="col">Workspace</th>
                  <th scope="col">Why</th>
                  <th scope="col" className="text-right!">
                    Tries
                  </th>
                  <th scope="col">Failed</th>
                  <th scope="col">
                    <span className="sr-only">Retry</span>
                  </th>
                </tr>
              </thead>
              <tbody className="[&>tr:not(:last-child)>td]:border-b [&>tr>td]:px-3 [&>tr>td]:py-2.5">
                {failed.map((job) => (
                  <tr key={`${job.queue}-${job.id}`}>
                    <td className="font-semibold">{JOB[job.name] ?? job.name}</td>
                    <td>{job.workspace ?? <span className="text-muted-foreground">—</span>}</td>
                    <td className="text-muted-foreground max-w-md">{job.reason || 'No reason was given.'}</td>
                    <td className="text-right tabular-nums">{job.attempts}</td>
                    <td className="whitespace-nowrap">{job.at ? formatDateTime(job.at) : '—'}</td>
                    <td className="text-right">
                      <ActionForm action={platformRetryJob} submitLabel="Retry" submitVariant="outline" submitSize="sm">
                        <input type="hidden" name="queue" value={job.queue} />
                        <input type="hidden" name="jobId" value={job.id} />
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
