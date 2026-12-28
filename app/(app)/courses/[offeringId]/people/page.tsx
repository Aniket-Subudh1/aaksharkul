import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import {
  ArrowClockwiseIcon,
  CheckIcon,
  DownloadSimpleIcon,
  FileArrowUpIcon,
  PlusIcon,
} from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { changeEnrollments, setEnrollmentStatus, setOfferingAssistants } from '../../actions';
import { requestEngagement } from './actions';
import { AddStudents } from '@/components/add-students';
import { ActionForm, Field, FieldErrors } from '@/components/action-form';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { EngagementMark } from '@/components/engagement-mark';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { InviteRows, LatestInvite } from '@/components/latest-invite';
import { PageIcon } from '@/components/page-icon';
import { PeoplePicker } from '@/components/people-picker';
import { ProgressRing } from '@/components/progress-ring';
import { Section } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { keeps } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { cn } from '@/lib/cn';
import {
  getClassroom,
  getCourseStudent,
  listRoster,
  type Classroom,
  type CourseStudent,
  type Roster,
  type RosterRow,
} from '@/lib/data/classroom';
import { getJoinLink } from '@/lib/data/join';
import { getLatestInvite } from '@/lib/data/run-invites';
import { contactOf } from '@/lib/domain/student-id';
import { istDayKey } from '@/lib/domain/time';
import { wordsFor, type Words } from '@/lib/domain/words';
import {
  BAND_LABEL,
  ENGAGEMENT_TREND_LABEL,
  formatDate,
  formatDateTime,
  formatDayAgo,
  formatPct,
  formatShortDate,
  initials,
  statusTone,
} from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import { ENGAGEMENT_BANDS, ENGAGEMENT_TRENDS, EngagementBand, EngagementTrend } from '@/lib/schemas/engagement';

export const metadata: Metadata = { title: 'People' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(80).optional().catch(undefined),
  status: z.enum(['active', 'finished', 'dropped']).optional().catch(undefined),
  // M10 T4: the nightly engagement snapshot's band and trend, and the lowest score first.
  band: EngagementBand.optional().catch(undefined),
  trend: EngagementTrend.optional().catch(undefined),
  sort: z.literal('engagement').optional().catch(undefined),
  // The dialog to show: students, csv (URL-driven, M03b).
  new: z.string().max(20).optional().catch(undefined),
  // The enrolment open in the side panel.
  student: objectId.optional().catch(undefined),
  // M23: the rows of the last list that could not be added.
  invite: z.literal('rows').optional().catch(undefined),
});

export default function PeoplePage({ params, searchParams }: PageProps<'/courses/[offeringId]/people'>) {
  return <People params={params} searchParams={searchParams} />;
}

// The course's students in one card (mock-ups approved 18 Dec 2026): search, filter, the progress file and Add students
// in one row, the numbers in one line, and a table whose rows open a side panel, where a student is dropped or added
// again. Then who teaches the course.
async function People({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]/people'>['params'];
  searchParams: PageProps<'/courses/[offeringId]/people'>['searchParams'];
}) {
  await connection();
  const { offeringId } = await params;
  const { page, q, status, band, trend, sort, new: open, student, invite: rows } = Search.parse(await searchParams);
  const viewer = await requireViewer('member');
  const words = wordsFor(viewer.workspace?.kind ?? 'university');
  const structure = viewerHas(viewer, 'structure');
  const engagement = viewerHas(viewer, 'engagement');
  const classroom = await getClassroom(offeringId);
  const { canTeach } = classroom;
  const batches = viewerHas(viewer, 'batches') && !structure;
  // M23: whoever fills the run, which its keeper does beside its teachers.
  const keeper = await keeps(viewer, offeringId);
  const [roster, link, person, invite] = await Promise.all([
    listRoster(offeringId, page, { q, status, band, trend, sort }),
    keeper ? getJoinLink(offeringId) : null,
    student ? getCourseStudent(offeringId, student) : null,
    keeper ? getLatestInvite(offeringId) : null,
  ]);
  const base = `/courses/${offeringId}/people`;
  const filters = Object.fromEntries(
    Object.entries({ q, status, band, trend, sort }).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  // A dialog or the side panel opens over the list as it is: closing it leaves the search, filter and page in place.
  const at = (over: Record<string, string>) => {
    const query = new URLSearchParams({ ...filters, ...(page > 1 && { page: String(page) }), ...over });
    return query.size > 0 ? `${base}?${query}` : base;
  };
  const today = istDayKey(new Date());
  return (
    <div className="grid gap-4">
      <section aria-label="Students" className="surface grid gap-3.5 p-4 sm:p-5 [&>*]:min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className={cn('w-full min-w-0', !engagement && 'xl:w-auto xl:flex-1')}>
            <FilterForm
              action={base}
              submitLabel="Search"
              search={{
                name: 'q',
                label: 'Search students',
                placeholder: structure ? 'Name, e-mail or roll number' : 'Name or e-mail',
                defaultValue: q,
              }}
            >
              <FilterChoice
                name="status"
                label="Show"
                all="All students"
                options={[
                  { value: 'active', label: `In the ${words.run}` },
                  { value: 'finished', label: 'Finished' },
                  { value: 'dropped', label: 'Dropped' },
                ]}
                defaultValue={status}
              />
              {engagement && <EngagementFilters band={band} trend={trend} sort={sort} structure={structure} />}
            </FilterForm>
          </div>
          {/* With the engagement filters the first row is full, and on a wide screen the numbers stand beside the buttons of
              the next. */}
          <Counts
            roster={roster}
            base={base}
            engagement={engagement}
            className={cn('w-full', engagement ? 'xl:w-auto xl:min-w-72 xl:flex-1' : 'order-last pt-1.5')}
          />
          <Button asChild variant="outline" className="pointer-coarse:h-11">
            <a href={`/api/exports/course-progress?offeringId=${offeringId}`} download>
              <DownloadSimpleIcon /> <span className="max-sm:sr-only">Download progress</span>
            </a>
          </Button>
          {canTeach && structure && (
            <Button asChild variant="outline" className="pointer-coarse:h-11">
              <Link href={at({ new: 'csv' })} scroll={false}>
                <FileArrowUpIcon /> <span className="max-sm:sr-only">Upload CSV</span>
              </Link>
            </Button>
          )}
          {link && (
            <AddStudents
              offeringId={offeringId}
              course={batches ? classroom.title : classroom.courseTitle}
              run={words.run}
              rollNo={structure}
              batches={batches}
              link={link}
              trigger={
                <Button className="pointer-coarse:h-11">
                  <PlusIcon /> Add students
                </Button>
              }
            />
          )}
        </div>
        {invite && (
          <LatestInvite invite={invite}>
            <Link
              href={at({ invite: 'rows' })}
              scroll={false}
              className="text-brand-ink inline-flex min-h-6 items-center font-semibold hover:underline pointer-coarse:min-h-11"
            >
              {invite.failed === 1 ? 'Show the row' : `Show the ${invite.failed.toLocaleString('en-IN')} rows`}
            </Link>
          </LatestInvite>
        )}
        {engagement && (
          <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
            <p>
              {roster.engagementAt
                ? `Engagement looks at the last ${roster.engagementDays} days, worked out ${formatDateTime(roster.engagementAt)}.`
                : 'Engagement is worked out each night; it shows here after the first run.'}
            </p>
            {canTeach && (
              <ActionForm
                action={requestEngagement}
                submitLabel="Work it out again"
                submitVariant="outline"
                submitSize="sm"
                submitIcon={<ArrowClockwiseIcon />}
                successMessage="Queued. The new scores show here within a minute."
              >
                <input type="hidden" name="offeringId" value={offeringId} />
              </ActionForm>
            )}
          </div>
        )}
        <DataTable
          bare
          cards
          columns={columns(roster, {
            engagement,
            live: viewerHas(viewer, 'live'),
            today,
            href: (row) => at({ student: row.id }),
          })}
          rows={roster.rows}
          rowKey={(row) => row.id}
          current={student}
          total={roster.total}
          page={page}
          pageSize={pageSize}
          query={filters}
          path={base}
          empty={
            Object.keys(filters).length > 0
              ? 'No student matches. Clear the search or the filter.'
              : keeper
                ? 'Nobody is enrolled yet. Add students by e-mail, or share the join link.'
                : 'Nobody is enrolled yet.'
          }
        />
      </section>
      <Staff classroom={classroom} words={words} />
      {person && (
        <SidePanel
          title={person.name}
          description={[person.contact, person.rollNo].filter(Boolean).join(' · ')}
          closeHref={at({})}
        >
          <Student
            student={person}
            offeringId={offeringId}
            fills={keeper}
            run={words.run}
            today={today}
            record={
              engagement || viewerHas(viewer, 'live') || viewerHas(viewer, 'evaluation')
                ? `${base}/${person.studentId}`
                : null
            }
          />
        </SidePanel>
      )}
      {invite && rows && (
        <SidePanel
          title={`${invite.failed.toLocaleString('en-IN')} not added`}
          description={`From your list of ${invite.rows.toLocaleString('en-IN')} students`}
          closeHref={at({})}
        >
          <InviteRows invite={invite} />
        </SidePanel>
      )}
      {canTeach && structure && open === 'csv' && <CsvDialog key={open} offeringId={offeringId} />}
    </div>
  );
}

function EngagementFilters({
  band,
  trend,
  sort,
  structure,
}: {
  band?: EngagementBand;
  trend?: EngagementTrend;
  sort?: 'engagement';
  structure: boolean;
}) {
  return (
    <>
      <FilterChoice
        name="band"
        label="Engagement"
        all="Any engagement"
        options={ENGAGEMENT_BANDS.map((b) => ({ value: b, label: BAND_LABEL[b] }))}
        defaultValue={band}
      />
      <FilterChoice
        name="trend"
        label="Trend"
        all="Any trend"
        options={ENGAGEMENT_TRENDS.map((t) => ({ value: t, label: ENGAGEMENT_TREND_LABEL[t] }))}
        defaultValue={trend}
      />
      <FilterChoice
        name="sort"
        label="Order"
        all={structure ? 'By roll number' : 'By name'}
        options={[{ value: 'engagement', label: 'Lowest engagement first' }]}
        defaultValue={sort}
      />
    </>
  );
}

// The whole course in one line, whatever the filter. AC-M10-02: one click lists the students in the low band.
function Counts({
  roster,
  base,
  engagement,
  className,
}: {
  roster: Roster;
  base: string;
  engagement: boolean;
  className: string;
}) {
  const { counts, minPct } = roster;
  const parts: { n: number; label: string; href?: string }[] = [
    { n: counts.active, label: counts.active === 1 ? 'student' : 'students' },
    { n: counts.learnedThisWeek, label: 'learned this week' },
    { n: counts.finished, label: 'finished' },
    { n: counts.dropped, label: 'dropped' },
    ...(counts.short === null || minPct === null
      ? []
      : [{ n: counts.short, label: `below ${formatPct(minPct)} attendance` }]),
    ...(engagement && roster.engagementAt
      ? [{ n: counts.lowEngagement, label: 'low engagement', href: `${base}?band=low&status=active` }]
      : []),
  ];
  return (
    <p className={cn('text-muted-foreground text-sm', className)}>
      {parts.map(({ n, label, href }, i) => (
        <span key={label}>
          {i > 0 && ' · '}
          <b className="text-foreground font-semibold tabular-nums">{n.toLocaleString('en-IN')}</b>{' '}
          {href ? (
            <Link href={href} className="underline-offset-4 hover:underline">
              {label}
            </Link>
          ) : (
            label
          )}
        </span>
      ))}
    </p>
  );
}

const STATUS = { active: 'Active', finished: 'Finished', dropped: 'Dropped' } as const;

function StatusBadge({ status }: { status: RosterRow['status'] }) {
  return (
    <Badge variant={statusTone(status)} className={cn(status === 'finished' && 'bg-brand-soft text-brand-ink')}>
      {STATUS[status]}
    </Badge>
  );
}

function columns(
  roster: Roster,
  view: { engagement: boolean; live: boolean; today: string; href: (row: RosterRow) => string },
) {
  type Column = { header: string; cell: (row: RosterRow) => ReactNode; className?: string };
  const { minPct } = roster;
  return [
    {
      header: 'Student',
      cell: (row) => (
        <Link
          href={view.href(row)}
          scroll={false}
          className={cn(
            'group flex min-w-0 items-center gap-3 outline-none sm:min-w-52 pointer-coarse:min-h-11',
            row.status === 'dropped' && 'opacity-60',
          )}
        >
          <Avatar className="size-9">
            <AvatarFallback className="bg-brand-soft text-brand-ink text-xs font-semibold">
              {initials(row.name)}
            </AvatarFallback>
          </Avatar>
          <span className="grid min-w-0">
            <span className="truncate text-sm font-semibold group-hover:underline group-focus-visible:underline">
              {row.name}
            </span>
            <span className="text-muted-foreground truncate text-xs max-sm:hidden">
              {[row.rollNo, row.contact].filter(Boolean).join(' · ')}
            </span>
            {/* On a phone a student is one row: the rest is in their panel. */}
            <span className="text-muted-foreground truncate text-xs sm:hidden">
              {[row.rollNo, row.progress.total > 0 && `${row.progress.done} of ${row.progress.total} done`]
                .filter(Boolean)
                .join(' · ') || row.contact}
            </span>
          </span>
        </Link>
      ),
    },
    {
      header: 'Progress',
      className: 'max-sm:hidden',
      cell: ({ progress: { done, total } }) =>
        total === 0 ? (
          <span className="text-muted-foreground whitespace-nowrap">No lessons yet</span>
        ) : (
          <span className="flex items-center gap-3 sm:min-w-36">
            <Progress value={(100 * done) / total} className="bg-muted h-1.5 flex-1" aria-hidden="true" />
            <span className="w-16 text-right whitespace-nowrap tabular-nums">
              {done} of {total}
            </span>
          </span>
        ),
    },
    // M03 T9 (ATT-02): each student's share of the finished live classes they attended.
    ...(view.live && roster.rows.some((row) => row.live)
      ? [
          {
            header: 'Live attendance',
            className: 'max-sm:hidden',
            cell: ({ live }) =>
              !live || live.pct === null ? (
                <span className="text-muted-foreground">—</span>
              ) : (
                <span className="whitespace-nowrap tabular-nums">
                  <span className={cn(minPct !== null && live.pct < minPct && 'text-warning font-medium')}>
                    {formatPct(live.pct)}
                  </span>{' '}
                  <span className="text-muted-foreground text-xs">
                    {live.attended} of {live.held}
                  </span>
                </span>
              ),
          } satisfies Column,
        ]
      : []),
    // M10 T4 (ENG-02): the nightly snapshot's score, band and trend.
    ...(view.engagement
      ? [
          {
            header: 'Engagement',
            className: 'max-sm:hidden',
            cell: ({ engagement: e }) =>
              e ? (
                <EngagementMark score={e.score} band={e.band} trend={e.trend} />
              ) : (
                <span className="text-muted-foreground">—</span>
              ),
          } satisfies Column,
        ]
      : []),
    {
      header: 'Last active',
      className: 'max-sm:hidden',
      cell: (row) => (
        <span className="text-muted-foreground whitespace-nowrap">{formatDayAgo(row.lastActiveDay, view.today)}</span>
      ),
    },
    {
      header: 'Status',
      className: 'max-sm:col-start-2 max-sm:row-start-1',
      cell: (row) => <StatusBadge status={row.status} />,
    },
  ] satisfies Column[];
}

// How many steps show before "See all".
const SHOWN = 5;

// One student: where they are in the course, and the way out of it. Dropping takes effect at once and has an Undo;
// what they did is kept.
function Student({
  student: s,
  offeringId,
  fills,
  run,
  today,
  record,
}: {
  student: CourseStudent;
  offeringId: string;
  fills: boolean;
  run: string;
  today: string;
  // Their page of attendance, engagement and marks, where the workspace has any of them.
  record: string | null;
}) {
  const done = s.steps.filter((step) => step.doneAt).length;
  const left = s.steps.length - done;
  const facts: [string, ReactNode][] = [
    ['Status', <StatusBadge key="status" status={s.status} />],
    ['Joined', formatDate(s.joinedAt)],
    ...(s.completedAt ? [['Finished', formatDate(s.completedAt)] satisfies [string, string]] : []),
    ['Last active', formatDayAgo(s.lastActiveDay, today)],
    ...(s.watchedMin > 0 ? [['Watched', `${s.watchedMin} min of video`] satisfies [string, string]] : []),
    ...(s.quizzes
      ? [
          [
            'Quizzes',
            s.quizzes.avgPct === null
              ? `${s.quizzes.attempted} taken`
              : `${s.quizzes.attempted} taken · ${formatPct(s.quizzes.avgPct)} on average`,
          ] satisfies [string, string],
        ]
      : []),
    ...(s.engagement
      ? [
          [
            'Engagement',
            <EngagementMark
              key="mark"
              score={s.engagement.score}
              band={s.engagement.band}
              trend={s.engagement.trend}
            />,
          ] satisfies [string, ReactNode],
        ]
      : []),
  ];
  const fields = { offeringId, enrollmentId: s.id };
  return (
    <>
      <dl className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-y-2 text-sm">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {s.steps.length === 0 ? (
        <p className="text-muted-foreground text-sm">This {run} has no published lessons yet.</p>
      ) : (
        <>
          <div className="bg-brand-soft/70 flex items-center gap-4 rounded-2xl p-4">
            <ProgressRing
              value={(100 * done) / s.steps.length}
              label={`${done} of ${s.steps.length} steps done`}
              size={56}
              // Its track would not show on the tint.
              className="[&_circle:first-child]:stroke-card"
            />
            <span className="grid gap-0.5">
              <span className="font-semibold">
                {done} of {s.steps.length} steps
              </span>
              <span className="text-muted-foreground text-sm">
                {left === 0 ? 'Every step is done' : `${left} left to finish the ${run}`}
              </span>
            </span>
          </div>
          <div className="grid gap-2.5">
            <h3 className="text-sm font-semibold">Steps</h3>
            <Steps steps={s.steps.slice(0, SHOWN)} from={1} />
            {s.steps.length > SHOWN && (
              <details className="group grid gap-2.5">
                <summary className="more-link list-none group-open:hidden [&::-webkit-details-marker]:hidden">
                  See all {s.steps.length}
                </summary>
                <Steps steps={s.steps.slice(SHOWN)} from={SHOWN + 1} />
              </details>
            )}
          </div>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {fills && (
          <ActionForm
            key={s.status === 'dropped' ? 'again' : 'drop'}
            action={setEnrollmentStatus}
            submitLabel={s.status === 'dropped' ? 'Add again' : `Drop from the ${run}`}
            submitVariant="outline"
            {...(s.status === 'dropped'
              ? {}
              : {
                  undo: {
                    message: `${s.name} is out of the ${run}.`,
                    action: setEnrollmentStatus,
                    fields: { ...fields, status: 'active' },
                  },
                })}
          >
            <input type="hidden" name="offeringId" value={offeringId} />
            <input type="hidden" name="enrollmentId" value={s.id} />
            <input type="hidden" name="status" value={s.status === 'dropped' ? 'active' : 'dropped'} />
          </ActionForm>
        )}
        {record && (
          <Button asChild variant="ghost">
            <Link href={record}>Full record</Link>
          </Button>
        )}
      </div>
    </>
  );
}

function Steps({ steps, from }: { steps: CourseStudent['steps']; from: number }) {
  return (
    <ol start={from} className="grid gap-3">
      {steps.map((step, i) => (
        <li key={step.id} className="flex items-center gap-3 text-sm">
          <span
            aria-hidden="true"
            className={cn(
              'grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums',
              step.doneAt ? 'bg-brand text-foreground' : 'text-muted-foreground ring-border ring-2 ring-inset',
            )}
          >
            {step.doneAt ? <CheckIcon weight="bold" className="size-3.5" /> : from + i}
          </span>
          <span className="min-w-0 flex-1 truncate">{step.title}</span>
          <span className="text-muted-foreground shrink-0 text-xs">
            {step.doneAt ? `Done ${formatShortDate(step.doneAt)}` : 'Not yet'}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Staff({ classroom, words }: { classroom: Classroom; words: Words }) {
  const people = [
    ...classroom.faculty.map((f) => ({ ...f, role: f.coordinator ? 'Course coordinator' : null })),
    ...classroom.assistants.map((a) => ({ ...a, role: 'Teaching assistant' })),
  ];
  return (
    <Section
      fold
      icon={<PageIcon name="faculty" className="size-8" />}
      title={words.teachers}
      description={`Who teaches this ${words.run}, and who helps.`}
      action={classroom.canTeach && <AssistantsDialog classroom={classroom} />}
    >
      {people.length === 0 ? (
        <p className="text-muted-foreground text-[0.8125rem]">{words.noTeacher}.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {people.map((person) => (
            <li key={person.id} className="flex min-w-0 items-center gap-3">
              <Avatar className="size-9">
                <AvatarFallback className="bg-brand-soft text-brand-ink text-xs font-semibold">
                  {initials(person.name)}
                </AvatarFallback>
              </Avatar>
              <span className="grid min-w-0">
                <span className="truncate text-sm font-semibold">{person.name}</span>
                <span className="text-muted-foreground truncate text-xs">
                  {[person.role, person.email].filter(Boolean).join(' · ')}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function CsvDialog({ offeringId }: { offeringId: string }) {
  return (
    <FormDialog
      openParam="csv"
      icon={<PageIcon name="imports" className="size-8" />}
      title="Upload a list of changes"
      description="A CSV with the columns rollNo and action (add or drop). If any row is wrong, nothing is changed and every wrong row is listed."
      action={changeEnrollments}
      submitLabel="Apply changes"
      successMessage="Enrolment updated."
    >
      <input type="hidden" name="offeringId" value={offeringId} />
      <Button asChild variant="outline" size="sm" className="w-fit">
        <a href="/samples/enrolment-changes.csv" download>
          <DownloadSimpleIcon /> Download sample CSV
        </a>
      </Button>
      <Field name="file" label="CSV file">
        <Input name="file" type="file" accept=".csv,text/csv" required />
      </Field>
      <FieldErrors name="offeringId" />
    </FormDialog>
  );
}

// M14 (ROL-04): teaching assistants run lessons, live classes, assessments and projects, but not enrolment, the course
// plan, rubric marks or publishing results.
function AssistantsDialog({ classroom }: { classroom: Classroom }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm">
          Teaching assistants
        </Button>
      }
      icon={<PageIcon name="faculty" className="size-8" />}
      title="Teaching assistants"
      description="They add lessons, build and grade quizzes and post announcements. Adding students and publishing results stay with the teachers."
      action={setOfferingAssistants}
      submitLabel="Save assistants"
      successMessage="Teaching assistants saved."
    >
      <input type="hidden" name="offeringId" value={classroom.id} />
      <PeoplePicker
        name="assistants[]"
        label="Add an assistant"
        initial={classroom.assistants.map((a) => ({ id: a.id, name: a.name, detail: contactOf(a), staff: true }))}
        max={10}
        scope="faculty"
        placeholder="Search by name or e-mail"
      />
    </FormDialog>
  );
}
