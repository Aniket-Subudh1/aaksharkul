import type { ReactNode } from 'react';
import Link from 'next/link';
import { CalendarBlankIcon, CheckIcon, ClockIcon, EyeIcon, PlusIcon } from '@phosphor-icons/react/ssr';
import { ColumnChart, ProgressRing, Sparkline, StatTile } from '@/components/charts';
import { DateTile } from '@/components/date-tile';
import { PageIcon } from '@/components/page-icon';
import { Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Welcome } from '@/components/welcome';
import type { Viewer } from '@/lib/auth/session';
import { cn } from '@/lib/cn';
import type { TestDay, TestHome as Data } from '@/lib/data/test-home';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { formatDuration, formatLongDate, formatPct, formatWindow, ordinal } from '@/lib/format';

// M20b (TST-01, J1 step 2, J7; mock-ups approved 20 Dec 2026): Home where there are only tests. Whoever runs tests sees
// what runs now, what waits for marks or for its results to go out, what comes next, and the last averages; whoever
// takes them sees the next test, large, then those to come, their series, their last results and the month's tests.
// Nothing says "course".

type Staff = Extract<Data, { side: 'staff' }>;
type Student = Extract<Data, { side: 'student' }>;

const row = 'flex min-h-14 items-center gap-3.5 border-t py-2.5 first:border-t-0';
const minutes = (min: number | null) => (min ? formatDuration(min * 60) : 'No time limit');

function List({ children }: { children: ReactNode }) {
  return <ul className="grid">{children}</ul>;
}

export function TestHome({
  data,
  viewer,
  greeting,
  notices,
}: {
  data: Data;
  viewer: Viewer;
  greeting: string;
  notices: ReactNode;
}) {
  return data.side === 'staff' ? (
    <StaffHome data={data} viewer={viewer} greeting={greeting} notices={notices} />
  ) : (
    <StudentHome data={data} viewer={viewer} greeting={greeting} notices={notices} />
  );
}

function StaffHome({
  data,
  viewer,
  greeting,
  notices,
}: {
  data: Staff;
  viewer: Viewer;
  greeting: string;
  notices: ReactNode;
}) {
  const now = new Date();
  const toMark = data.toMark.reduce((sum, test) => sum + test.toGrade, 0);
  const running = data.open[0];
  const text =
    [
      running && `${running.title} is running now.`,
      toMark > 0 && `${toMark} answer${toMark === 1 ? '' : 's'} wait for your marks.`,
    ]
      .filter(Boolean)
      .join(' ') ||
    (data.coming[0]
      ? `Next: ${data.coming[0].title}, ${formatWindow(data.coming[0].opensAt, data.coming[0].closesAt)}.`
      : undefined);
  const school = viewer.workspace;
  const last = data.averages.at(-1);
  return (
    <div className="grid grid-cols-1 gap-4">
      <Welcome
        scene={school?.kind ?? 'individual'}
        name={school?.name}
        eyebrow={formatLongDate(now)}
        title={greeting}
        text={text}
      >
        {data.canCreate && (
          <Button asChild className="h-10.5 rounded-full px-5 pointer-coarse:h-11">
            <Link href="/tests?new=written_test" scroll={false}>
              <PlusIcon /> New test
            </Link>
          </Button>
        )}
        <Button asChild variant="outline" className="bg-card h-10.5 rounded-full px-5 pointer-coarse:h-11">
          <Link href="/tests/bank">Question bank</Link>
        </Button>
      </Welcome>
      {data.tests === 0 ? (
        <FirstTest canCreate={data.canCreate} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatTile label="Running now" value={String(data.open.length)} />
            <StatTile label="Answers to mark" value={String(toMark)} />
            <StatTile label="Results to publish" value={String(data.toPublish.length)} />
            <StatTile
              label="Average score"
              value={last ? formatPct(last.pct) : '—'}
              trend={
                data.averages.length > 1 && (
                  <Sparkline values={data.averages.map((a) => a.pct)} label="Average score of the last tests" />
                )
              }
            />
          </div>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
            <div className="grid min-w-0 gap-4">
              <Section
                icon={<PageIcon name="live" className="size-8" />}
                title="Running now"
                description="Open to those it is given to"
              >
                {data.open.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No test is open now.</p>
                ) : (
                  <List>
                    {data.open.map((test) => (
                      <li key={test.id} className={row}>
                        <div className="grid min-w-0 flex-1">
                          <Link href={`/tests/${test.id}/edit`} className="truncate font-medium hover:underline">
                            {test.title}
                          </Link>
                          <span className="text-muted-foreground text-sm">
                            {formatWindow(test.opensAt, test.closesAt)} · {test.handedIn} handed in
                          </span>
                        </div>
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/tests/${test.id}/monitor`}>
                            <EyeIcon /> Watch
                          </Link>
                        </Button>
                      </li>
                    ))}
                  </List>
                )}
              </Section>
              <Section
                icon={<PageIcon name="week" className="size-8" />}
                title="Coming next"
                description="Published, or still drafts"
                action={
                  <Button asChild variant="ghost" size="sm">
                    <Link href="/tests">All tests</Link>
                  </Button>
                }
              >
                {data.coming.length === 0 ? (
                  <p className="text-muted-foreground text-sm">Nothing is planned yet.</p>
                ) : (
                  <List>
                    {data.coming.map((test) => (
                      <li key={test.id} className={row}>
                        <DateTile date={test.opensAt} tone="plan" />
                        <div className="grid min-w-0 flex-1">
                          <Link href={`/tests/${test.id}/edit`} className="truncate font-medium hover:underline">
                            {test.title}
                          </Link>
                          <span className="text-muted-foreground text-sm">
                            {formatWindow(test.opensAt, test.closesAt)} · {minutes(test.durationMin)}
                          </span>
                        </div>
                        <Badge variant={test.state === 'draft' ? 'secondary' : 'success'}>
                          {test.state === 'draft' ? 'Draft' : 'Published'}
                        </Badge>
                      </li>
                    ))}
                  </List>
                )}
              </Section>
            </div>
            <div className="grid min-w-0 gap-4">
              <Section
                icon={<PageIcon name="marks" className="size-8" />}
                title="To mark"
                description="Written and code answers"
              >
                {data.toMark.length === 0 ? (
                  <p className="text-muted-foreground text-sm">Nothing waits for your marks.</p>
                ) : (
                  <List>
                    {data.toMark.map((test) => (
                      <li key={test.id} className={row}>
                        <span className="w-10 text-2xl font-semibold tracking-tight tabular-nums">{test.toGrade}</span>
                        <span className="min-w-0 flex-1 truncate">{test.title}</span>
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/tests/${test.id}/grade`}>Mark</Link>
                        </Button>
                      </li>
                    ))}
                  </List>
                )}
              </Section>
              {data.toPublish.length > 0 && (
                <Section
                  icon={<PageIcon name="results" className="size-8" />}
                  title="Results to publish"
                  description="Closed and all marked"
                >
                  <List>
                    {data.toPublish.map((test) => (
                      <li key={test.id} className={row}>
                        <div className="grid min-w-0 flex-1">
                          <span className="truncate font-medium">{test.title}</span>
                          <span className="text-muted-foreground text-sm">All {test.handedIn} hand-ins are marked</span>
                        </div>
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/tests/${test.id}/results`}>See results</Link>
                        </Button>
                      </li>
                    ))}
                  </List>
                </Section>
              )}
              {data.averages.length > 1 && (
                <Section
                  icon={<PageIcon name="chart" className="size-8" />}
                  title={`Average score, last ${data.averages.length} tests`}
                  description="Out of each test’s marks"
                >
                  <ColumnChart
                    values={data.averages.map((a) => a.pct)}
                    labels={data.averages.map((a) => a.title)}
                    max={100}
                    highlight={data.averages.length - 1}
                    unit="%"
                    label={`Average score of the last tests: ${data.averages.map((a) => `${a.title} ${formatPct(a.pct)}`).join(', ')}`}
                  />
                </Section>
              )}
            </div>
          </div>
        </>
      )}
      {notices}
    </div>
  );
}

function FirstTest({ canCreate }: { canCreate: boolean }) {
  const steps = [
    ['Name it and pick a time', 'Unit Test 1, Sunday 10:00 AM to 1:00 PM'],
    ['Add questions', 'Type them, or take them from the question bank'],
    ['Choose who takes it', 'Everyone, a group, chosen students, or a link'],
    ['Publish', 'Your students are told by e-mail and in the app'],
  ];
  return (
    <Section
      icon={<PageIcon name="tests" className="size-8" />}
      title="Make your first test"
      description="It takes a name and a time."
      action={
        canCreate && (
          <Button asChild>
            <Link href="/tests?new=written_test" scroll={false}>
              <PlusIcon /> New test
            </Link>
          </Button>
        )
      }
    >
      <ol className="grid">
        {steps.map(([title, line], i) => (
          <li key={title} className={row}>
            <span className="text-muted-foreground grid size-7 shrink-0 place-items-center rounded-full border-2 text-sm font-bold">
              {i + 1}
            </span>
            <span className="grid">
              <span className="font-medium">{title}</span>
              <span className="text-muted-foreground text-sm">{line}</span>
            </span>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function StudentHome({
  data,
  viewer,
  greeting,
  notices,
}: {
  data: Student;
  viewer: Viewer;
  greeting: string;
  notices: ReactNode;
}) {
  const now = new Date();
  const next = data.open[0] ?? data.coming[0];
  const today = istDayKey(now);
  const tomorrow = istDayKey(new Date(now.getTime() + 86_400_000));
  const when = next && istDayKey(next.opensAt);
  const school = viewer.workspace;
  return (
    <div className="grid grid-cols-1 gap-4">
      <Welcome
        scene={school?.kind ?? 'individual'}
        name={school?.name}
        eyebrow={
          !next
            ? formatLongDate(now)
            : next.state === 'open'
              ? 'Open now'
              : when === today
                ? 'Your next test · today'
                : when === tomorrow
                  ? 'Your next test · tomorrow'
                  : 'Your next test'
        }
        title={next ? next.title : greeting}
        text={
          next ? (
            <span className="flex flex-wrap gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <CalendarBlankIcon className="size-4.5" /> {formatWindow(next.opensAt, next.closesAt)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ClockIcon className="size-4.5" /> {minutes(next.durationMin)} · {next.questions} questions
              </span>
            </span>
          ) : (
            'No test is planned for you yet. Your teacher’s tests appear here.'
          )
        }
      >
        {next && (
          <Button asChild className="h-10.5 rounded-full px-5 pointer-coarse:h-11">
            <Link href={`/tests/${next.id}`}>Open</Link>
          </Button>
        )}
        {next && when === tomorrow && (
          <span className="text-up inline-flex items-center gap-1.5 text-sm font-medium">
            <CheckIcon className="size-4" /> You are signed in here, so you will not wait for a code tomorrow.
          </span>
        )}
      </Welcome>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="grid min-w-0 gap-4">
          {data.series.map((series) => (
            <Section
              key={series.id}
              icon={<PageIcon name="trophy" className="size-8" />}
              title={series.title}
              description={
                series.mine
                  ? `Your place after ${series.mine.released} test${series.mine.released === 1 ? '' : 's'}`
                  : 'Your place shows once a result is out'
              }
              action={
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/tests/series/${series.id}`}>Open series</Link>
                </Button>
              }
            >
              {series.mine && (
                <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    [formatPct(series.mine.overallPct), 'Overall'],
                    [
                      series.mine.rank ? `${series.mine.rank}` : '—',
                      `Place, of ${series.mine.of.toLocaleString('en-IN')}`,
                    ],
                    [`${series.mine.taken} of ${series.mine.released}`, 'Tests taken'],
                    [series.mine.bestPct === null ? '—' : formatPct(series.mine.bestPct), 'Best'],
                  ].map(([value, label]) => (
                    <div key={label} className="bg-muted/60 rounded-xl px-3 py-2.5">
                      <dd className="text-[1.375rem] font-semibold tracking-tight tabular-nums">{value}</dd>
                      <dt className="text-muted-foreground text-[0.8125rem]">{label}</dt>
                    </div>
                  ))}
                </dl>
              )}
              {series.mine && series.mine.recent.length > 1 && (
                <div className="flex items-center gap-3 rounded-xl border px-3.5 py-2.5">
                  <Sparkline values={series.mine.recent} label="Your last tests in this series" />
                  <span className="text-sm">
                    Your last {series.mine.recent.length}: {series.mine.recent.map(formatPct).join(', ')}
                  </span>
                </div>
              )}
            </Section>
          ))}
          <Section
            icon={<PageIcon name="results" className="size-8" />}
            title="Last results"
            description="Of the tests whose results are out"
          >
            {data.results.length === 0 ? (
              <p className="text-muted-foreground text-sm">Your results appear here once they are out.</p>
            ) : (
              <List>
                {data.results.map((test) => {
                  const pct =
                    test.mine.counted !== null && test.maxMarks > 0
                      ? Math.round((100 * test.mine.counted) / test.maxMarks)
                      : null;
                  return (
                    <li key={test.id} className={row}>
                      {pct === null ? (
                        <span className="size-11 shrink-0 rounded-full border-2 border-dashed" aria-hidden="true" />
                      ) : (
                        <ProgressRing value={pct} size={44} label={`${pct}%`} />
                      )}
                      <Link href={`/tests/${test.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
                        {test.title}
                      </Link>
                      <span className="font-semibold whitespace-nowrap tabular-nums">
                        {test.mine.counted === null ? 'Not taken' : `${test.mine.counted} / ${test.maxMarks}`}
                      </span>
                    </li>
                  );
                })}
              </List>
            )}
          </Section>
        </div>
        <div className="grid min-w-0 gap-4">
          <Section
            icon={<PageIcon name="week" className="size-8" />}
            title="Coming up"
            description="The tests given to you"
          >
            {data.coming.length === 0 ? (
              <p className="text-muted-foreground text-sm">Nothing else is planned yet.</p>
            ) : (
              <List>
                {data.coming.map((test) => (
                  <li key={test.id} className={row}>
                    <DateTile date={test.opensAt} tone="plan" />
                    <div className="grid min-w-0 flex-1">
                      <Link href={`/tests/${test.id}`} className="truncate font-medium hover:underline">
                        {test.title}
                      </Link>
                      <span className="text-muted-foreground text-sm">
                        {formatWindow(test.opensAt, test.closesAt)} · {minutes(test.durationMin)}
                      </span>
                    </div>
                  </li>
                ))}
              </List>
            )}
          </Section>
          <Month month={data.month} />
          {notices}
        </div>
      </div>
    </div>
  );
}

const DAY_LOOK: Record<TestDay, string> = {
  taken: 'bg-success/12 text-success font-semibold',
  next: 'bg-brand font-bold',
  coming: 'bg-brand-soft text-brand-ink font-semibold',
};
const DAY_WORDS: [TestDay, string][] = [
  ['taken', 'Taken'],
  ['next', 'Next'],
  ['coming', 'To come'],
];
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

// The month's tests, a day at a time, from Monday; today is ringed. Not on a phone, where the lists above say it all.
function Month({ month }: { month: Student['month'] }) {
  const name = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'Asia/Kolkata' }).format(
    istDateToDate(month.first),
  );
  const kindOf = new Map(month.marks.map((mark) => [mark.day, mark.kind]));
  const said = DAY_WORDS.flatMap(([kind, word]) => {
    const days = month.marks.filter((mark) => mark.kind === kind).map((mark) => ordinal(mark.day));
    return days.length > 0 ? [`${word.toLowerCase()}: the ${new Intl.ListFormat('en-IN').format(days)}`] : [];
  });
  return (
    <div className="max-md:hidden">
      <Section icon={<PageIcon name="week" className="size-8" />} title={name} description="Your tests this month">
        <div
          role="img"
          aria-label={`${name}: ${said.length > 0 ? said.join('; ') : 'no tests'}.`}
          className="grid grid-cols-7 gap-1.5 text-center"
        >
          {WEEKDAYS.map((day, i) => (
            <span key={`${day}${i}`} className="text-muted-foreground text-xs">
              {day}
            </span>
          ))}
          {Array.from({ length: month.offset }, (_, i) => (
            <span key={`before${i}`} />
          ))}
          {Array.from({ length: month.days }, (_, i) => {
            const day = i + 1;
            const kind = kindOf.get(day);
            return (
              <span
                key={day}
                className={cn(
                  'grid h-8.5 place-items-center rounded-lg text-sm tabular-nums',
                  kind && DAY_LOOK[kind],
                  day === month.today && 'ring-foreground ring-2 ring-inset',
                )}
              >
                {day}
              </span>
            );
          })}
        </div>
        <div className="text-muted-foreground flex flex-wrap gap-4 text-[0.8125rem]">
          {DAY_WORDS.map(([kind, word]) => (
            <span key={kind} className="inline-flex items-center gap-1.5">
              <span className={cn('size-2.5 rounded-[3px]', DAY_LOOK[kind])} />
              {word}
            </span>
          ))}
        </div>
      </Section>
    </div>
  );
}
