import { type ReactNode } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  BooksIcon,
  CalendarBlankIcon,
  CalendarPlusIcon,
  CaretDownIcon,
  CaretRightIcon,
  ChartBarIcon,
  CheckIcon,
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
import { z } from 'zod';
import { postNotice } from './actions';
import { TestHome } from './test-home';
import { Field, FieldErrors } from '@/components/action-form';
import { Choice, Several } from '@/components/choice';
import { PageNav } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { RichTextEditor } from '@/components/rich-text-editor';
import { RichTextView } from '@/components/rich-text-view';
import { SidePanel } from '@/components/side-panel';
import { Input } from '@/components/ui/input';
import {
  AreaChart,
  ColumnChart,
  DayCalendar,
  HeatLegend,
  ProgressRing,
  Sparkline,
  StatTile,
  Streak,
} from '@/components/charts';
import { LinkSpinner } from '@/components/link-spinner';
import { NewCourseDialog } from '@/components/new-course-dialog';
import { OfferingCard } from '@/components/offering-card';
import { PageIcon } from '@/components/page-icon';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { SetupLine } from '@/components/setup-line';
import { Welcome } from '@/components/welcome';
import { can } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { listToGrade, type ToGradeRow } from '@/lib/data/assessments';
import { listNotices, type AnnouncementRow } from '@/lib/data/announcements';
import { listContinueLearning } from '@/lib/data/content';
import { listGroups, type GroupRow } from '@/lib/data/groups';
import { getTestHome } from '@/lib/data/test-home';
import { getHomeEngagement, type EngagementCourse } from '@/lib/data/engagement-views';
import {
  getLearningBoard,
  getTeachingBoard,
  getWorkspaceLearning,
  type LearningBoard,
  type TeachingBoard,
  type Week,
  type WeekEvent,
  type WorkspaceLearning,
} from '@/lib/data/home';
import {
  listRecentClassAttendance,
  listTodaysLiveSessions,
  START_EARLY_MS,
  type RecentClass,
  type TodayClass,
} from '@/lib/data/live';
import {
  getHomeSummary,
  listClassLabels,
  listMyOfferings,
  listPlanRequests,
  type ClassLabel,
  type HomeSummary,
  type MyOfferingRow,
  type PlanRequestRow,
  getViewerFacts,
} from '@/lib/data/classroom';
import { getSetupDone } from '@/lib/data/structure';
import { calendarGrid, heatOf, heatScaled, niceTicks } from '@/lib/domain/activity';
import { hrefOn } from '@/lib/domain/modules';
import type { SetupStep } from '@/lib/domain/setup';
import { plainText } from '@/lib/domain/rich-text';
import { wordsFor } from '@/lib/domain/words';
import { istDayKey } from '@/lib/domain/time';
import { cn } from '@/lib/cn';
import { env } from '@/lib/env';
import type { ModuleKey } from '@/lib/schemas/modules';
import type { Permission } from '@/lib/schemas/permissions';
import { OFFERING_NEEDS, type OfferingNeed } from '@/lib/schemas/structure';
import { CLASS_STATE, formatDate, formatDateTime, formatLongDate, formatTime } from '@/lib/format';
import { objectId, page as pageParam } from '@/lib/schemas/common';
import { MAX_NOTICE_GROUPS } from '@/lib/schemas/workspace';

export const metadata: Metadata = { title: 'Dashboard' };

const count = new Intl.NumberFormat('en-IN');
const istHour = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hourCycle: 'h23' });
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const dayMonth = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' });
const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayOf = (day: string) => new Date(`${day}T00:00:00Z`);
const plural = (n: number, one: string, many = `${one}s`) => `${count.format(n)} ${n === 1 ? one : many}`;
const SHOWN = 5;
// A short list on Home shows its first rows and keeps the rest one tap further, so a busy day keeps Home within two
// screens: two of a student's day; one of a teacher's day and one thing waiting on a teacher's phone, where the
// banner is at its tallest while a class is live.
const DAY_SHOWN = 2;
const PHONE_SHOWN = 1;

// FleetYo's outlined pill (as in the top bar): the quick actions, and a card's link in its smaller size.
const PILL =
  'border-input bg-card text-foreground hover:bg-accent focus-visible:ring-ring/50 flex shrink-0 items-center rounded-full border font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px]';
// Swaraloka's rows: a pale box per item inside a card, the whole box the link.
const ROW =
  'border-border/70 bg-muted/50 hover:bg-muted focus-visible:ring-ring/50 group flex rounded-xl border transition-colors outline-none focus-visible:ring-[3px]';

type QuickAction = { label: string; icon: Icon; href: string } | { label: string; icon: Icon; pick: Pick[] };
type Pick = ClassLabel & { href: string };
type Tone = 'danger' | 'warning' | 'success' | 'muted';
type Attention = {
  key: string;
  href: string;
  title: string;
  detail: string;
  tone: 'danger' | 'warning';
  badge: string;
};

// `day`: the day of this week the calendar shows.
const Search = z.object({
  day: z.iso.date().optional().catch(undefined),
  notices: z.literal('1').optional().catch(undefined),
  // A notice in the bell or an e-mail opens the panel.
  notice: objectId.optional().catch(undefined),
  page: pageParam,
});

export default function HomePage({ searchParams }: PageProps<'/home'>) {
  return <Home searchParams={searchParams} />;
}

// The homes in the new look (mock-ups approved 17 Dec 2026, "give the whole app this look"): a welcome beside the
// workspace's building with what the day turns on; a teacher's week, streak and charts; a student's week, streak,
// marks, progress and year; the workspace's learning for whoever runs it. The other roles keep their cards.
async function Home({ searchParams }: { searchParams: PageProps<'/home'>['searchParams'] }) {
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
  // What they look after: a head of department's, or the batches of an institute they are limited to (M23).
  const place = !oversees ? null : scope?.batchIds.length ? 'your batches' : 'your department';
  const on = (key: ModuleKey) => viewerHas(viewer, key);
  const words = wordsFor(viewer.workspace?.kind ?? 'university');
  const { day, notices: all, notice, page } = Search.parse(await searchParams);
  const allNotices = Boolean(all || notice);
  const sends = viewer.permissions.has('notices.send');
  const [
    summary,
    offerings,
    continueLearning,
    planRequests,
    today,
    toGrade,
    recent,
    engagement,
    teachingBoard,
    learningBoard,
    workspace,
    notices,
    groups,
    noticePanel,
    testHome,
    setup,
    labels,
  ] = await Promise.all([
    admin || learns || faculty ? getHomeSummary() : null,
    // M20b: where there are no courses the list is not asked for; it answers "not found" there.
    admin && on('courses') ? listMyOfferings(1, {}) : null,
    learns ? listContinueLearning() : [],
    faculty ? listPlanRequests() : [],
    learns || faculty || oversees || admin ? listTodaysLiveSessions() : [],
    faculty ? listToGrade() : [],
    faculty ? listRecentClassAttendance() : [],
    faculty || oversees ? getHomeEngagement() : { teaching: [], department: [] },
    faculty ? getTeachingBoard() : null,
    learns ? getLearningBoard() : null,
    admin && !faculty && !learns ? getWorkspaceLearning() : null,
    // Whoever sends them knows them: the newest is enough beside the way to post one.
    viewer.workspace ? listNotices({ page: 1, size: sends ? 1 : NOTICES }) : null,
    sends && viewer.permissions.has('members.view') ? listGroups() : [],
    allNotices && viewer.workspace ? listNotices({ page, size: NOTICE_PAGE }) : null,
    // M20b (TST-01): a workspace with only tests has a Home of its own.
    on('tests') && !on('courses') ? getTestHome() : null,
    // M24 (J1): how far a university is set up, for whoever keeps all of it.
    on('structure') && viewer.permissions.has('structure.manage') ? getSetupDone() : null,
    learns || faculty ? listClassLabels() : {},
  ]);
  const noticeCard = notices && (sends || notices.total > 0) && (
    <Notices notices={notices} groups={groups} sends={sends} />
  );
  // A teacher's board needs a course to teach; a head of department who teaches none keeps the department's cards.
  const teaches = faculty && engagement.teaching.length > 0 && teachingBoard !== null;
  const now = new Date();
  const hour = Number(istHour.format(now));
  const greeting = `${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, ${viewer.name.split(' ')[0]}`;
  const does = { teaches: faculty, learns: facts.learns, oversees };
  const actions = quickActions(viewer, does, engagement.teaching, labels, setup);
  const panel = noticePanel && (
    <SidePanel title="Notices" description={viewer.workspace?.name} closeHref="/home">
      {noticePanel.rows.length === 0 && <p className="text-muted-foreground text-sm">No notices yet.</p>}
      {noticePanel.rows.map((post) => (
        <article key={post.id} className="grid gap-2 border-b pb-5 last:border-0">
          <h3 className="text-base font-semibold">{post.title}</h3>
          <p className="text-muted-foreground text-sm">
            {post.author} · {formatDateTime(post.createdAt)}
          </p>
          {post.body && <RichTextView doc={post.body} />}
        </article>
      ))}
      {noticePanel.total > NOTICE_PAGE && (
        <PageNav
          shown={noticePanel.rows.length}
          total={noticePanel.total}
          page={page}
          pageSize={NOTICE_PAGE}
          query={{ notices: '1' }}
          path="/home"
        />
      )}
    </SidePanel>
  );
  if (testHome) {
    return (
      <>
        <TestHome data={testHome} viewer={viewer} greeting={greeting} notices={noticeCard} />
        {panel}
      </>
    );
  }
  // M19 T7b (J11): at a workspace's address everyone is a student; someone who holds a role here beyond Student is told
  // so, with the way to their own desk on the main site.
  const member = viewer.membership;
  const teachesHere =
    viewer.learner && member && member.roleNames.length > member.presets.filter((p) => p === 'student').length;
  const school = viewer.workspace;
  const week = teachingBoard?.week ?? learningBoard?.week;
  const shown = day && week?.days.includes(day) ? day : istDayKey(now);
  const hero = teaches
    ? on('live')
      ? teacherHero(today, engagement.teaching, greeting)
      : { eyebrow: formatLongDate(now), title: greeting, text: 'What is waiting for you and how your students do.' }
    : learns && learningBoard
      ? studentHero(today, continueLearning[0], greeting)
      : { eyebrow: formatLongDate(now), title: greeting };
  return (
    <div className="grid grid-cols-1 gap-4">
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
      <Welcome
        scene={school?.kind ?? 'individual'}
        name={school?.name}
        eyebrow={hero.eyebrow}
        title={hero.title}
        text={hero.text}
      >
        {hero.go && (
          <Button asChild className="h-10.5 rounded-full px-5 pointer-coarse:h-11">
            <Link href={hero.go.href} target={hero.go.newTab ? '_blank' : undefined}>
              {hero.go.label}
            </Link>
          </Button>
        )}
        {learns && (
          <Button asChild variant="outline" className="bg-card h-10.5 rounded-full px-5 pointer-coarse:h-11">
            <Link href="/courses">My courses</Link>
          </Button>
        )}
        {actions.length > 0 && <QuickActions actions={actions} />}
      </Welcome>
      {can(viewer, 'courses.create', {}) && !on('structure') && !facts.teaches && !facts.learns && (
        <section className="surface flex flex-wrap items-center gap-4 p-5">
          <PageIcon name="course" className="size-11" />
          <div className="min-w-0 flex-1 basis-60">
            <h2 className="text-base font-semibold">Create your first course</h2>
            <p className="text-muted-foreground text-sm">Give it a name. Everything else can wait.</p>
          </div>
          <NewCourseDialog
            trigger={
              <Button>
                <PlusIcon /> New course
              </Button>
            }
          />
        </section>
      )}
      {setup && <SetupLine done={setup} />}
      {(teaches || learns || viewer.learner) && Boolean(notices?.total) && noticeCard}
      {teaches && teachingBoard ? (
        <TeacherBoard
          board={teachingBoard}
          shown={shown}
          now={now}
          teaching={engagement.teaching}
          labels={labels}
          toGrade={toGrade}
          planRequests={planRequests}
          recent={on('live') ? recent : null}
        />
      ) : learns && learningBoard ? (
        <StudentBoard
          board={learningBoard}
          labels={labels}
          student={summary?.student ?? null}
          shown={shown}
          now={now}
          live={on('live')}
        />
      ) : null}
      {teaches && place && on('engagement') && <PlaceLow rows={engagement.department} place={place} />}
      {(teaches || learns || viewer.learner) && notices?.total === 0 && noticeCard}
      {viewer.learner && !learns && school && (
        <p className="surface text-muted-foreground p-6 text-sm">
          You have no courses here yet. When {school.name} adds you to one, it will be here.
        </p>
      )}
      {!teaches && !learns && !viewer.learner && (
        <>
          {summary?.admin && (
            <Tiles
              admin={summary.admin}
              members={workspace?.members ?? []}
              courses={on('courses')}
              structure={on('structure')}
              people={words.peoplePage}
              may={viewer.permissions}
            />
          )}
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
            <div className="grid min-w-0 gap-4">
              {noticeCard}
              {workspace && <WorkspaceLearningCards learning={workspace} today={istDayKey(now)} />}
              {place && <NeedsAttention rows={[]} place={place} />}
              {place && on('engagement') && <PlaceLow rows={engagement.department} place={place} />}
              {offerings && offerings.rows.length > 0 && (
                <OfferingList
                  rows={offerings.rows.slice(0, 3)}
                  total={offerings.total}
                  structure={on('structure')}
                  noTeacher={words.noTeacher}
                />
              )}
            </div>
            <div className="grid min-w-0 gap-4">
              {on('live') && (oversees || today.length > 0) && <Today rows={today} place={place} />}
              {summary?.admin && <People admin={summary.admin} opens={viewer.permissions.has('members.view')} />}
              {on('structure') && summary?.admin?.readiness && <NeedsSettingUp readiness={summary.admin.readiness} />}
              {on('structure') && summary?.admin?.readiness && <ReadinessChart readiness={summary.admin.readiness} />}
            </div>
          </div>
        </>
      )}
      {panel}
    </div>
  );
}

// How many notices Home shows, and its panel a page.
const NOTICES = 3;
const NOTICE_PAGE = 10;

// M20 (SMP-14, §4.10): the workspace's notices, newest first; whoever may send one posts it here, to everyone or to
// some groups (shown only while "Some groups" is chosen, by CSS; the server checks either way).
function Notices({
  notices,
  groups,
  sends,
}: {
  notices: { rows: AnnouncementRow[]; total: number };
  groups: GroupRow[];
  sends: boolean;
}) {
  return (
    <Card
      // A student meets a notice open; whoever posts them opens it on a phone to post one.
      fold={sends}
      title="Notices"
      aside={
        sends && (
          <FormDialog
            trigger={
              <Button size="sm" variant="outline">
                Post a notice
              </Button>
            }
            icon={<PageIcon name="notifications" className="size-8" />}
            title="Post a notice"
            description="They find it on their Home, in the bell and by e-mail."
            action={postNotice}
            submitLabel="Post notice"
            successMessage="Posted. Everyone it is for is being told."
          >
            <div className="group/notice grid gap-5">
              <Choice
                name="to"
                label="To"
                options={[
                  { value: 'everyone', label: 'Everyone' },
                  ...(groups.length > 0 ? [{ value: 'groups', label: 'Some groups', flag: true }] : []),
                ]}
                defaultValue="everyone"
              />
              {groups.length > 0 && (
                <div className="hidden group-has-[[data-flag]:is(:checked,[data-state=checked])]/notice:block">
                  <Several
                    name="groupIds[]"
                    label="Groups"
                    hint={`Up to ${MAX_NOTICE_GROUPS}.`}
                    optional
                    options={groups.map((g) => ({
                      value: g.id,
                      label: g.name,
                      detail: `${g.people} ${g.people === 1 ? 'student' : 'students'}`,
                    }))}
                  />
                </div>
              )}
              <Field name="title" label="Title">
                <Input name="title" required minLength={3} maxLength={120} autoComplete="off" />
              </Field>
              <div className="grid gap-2">
                <span className="text-sm font-medium">Message</span>
                <RichTextEditor name="body" label="Message" placeholder="Write the notice…" />
                <FieldErrors name="body" />
              </div>
            </div>
          </FormDialog>
        )
      }
    >
      {notices.rows.length === 0 ? (
        <Empty text="No notices yet. Post one to tell every student at once." />
      ) : (
        <ul className="grid divide-y">
          {notices.rows.map((post) => (
            <li key={post.id} className="py-3 first:pt-0 last:pb-0">
              <Link href="/home?notices=1" scroll={false} className="group grid min-w-0 gap-0.5">
                <span className="text-[0.9375rem] font-semibold group-hover:underline">{post.title}</span>
                <span className="text-muted-foreground line-clamp-2 text-sm">{plainText(post.body)}</span>
                <span className="text-muted-foreground mt-0.5 text-[0.8125rem]">
                  {post.author} · {formatDateTime(post.createdAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {notices.total > notices.rows.length && (
        <Link href="/home?notices=1" scroll={false} className="more-link justify-self-start">
          See all {notices.total} notices
        </Link>
      )}
    </Card>
  );
}

type Hero = {
  eyebrow: string;
  title: string;
  text?: string;
  go?: { label: string; href: string; newTab?: boolean };
};

const labelOf = (labels: Record<string, ClassLabel>, course: { id: string; title: string }): ClassLabel =>
  labels[course.id] ?? { course: course.title, group: null };
const lowBand = (offeringId: string) => `/courses/${offeringId}/people?band=low&status=active`;
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((100 * part) / whole) : 0);
const classHref = (c: TodayClass) =>
  `/courses/${c.offeringId}/live/${c.id}${c.status === 'live' && c.join ? '/room' : ''}`;

// A teacher's day turns on their next class; joining a live one opens the room in its own tab (M03b).
function teacherHero(today: TodayClass[], teaching: EngagementCourse[], eyebrow: string): Hero {
  const taught = new Set(teaching.map((c) => c.id));
  const mine = today.filter((c) => c.join && taught.has(c.offeringId));
  const next = mine.find((c) => c.status === 'live') ?? mine[0];
  if (!next) {
    return {
      eyebrow,
      title: 'No classes today',
      text: 'Your week, what is waiting for you and your students are below.',
    };
  }
  const live = next.status === 'live';
  return {
    eyebrow,
    title: live ? `${next.title} is live` : `${next.title} at ${formatTime(next.scheduledStart)}`,
    text: live
      ? `${next.offeringTitle}. Join it and take attendance there.`
      : `${next.offeringTitle}. You can start it from ${formatTime(new Date(next.scheduledStart.getTime() - START_EARLY_MS))}.`,
    go: { label: live ? 'Join the class' : 'Open the class', href: classHref(next), newTab: live },
  };
}

// A student's: a class that is live, else the lesson they stopped in, else their next class today.
function studentHero(
  today: TodayClass[],
  lesson: { lessonId: string; offeringId: string; lessonTitle: string; progressPct: number } | undefined,
  eyebrow: string,
): Hero {
  const live = today.find((c) => c.join && c.status === 'live');
  if (live) {
    return {
      eyebrow,
      title: `${live.title} is live`,
      text: `${live.offeringTitle}. The class opens in a new tab.`,
      go: { label: 'Join', href: classHref(live), newTab: true },
    };
  }
  if (lesson) {
    return {
      eyebrow,
      title: lesson.lessonTitle,
      text: `You are ${Math.floor(lesson.progressPct)}% through it. Finish it to keep your streak.`,
      go: { label: 'Continue', href: `/courses/${lesson.offeringId}/content/${lesson.lessonId}` },
    };
  }
  const next = today.find((c) => c.join);
  return next
    ? {
        eyebrow,
        title: `${next.title} at ${formatTime(next.scheduledStart)}`,
        text: `${next.offeringTitle}, today.`,
        go: { label: 'Open the class', href: classHref(next) },
      }
    : { eyebrow, title: 'Nothing is due today', text: 'Your courses, their lessons and tests are in My courses.' };
}

function TeacherBoard({
  board,
  shown,
  now,
  teaching,
  labels,
  toGrade,
  planRequests,
  recent,
}: {
  board: TeachingBoard;
  shown: string;
  now: Date;
  teaching: EngagementCourse[];
  labels: Record<string, ClassLabel>;
  toGrade: ToGradeRow[];
  planRequests: PlanRequestRow[];
  // The last classes; null in a workspace without live classes.
  recent: RecentClass[] | null;
}) {
  const waiting = [
    ...toGrade.slice(0, 3).map((row) => ({
      key: `grade-${row.id}`,
      n: row.toGrade,
      what: row.toGrade === 1 ? 'answer to mark' : 'answers to mark',
      label: labels[row.offeringId],
      detail: row.title,
      note: row.title,
      href: `/courses/${row.offeringId}/assessments/${row.id}/grade?status=to_grade`,
    })),
    ...planRequests.map((row) => ({
      key: `plan-${row.id}`,
      n: 1,
      what: 'course plan to publish',
      label: labels[row.id],
      detail: `${row.title} · the course has started`,
      note: 'the course has started',
      href: `/courses/${row.id}/plan`,
    })),
    ...teaching
      .filter((course) => course.low > 0)
      .map((course) => ({
        key: `low-${course.id}`,
        n: course.low,
        what: course.low === 1 ? 'student with low engagement' : 'students with low engagement',
        label: labels[course.id],
        detail: course.title,
        note: null,
        href: lowBand(course.id),
      })),
  ];
  const wait = (w: (typeof waiting)[number]) => (
    <li key={w.key}>
      <Link href={w.href} className={cn(ROW, 'items-center gap-3.5 border-0 px-3 py-2.5')}>
        <b className="bg-card grid size-9.5 shrink-0 place-items-center rounded-xl text-[1.0625rem] font-semibold tabular-nums">
          {count.format(w.n)}
        </b>
        <span className="grid min-w-0 flex-1">
          <span className="text-[0.9375rem] font-semibold">{w.what}</span>
          <span className={cn('text-muted-foreground truncate text-[0.8125rem]', w.label && 'leading-tight')}>
            {w.label ? w.label.course : w.detail}
          </span>
          {w.label && (
            <span className="text-muted-foreground text-[0.8125rem] leading-tight">
              {[w.label.group, w.note].filter(Boolean).join(' · ')}
            </span>
          )}
        </span>
        <CaretRightIcon className="size-4 shrink-0" />
      </Link>
    </li>
  );
  const most = Math.max(1, ...board.learners.counts);
  const todayIndex = board.week.days.indexOf(board.week.today);
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="grid min-w-0 gap-4">
        <Card title="Your week" aside={<KindKey kinds={recent ? ['class', 'test', 'meeting'] : ['test']} />}>
          <DayStrip week={board.week} shown={shown} />
          <div className="max-sm:hidden">
            <DayTimeline events={eventsOn(board.week, shown)} now={shown === board.week.today ? now : null} />
          </div>
          <div className="flex flex-col gap-4 sm:hidden">
            <DayList
              events={eventsOn(board.week, shown).filter((e) => shown !== board.week.today || e.end > now)}
              today={shown === board.week.today}
              first={PHONE_SHOWN}
            />
          </div>
        </Card>
        <Card
          fold
          title="Students learning"
          aside={<span className="text-muted-foreground text-xs">Last 10 weeks</span>}
        >
          <AreaChart
            values={board.learners.counts}
            labels={[0, 4, 9].map((i): [number, string] => [i, dayMonth.format(dayOf(board.learners.weeks[i] ?? ''))])}
            ticks={niceTicks(most)}
            label="Students who learned in your courses each week, over the last 10 weeks"
            width={520}
            height={210}
          />
        </Card>
        {recent && (
          <Card
            fold
            title="Attendance per class"
            aside={<span className="text-muted-foreground text-xs">Present</span>}
          >
            {recent.length === 0 ? (
              <Empty text="Shown once one of your classes has ended and its attendance is worked out." />
            ) : (
              <ColumnChart
                values={recent.map((c) => pct(c.present, c.recorded))}
                labels={recent.map((c) => dayMonth.format(c.scheduledStart))}
                max={100}
                unit="%"
                highlight={recent.length - 1}
                label="The share of students present in each of your last classes"
              />
            )}
          </Card>
        )}
      </div>
      <div className="grid min-w-0 gap-4">
        <Card
          fold
          title="Teaching streak"
          aside={<span className="text-muted-foreground text-xs">Best: {plural(board.streak.best, 'week')}</span>}
        >
          <Streak
            value={board.streak.current}
            unit="week"
            note={recent ? 'in a row with a class held or work marked' : 'in a row with work marked'}
            dots={board.dots}
          />
        </Card>
        <Card title="Waiting for you">
          {waiting.length === 0 ? (
            <CaughtUp text="Nothing is waiting for you." />
          ) : (
            <div className="grid gap-2">
              <ul className="grid gap-2">{waiting.slice(0, PHONE_SHOWN).map(wait)}</ul>
              {waiting.length > PHONE_SHOWN && (
                <details data-slot="fold" className="group/more">
                  <summary className="list-none sm:hidden [&::-webkit-details-marker]:hidden">
                    <span className="more-link">
                      {count.format(Math.min(waiting.length, SHOWN) - PHONE_SHOWN)} more waiting
                      <CaretDownIcon
                        aria-hidden="true"
                        className="size-4 transition-transform group-open/more:rotate-180"
                      />
                    </span>
                  </summary>
                  <ul className="grid gap-2 max-sm:pt-2">{waiting.slice(PHONE_SHOWN, SHOWN).map(wait)}</ul>
                </details>
              )}
            </div>
          )}
        </Card>
        <Card fold title="Hand-ins" aside={<span className="text-muted-foreground text-xs">This week</span>}>
          {board.handIns.every((n) => !n) ? (
            <Empty text="Nothing handed in yet this week." />
          ) : (
            <ColumnChart
              values={board.handIns}
              labels={board.week.days.map((d) => weekday.format(dayOf(d)))}
              max={niceTicks(Math.max(1, ...board.handIns.map((n) => n ?? 0))).at(-1) ?? 1}
              highlight={todayIndex >= 0 ? todayIndex : undefined}
              label="Hand-ins in your courses each day this week"
            />
          )}
        </Card>
        <Card fold title="Your courses" more={{ href: '/courses', label: 'All courses' }}>
          <ul className="grid gap-3.5">
            {teaching.slice(0, 6).map((c) => {
              const learned = board.learnedThisWeek[c.id] ?? 0;
              const { course, group } = labelOf(labels, c);
              return (
                <li key={c.id}>
                  <Link
                    href={c.low > 0 ? lowBand(c.id) : `/courses/${c.id}`}
                    className="group flex flex-wrap items-center gap-x-3.5 gap-y-2"
                  >
                    <ProgressRing
                      value={pct(learned, c.students)}
                      size={54}
                      label={`${learned} of ${c.students} students learned this week`}
                    />
                    <span className="grid min-w-0 flex-1 basis-40 gap-0.5">
                      <span className="truncate text-[0.9375rem] font-semibold group-hover:underline">{course}</span>
                      <span className="text-muted-foreground text-[0.8125rem]">
                        {group && `${group} · `}
                        {plural(c.students, 'student')} · {count.format(learned)} learned this week
                      </span>
                    </span>
                    {c.low > 0 && <Chip tone="danger">{count.format(c.low)} low engagement</Chip>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
    </div>
  );
}

// One page on a computer, two columns; on a phone one, in the order of the mock-up: the streak first, then the week,
// the courses, the marks and the year.
function StudentBoard({
  board,
  labels,
  student,
  shown,
  now,
  live,
}: {
  board: LearningBoard;
  labels: Record<string, ClassLabel>;
  student: HomeSummary['student'];
  shown: string;
  now: Date;
  live: boolean;
}) {
  const ahead = eventsOn(board.week, shown).filter((e) => shown !== board.week.today || e.end > now);
  const learnedToday = board.dots.some((d) => d.today && d.done);
  const attendance = student?.attendance.filter((c) => c.held > 0) ?? [];
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
      <div className="grid min-w-0 gap-4 max-lg:contents">
        <Card
          fold
          title="This week"
          aside={<KindKey kinds={live ? ['class', 'test'] : ['test']} />}
          className="max-lg:order-2"
        >
          <DayStrip week={board.week} shown={shown} />
          <DayList events={ahead} today={shown === board.week.today} first={DAY_SHOWN} />
        </Card>
        <Card
          fold
          title="Your marks"
          aside={<span className="text-muted-foreground text-xs">Last tests, out of 100</span>}
          className="max-lg:order-4"
        >
          {board.marks.length === 0 ? (
            <Empty text="Your marks show here once a teacher publishes a test's results." />
          ) : (
            <ColumnChart
              values={board.marks.map((m) => m.pct)}
              labels={board.marks.map((m) => (m.title.length > 12 ? `${m.title.slice(0, 11)}…` : m.title))}
              max={100}
              highlight={board.marks.length - 1}
              label="Your percentage in each of your last tests whose results are out"
            />
          )}
        </Card>
        {attendance.length > 0 && (
          <Card
            closed
            title="Your attendance"
            aside={<span className="text-muted-foreground text-xs">Live classes attended</span>}
            className="max-lg:order-6"
          >
            <ColumnChart
              values={attendance.map((c) => pct(c.attended, c.held))}
              labels={attendance.map((c) => c.code)}
              max={100}
              unit="%"
              label="The share of live classes you attended in each course"
            />
            {attendance.some((c) => c.short) && (
              <p className="text-destructive text-[0.8125rem] font-medium">
                Below the minimum in{' '}
                {attendance
                  .filter((c) => c.short)
                  .map((c) => c.code)
                  .join(', ')}
                .
              </p>
            )}
          </Card>
        )}
      </div>
      <div className="grid min-w-0 gap-4 max-lg:contents">
        <Card
          title="Your streak"
          aside={<span className="text-muted-foreground text-xs">Best: {plural(board.streak.best, 'day')}</span>}
          className="max-lg:order-1"
        >
          <Streak
            value={board.streak.current}
            unit="day"
            note={learnedToday ? 'You learned today.' : `One lesson today makes it ${board.streak.current + 1}.`}
            dots={board.dots}
          />
        </Card>
        <Card fold title="How far you are" more={{ href: '/courses', label: 'All courses' }} className="max-lg:order-3">
          {board.courses.length === 0 ? (
            <Empty text="Your courses show here once you are in one." />
          ) : (
            <ul className="grid gap-3.5">
              {board.courses.map((c) => {
                const share = pct(c.done, c.published);
                const { course, group } = labelOf(labels, c);
                return (
                  <li key={c.id}>
                    <Link href={`/courses/${c.id}/content`} className="group flex items-center gap-3.5">
                      <ProgressRing
                        value={share}
                        size={56}
                        tone={share === 100 ? 'green' : 'brand'}
                        text={share === 100 ? 'Done' : undefined}
                        label={`${c.done} of ${c.published} lessons done`}
                      />
                      <span className="grid min-w-0 gap-0.5">
                        <span className="truncate text-[0.9375rem] font-semibold group-hover:underline">{course}</span>
                        <span className="text-muted-foreground text-[0.8125rem]">
                          {group && `${group} · `}
                          {c.published === 0
                            ? 'No lessons published yet'
                            : `${count.format(c.done)} of ${plural(c.published, 'lesson')}`}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
      <Card closed title="Your year" aside={<HeatLegend />} className="max-lg:order-5 lg:col-span-2">
        <Scroller min="min-w-[46rem]">
          <DayCalendar
            grid={calendarGrid(board.week.today, 52)}
            heatOf={(d) => heatOf(board.days[d] ?? 0, d in board.days)}
            titleOf={(d) => `${formatDate(dayOf(d))}: ${d in board.days ? 'learned' : 'nothing'}`}
            label="The days you learned in the last year"
            cell={15}
            gap={4.6}
          />
        </Scroller>
        <p className="text-muted-foreground flex flex-wrap gap-x-7 gap-y-1 text-[0.8125rem]">
          <span>
            <b className="text-foreground">{plural(board.learnedDays, 'day')}</b> learned
          </span>
          <span>
            <b className="text-foreground">{plural(board.hours, 'hour')}</b> of lessons and classes
          </span>
          {board.bestMonth && (
            <span>
              <b className="text-foreground">{monthName.format(dayOf(`${board.bestMonth}-01`))}</b> was your best month
            </span>
          )}
        </p>
      </Card>
    </div>
  );
}

// Whoever runs the workspace: how many learned each day, and the year day by day.
function WorkspaceLearningCards({ learning, today }: { learning: WorkspaceLearning; today: string }) {
  const last = learning.daily.length - 1;
  return (
    <>
      <Card
        fold
        title="Learning each day"
        aside={
          <span className="text-muted-foreground text-xs">
            {plural(learning.learnersToday, 'person', 'people')} today · last 12 weeks
          </span>
        }
      >
        <AreaChart
          values={learning.daily.map((d) => d.learners)}
          labels={[0, 28, 56, last].map((i): [number, string] => [
            i,
            dayMonth.format(dayOf(learning.daily[i]?.day ?? today)),
          ])}
          ticks={niceTicks(Math.max(1, ...learning.daily.map((d) => d.learners)))}
          label="People who learned in this workspace each day over the last 12 weeks"
          height={150}
        />
      </Card>
      <Card fold title="Day by day" aside={<HeatLegend />}>
        <Scroller min="min-w-[40rem]">
          <DayCalendar
            grid={calendarGrid(today, 40)}
            heatOf={(d) => heatScaled(learning.days[d] ?? 0, learning.busiest)}
            titleOf={(d) => `${formatDate(dayOf(d))}: ${plural(learning.days[d] ?? 0, 'person', 'people')}`}
            label="People who learned in this workspace on each day of the last 40 weeks"
          />
        </Scroller>
        <p className="text-muted-foreground text-[0.8125rem]">
          <b className="text-foreground">{plural(learning.streak.current, 'day')}</b> in a row with someone learning ·
          best {plural(learning.streak.best, 'day')}
        </p>
      </Card>
    </>
  );
}

// Too narrow for the whole calendar (a phone), it scrolls, and opens at today's end.
function Scroller({ min, children }: { min: string; children: ReactNode }) {
  return (
    <div className="overflow-x-auto [direction:rtl]">
      <div className={cn('[direction:ltr]', min)}>{children}</div>
    </div>
  );
}

// An admin's counts, each to the page that lists them for whoever may open it, else the number alone; people with their
// last 12 weeks. Open classes and programmes are the academic structure's.
function Tiles({
  admin,
  members,
  courses,
  structure,
  people,
  may,
}: {
  admin: NonNullable<HomeSummary['admin']>;
  members: number[];
  courses: boolean;
  structure: boolean;
  people: string;
  may: ReadonlySet<Permission>;
}) {
  const looks = may.has('courses.manage') || may.has('courses.view');
  const tiles = [
    { href: '/people', opens: may.has('members.view'), label: people, value: admin.users },
    ...(structure ? [{ href: '/classes', opens: looks, label: 'Open classes', value: admin.activeOfferings }] : []),
    ...(courses
      ? [
          structure
            ? { href: '/catalog', opens: looks || may.has('courses.create'), label: 'Courses', value: admin.courses }
            : { href: '/courses', opens: true, label: 'Courses', value: admin.courses },
        ]
      : []),
    ...(structure
      ? [
          {
            href: '/structure/programmes',
            opens: may.has('structure.manage'),
            label: 'Programmes',
            value: admin.programs,
          },
        ]
      : []),
  ];
  return (
    <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {tiles.map((t) => {
        const tile = (
          <StatTile
            label={t.label}
            value={count.format(t.value)}
            trend={
              t.href === '/people' && members.some((n) => n > 0) ? (
                <Sparkline values={members} label="Members over the last 12 weeks" />
              ) : undefined
            }
          />
        );
        return (
          <li key={t.label}>
            {t.opens ? (
              <Link href={t.href} className="block rounded-[1.25rem] hover:[&>section]:ring-2">
                {tile}
              </Link>
            ) : (
              tile
            )}
          </li>
        );
      })}
    </ul>
  );
}

// The week's calendar: a kind's colour is the chart colour in its order (class, test, meeting).
const KIND_DOT = { class: 'bg-chart-1', test: 'bg-chart-2', meeting: 'bg-chart-3' } as const;
const KIND_TINT = { class: 'bg-chart-1/12', test: 'bg-chart-2/12', meeting: 'bg-chart-3/12' } as const;
const KIND_NAME = { class: 'Class', test: 'Test', meeting: 'Meeting' } as const;
type Kind = WeekEvent['kind'];

const eventsOn = (week: Week, day: string) => week.events.filter((e) => istDayKey(e.start) === day);

function KindKey({ kinds }: { kinds: Kind[] }) {
  return (
    <span className="text-muted-foreground flex gap-3.5 text-xs">
      {kinds.map((k) => (
        <span key={k} className="flex items-center gap-1.5">
          <i className={cn('size-2.5 rounded-[3px]', KIND_DOT[k])} />
          {KIND_NAME[k]}
        </span>
      ))}
    </span>
  );
}

// Monday to Sunday, each a link that shows that day; dots for what it holds.
function DayStrip({ week, shown }: { week: Week; shown: string }) {
  return (
    <ol className="grid grid-cols-7 gap-1.5" aria-label="This week">
      {week.days.map((day) => {
        const kinds = [...new Set(eventsOn(week, day).map((e) => e.kind))];
        const on = day === shown;
        return (
          <li key={day}>
            <Link
              href={`/home?day=${day}`}
              scroll={false}
              replace
              aria-current={on ? 'date' : undefined}
              className={cn(
                'grid justify-items-center gap-0.5 rounded-xl pt-2 pb-1.5',
                on ? 'bg-foreground text-background' : 'bg-muted/70 hover:bg-muted',
              )}
            >
              <span className={cn('text-xs', !on && 'text-muted-foreground')}>{weekday.format(dayOf(day))}</span>
              <b className="text-[1.0625rem] font-semibold tabular-nums">{Number(day.slice(8))}</b>
              <span className="flex h-1.5 gap-0.5">
                {kinds.map((k) => (
                  <i key={k} className={cn('size-1.5 rounded-full', KIND_DOT[k])} />
                ))}
              </span>
              <span className="sr-only">
                {kinds.length > 0 ? kinds.map((k) => KIND_NAME[k]).join(', ') : 'nothing'}
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

// A live class opens its room; everything else opens its own page.
const eventLink = (e: WeekEvent) => (e.live && e.kind === 'class' ? `${e.href}/room` : e.href);

// A day's events as a short list: a student's day, and a teacher's on a phone, where the day against its hours
// would be taller than the page allows.
function DayList({ events, today, first }: { events: WeekEvent[]; today: boolean; first: number }) {
  const row = (e: WeekEvent) => (
    <li key={e.id} className="bg-muted/70 flex items-center gap-3 rounded-2xl px-3 py-2.5">
      <i className={cn('h-8.5 w-1 shrink-0 rounded-full', KIND_DOT[e.kind])} />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-[0.9375rem] font-semibold">{e.title}</span>
        <span className="text-muted-foreground truncate text-[0.8125rem]">
          {formatTime(e.start)} · {e.detail}
        </span>
      </span>
      <Button
        asChild
        size="sm"
        variant={e.live ? 'default' : 'outline'}
        className="h-9 rounded-full px-4 pointer-coarse:h-11"
      >
        <Link href={eventLink(e)} target={e.live ? '_blank' : undefined}>
          {e.live ? 'Join' : 'Open'}
        </Link>
      </Button>
    </li>
  );
  return (
    <>
      {events.length === 0 ? (
        <Empty text={today ? 'Nothing more today.' : 'Nothing on this day.'} />
      ) : (
        <ul className="grid gap-2">{events.slice(0, first).map(row)}</ul>
      )}
      {events.length > first && (
        <details className="group/more">
          <summary className="more-link list-none [&::-webkit-details-marker]:hidden">
            {count.format(events.length - first)} more on this day
            <CaretDownIcon aria-hidden="true" className="size-4 transition-transform group-open/more:rotate-180" />
          </summary>
          <ul className="grid gap-2 pt-2">{events.slice(first).map(row)}</ul>
        </details>
      )}
    </>
  );
}

const HOUR_PX = 44;
const hoursOf = (at: Date) => {
  const [h = 0, m = 0] = clock.format(at).split(':').map(Number);
  return h + m / 60;
};
const hourName = (h: number) => `${h % 12 || 12} ${h < 12 || h === 24 ? 'AM' : 'PM'}`;

// A day's events against its hours, two side by side where they overlap, and a red line at now on today.
function DayTimeline({ events, now }: { events: WeekEvent[]; now: Date | null }) {
  if (events.length === 0) return <Empty text="Nothing on this day." />;
  const spans = events.map((e) => {
    const from = hoursOf(e.start);
    return { e, from, to: istDayKey(e.end) === istDayKey(e.start) ? Math.max(from + 0.5, hoursOf(e.end)) : 24 };
  });
  // The hours round the day's events, at least six of them.
  const first = Math.max(0, Math.floor(Math.min(...spans.map((s) => s.from))) - 1);
  const until = Math.min(24, Math.max(Math.ceil(Math.max(...spans.map((s) => s.to))) + 1, first + 6));
  const from = Math.max(0, Math.min(first, until - 6));
  const span = until - from;
  const at = (h: number) => `${((h - from) / span) * 100}%`;
  const overlaps = (a: (typeof spans)[number], b: (typeof spans)[number]) => a !== b && a.from < b.to && b.from < a.to;
  const laneEnd = [0, 0];
  const placed = spans.map((s) => {
    const lane = laneEnd[0] <= s.from ? 0 : 1;
    laneEnd[lane] = s.to;
    return { ...s, lane, shared: spans.some((o) => overlaps(s, o)) };
  });
  const nowAt = now ? hoursOf(now) : null;
  return (
    // An hour is 44 px, but the day is at most ten of them tall, and less on a narrow phone.
    <div
      className="relative mt-2 mb-2"
      style={{ height: `min(${span * HOUR_PX}px, ${10 * HOUR_PX}px, ${span * 9}vw)` }}
    >
      {Array.from({ length: span + 1 }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="absolute inset-x-0 flex items-center gap-2.5"
          style={{ top: at(from + i) }}
        >
          <span className="text-muted-foreground w-11.5 text-right text-xs">{hourName(from + i)}</span>
          <span className="flex-1 border-t" />
        </div>
      ))}
      {placed.map(({ e, from: start, to, lane, shared }) => (
        <Link
          key={e.id}
          href={eventLink(e)}
          target={e.live ? '_blank' : undefined}
          className={cn(
            'absolute flex flex-col justify-center overflow-hidden rounded-xl py-1.5 pr-3 pl-4.5 hover:brightness-95',
            KIND_TINT[e.kind],
          )}
          style={{
            top: `calc(${at(start)} + 2px)`,
            height: `max(26px, calc(${((to - start) / span) * 100}% - 4px))`,
            left: shared && lane === 1 ? 'calc(3.5rem + (100% - 3.5rem) / 2 + 2px)' : '3.5rem',
            width: shared ? 'calc((100% - 3.5rem) / 2 - 2px)' : 'calc(100% - 3.5rem)',
          }}
        >
          <i className={cn('absolute inset-y-2 left-1.75 w-1 rounded-full', KIND_DOT[e.kind])} />
          <span className="truncate text-sm font-semibold">
            {e.title}
            {e.live && ' · live now'}
          </span>
          <span className="text-muted-foreground truncate text-xs">
            {formatTime(e.start)}
            {e.kind !== 'test' && ` to ${formatTime(e.end)}`} · {e.detail}
          </span>
        </Link>
      ))}
      {nowAt !== null && nowAt >= from && nowAt <= until && (
        <div
          aria-label={now ? `Now, ${formatTime(now)}` : undefined}
          className="border-destructive absolute right-0 left-12.5 border-t-2"
          style={{ top: at(nowAt) }}
        >
          <i className="bg-destructive absolute -top-1.5 -left-1.5 size-2.5 rounded-full" />
        </div>
      )}
    </div>
  );
}

// One row of a role's most common jobs, each to the page or dialog that does it. A job inside a course asks
// which course when the viewer teaches several. A student's class and lessons are on the board itself. A university still
// being set up (`setup`) is offered nobody to add before there is a batch to put them in, nor a class before there is
// a batch, a term and a course for it.
function quickActions(
  viewer: Viewer,
  does: { teaches: boolean; learns: boolean; oversees: boolean },
  teaching: EngagementCourse[],
  labels: Record<string, ClassLabel>,
  setup: Record<SetupStep, boolean> | null,
): QuickAction[] {
  const actions: QuickAction[] = [];
  const has = (permission: Permission) => viewer.permissions.has(permission);
  const on = (key: ModuleKey) => viewerHas(viewer, key);
  const inCourse = (label: string, icon: Icon, path: (id: string) => string): QuickAction | null =>
    teaching.length === 0
      ? null
      : teaching.length === 1
        ? { label, icon, href: path(teaching[0].id) }
        : { label, icon, pick: teaching.map((c) => ({ ...labelOf(labels, c), href: path(c.id) })) };
  if (does.teaches) {
    actions.push(
      ...[
        on('live') ? inCourse('Schedule a class', CalendarPlusIcon, (id) => `/courses/${id}/live?new=schedule`) : null,
        on('assessments')
          ? inCourse('New assessment', ClipboardTextIcon, (id) => `/courses/${id}/assessments?new=quiz`)
          : null,
      ].flatMap((a) => (a ? [a] : [])),
    );
  }
  if (does.learns && hrefOn('/results', viewer.workspace?.modules ?? []))
    actions.push({ label: 'My results', icon: MedalIcon, href: '/results' });
  if (does.oversees && has('reports.view')) {
    actions.push(
      ...(on('engagement') ? [{ label: 'Engagement report', icon: ChartBarIcon, href: '/reports/engagement' }] : []),
      ...(on('evaluation') ? [{ label: 'Continuous evaluation', icon: ClipboardTextIcon, href: '/reports/ce' }] : []),
      { label: 'Courses you oversee', icon: BooksIcon, href: '/courses' },
    );
  }
  if (has('meetings.host')) actions.push({ label: 'New meeting', icon: UsersThreeIcon, href: '/meetings?new=meeting' });
  if (can(viewer, 'members.manage', {})) {
    if (!setup || setup.intakes) {
      actions.push({ label: 'Add people', icon: UserPlusIcon, href: '/people?new=people' });
    }
  } else if (has('batches.manage') && on('batches') && !on('structure')) {
    // M23: whoever looks after some batches adds nobody to the workspace, only students to those.
    actions.push({ label: 'Add students', icon: UserPlusIcon, href: '/batches' });
  }
  if (has('courses.manage') && on('structure') && (!setup || (setup.intakes && setup.terms && setup.courses))) {
    actions.push({ label: 'New class', icon: PlusIcon, href: '/classes?new=class' });
  }
  if (has('workspace.settings')) actions.push({ label: 'Settings', icon: GearIcon, href: '/settings' });
  else if (has('members.view') && !has('members.manage')) {
    actions.push({ label: 'Find a person', icon: MagnifyingGlassIcon, href: '/people' });
  }
  return actions.filter((a, i) => actions.findIndex((b) => b.label === a.label) === i);
}

function QuickActions({ actions }: { actions: QuickAction[] }) {
  const pill = `${PILL} h-10 gap-2 pointer-coarse:h-11 px-4 text-sm [&_svg]:size-4.5`;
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
                  <Link href={p.href}>
                    <span className="grid min-w-0">
                      <span className="truncate">{p.course}</span>
                      {p.group && <span className="text-muted-foreground text-xs">{p.group}</span>}
                    </span>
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

// A card of Home: its title, then what is on the right of it (a link, a legend), then its body. `fold`: on a phone it
// starts closed, as a `Section` does. `closed`: it starts closed on every screen, for the lowest card of a column that
// would take Home past two screens (UX-22); what is beside the title then waits inside with the body.
function Card({
  title,
  description,
  more,
  aside,
  fold = false,
  closed = false,
  id,
  className,
  children,
}: {
  title: string;
  description?: string;
  more?: { href: string; label: string };
  aside?: ReactNode;
  fold?: boolean;
  closed?: boolean;
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  const name = (
    <div className="min-w-0">
      <h2 className="font-semibold">{title}</h2>
      {description && <p className="text-muted-foreground text-[0.8125rem]">{description}</p>}
    </div>
  );
  const beside = (
    <>
      {aside}
      {more && (
        <Link href={more.href} className="more-link">
          {more.label}
          <LinkSpinner />
        </Link>
      )}
    </>
  );
  if (fold || closed) {
    return (
      <section id={id} aria-label={title} className={cn('surface relative min-w-0 px-5 py-4 sm:p-5', className)}>
        <details data-slot={closed ? undefined : 'fold'} className="group/fold">
          <summary
            className={cn(
              'flex min-h-7.5 cursor-pointer list-none items-center justify-between gap-3 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden',
              !closed && 'sm:pointer-events-none sm:pr-48',
            )}
          >
            {name}
            <CaretDownIcon
              aria-hidden="true"
              className={cn(
                'text-muted-foreground size-4 shrink-0 transition-transform group-open/fold:rotate-180',
                !closed && 'sm:hidden',
              )}
            />
          </summary>
          <div className="flex min-w-0 flex-col gap-4 pt-4">
            {(aside || more) && (
              <div
                className={cn(
                  'flex flex-wrap items-center gap-x-3 gap-y-2',
                  !closed && 'sm:absolute sm:top-5 sm:right-5 sm:min-h-7.5',
                )}
              >
                {beside}
              </div>
            )}
            {children}
          </div>
        </details>
      </section>
    );
  }
  return (
    <section id={id} aria-label={title} className={cn('surface flex min-w-0 flex-col gap-4 p-5', className)}>
      <div className="flex min-h-7.5 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {name}
        {beside}
      </div>
      {children}
    </section>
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

// The most urgent first: overdue and closing within a day, then the rest; five rows, the others behind "Show all".
function NeedsAttention({ rows, place }: { rows: Attention[]; place: string | null }) {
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
        <CaughtUp text={place ? `Nothing in ${place} needs you right now.` : 'Nothing needs you right now.'} />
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

// M10 T7: the five courses of their department, or of their batches, with the most students in the low band.
function PlaceLow({ rows, place }: { rows: EngagementCourse[]; place: string }) {
  return (
    <Card
      title="Most students with low engagement"
      description="The courses you oversee, from last night's scores."
      more={{ href: '/reports/engagement', label: 'Engagement report' }}
    >
      {rows.length === 0 ? (
        <CaughtUp text={`No student of ${place} is in the low band.`} />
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

// An admin's newest courses, or a university's newest classes, as the course cards of /courses.
function OfferingList({
  rows,
  total,
  structure,
  noTeacher,
}: {
  rows: MyOfferingRow[];
  total: number;
  structure: boolean;
  noTeacher: string;
}) {
  return (
    <Card
      closed
      title={structure ? 'Newest classes' : 'Newest courses'}
      description={`${count.format(total)} in total, newest first.`}
      more={{ href: '/courses', label: 'View all' }}
    >
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((o) => (
          <li key={o.id}>
            <OfferingCard offering={o} structure={structure} noTeacher={noTeacher} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

// M03 T9 (A-70): today's live classes, the running ones first. Joining opens the room in its own tab, like a video
// call (M03b); a head of department opens the class's page, as they only look.
function Today({ rows, place }: { rows: TodayClass[]; place: string | null }) {
  const ordered = [...rows.filter((r) => r.status === 'live'), ...rows.filter((r) => r.status !== 'live')];
  return (
    <Card title="Today" description={place ? `Live classes in ${place}.` : undefined}>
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

type Readiness = NonNullable<NonNullable<HomeSummary['admin']>['readiness']>;

const NEED_TONE: Record<Exclude<OfferingNeed, 'ready'>, Tone> = {
  no_teacher: 'danger',
  draft: 'muted',
  no_students: 'warning',
  no_plan: 'warning',
};
const classesIn = (term: Readiness['term'], need?: OfferingNeed) =>
  `/classes?term=${term.id}${need ? `&state=${need}` : ''}`;

// The term's classes as columns by the first thing each still needs (each counted once); every column opens
// those classes. The Ready column is saffron with a level line across the chart.
function ReadinessChart({ readiness }: { readiness: Readiness }) {
  const { term, counts } = readiness;
  const total = OFFERING_NEEDS.reduce((sum, need) => sum + counts[need], 0);
  // About a fifth of headroom above the tallest column keeps its label inside the chart.
  const top = Math.max(4, Math.ceil((Math.max(...OFFERING_NEEDS.map((need) => counts[need])) * 1.2) / 4) * 4);
  const level = `${(counts.ready / top) * 100}%`;
  return (
    <Card
      closed
      title="Classes by readiness"
      description={`${count.format(counts.ready)} of ${count.format(total)} ready to teach.`}
      aside={
        <Link href={classesIn(term)} className={`${PILL} h-7.5 gap-1.5 px-3.5 text-xs`}>
          <CalendarBlankIcon className="size-3.5" />
          {term.name}
          <LinkSpinner />
        </Link>
      }
    >
      <figure className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3">
        <figcaption className="sr-only">The classes of {term.name} by what each still needs.</figcaption>
        <ol
          aria-hidden="true"
          className="text-muted-foreground -my-2.5 flex h-[8.25rem] flex-col justify-between text-right text-sm tabular-nums"
        >
          {[4, 3, 2, 1, 0].map((i) => (
            <li key={i}>{count.format((top / 4) * i)}</li>
          ))}
        </ol>
        <div className="relative h-28">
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
                <Link href={classesIn(term, need)} className="flex h-full w-full max-w-20 flex-col justify-end">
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
                    {CLASS_STATE[need]}: {count.format(counts[need])}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </div>
        <span />
        <ol aria-hidden="true" className="grid grid-cols-5 gap-3 text-center text-xs leading-tight sm:gap-5">
          {OFFERING_NEEDS.map((need) => (
            <li key={need} className={need === 'ready' ? 'font-medium' : 'text-muted-foreground'}>
              {CLASS_STATE[need]}
            </li>
          ))}
        </ol>
      </figure>
    </Card>
  );
}

// The first classes of the term still missing something, the earliest gap first; each opens where it is fixed.
function NeedsSettingUp({ readiness }: { readiness: Readiness }) {
  const { term, counts, gaps } = readiness;
  const open = OFFERING_NEEDS.reduce((sum, need) => sum + (need === 'ready' ? 0 : counts[need]), 0);
  // The page of classes shows one gap or every class: where there are several gaps, every class.
  const [need, another] = OFFERING_NEEDS.filter((one) => one !== 'ready' && counts[one] > 0);
  return (
    <Card
      fold
      title="Needs setting up"
      description={open === 0 ? 'Every class is ready.' : `${count.format(open)} ${open === 1 ? 'class' : 'classes'}`}
      more={open > gaps.length ? { href: classesIn(term, another ? undefined : need), label: 'View all' } : undefined}
    >
      {gaps.length === 0 ? (
        <CaughtUp text="Every class has a teacher, students and a published plan." />
      ) : (
        <ul className="grid gap-3">
          {gaps.map((g) => (
            <CheckRow
              key={g.id}
              href={
                g.need === 'draft' || g.need === 'no_teacher'
                  ? `${classesIn(term, g.need)}&class=${g.id}`
                  : `/courses/${g.id}`
              }
              icon={<CircleIcon className="text-muted-foreground" />}
              title={g.course.title}
              detail={[g.batch, g.section].filter(Boolean).join(' ') || g.course.code}
              chip={<Chip tone={NEED_TONE[g.need]}>{CLASS_STATE[g.need]}</Chip>}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}

// Who is in the workspace: its members by role (M19: roles are the workspace's own).
// `opens`: whether the viewer may open People, which each role leads to.
function People({ admin, opens }: { admin: NonNullable<HomeSummary['admin']>; opens: boolean }) {
  return (
    <Card
      fold
      title="People"
      description="Members by role."
      more={opens ? { href: '/people', label: 'Everyone' } : undefined}
    >
      <ul className="grid grid-cols-2 gap-2">
        {admin.people
          .filter((p) => p.count > 0)
          .map((p) => {
            const row = (
              <>
                <span className="min-w-0 flex-1 text-sm leading-tight font-medium">{p.name}</span>
                <span className="text-sm font-semibold tabular-nums">{count.format(p.count)}</span>
              </>
            );
            return (
              <li key={p.id}>
                {opens ? (
                  <Link
                    href={`/people?role=${p.id}`}
                    className={cn(ROW, 'min-h-9 items-center gap-2 px-3 py-1.5 pointer-coarse:min-h-11')}
                  >
                    {row}
                    <LinkSpinner />
                  </Link>
                ) : (
                  <span className="flex items-center gap-2 px-3 py-1.5">{row}</span>
                )}
              </li>
            );
          })}
      </ul>
    </Card>
  );
}
