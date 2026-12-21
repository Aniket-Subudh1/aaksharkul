import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { NewWorkspace } from './new-workspace';
import { KIND_NAME, WorkspaceRows } from './workspace-rows';
import { AreaChart, DayCalendar, HeatLegend, Sparkline, StatTile } from '@/components/charts';
import { WorkspaceTile } from '@/components/school-art';
import { Button } from '@/components/ui/button';
import { Welcome } from '@/components/welcome';
import { CaretDownIcon, FireIcon } from '@phosphor-icons/react/ssr';
import { requirePlatform } from '@/lib/auth/session';
import { getPlatformOverview, listWorkspaces } from '@/lib/data/platform';
import { calendarGrid, heatScaled, niceTicks } from '@/lib/domain/activity';
import { istDayKey } from '@/lib/domain/time';
import { formatDate, formatTime } from '@/lib/format';
import { WORKSPACE_KINDS } from '@/lib/schemas/modules';

export const metadata: Metadata = { title: 'Platform' };

const count = new Intl.NumberFormat('en-IN');
const istHour = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hourCycle: 'h23' });
const short = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayOf = (day: string) => new Date(`${day}T00:00:00Z`);
const plural = (n: number, one: string, many = `${one}s`) => `${count.format(n)} ${n === 1 ? one : many}`;

// M19 T9 (J8 step 1, the look approved on 17 Dec 2026): the platform at a glance.
export default async function PlatformPage() {
  await connection();
  const viewer = await requirePlatform();
  const [o, { rows }] = await Promise.all([getPlatformOverview(), listWorkspaces({ page: 1 })]);
  const now = new Date();
  const hour = Number(istHour.format(now));
  const today = istDayKey(now);
  const ticks = niceTicks(Math.max(...o.accounts.growth, 1));
  const kindsMax = Math.max(1, ...WORKSPACE_KINDS.map((k) => o.members[k]));
  return (
    <div className="grid grid-cols-1 gap-4">
      <Welcome
        scene="university"
        eyebrow={new Intl.DateTimeFormat('en-IN', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          timeZone: 'Asia/Kolkata',
        }).format(now)}
        title={`${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, ${viewer.name.split(' ')[0]}`}
        text={`${plural(o.learnersToday, 'person', 'people')} learned today in ${plural(o.activeToday, 'workspace')}.${
          o.failed.count > 0 ? ` ${plural(o.failed.count, 'job')} need${o.failed.count === 1 ? 's' : ''} a look.` : ''
        }`}
      >
        <NewWorkspace />
        {o.failed.count > 0 && (
          <Button asChild variant="outline" className="bg-card h-10.5 rounded-full pointer-coarse:h-11">
            <Link href="/platform/health">See the failed jobs</Link>
          </Button>
        )}
      </Welcome>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile
          label="Workspaces"
          value={count.format(o.workspaces.total)}
          change={`+${count.format(o.workspaces.newThisMonth)} in four weeks`}
          trend={<Sparkline values={o.workspaces.weekly} label="Workspaces over the last 12 weeks" />}
        />
        <StatTile
          label="Accounts"
          value={count.format(o.accounts.total)}
          change={`+${count.format(o.accounts.newThisWeek)} this week`}
          trend={<Sparkline values={o.accounts.growth} label="Accounts over the last 12 weeks" />}
        />
        <StatTile
          label="Learned today"
          value={count.format(o.learnersToday)}
          change={
            o.accounts.total > 0 ? `${Math.round((100 * o.learnersToday) / o.accounts.total)}% of accounts` : undefined
          }
        />
        <StatTile
          label="Failed jobs"
          value={count.format(o.failed.count)}
          down={o.failed.count > 0}
          change={o.failed.lastAt ? `Last one at ${formatTime(o.failed.lastAt)}` : 'None'}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <section className="surface p-5">
          <header className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Accounts on the platform</h2>
            <span className="text-muted-foreground text-xs">Last 12 weeks</span>
          </header>
          <AreaChart
            values={o.accounts.growth}
            labels={[0, 4, 8, 11].map((i): [number, string] => [i, short.format(dayOf(o.accounts.weeks[i] ?? today))])}
            ticks={ticks}
            label="Accounts on the platform over the last 12 weeks"
          />
        </section>
        <section className="surface p-5">
          <details data-slot="fold" className="group/fold">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 sm:pointer-events-none pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
              <h2 className="font-semibold">Who they are</h2>
              <CaretDownIcon
                aria-hidden="true"
                className="text-muted-foreground size-4 shrink-0 transition-transform group-open/fold:rotate-180 sm:hidden"
              />
            </summary>
            <div className="pt-5">
              <ul className="grid gap-5">
                {WORKSPACE_KINDS.map((k) => (
                  <li key={k} className="flex items-center gap-3.5">
                    <WorkspaceTile kind={k} className="size-12 rounded-xl" />
                    <div className="grid flex-1 gap-2">
                      <span className="flex justify-between gap-2 text-sm">
                        <span>
                          <b className="font-semibold">{KIND_NAME[k]}</b>{' '}
                          <span className="text-muted-foreground">
                            · {plural(o.members.workspaces[k], 'workspace')}
                          </span>
                        </span>
                        <b className="font-semibold tabular-nums">{count.format(o.members[k])}</b>
                      </span>
                      <span className="bg-heat-0 h-2.5 overflow-hidden rounded-full">
                        <span
                          className="bg-chart-1 block h-full rounded-full"
                          style={{ width: `${Math.round((100 * o.members[k]) / kindsMax)}%` }}
                        />
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="text-muted-foreground mt-5 text-xs">
                People in each kind of workspace, as of the last half hour.
              </p>
            </div>
          </details>
        </section>
      </div>
      <section className="surface relative p-5">
        <details data-slot="fold" className="group/fold">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 sm:pointer-events-none pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
            <h2 className="font-semibold">Learning, day by day</h2>
            <CaretDownIcon
              aria-hidden="true"
              className="text-muted-foreground size-4 shrink-0 transition-transform group-open/fold:rotate-180 sm:hidden"
            />
          </summary>
          <div className="pt-3">
            <div className="mb-3 flex justify-end sm:absolute sm:top-5 sm:right-5 sm:mb-0">
              <HeatLegend />
            </div>
            {/* Too narrow for a year (a phone), it scrolls, and opens at today's end. */}
            <div className="overflow-x-auto [direction:rtl]">
              <div className="min-w-[44rem] [direction:ltr]">
                <DayCalendar
                  grid={calendarGrid(today, 52)}
                  heatOf={(day) => heatScaled(o.days[day] ?? 0, o.busiest)}
                  titleOf={(day) => `${formatDate(dayOf(day))}: ${plural(o.days[day] ?? 0, 'person', 'people')}`}
                  label="People who learned on each day of the last year"
                  cell={18}
                  gap={5}
                />
              </div>
            </div>
            <p className="text-muted-foreground mt-4 flex flex-wrap gap-x-7 gap-y-1 text-[0.8125rem]">
              <span className="flex items-center gap-1.5">
                <FireIcon weight="fill" className="text-brand size-4" />
                <span>
                  <b className="text-foreground">{plural(o.streak.current, 'day')}</b> in a row with someone learning
                </span>
              </span>
              {o.bestDay && (
                <span>
                  <b className="text-foreground">Best day</b> {formatDate(dayOf(o.bestDay.day))},{' '}
                  {plural(o.bestDay.learners, 'person', 'people')}
                </span>
              )}
            </p>
          </div>
        </details>
      </section>
      <section className="surface relative p-5">
        <details data-slot="fold" className="group/fold">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 sm:pointer-events-none pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
            <h2 className="font-semibold">Newest workspaces</h2>
            <CaretDownIcon
              aria-hidden="true"
              className="text-muted-foreground size-4 shrink-0 transition-transform group-open/fold:rotate-180 sm:hidden"
            />
          </summary>
          <div className="pt-3">
            <div className="mb-3 flex justify-end sm:absolute sm:top-5 sm:right-5 sm:mb-0">
              <Link href="/platform/workspaces" className="more-link">
                All workspaces
              </Link>
            </div>
            <WorkspaceRows rows={rows.slice(0, 3)} at={(id) => `/platform/workspaces?workspace=${id}`} />
          </div>
        </details>
      </section>
    </div>
  );
}
