import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { createRun, updateRun } from './actions';
import { AddStudents } from '@/components/add-students';
import { FilterChoice } from '@/components/choice';
import { CopyButton } from '@/components/copy-button';
import { CourseCover } from '@/components/course-cover';
import { DataTable, EmptyState } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { InviteRows, LatestInvite } from '@/components/latest-invite';
import { NewCourseDialog } from '@/components/new-course-dialog';
import { NewLink } from '@/components/new-link';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { RunFields } from '@/components/run-fields';
import { SidePanel } from '@/components/side-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { can } from '@/lib/auth/access';
import { requireViewer } from '@/lib/auth/session';
import { getJoinLink, type JoinLink } from '@/lib/data/join';
import { getLatestInvite, type InviteProgress } from '@/lib/data/run-invites';
import { getRunFacts, listRunCourses, listRuns, type RunFacts, type RunRow } from '@/lib/data/runs';
import { runDates, runStands } from '@/lib/domain/run-words';
import { istDayKey } from '@/lib/domain/time';
import { initials } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Batches' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(100).optional().catch(undefined),
  course: objectId.optional().catch(undefined),
  phase: z.enum(['soon', 'running', 'ended']).optional().catch(undefined),
  // The batch open in the side panel.
  batch: objectId.optional().catch(undefined),
});

const PHASE = { soon: 'Starting soon', running: 'Running', ended: 'Ended' } as const;
const TONE = { soon: 'warning', running: 'success', ended: 'outline' } as const;
const n = (count: number) => count.toLocaleString('en-IN');

const Phase = ({ phase }: { phase: RunRow['phase'] }) => (
  <Badge variant={TONE[phase]} className="normal-case">
    {PHASE[phase]}
  </Badge>
);

// M23 (INS-01; J1, §7.1; approved 29 Dec 2026): an institute's batches, for whoever looks after them. A row opens in a
// panel. How many learn in each is a record: live.
export default async function BatchesPage({ searchParams }: PageProps<'/batches'>) {
  await connection();
  const viewer = await requireViewer('member');
  const { page, q, course, phase, batch } = Search.parse(await searchParams);
  const [{ rows, total }, courses, facts] = await Promise.all([
    listRuns({ q, courseId: course, phase, page }),
    listRunCourses(),
    batch ? getRunFacts(batch) : null,
  ]);
  const [link, invite] = facts?.keeps
    ? await Promise.all([getJoinLink(facts.id), getLatestInvite(facts.id)])
    : [null, null];
  // A new batch lies in no part of the workspace someone may be limited to.
  const makes = can(viewer, 'batches.manage', {});
  const today = istDayKey(new Date());
  const query = Object.fromEntries(
    Object.entries({ q, course, phase }).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  const at = (over: Record<string, string>) => {
    const params = new URLSearchParams({ ...query, ...(page > 1 && { page: String(page) }), ...over });
    return params.size ? `/batches?${params}` : '/batches';
  };
  const none = total === 0 && Object.keys(query).length === 0;
  const create = (
    <Button asChild>
      <NewLink href={at({ new: 'batch' })}>
        <PlusIcon /> New batch
      </NewLink>
    </Button>
  );
  // A course comes with its first batch, so where there is no course there is nothing to make a batch of.
  const start = can(viewer, 'courses.create', {}) && (
    <NewCourseDialog
      trigger={
        <Button>
          <PlusIcon /> New course
        </Button>
      }
    />
  );
  return (
    <>
      <PageHeader
        icon={<PageIcon name="batches" />}
        title="Batches"
        description="Each batch is one group taking a course, with its own dates, teachers and students."
        actions={courses.length > 0 ? makes && create : start}
      >
        {!none && (
          <>
            <FilterForm
              action="/batches"
              submitLabel="Search"
              search={{ name: 'q', label: 'Search batches', placeholder: 'Search batch or course', defaultValue: q }}
            >
              <FilterChoice
                name="course"
                label="Course"
                all="All courses"
                options={courses.map(({ id, title }) => ({ value: id, label: title }))}
                defaultValue={course}
              />
              <FilterChoice
                name="phase"
                label="Status"
                all="Any status"
                options={(['soon', 'running', 'ended'] as const).map((value) => ({ value, label: PHASE[value] }))}
                defaultValue={phase}
              />
            </FilterForm>
            <DataTable
              bare
              cards
              current={batch}
              columns={[
                {
                  header: 'Batch',
                  cell: (run) => (
                    <Link
                      href={at({ batch: run.id })}
                      scroll={false}
                      className="group flex min-w-0 items-center gap-3 outline-none pointer-coarse:min-h-11"
                    >
                      <CourseCover
                        code=""
                        title={run.course.title}
                        coverKey={null}
                        className="size-10 shrink-0 items-center justify-center rounded-xl"
                      >
                        <b aria-hidden="true" className="relative text-sm font-semibold">
                          {initials(run.course.title)}
                        </b>
                      </CourseCover>
                      <span className="grid min-w-0">
                        <span className="truncate text-sm font-semibold group-hover:underline group-focus-visible:underline">
                          {run.title}
                        </span>
                        <span className="text-muted-foreground truncate text-xs">{run.course.title}</span>
                        <span className="text-muted-foreground mt-1 truncate text-xs sm:hidden">{runDates(run)}</span>
                      </span>
                    </Link>
                  ),
                },
                { header: 'Dates', className: 'max-sm:hidden', cell: (run) => <Stands run={run} today={today} /> },
                {
                  header: 'Students',
                  className: 'max-sm:hidden',
                  cell: (run) => <span className="tabular-nums">{run.students === 0 ? '—' : n(run.students)}</span>,
                },
                {
                  header: 'Teachers',
                  className: 'max-lg:hidden',
                  cell: (run) => (
                    <span className="text-muted-foreground">{run.teachers.join(', ') || 'No teacher yet'}</span>
                  ),
                },
                {
                  header: 'Status',
                  className: 'max-sm:col-start-2 max-sm:row-start-1',
                  cell: (run) => (
                    <span className="grid gap-1.5 max-sm:justify-items-end">
                      <Phase phase={run.phase} />
                      <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums sm:hidden">
                        {n(run.students)} {run.students === 1 ? 'student' : 'students'}
                      </span>
                    </span>
                  ),
                },
              ]}
              rows={rows}
              rowKey={(run) => run.id}
              total={total}
              page={page}
              pageSize={pageSize}
              query={query}
              path="/batches"
              empty="No batch matches. Try another word, or clear the filters."
            />
          </>
        )}
      </PageHeader>
      {none && (
        <EmptyState
          icon={<PageIcon name="batches" />}
          text={
            courses.length > 0
              ? 'No batches yet. A batch is one group taking a course, with its own dates.'
              : 'No batches yet. Make a course first: it comes with its first batch.'
          }
        />
      )}
      {facts && (
        <SidePanel key={facts.id} title={facts.title} description={facts.course.title} closeHref={at({})}>
          <BatchPanel run={facts} link={link} invite={invite} today={today} />
        </SidePanel>
      )}
      {makes && courses.length > 0 && (
        <FormDialog
          openParam="batch"
          icon={<PageIcon name="batches" className="size-8" />}
          title="New batch"
          description="One group taking a course. You add its students and lessons next."
          action={createRun}
          submitLabel="Create batch"
          successMessage="Batch made."
        >
          <RunFields courses={courses} today={today} courseId={course} />
        </FormDialog>
      )}
    </>
  );
}

// Where a batch stands in its days, with how far it is while it runs.
function Stands({ run, today }: { run: RunRow; today: string }) {
  const { line, pct } = runStands(run, today);
  return (
    <span className="grid gap-1.5">
      <span className="whitespace-nowrap">{runDates(run)}</span>
      <span className="text-muted-foreground flex items-center gap-2 text-xs whitespace-nowrap">
        {pct !== null && <Progress value={pct} aria-hidden="true" className="bg-muted h-1 w-16" />}
        {line}
      </span>
    </span>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-6 border-b py-3 last:border-b-0">
    <dt className="text-muted-foreground shrink-0">{label}</dt>
    <dd className="min-w-0 text-right font-medium tabular-nums">{children}</dd>
  </div>
);

// One batch, read first. Someone at the front desk keeps a batch without opening its lessons, so they add its students
// here and see here what came of a list.
function BatchPanel({
  run,
  link,
  invite,
  today,
}: {
  run: RunFacts;
  link: JoinLink | null;
  invite: InviteProgress | null;
  today: string;
}) {
  const { line, pct } = runStands(run, today);
  const listed = invite && !run.opens;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {run.opens ? (
          <Button asChild>
            <Link href={`/courses/${run.id}`}>Open batch</Link>
          </Button>
        ) : (
          link && (
            <AddStudents
              offeringId={run.id}
              course={run.title}
              run="batch"
              rollNo={false}
              batches
              link={link}
              trigger={
                <Button>
                  <PlusIcon /> Add students
                </Button>
              }
            />
          )
        )}
        {run.keeps && (
          <FormDialog
            trigger={<Button variant="outline">Edit batch</Button>}
            icon={<PageIcon name="batches" className="size-8" />}
            title="Edit batch"
            description={run.course.title}
            action={updateRun}
            submitLabel="Save changes"
            successMessage="Saved."
          >
            <input type="hidden" name="offeringId" value={run.id} />
            <RunFields run={run} today={today} />
          </FormDialog>
        )}
      </div>
      <div className="bg-brand-soft/70 grid gap-2.5 rounded-2xl p-4">
        <div className="flex items-center justify-between gap-3">
          <b className="font-semibold">{runDates(run)}</b>
          <Phase phase={run.phase} />
        </div>
        {pct !== null && <Progress value={pct} aria-hidden="true" className="bg-card h-1.5" />}
        <p className="text-muted-foreground text-sm">{line}</p>
      </div>
      {listed && <LatestInvite invite={invite} />}
      <dl className="grid text-sm">
        <Row label="Students">{n(run.students)}</Row>
        <Row label="Teachers">{run.teachers.join(', ') || 'No teacher yet'}</Row>
        {run.status === 'draft' && <Row label="Lessons">Not published yet</Row>}
        <Row label="New students">
          {run.joining === 'open' ? 'Can join' : run.joining === 'full' ? 'No: it is full' : 'No: it has ended'}
        </Row>
        {invite && !listed && (
          <Row label={invite.state === 'running' ? 'Adding a list' : 'Last list'}>
            {invite.state === 'running'
              ? `${n(invite.handled)} of ${n(invite.rows)} so far`
              : `${n(invite.added)} of ${n(invite.rows)} added`}
          </Row>
        )}
        {run.sale === 'here' && <Row label="Selling">On the course page</Row>}
      </dl>
      {listed && invite.failed > 0 && (
        <section className="grid min-w-0 gap-3">
          <h3 className="text-sm font-semibold">{n(invite.failed)} not added</h3>
          <InviteRows invite={invite} />
        </section>
      )}
      {link?.url && link.open && !link.draft && !link.sold && run.joining === 'open' && (
        <div className="grid min-w-0 gap-2">
          <h3 className="text-sm font-semibold">Join link</h3>
          <div className="bg-muted ring-border flex min-w-0 items-center gap-3 rounded-xl py-1.5 pr-1.5 pl-3.5 ring-1">
            <span className="text-brand-ink min-w-0 flex-1 truncate text-sm font-medium">
              {link.url.replace(/^https?:\/\//, '')}
            </span>
            <CopyButton value={link.url} label="Copy link" />
          </div>
        </div>
      )}
    </>
  );
}
