import { type ReactNode } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  BooksIcon,
  CalendarBlankIcon,
  CalendarPlusIcon,
  CaretDownIcon,
  CaretRightIcon,
  ChartBarIcon,
  CheckIcon,
  CircleHalfIcon,
  CircleIcon,
  ClipboardTextIcon,
  GearIcon,
  MagnifyingGlassIcon,
  MedalIcon,
  PlayIcon,
  PlusIcon,
  UserPlusIcon,
  UsersThreeIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react/ssr';
import type { Icon } from '@phosphor-icons/react';
import { LinkSpinner } from '@/components/link-spinner';
import { OfferingCard } from '@/components/offering-card';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { listDueSoon, listToGrade, type DueSoonRow, type ToGradeRow } from '@/lib/data/assessments';
import { listContinueLearning, type ContinueRow } from '@/lib/data/content';
import { getHomeEngagement, type EngagementCourse } from '@/lib/data/engagement-views';
import {
  listRecentClassAttendance,
  listTodaysLiveSessions,
  START_EARLY_MS,
  type RecentClass,
  type TodayClass,
} from '@/lib/data/live';
import { unreadCount } from '@/lib/data/notifications';
import {
  getHomeSummary,
  listMyOfferings,
  listPlanRequests,
  type HomeSummary,
  type MyOfferingRow,
  type PlanRequestRow,
  getViewerFacts,
} from '@/lib/data/classroom';
import { cn } from '@/lib/cn';
import { env } from '@/lib/env';
import type { Permission } from '@/lib/schemas/permissions';
import { OFFERING_NEEDS, type OfferingNeed } from '@/lib/schemas/structure';
import { formatDue, formatLongDate, formatTime, NEED_LABEL } from '@/lib/format';

export const metadata: Metadata = { title: 'Dashboard' };

const count = new Intl.NumberFormat('en-IN');
const istHour = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hourCycle: 'h23' });
const dayMonth = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
const DAY_MS = 86_400_000;
const SHOWN = 5;

// FleetYo's outlined pill (as in the top bar): the quick actions, and a card's link in its smaller size.
const PILL =
  'border-input bg-card text-foreground hover:bg-accent focus-visible:ring-ring/50 flex shrink-0 items-center rounded-full border font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px]';
// Swaraloka's rows: a pale box per item inside a card, the whole box the link.
const ROW =
  'border-border/70 bg-muted/50 hover:bg-muted focus-visible:ring-ring/50 group flex rounded-xl border transition-colors outline-none focus-visible:ring-[3px]';
// The small square at the start of a lesson or hand-in row, in the three tones of the course covers.
const THUMBS = [
  'bg-foreground text-brand',
  'bg-card text-foreground ring-border ring-1 ring-inset',
  'bg-brand-soft text-brand-ink',
] as const;

type QuickAction = { label: string; icon: Icon; href: string } | { label: string; icon: Icon; pick: Pick[] };
type Pick = { label: string; href: string };
type Tone = 'danger' | 'warning' | 'success' | 'muted';
type Attention = {
  key: string;
  href: string;
  title: string;
  detail: string;
  tone: 'danger' | 'warning';
  badge: string;
};

export default function HomePage() {
  return <Home />;
}

// Home redesign (Swaraloka's dashboard in the FleetYo shell, Aniket's pick of 15 Dec 2026): a student sees their
// live or next class, the videos they started, their progress, what is due and their attendance per course; a teacher
// their next class, the hand-ins to grade, their students, what needs them and attendance in their last classes. The
// other roles keep their cards in the same look.
async function Home() {
  await connection();
  const viewer = await requireViewer('member');
  // M04b (TP-03): a candidate has only their tests.
  if (viewer.membership?.candidate) redirect('/tests');
  // M19 §6.4: the cards follow what the viewer does here and may do, not a role's name. Whoever oversees or runs
  // courses within a scope (a head of department, a dean) has the department's cards; whoever runs the workspace
  // (`workspace.settings`) its tiles.
  const facts = await getViewerFacts();
  const scope = viewer.membership?.scope;
  const scoped = Boolean(scope && scope.schoolIds.length + scope.departmentIds.length + scope.batchIds.length > 0);
  const admin = viewer.permissions.has('workspace.settings');
  const faculty = facts.teaches;
  const learns = facts.learns && !faculty;
  const oversees = scoped && (viewer.permissions.has('courses.view') || viewer.permissions.has('courses.manage'));
  const [summary, offerings, continueLearning, planRequests, unread, today, dueSoon, toGrade, recent, engagement] =
    await Promise.all([
      admin || learns || faculty ? getHomeSummary() : null,
      admin ? listMyOfferings(1, {}) : null,
      learns ? listContinueLearning() : [],
      faculty ? listPlanRequests() : [],
      unreadCount(),
      learns || faculty || oversees || admin ? listTodaysLiveSessions() : [],
      learns ? listDueSoon() : [],
      faculty ? listToGrade() : [],
      faculty ? listRecentClassAttendance() : [],
      getHomeEngagement(),
    ]);
  // A teacher's board needs a course to teach; a head of department who teaches none keeps the department's cards.
  const teaches = faculty && engagement.teaching.length > 0;
  const now = new Date();
  const hour = Number(istHour.format(now));
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const actions = quickActions(viewer, { teaches: faculty, learns: facts.learns, oversees }, engagement.teaching);
  // M19 T7b (J11): at a workspace's address everyone is a student; someone who holds a role here beyond Student is told
  // so, with the way to their own desk on the main site.
  const member = viewer.membership;
  const teachesHere =
    viewer.learner && member && member.roleNames.length > member.presets.filter((p) => p === 'student').length;
  const school = viewer.workspace;
  return (
    <div className="grid gap-4.5">
      {teachesHere && school && (
        <div className="bg-brand-soft flex flex-wrap items-center gap-3 rounded-2xl py-2 pr-2.5 pl-5">
          <p className="min-w-0 flex-1 text-[0.9375rem] font-medium">
            You teach at {school.name}. This is what your students see.
          </p>
          <Button asChild className="rounded-full">
            <a href={new URL(`/switch?w=${school.slug}&next=%2Fhome`, env().APP_URL).href}>Open your teaching desk</a>
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="grid">
          <h1 className="font-display text-[1.75rem] leading-tight">
            {greeting}, {viewer.name.split(' ')[0]}
          </h1>
          <p className="text-muted-foreground text-sm lg:hidden">{formatLongDate(now)}</p>
        </div>
        {actions.length > 0 && <QuickActions actions={actions} />}
      </div>
      {teaches && summary ? (
        <TeacherHome
          summary={summary}
          today={today}
          toGrade={toGrade}
          recent={recent}
          planRequests={planRequests}
          teaching={engagement.teaching}
        />
      ) : learns && summary?.student ? (
        <StudentHome
          student={summary.student}
          today={today}
          continueLearning={continueLearning}
          dueSoon={dueSoon}
          now={now}
        />
      ) : null}
      {teaches && oversees && <DepartmentLow rows={engagement.department} />}
      {viewer.learner && !learns && school && (
        <p className="surface text-muted-foreground p-6 text-sm">
          You have no courses here yet. When {school.name} adds you to one, it will be here.
        </p>
      )}
      {!teaches && !learns && !viewer.learner && (
        <div className="grid items-start gap-4.5 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="grid min-w-0 gap-4.5">
            {summary?.admin && <Tiles admin={summary.admin} />}
            {oversees && <NeedsAttention rows={[]} hod />}
            {oversees && <DepartmentLow rows={engagement.department} />}
            {offerings && offerings.rows.length > 0 && (
              <OfferingList rows={offerings.rows.slice(0, 3)} total={offerings.total} />
            )}
            {summary?.admin?.readiness && <ReadinessChart readiness={summary.admin.readiness} />}
          </div>
          <div className="grid min-w-0 gap-4.5">
            {(oversees || today.length > 0) && <Today rows={today} hod={oversees} />}
            {/* The top bar's bell carries the count too; the boards of students and teachers leave it there. */}
            <Notifications unread={unread} />
            {summary?.admin && <People admin={summary.admin} />}
            {summary?.admin?.readiness && <NeedsSettingUp readiness={summary.admin.readiness} />}
          </div>
        </div>
      )}
    </div>
  );
}

const lowBand = (offeringId: string) => `/courses/${offeringId}/people?band=low&status=active`;
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((100 * part) / whole) : 0);
const classHref = (c: TodayClass) =>
  `/courses/${c.offeringId}/live/${c.id}${c.status === 'live' && c.join ? '/room' : ''}`;

// Three columns from 1280 px: the hero and the first list, then the chart under both, and a column of two cards on
// the right (a long right column lengthens the chart's row, not the hero's); two columns from 1024 px; one below.
function Board({
  hero,
  list,
  side,
  chart,
}: {
  hero: ReactNode;
  list: ReactNode;
  side: [ReactNode, ReactNode];
  chart: ReactNode;
}) {
  return (
    <div className="grid gap-4.5 lg:grid-cols-2 xl:grid-cols-[minmax(0,0.82fr)_minmax(0,1fr)_minmax(0,1.02fr)] xl:grid-rows-[auto_1fr]">
      {hero}
      {list}
      <div className="grid content-start gap-4.5 lg:col-span-2 lg:grid-cols-2 xl:col-span-1 xl:row-span-2 xl:grid-cols-1 xl:grid-rows-[auto_1fr]">
        {side}
      </div>
      {chart}
    </div>
  );
}

function StudentHome({
  student,
  today,
  continueLearning,
  dueSoon,
  now,
}: {
  student: NonNullable<HomeSummary['student']>;
  today: TodayClass[];
  continueLearning: ContinueRow[];
  dueSoon: DueSoonRow[];
  now: Date;
}) {
  const next = today.find((c) => c.join && c.status === 'live') ?? today.find((c) => c.join);
  const later = today.filter((c) => c.join && c !== next).length;
  const done = Math.min(student.completed, student.published);
  const started = Math.min(student.started, student.published - done);
  return (
    <Board
      hero={
        next ? (
          <Hero
            href={classHref(next)}
            newTab={next.status === 'live'}
            badge={next.status === 'live' ? 'Live now' : `Next class · ${formatTime(next.scheduledStart)}`}
            title={next.title}
            detail={`${next.offeringTitle}. ${
              next.status === 'live'
                ? `Started at ${formatTime(next.scheduledStart)}. Tap to join; the class opens in a new tab.`
                : `${formatTime(next.scheduledStart)} to ${formatTime(next.scheduledEnd)} today.`
            }${later > 0 ? ` ${later} more ${later === 1 ? 'class' : 'classes'} later today.` : ''}`}
          />
        ) : (
          <Hero
            href="/courses"
            badge="Today"
            title="No live classes today"
            detail="Your courses, their lessons and tests are in My courses."
          />
        )
      }
      list={
        <Card title="Continue learning" more={{ href: '/courses', label: 'All courses' }} className="xl:min-h-86">
          {continueLearning.length === 0 ? (
            <Empty text="Videos you start appear here, so you can pick up where you left off." />
          ) : (
            <ul className="mt-auto grid gap-3">
              {continueLearning.slice(0, 3).map((row, i) => (
                <li key={row.lessonId}>
                  <Link
                    href={`/courses/${row.offeringId}/content/${row.lessonId}`}
                    className={cn(ROW, 'min-h-17.5 items-center gap-2.5 py-2 pr-3 pl-2')}
                  >
                    <Thumb index={i}>
                      <PlayIcon weight="fill" />
                    </Thumb>
                    <span className="grid min-w-0 flex-1 gap-1.5">
                      <span className="truncate font-medium tracking-[-0.01em]">{row.lessonTitle}</span>
                      <span className="text-muted-foreground flex items-center gap-2 text-sm">
                        <Progress
                          value={row.progressPct}
                          className="h-1.75 max-w-52 flex-1"
                          aria-label={`${Math.floor(row.progressPct)}% watched`}
                        />
                        <span className="tabular-nums">{Math.floor(row.progressPct)}%</span>
                      </span>
                    </span>
                    <Go icon={PlayIcon} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      }
      side={[
        <Meter
          key="progress"
          title="Your progress"
          value={student.published === 0 ? '—' : `${pct(student.completed, student.published)}%`}
          chip={`${count.format(student.courses)} ${student.courses === 1 ? 'course' : 'courses'}`}
          segments={[
            { label: 'Lessons done', value: done },
            { label: 'Started', value: started },
            { label: 'Not started', value: student.published - done - started },
          ]}
          actions={[
            { label: `${count.format(done)}/${count.format(student.published)} lessons done`, href: '/courses' },
            { label: `${count.format(dueSoon.length)} due this week`, href: '#due-soon' },
          ]}
        />,
        <Card key="due" id="due-soon" title="Due soon">
          {dueSoon.length === 0 ? (
            <CaughtUp text="Nothing is due in the next seven days." />
          ) : (
            <ul className="grid gap-3">
              {dueSoon.map((row) => {
                const soon = row.closesAt.getTime() - now.getTime() < DAY_MS;
                return (
                  <CheckRow
                    key={row.id}
                    href={`/courses/${row.offeringId}/assessments/${row.id}`}
                    icon={
                      row.started ? (
                        <CircleHalfIcon weight="fill" className="text-brand" />
                      ) : (
                        <CircleIcon className="text-muted-foreground" />
                      )
                    }
                    title={row.title}
                    detail={`${row.offeringTitle} · ${row.started ? 'in progress' : 'not started'}`}
                    chip={<Chip tone={soon ? 'danger' : 'warning'}>{formatDue(row.closesAt, now)}</Chip>}
                  />
                );
              })}
            </ul>
          )}
        </Card>,
      ]}
      chart={
        <ColumnChart
          title="Your attendance"
          legend={['Attended', 'Classes held']}
          empty="Shown once a live class of yours has its attendance taken."
          columns={student.attendance.map((c) => ({
            key: c.id,
            href: `/courses/${c.id}/live`,
            label: c.code,
            value: c.attended,
            of: c.held,
            note: `${c.code} · ${pct(c.attended, c.held)}%${c.short ? ', below the minimum' : ''}`,
            alert: c.short,
          }))}
        />
      }
    />
  );
}

function TeacherHome({
  summary,
  today,
  toGrade,
  recent,
  planRequests,
  teaching,
}: {
  summary: HomeSummary;
  today: TodayClass[];
  toGrade: ToGradeRow[];
  recent: RecentClass[];
  planRequests: PlanRequestRow[];
  teaching: EngagementCourse[];
}) {
  const taught = new Set(teaching.map((c) => c.id));
  const mine = today.filter((c) => c.join && taught.has(c.offeringId));
  const next = mine.find((c) => c.status === 'live') ?? mine[0];
  const students = teaching.reduce((sum, c) => sum + c.students, 0);
  const scored = teaching.reduce((sum, c) => sum + c.scored, 0);
  const low = teaching.reduce((sum, c) => sum + c.low, 0);
  const lowest = [...teaching].sort((a, b) => b.low - a.low)[0];
  const attention: Attention[] = [
    ...planRequests.map((row) => ({
      key: `plan-${row.id}`,
      href: `/courses/${row.id}/plan`,
      title: 'Publish your course plan',
      detail: `${row.title} · the course has started`,
      tone: 'danger' as const,
      badge: 'Overdue',
    })),
    ...teaching
      .filter((course) => course.low > 0)
      .map((course) => ({
        key: `low-${course.id}`,
        href: lowBand(course.id),
        title: 'Low engagement',
        detail: course.title,
        tone: 'warning' as const,
        badge: `${count.format(course.low)} ${course.low === 1 ? 'student' : 'students'}`,
      })),
  ];
  return (
    <>
      <Board
        hero={
          next ? (
            <Hero
              href={classHref(next)}
              newTab={next.status === 'live'}
              badge={next.status === 'live' ? 'Live now' : `Next class · ${formatTime(next.scheduledStart)}`}
              title={next.title}
              detail={`${next.offeringTitle}. ${
                next.status === 'live'
                  ? 'Your class is running; join it in a new tab and take attendance there.'
                  : `You can start it from ${formatTime(new Date(next.scheduledStart.getTime() - START_EARLY_MS))}; attendance is taken once it begins.`
              }`}
            />
          ) : (
            <Hero
              href="/courses"
              badge="Today"
              title="No classes today"
              detail="Schedule one from a course's Live tab, or use Schedule a class above."
            />
          )
        }
        list={
          <Card title="To grade" id="to-grade" className="xl:min-h-86">
            {toGrade.length === 0 ? (
              <CaughtUp text="No hand-in is waiting for marks." />
            ) : (
              <ul className="mt-auto grid gap-3">
                {toGrade.slice(0, 3).map((row, i) => {
                  const handedIn = row.graded + row.toGrade;
                  return (
                    <li key={row.id}>
                      <Link
                        href={`/courses/${row.offeringId}/assessments/${row.id}/grade?status=to_grade`}
                        className={cn(ROW, 'min-h-17.5 items-center gap-2.5 py-2 pr-3 pl-2')}
                      >
                        <Thumb index={i}>
                          <ClipboardTextIcon />
                        </Thumb>
                        <span className="grid min-w-0 flex-1 gap-1.5">
                          <span className="truncate font-medium tracking-[-0.01em]">{row.title}</span>
                          <span className="text-muted-foreground flex items-center gap-2 text-sm">
                            <Progress
                              value={pct(row.graded, handedIn)}
                              className="h-1.75 max-w-52 flex-1"
                              aria-label={`${pct(row.graded, handedIn)}% graded`}
                            />
                            <span className="whitespace-nowrap tabular-nums">
                              <b className="text-foreground font-semibold">{count.format(row.graded)}</b>/
                              {count.format(handedIn)} graded
                            </span>
                          </span>
                        </span>
                        <Go icon={ArrowRightIcon} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        }
        side={[
          <Meter
            key="students"
            title="Your students"
            value={count.format(students)}
            chip={`${count.format(teaching.length)} ${teaching.length === 1 ? 'course' : 'courses'}`}
            segments={[
              { label: 'Engaged', value: scored - low },
              { label: 'Low', value: low },
              { label: 'Not scored yet', value: students - scored },
            ]}
            actions={[
              lowest && lowest.low > 0
                ? { label: `${count.format(low)} low engagement`, href: lowBand(lowest.id) }
                : { label: scored === 0 ? 'No scores yet' : 'No one low' },
              { label: `${count.format(summary.toGrade ?? 0)} to grade`, href: toGrade[0] ? '#to-grade' : undefined },
            ]}
          />,
          <NeedsAttention key="attention" rows={attention} hod={false} />,
        ]}
        chart={
          <ColumnChart
            title="Attendance per class"
            legend={['Present', 'Marked']}
            empty="Shown once one of your classes has ended and its attendance is worked out."
            columns={recent.map((c) => ({
              key: c.id,
              href: `/courses/${c.offeringId}/live/${c.id}`,
              label: dayMonth.format(c.scheduledStart),
              value: c.present,
              of: c.recorded,
              note: `${c.title} · ${pct(c.present, c.recorded)}%`,
              alert: false,
            }))}
          />
        }
      />
      {teaching.length > 0 && <YourCourses rows={teaching} />}
    </>
  );
}

// One row of a role's most common jobs, each to the page or dialog that does it. A job inside a course asks
// which course when the viewer teaches several. A student's class and lessons are on the board itself.
function quickActions(
  viewer: Viewer,
  does: { teaches: boolean; learns: boolean; oversees: boolean },
  teaching: EngagementCourse[],
): QuickAction[] {
  const actions: QuickAction[] = [];
  const has = (permission: Permission) => viewer.permissions.has(permission);
  const inCourse = (label: string, icon: Icon, path: (id: string) => string): QuickAction | null =>
    teaching.length === 0
      ? null
      : teaching.length === 1
        ? { label, icon, href: path(teaching[0].id) }
        : { label, icon, pick: teaching.map((c) => ({ label: c.title, href: path(c.id) })) };
  if (does.teaches) {
    actions.push(
      ...[
        inCourse('Schedule a class', CalendarPlusIcon, (id) => `/courses/${id}/live?new=schedule`),
        inCourse('New assessment', ClipboardTextIcon, (id) => `/courses/${id}/assessments?new=quiz`),
      ].flatMap((a) => (a ? [a] : [])),
    );
  }
  if (does.learns) actions.push({ label: 'My results', icon: MedalIcon, href: '/results' });
  if (does.oversees && has('reports.view')) {
    actions.push(
      { label: 'Engagement report', icon: ChartBarIcon, href: '/reports/engagement' },
      { label: 'Continuous evaluation', icon: ClipboardTextIcon, href: '/reports/ce' },
      { label: 'Courses you oversee', icon: BooksIcon, href: '/courses' },
    );
  }
  if (has('meetings.host')) actions.push({ label: 'New meeting', icon: UsersThreeIcon, href: '/meetings?new=meeting' });
  if (has('members.manage')) actions.push({ label: 'Add users', icon: UserPlusIcon, href: '/admin/users?new=user' });
  if (has('courses.manage')) {
    actions.push({ label: 'New offering', icon: PlusIcon, href: '/admin/offerings?new=offering' });
  }
  if (has('workspace.settings')) actions.push({ label: 'Settings', icon: GearIcon, href: '/admin/settings' });
  else if (has('members.view') && !has('members.manage')) {
    actions.push({ label: 'Find a user', icon: MagnifyingGlassIcon, href: '/admin/users' });
  }
  return actions.filter((a, i) => actions.findIndex((b) => b.label === a.label) === i);
}

function QuickActions({ actions }: { actions: QuickAction[] }) {
  const pill = `${PILL} h-10 gap-2 px-4 text-sm [&_svg]:size-4.5`;
  return (
    <nav aria-label="Quick actions" className="flex flex-wrap gap-2">
      {actions.map((a) =>
        'href' in a ? (
          <Link key={a.label} href={a.href} className={pill}>
            <span className="grid *:col-start-1 *:row-start-1">
              <a.icon />
              <LinkSpinner className="bg-card" />
            </span>
            {a.label}
          </Link>
        ) : (
          <DropdownMenu key={a.label}>
            <DropdownMenuTrigger asChild>
              <button type="button" className={pill}>
                <a.icon />
                {a.label}
                <CaretDownIcon className="text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-w-80">
              <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">Which course?</DropdownMenuLabel>
              {a.pick.map((p) => (
                <DropdownMenuItem key={p.href} asChild>
                  <Link href={p.href} className="truncate">
                    {p.label}
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      )}
    </nav>
  );
}

// Swaraloka's dark hero: what the viewer's day turns on, as one link.
function Hero({
  href,
  newTab = false,
  badge,
  title,
  detail,
}: {
  href: string;
  newTab?: boolean;
  badge: string;
  title: string;
  detail: string;
}) {
  return (
    <Link
      href={href}
      target={newTab ? '_blank' : undefined}
      className="ink-hero focus-visible:ring-ring/50 relative flex min-h-64 flex-col justify-between gap-10 overflow-hidden rounded-2xl p-5 text-white outline-none focus-visible:ring-[3px] sm:min-h-86"
    >
      <span className="flex items-center justify-between gap-3">
        <span className="bg-card text-foreground flex h-7.5 items-center gap-1.75 rounded-full px-3.5 text-xs font-medium">
          <span className="bg-brand size-1.75 rounded-full" />
          {badge}
        </span>
        <span className="grid size-8.5 place-items-center rounded-full border border-white/45 *:col-start-1 *:row-start-1">
          <ArrowUpRightIcon className="size-4" />
          <LinkSpinner className="bg-foreground" />
        </span>
      </span>
      <span className="grid gap-3">
        <span className="font-display line-clamp-3 text-[2.1875rem] leading-[1.22] text-balance">{title}</span>
        <span className="max-w-80 text-sm leading-normal text-white/70">{detail}</span>
      </span>
    </Link>
  );
}

// A card of Home: its title, then what is on the right of it (a link, a legend), then its body.
function Card({
  title,
  description,
  more,
  aside,
  id,
  className,
  children,
}: {
  title: string;
  description?: string;
  more?: { href: string; label: string };
  aside?: ReactNode;
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-label={title} className={cn('surface flex min-w-0 flex-col gap-4 p-5', className)}>
      <div className="flex min-h-7.5 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 className="font-display text-[1.375rem] leading-tight tracking-[-0.04em]">{title}</h2>
          {description && <p className="text-muted-foreground text-[0.8125rem]">{description}</p>}
        </div>
        {aside}
        {more && (
          <Link href={more.href} className={`${PILL} h-7.5 gap-1.5 pr-3 pl-3.5 text-xs`}>
            {more.label}
            <LinkSpinner />
            <CaretRightIcon className="size-3" />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function Thumb({ index, children }: { index: number; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cn('grid size-12.5 shrink-0 place-items-center rounded-[0.4375rem] [&_svg]:size-5', THUMBS[index % 3])}
    >
      {children}
    </span>
  );
}

// The black round button at the end of a lesson or hand-in row.
function Go({ icon: Glyph }: { icon: Icon }) {
  return (
    <span className="bg-foreground text-background grid size-8.25 shrink-0 place-items-center rounded-full *:col-start-1 *:row-start-1">
      <Glyph weight="fill" className="size-3.5" />
      <LinkSpinner className="bg-foreground" />
    </span>
  );
}

function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        'flex h-7.5 shrink-0 items-center rounded-full px-3.5 text-xs font-semibold whitespace-nowrap',
        tone === 'danger' && 'bg-destructive/10 text-destructive',
        tone === 'warning' && 'bg-warning/10 text-warning',
        tone === 'success' && 'bg-success/10 text-success',
        tone === 'muted' && 'bg-muted text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

// A to-do row of Due soon and Needs attention: what state it is in, what it is, and how urgent.
function CheckRow({
  href,
  icon,
  title,
  detail,
  chip,
  target,
}: {
  href: string;
  icon: ReactNode;
  title: ReactNode;
  detail: ReactNode;
  chip?: ReactNode;
  target?: string;
}) {
  return (
    <li>
      <Link href={href} target={target} className={cn(ROW, 'items-center gap-3.5 px-3.5 py-3.5')}>
        <span className="shrink-0 [&_svg]:size-5">{icon}</span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="line-clamp-2 text-[0.9375rem] font-medium">{title}</span>
          <span className="text-muted-foreground truncate text-[0.8125rem]">{detail}</span>
        </span>
        {chip}
        <LinkSpinner />
      </Link>
    </li>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-muted-foreground text-sm">{text}</p>;
}

function CaughtUp({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="bg-success/10 text-success grid size-9 shrink-0 place-items-center rounded-full">
        <CheckIcon className="size-4" weight="bold" />
      </span>
      <span className="grid text-sm">
        <span className="font-semibold">You&apos;re all caught up</span>
        <span className="text-muted-foreground">{text}</span>
      </span>
    </div>
  );
}

// Swaraloka's progress card: one large number, a bar split into its parts with their names under it, and two pills.
function Meter({
  title,
  value,
  chip,
  segments,
  actions,
}: {
  title: string;
  value: string;
  chip: string;
  segments: [{ label: string; value: number }, { label: string; value: number }, { label: string; value: number }];
  actions: { label: string; href?: string }[];
}) {
  const shown = segments.map((s, i) => ({ ...s, tone: ['bg-brand', 'bg-foreground', 'bg-muted'][i] }));
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  return (
    <section aria-label={title} className="surface flex min-w-0 flex-col p-5">
      <h2 className="font-display min-h-7.5 text-[1.375rem] leading-tight tracking-[-0.04em]">{title}</h2>
      <div className="mt-6 flex items-center justify-between gap-3">
        <span className="font-display text-[2.5rem] leading-none tabular-nums">{value}</span>
        <span className="bg-muted flex h-8 items-center rounded-full px-4 text-xs font-medium">{chip}</span>
      </div>
      <div className="mt-5.5 flex gap-0.75" aria-hidden="true">
        {total === 0 ? (
          <span className="bg-muted h-3 flex-1 rounded-full" />
        ) : (
          shown.map((s) =>
            s.value > 0 ? (
              <span key={s.label} className={cn('h-3 rounded-full', s.tone)} style={{ flexGrow: s.value }} />
            ) : null,
          )
        )}
      </div>
      <dl className="text-muted-foreground mt-2.5 flex justify-between gap-3 text-[0.8125rem]">
        {shown.map((s) => (
          <div key={s.label} className="flex gap-1 last:text-right">
            <dt>{s.label}</dt>
            <dd className="sr-only">{count.format(s.value)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-6 flex gap-1.5">
        {actions.map((a, i) => {
          const className = cn(
            'flex h-12 min-w-0 flex-1 items-center justify-center rounded-full px-3 text-sm font-medium',
            i === 0 ? 'bg-foreground text-background' : 'bg-muted text-foreground',
          );
          return a.href ? (
            <Link
              key={a.label}
              href={a.href}
              className={cn(className, 'focus-visible:ring-ring/50 outline-none focus-visible:ring-[3px]')}
            >
              <span className="truncate">{a.label}</span>
            </Link>
          ) : (
            <span key={a.label} className={className}>
              <span className="truncate">{a.label}</span>
            </span>
          );
        })}
      </div>
    </section>
  );
}

type Column = { key: string; href: string; label: string; value: number; of: number; note: string; alert: boolean };

// Swaraloka's column chart, drawn on the server: each column a pale pill of the total with the part filled inside it,
// lit in saffron with its numbers while pointed at (the `lit` variant). At rest the chart points at the column
// with the lowest share. A screen reader hears each column as its link's name.
function ColumnChart({
  title,
  legend,
  empty,
  columns,
}: {
  title: string;
  legend: [string, string];
  empty: string;
  columns: Column[];
}) {
  const top = Math.max(4, Math.ceil((Math.max(0, ...columns.map((c) => c.of)) * 1.2) / 4) * 4);
  const lowest = columns.reduce<Column | null>(
    (low, c) => (low && low.value * c.of <= c.value * low.of ? low : c),
    null,
  );
  const swatch = (tone: string, label: string) => (
    <span className="flex items-center gap-2">
      <span className={cn('size-4 rounded-[0.25rem]', tone)} />
      {label}
    </span>
  );
  return (
    <Card
      title={title}
      className="lg:col-span-2"
      aside={
        columns.length > 0 && (
          <div className="text-muted-foreground flex items-center gap-5 text-[0.9375rem]">
            {swatch('bg-brand', legend[0])}
            {swatch('bg-brand-soft', legend[1])}
          </div>
        )
      }
    >
      {columns.length === 0 ? (
        <Empty text={empty} />
      ) : (
        <div className="-mx-1 overflow-x-auto px-1">
          <div
            data-chart
            className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 pt-24"
            style={{ minWidth: `${3 + 5 * columns.length}rem` }}
          >
            <ol
              aria-hidden="true"
              className="text-muted-foreground -my-2.5 flex h-[19.25rem] flex-col justify-between text-right text-sm tabular-nums"
            >
              {[4, 3, 2, 1, 0].map((i) => (
                <li key={i}>{count.format((top / 4) * i)}</li>
              ))}
            </ol>
            <div className="relative">
              <div aria-hidden="true" className="absolute inset-x-0 top-0 flex h-72 flex-col justify-between">
                {[4, 3, 2, 1, 0].map((i) => (
                  <span key={i} className="border-border border-t border-dashed" />
                ))}
              </div>
              <ol className="relative flex">
                {columns.map((c, i) => (
                  <li key={c.key} className="min-w-0 flex-1">
                    <Link
                      href={c.href}
                      data-col
                      data-lit={c === lowest || undefined}
                      aria-label={`${c.note}: ${legend[0].toLowerCase()} ${c.value} of ${c.of}`}
                      className="flex flex-col items-center gap-3 rounded-2xl outline-none"
                    >
                      <span className="flex h-72 w-2/3 max-w-20 items-end">
                        <span
                          className={cn(
                            'lit:bg-brand-soft lit:ring-1 lit:ring-brand relative w-full rounded-[1.25rem] transition-colors ring-inset',
                            c.alert ? 'bg-brand-soft' : 'bg-muted',
                          )}
                          style={{ height: `max(${(c.of / top) * 100}%, 2.5rem)` }}
                        >
                          <span
                            className={cn(
                              'lit:bg-brand absolute inset-x-1 bottom-1 rounded-2xl transition-colors',
                              c.alert ? 'bg-brand/60' : 'bg-border',
                            )}
                            style={{ height: `calc((100% - 0.5rem) * ${c.of === 0 ? 0 : c.value / c.of})` }}
                          />
                          <span
                            aria-hidden="true"
                            className={cn(
                              'bg-popover border-border/70 lit:grid shadow-elevated absolute bottom-full z-10 mb-2 hidden w-48 gap-2.5 rounded-xl border px-4 py-3.5',
                              // Narrow columns at the edges keep their numbers inside the card.
                              columns.length > 3 && i === 0
                                ? 'left-0'
                                : columns.length > 3 && i === columns.length - 1
                                  ? 'right-0'
                                  : 'left-1/2 -translate-x-1/2',
                            )}
                          >
                            <span className="text-muted-foreground text-[0.8125rem]">{c.note}</span>
                            {[
                              ['bg-brand', legend[0], c.value],
                              ['bg-brand-soft', legend[1], c.of],
                            ].map(([tone, label, n]) => (
                              <span key={label} className="flex items-center gap-2 text-[0.9375rem]">
                                <span className={cn('size-3 rounded-[0.1875rem]', tone)} />
                                <span className="flex-1">{label}</span>
                                <span className="tabular-nums">{count.format(Number(n))}</span>
                              </span>
                            ))}
                          </span>
                        </span>
                      </span>
                      <span className="text-muted-foreground lit:text-foreground lit:font-medium w-full truncate text-center text-[0.9375rem]">
                        {c.label}
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

// The most urgent first: overdue and closing within a day, then the rest; five rows, the others behind "Show all".
function NeedsAttention({ rows, hod }: { rows: Attention[]; hod: boolean }) {
  const sorted = [...rows].sort((a, b) => Number(b.tone === 'danger') - Number(a.tone === 'danger'));
  const row = (r: Attention) => (
    <CheckRow
      key={r.key}
      href={r.href}
      icon={<WarningCircleIcon weight="fill" className={r.tone === 'danger' ? 'text-destructive' : 'text-warning'} />}
      title={r.title}
      detail={r.detail}
      chip={<Chip tone={r.tone}>{r.badge}</Chip>}
    />
  );
  return (
    <Card title="Needs attention">
      {sorted.length === 0 ? (
        <CaughtUp text={hod ? 'Nothing in your department needs you right now.' : 'Nothing needs you right now.'} />
      ) : (
        <>
          <ul className="grid gap-3">{sorted.slice(0, SHOWN).map(row)}</ul>
          {sorted.length > SHOWN && (
            <details className="group/more">
              <summary className="text-muted-foreground hover:text-foreground cursor-pointer list-none text-xs font-medium group-open/more:hidden">
                Show all {sorted.length}
              </summary>
              <ul className="grid gap-3">{sorted.slice(SHOWN).map(row)}</ul>
            </details>
          )}
        </>
      )}
    </Card>
  );
}

// M10 T7: the courses a teacher teaches now, each with how many students last night's scores put in the low band.
function YourCourses({ rows }: { rows: EngagementCourse[] }) {
  return (
    <Card
      title="Your courses"
      description="Active this term, with last night's engagement."
      more={{ href: '/courses', label: 'All courses' }}
    >
      <ul className="grid gap-3 md:grid-cols-2">
        {rows.slice(0, 6).map((c) => (
          <CheckRow
            key={c.id}
            href={c.low > 0 ? lowBand(c.id) : `/courses/${c.id}`}
            icon={<BooksIcon className="text-muted-foreground" />}
            title={c.title}
            detail={`${count.format(c.students)} active students`}
            chip={
              c.scored === 0 ? (
                <Chip tone="muted">No scores yet</Chip>
              ) : c.low > 0 ? (
                <Chip tone="danger">{count.format(c.low)} low engagement</Chip>
              ) : (
                <Chip tone="success">No one low</Chip>
              )
            }
          />
        ))}
      </ul>
    </Card>
  );
}

// M10 T7: a head of department's five courses with the most students in the low band.
function DepartmentLow({ rows }: { rows: EngagementCourse[] }) {
  return (
    <Card
      title="Most students with low engagement"
      description="The courses you oversee, from last night's scores."
      more={{ href: '/reports/engagement', label: 'Engagement report' }}
    >
      {rows.length === 0 ? (
        <CaughtUp text="No student in your department's courses is in the low band." />
      ) : (
        <ul className="grid gap-3">
          {rows.map((c) => (
            <CheckRow
              key={c.id}
              href={lowBand(c.id)}
              icon={<WarningCircleIcon weight="fill" className="text-destructive" />}
              title={c.title}
              detail={`${count.format(c.students)} active students`}
              chip={<Chip tone="danger">{count.format(c.low)} low engagement</Chip>}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}

// An admin's newest offerings, as the course cards of /courses.
function OfferingList({ rows, total }: { rows: MyOfferingRow[]; total: number }) {
  return (
    <Card
      title="Newest offerings"
      description={`${count.format(total)} in total, newest first.`}
      more={{ href: '/courses', label: 'View all' }}
    >
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((o) => (
          <li key={o.id}>
            <OfferingCard offering={o} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

// M03 T9 (A-70): today's live classes, the running ones first. Joining opens the room in its own tab, like a video
// call (M03b); a head of department opens the class's page, as they only look.
function Today({ rows, hod }: { rows: TodayClass[]; hod: boolean }) {
  const ordered = [...rows.filter((r) => r.status === 'live'), ...rows.filter((r) => r.status !== 'live')];
  return (
    <Card title="Today" description={hod ? "Live classes in your department's courses." : 'Live classes now.'}>
      {ordered.length === 0 ? (
        <Empty text="No live classes today." />
      ) : (
        <ul className="grid gap-3">
          {ordered.map((row) => {
            const live = row.status === 'live';
            const room = live && row.join;
            return (
              <CheckRow
                key={row.id}
                href={classHref(row)}
                target={room ? '_blank' : undefined}
                icon={live ? <PlayIcon weight="fill" className="text-destructive" /> : <CalendarBlankIcon />}
                title={row.title}
                detail={`${row.offeringTitle} · ${formatTime(row.scheduledStart)}–${formatTime(row.scheduledEnd)}`}
                chip={live ? <Chip tone="danger">{room ? 'Join' : 'Now'}</Chip> : undefined}
              />
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function Notifications({ unread }: { unread: number }) {
  return (
    <Card title="Notifications">
      <ul className="grid">
        <CheckRow
          href="/notifications"
          icon={<PageIcon name="notifications" className="size-7" />}
          title={unread === 0 ? 'All caught up' : `${count.format(unread)} unread`}
          detail="Open your notifications"
          chip={unread > 0 ? <Chip tone="danger">{count.format(unread)}</Chip> : undefined}
        />
      </ul>
    </Card>
  );
}

const ADMIN_TILES: {
  href: string;
  label: string;
  icon: PageIconName;
  value: (a: NonNullable<HomeSummary['admin']>) => number;
}[] = [
  { href: '/admin/users', label: 'Users', icon: 'users', value: (a) => a.users },
  {
    href: '/admin/offerings?status=active',
    label: 'Active offerings',
    icon: 'offerings',
    value: (a) => a.activeOfferings,
  },
  { href: '/catalog', label: 'Courses', icon: 'catalog', value: (a) => a.courses },
  { href: '/admin/programs', label: 'Programmes', icon: 'programmes', value: (a) => a.programs },
];

// An admin's four platform counts, each to the page that lists them.
function Tiles({ admin }: { admin: NonNullable<HomeSummary['admin']> }) {
  return (
    <ul className="grid grid-cols-2 gap-4.5 sm:grid-cols-4">
      {ADMIN_TILES.map((t) => (
        <li key={t.label}>
          <Link href={t.href} className="surface-interactive relative flex h-full flex-col gap-3 p-5">
            <span className="flex items-start justify-between gap-2">
              <span className="text-muted-foreground min-h-10 text-[0.8125rem]">{t.label}</span>
              <PageIcon name={t.icon} className="size-7" />
            </span>
            <span className="font-display text-[2.25rem] leading-none tabular-nums">
              {count.format(t.value(admin))}
            </span>
            <LinkSpinner className="absolute right-3 bottom-3" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

type Readiness = NonNullable<NonNullable<HomeSummary['admin']>['readiness']>;

const NEED_TONE: Record<Exclude<OfferingNeed, 'ready'>, Tone> = {
  draft: 'muted',
  no_teacher: 'danger',
  no_students: 'warning',
  no_plan: 'warning',
};
const NEED_FIX: Record<Exclude<OfferingNeed, 'ready'>, string> = {
  draft: 'Activate it when ready',
  no_teacher: 'Assign a teacher',
  no_students: 'Enrol its students',
  no_plan: 'Teacher to publish the plan',
};
const offeringsIn = (term: Readiness['term'], need?: OfferingNeed) =>
  `/admin/offerings?term=${term.id}${need ? `&need=${need}` : ''}`;

// The current term's offerings as columns by the first thing each still needs (each counted once); every column
// opens those offerings. The Ready column is saffron with a level line across the chart.
function ReadinessChart({ readiness }: { readiness: Readiness }) {
  const { term, counts } = readiness;
  const total = OFFERING_NEEDS.reduce((sum, need) => sum + counts[need], 0);
  // About a fifth of headroom above the tallest column keeps its label inside the chart.
  const top = Math.max(4, Math.ceil((Math.max(...OFFERING_NEEDS.map((need) => counts[need])) * 1.2) / 4) * 4);
  const level = `${(counts.ready / top) * 100}%`;
  return (
    <Card
      title="Offerings by readiness"
      description={
        total === 0
          ? 'No offering in this term yet.'
          : `${count.format(counts.ready)} of ${count.format(total)} ready to teach, the rest by what each still needs.`
      }
      aside={
        <Link href={offeringsIn(term)} className={`${PILL} h-7.5 gap-1.5 px-3.5 text-xs`}>
          <CalendarBlankIcon className="size-3.5" />
          {term.code}
          <LinkSpinner />
        </Link>
      }
    >
      <figure className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3">
        <figcaption className="sr-only">The offerings of {term.code} by what each still needs.</figcaption>
        <ol
          aria-hidden="true"
          className="text-muted-foreground -my-2.5 flex h-[14.25rem] flex-col justify-between text-right text-sm tabular-nums"
        >
          {[4, 3, 2, 1, 0].map((i) => (
            <li key={i}>{count.format((top / 4) * i)}</li>
          ))}
        </ol>
        <div className="relative h-52">
          <div aria-hidden="true" className="absolute inset-0 flex flex-col justify-between">
            {[4, 3, 2, 1, 0].map((i) => (
              <span key={i} className="border-border border-t border-dashed" />
            ))}
          </div>
          <span
            aria-hidden="true"
            className="border-brand absolute inset-x-0 border-t-[1.5px]"
            style={{ bottom: level }}
          />
          <ol className="relative grid h-full grid-cols-5 items-end gap-3 sm:gap-5">
            {OFFERING_NEEDS.map((need) => (
              <li key={need} className="relative flex h-full justify-center">
                <Link href={offeringsIn(term, need)} className="flex h-full w-full max-w-20 flex-col justify-end">
                  {need === 'ready' && (
                    <span
                      aria-hidden="true"
                      className="bg-foreground text-background absolute left-1/2 z-10 mb-2 -translate-x-1/2 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap"
                      style={{ bottom: level }}
                    >
                      {count.format(counts.ready)} ready
                    </span>
                  )}
                  <span
                    className={cn('block rounded-[1.25rem]', need === 'ready' ? 'bg-brand' : 'bg-border')}
                    style={{ height: `max(${(counts[need] / top) * 100}%, 0.75rem)` }}
                  />
                  <span className="sr-only">
                    {NEED_LABEL[need]}: {count.format(counts[need])}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </div>
        <span />
        <ol aria-hidden="true" className="grid grid-cols-5 gap-3 text-center text-sm sm:gap-5">
          {OFFERING_NEEDS.map((need) => (
            <li key={need} className={need === 'ready' ? 'font-medium' : 'text-muted-foreground'}>
              {NEED_LABEL[need]}
            </li>
          ))}
        </ol>
      </figure>
    </Card>
  );
}

// The first offerings of the term still missing something, the earliest gap first; each opens where it is fixed.
function NeedsSettingUp({ readiness }: { readiness: Readiness }) {
  const { term, counts, gaps } = readiness;
  const open = OFFERING_NEEDS.reduce((sum, need) => sum + (need === 'ready' ? 0 : counts[need]), 0);
  return (
    <Card
      title="Needs setting up"
      description={open === 0 ? `Every offering in ${term.code} is ready.` : `${count.format(open)} in ${term.code}.`}
      more={open > gaps.length ? { href: offeringsIn(term, gaps[0]?.need), label: 'View all' } : undefined}
    >
      {gaps.length === 0 ? (
        <CaughtUp text="Every offering has a teacher, students and a published plan." />
      ) : (
        <ul className="grid gap-3">
          {gaps.map((g) => (
            <CheckRow
              key={g.id}
              href={g.need === 'draft' || g.need === 'no_teacher' ? offeringsIn(term, g.need) : `/courses/${g.id}`}
              icon={<CircleIcon className="text-muted-foreground" />}
              title={g.title}
              detail={NEED_FIX[g.need]}
              chip={<Chip tone={NEED_TONE[g.need]}>{NEED_LABEL[g.need]}</Chip>}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}

// Who is in the workspace: its members by role (M19: roles are the workspace's own).
function People({ admin }: { admin: NonNullable<HomeSummary['admin']> }) {
  return (
    <Card title="People" description="Members by role." more={{ href: '/admin/users', label: 'All users' }}>
      <ul className="grid gap-2">
        {admin.people.map((p) => (
          <li key={p.id}>
            <Link href={`/admin/users?role=${p.id}`} className={cn(ROW, 'min-h-11 items-center gap-3 px-3.5 py-2')}>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
              <span className="text-sm font-semibold tabular-nums">{count.format(p.count)}</span>
              <LinkSpinner />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
