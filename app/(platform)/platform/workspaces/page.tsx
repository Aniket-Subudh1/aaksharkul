import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { CaretLeftIcon, FireIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  platformAskTransfer,
  platformCancelTransfer,
  platformCompleteTransfer,
  platformEnter,
  platformRestore,
  platformSetKind,
  platformSetModules,
  platformSuspend,
  setHandLimit,
  setSitePaidUntil,
} from '../actions';
import { KindChoice } from '../kind-choice';
import { NewWorkspace } from '../new-workspace';
import { KIND_NAME, WorkspaceRows } from '../workspace-rows';
import { ActionForm, Field } from '@/components/action-form';
import { AreaChart, DayCalendar, ProgressRing } from '@/components/charts';
import { Choice, FilterChoice } from '@/components/choice';
import { ConsoleWindow, WindowForm } from '@/components/console-window';
import { EmptyState, PageNav } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { SchoolArt } from '@/components/school-art';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { workspaceUrl } from '@/lib/auth/address';
import { requirePlatform } from '@/lib/auth/session';
import { getWorkspace, listWorkspaces, type WorkspaceDetail } from '@/lib/data/platform';
import { calendarGrid, heatScaled, niceTicks } from '@/lib/domain/activity';
import { storageCents } from '@/lib/domain/cost';
import { istDayKey } from '@/lib/domain/time';
import { cn } from '@/lib/cn';
import { DOMAIN_LABEL, formatBytes, formatDate, formatDollars, formatRupees, initials } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import { KIND_MODULES, MODULE_KEYS, MODULE_NAMES, WORKSPACE_KINDS, type ModuleKey } from '@/lib/schemas/modules';
import { ADDON_FILTERS, SITE_LIMITS } from '@/lib/schemas/sites';
import { WORKSPACE_LIMITS, WORKSPACE_STATUSES } from '@/lib/schemas/workspace';

export const metadata: Metadata = { title: 'Workspaces' };

const STEPS = ['kind', 'modules', 'enter', 'suspend', 'restore', 'transfer', 'limit', 'site'] as const;
type Step = (typeof STEPS)[number];

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(80).optional().catch(undefined),
  kind: z.enum(WORKSPACE_KINDS).optional().catch(undefined),
  status: z.enum(WORKSPACE_STATUSES).optional().catch(undefined),
  // M25: by the own-domain add-on: who asked for it, and whose paid day is near or over.
  addon: z.enum(ADDON_FILTERS).optional().catch(undefined),
  workspace: z.string().max(40).optional().catch(undefined),
  do: z.enum(STEPS).optional().catch(undefined),
  // M21: the report this workspace is being closed for, which suspending then settles.
  report: objectId.optional().catch(undefined),
});

const count = new Intl.NumberFormat('en-IN');
const plural = (n: number, one: string, many = `${one}s`) => `${count.format(n)} ${n === 1 ? one : many}`;
const short = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayOf = (day: string) => new Date(`${day}T00:00:00Z`);
const DAY = 86_400_000;

const MODULE_ICON: Record<ModuleKey, PageIconName> = {
  core: 'settings',
  courses: 'courses',
  assessments: 'handin',
  live: 'live',
  tests: 'tests',
  store: 'reports',
  batches: 'batches',
  structure: 'structure',
  evaluation: 'evaluation',
  outcomes: 'outcomes',
  lab: 'lab',
  proctoring: 'proctoring',
  projects: 'projects',
  engagement: 'engagement',
  ai: 'sparkle',
  site: 'globe',
};
// The modules some kind starts with are always shown, greyed when off; the others only when on.
const STARTERS = new Set(Object.values(KIND_MODULES).flat());

// M19 T9 (J8 steps 2–5): every workspace, a page at a time; a row opens it in a window, where it is changed.
export default async function WorkspacesPage({ searchParams }: PageProps<'/platform/workspaces'>) {
  await connection();
  await requirePlatform();
  const search = Search.parse(await searchParams);
  const { page, q, kind, status, addon } = search;
  const query: Record<string, string> = {
    ...(q && { q }),
    ...(kind && { kind }),
    ...(status && { status }),
    ...(addon && { addon }),
  };
  const pageQuery = page > 1 ? { ...query, page: String(page) } : query;
  const list = new URLSearchParams(pageQuery);
  const at = (id: string, step?: Step) =>
    `/platform/workspaces?${new URLSearchParams({ ...pageQuery, workspace: id, ...(step && { do: step }) })}`;
  const now = new Date().getTime();
  const [{ rows, total }, open] = await Promise.all([
    listWorkspaces({ q, kind, status, addon, page }),
    search.workspace ? getWorkspace(search.workspace) : null,
  ]);
  return (
    <>
      <section className="surface p-5">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-[-0.03em]">
            Workspaces{' '}
            <span className="text-muted-foreground text-sm font-normal tracking-normal">
              {count.format(total)} in all
            </span>
          </h1>
          <NewWorkspace />
        </header>
        <FilterForm
          action="/platform/workspaces"
          submitLabel="Search"
          search={{ name: 'q', label: 'Search workspaces', placeholder: 'Search name or address', defaultValue: q }}
        >
          <FilterChoice
            name="kind"
            label="Kind"
            all="Any kind"
            options={WORKSPACE_KINDS.map((k) => ({ value: k, label: KIND_NAME[k] }))}
            defaultValue={kind}
          />
          <FilterChoice
            name="status"
            label="Status"
            all="Any status"
            options={[
              { value: 'active', label: 'Active' },
              { value: 'suspended', label: 'Suspended' },
            ]}
            defaultValue={status}
          />
          <FilterChoice
            name="addon"
            label="Own domain"
            all="Own domain: any"
            options={[
              { value: 'asked', label: 'Asked for an own domain' },
              { value: 'ending', label: 'Add-on ending or over' },
            ]}
            defaultValue={addon}
          />
        </FilterForm>
        {rows.length === 0 ? (
          <EmptyState
            icon={<PageIcon name="overview" />}
            text={
              q || kind || status || addon ? 'No workspace matches. Clear the search to see all.' : 'No workspaces yet.'
            }
          />
        ) : (
          <div className="mt-3 grid gap-4">
            <WorkspaceRows rows={rows} at={(id) => at(id)} full last={addon} />
            <PageNav
              shown={rows.length}
              total={total}
              page={page}
              pageSize={pageSize}
              query={query}
              path="/platform/workspaces"
              className="px-3"
            />
          </div>
        )}
      </section>
      {open && (
        <ConsoleWindow
          key={open.id}
          closeHref={`/platform/workspaces${list.size ? `?${list}` : ''}`}
          aside={<Aside w={open} at={search.do ? null : (step) => at(open.id, step)} />}
        >
          {search.do ? (
            <StepForm
              w={open}
              step={search.do}
              back={at(open.id)}
              modules={at(open.id, 'modules')}
              now={now}
              report={search.report}
            />
          ) : (
            <Details w={open} at={(step) => at(open.id, step)} now={now} />
          )}
        </ConsoleWindow>
      )}
    </>
  );
}

// Its buttons are away while one of them is open beside it.
function Aside({ w, at }: { w: WorkspaceDetail; at: ((step: Step) => string) | null }) {
  const suspended = w.status === 'suspended';
  return (
    <aside className="bg-welcome relative isolate flex shrink-0 flex-col justify-end overflow-hidden p-6 max-md:min-h-[32rem] md:w-[22rem]">
      <SchoolArt
        scene={w.kind}
        name={w.name}
        sizes="33rem"
        className="absolute -top-16 -left-24 -z-10 w-[32.5rem] max-md:-top-24 max-md:left-1/2 max-md:-translate-x-1/2"
      />
      <div className="from-welcome/0 to-welcome absolute inset-x-0 bottom-0 -z-10 h-1/2 bg-gradient-to-b to-40%" />
      <div className="grid gap-1.5">
        <Badge variant={suspended ? 'danger' : 'success'} className="bg-card mb-1 justify-self-start">
          {suspended ? 'Suspended' : `Active${w.learnersToday > 0 ? ' · learning today' : ''}`}
        </Badge>
        <DialogTitle className="text-[1.875rem] leading-[1.08] font-semibold tracking-[-0.04em] text-balance">
          {w.name}
        </DialogTitle>
        <p className="text-welcome-ink text-sm">{new URL(workspaceUrl(w, '/')).host}</p>
        <p className="text-welcome-ink text-sm">
          {KIND_NAME[w.kind]} · since {formatDate(w.createdAt)}
        </p>
        <p className="text-welcome-ink text-sm">{videoLine(w.videoBytes)}</p>
        <p className="text-welcome-ink text-sm">
          {w.hand
            ? `${count.format(w.hand.used)} of ${count.format(w.hand.limit)} free students added by hand`
            : 'No limit on students added by hand'}
        </p>
        {w.modules.includes('site') ? (
          <p className="text-welcome-ink text-sm">
            Own domain add-on, {w.addon.paidUntil ? `paid until ${formatDate(w.addon.paidUntil)}` : 'no paid day set'}
          </p>
        ) : (
          w.addon.askedAt && (
            <p className="text-welcome-ink text-sm">Asked for an own domain on {formatDate(w.addon.askedAt)}</p>
          )
        )}
        {w.ownDomain && (
          <p className="text-welcome-ink text-sm break-all">
            {w.ownDomain.host}: {DOMAIN_LABEL[w.ownDomain.status].toLowerCase()}
            {!w.modules.includes('site') && ', not in use while the add-on is off'}
          </p>
        )}
        {w.suspendedReason && <p className="text-welcome-ink text-sm">Why: {w.suspendedReason}</p>}
        {at && (
          <div className="mt-4 grid gap-2 [&_a]:h-10.5 pointer-coarse:[&_a]:h-11">
            <Button asChild className="bg-foreground text-background hover:bg-foreground/90 w-full">
              <Link href={at('enter')} replace scroll={false}>
                Enter workspace
              </Link>
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button asChild variant="outline" className="bg-card">
                <Link href={at('kind')} replace scroll={false}>
                  Change kind
                </Link>
              </Button>
              <Button asChild variant="outline" className="bg-card">
                <Link href={at('limit')} replace scroll={false}>
                  Change limit
                </Link>
              </Button>
              <Button asChild variant="outline" className="bg-card">
                <Link href={at('site')} replace scroll={false}>
                  Change add-on
                </Link>
              </Button>
              <Button asChild variant="outline" className={cn('bg-card', !suspended && 'text-destructive')}>
                <Link href={at(suspended ? 'restore' : 'suspend')} replace scroll={false}>
                  {suspended ? 'Restore' : 'Suspend'}
                </Link>
              </Button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

// M22b (VID-14): every GB is counted here; the first ten that are free are the whole platform's (Health).
function videoLine(bytes: number): string {
  if (bytes === 0) return 'No videos yet';
  const cents = storageCents(bytes);
  return `Videos: ${formatBytes(bytes)}, ${cents === 0 ? 'less than a cent' : `about ${formatDollars(cents)}`} a month`;
}

function Details({ w, at, now }: { w: WorkspaceDetail; at: (step: Step) => string; now: number }) {
  const today = istDayKey(new Date(now));
  const share = w.members > 0 ? Math.round((100 * w.learnedThisWeek) / w.members) : 0;
  const shown = MODULE_KEYS.filter((key) => STARTERS.has(key) || w.modules.includes(key));
  const last = w.daily.length - 1;
  return (
    <>
      <div className="grid grid-cols-3 items-start gap-x-8 gap-y-4 pr-11 sm:grid-cols-[repeat(3,auto)_1fr]">
        <Figure label="Members" value={w.members} change={`+${count.format(w.joinedThisWeek)} this week`} />
        <Figure label="Courses" value={w.courses} />
        <Figure label="Learned today" value={w.learnersToday} />
        <div className="col-span-3 flex items-center gap-3 self-center sm:col-span-1 sm:justify-self-end">
          <ProgressRing
            value={share}
            size={64}
            tone="green"
            label={`${w.learnedThisWeek} of ${w.members} members learned this week`}
          />
          <span className="grid gap-0.5 text-sm">
            <b className="font-semibold">
              {count.format(w.learnedThisWeek)} of {count.format(w.members)}
            </b>
            <span className="text-muted-foreground text-xs">learned this week</span>
          </span>
        </div>
      </div>
      <section>
        <Heading
          title="Learning each day"
          aside={<span className="text-muted-foreground text-xs">Last 12 weeks</span>}
        />
        <AreaChart
          values={w.daily.map((d) => d.learners)}
          labels={[0, 28, 56, last].map((i): [number, string] => [i, short.format(dayOf(w.daily[i]?.day ?? today))])}
          ticks={niceTicks(Math.max(1, ...w.daily.map((d) => d.learners)))}
          label={`People who learned in ${w.name} each day over the last 12 weeks`}
          height={100}
        />
      </section>
      <section>
        <Heading
          title="Day by day"
          aside={
            <span className="text-muted-foreground flex items-center gap-1.5 text-[0.8125rem]">
              <FireIcon weight="fill" className="text-brand size-4" />
              <b className="text-foreground">{plural(w.streak.current, 'day')}</b> in a row
            </span>
          }
        />
        {/* A narrow screen shows the weeks that fit, the latest ones. */}
        <div className="overflow-hidden [direction:rtl]">
          <div className="min-w-[34rem] [direction:ltr]">
            <DayCalendar
              grid={calendarGrid(today, 34)}
              heatOf={(day) => heatScaled(w.days[day] ?? 0, w.busiest)}
              titleOf={(day) => `${formatDate(dayOf(day))}: ${plural(w.days[day] ?? 0, 'person', 'people')}`}
              label={`People who learned in ${w.name} on each day of the last 34 weeks`}
            />
          </div>
        </div>
      </section>
      <section>
        <Heading
          title="What it has"
          aside={
            <Button asChild variant="outline" size="sm">
              <Link href={at('modules')} replace scroll={false}>
                Change
              </Link>
            </Button>
          }
        />
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
          {shown.map((key) => {
            const on = w.modules.includes(key);
            return (
              <li
                key={key}
                className={cn(
                  'grid justify-items-center gap-1.5 text-center text-[0.6875rem] leading-tight font-medium',
                  !on && 'text-muted-foreground',
                )}
              >
                <span className={cn('grid size-9 place-items-center rounded-xl', on ? 'bg-brand-soft' : 'bg-muted')}>
                  <PageIcon name={MODULE_ICON[key]} className={cn('size-5.5', !on && 'opacity-45 grayscale')} />
                </span>
                {MODULE_NAMES[key].name}
                <span className="sr-only">{on ? ', on' : ', off'}</span>
              </li>
            );
          })}
        </ul>
      </section>
      {w.transfer ? <TransferWaiting w={w} now={now} /> : <Owner w={w} at={at} />}
    </>
  );
}

function Figure({ label, value, change }: { label: string; value: number; change?: string }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-muted-foreground text-[0.8125rem]">{label}</span>
      <span className="text-[1.75rem] leading-none font-semibold tracking-[-0.045em] tabular-nums">
        {count.format(value)}
      </span>
      {change && <span className="text-up text-xs font-semibold">{change}</span>}
    </div>
  );
}

function Heading({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <header className="mb-3 flex items-center justify-between gap-3">
      <h2 className="font-semibold">{title}</h2>
      {aside}
    </header>
  );
}

function Person({ name, line, children }: { name: string; line: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Avatar className="size-10.5">
        <AvatarFallback className="bg-brand-soft text-brand-ink text-sm font-semibold">{initials(name)}</AvatarFallback>
      </Avatar>
      <span className="grid min-w-0 flex-1 basis-44 gap-px">
        <b className="text-[0.9375rem] font-semibold">{name}</b>
        <span className="text-muted-foreground text-[0.8125rem] break-words">{line}</span>
      </span>
      {children}
    </div>
  );
}

function Owner({ w, at }: { w: WorkspaceDetail; at: (step: Step) => string }) {
  return (
    <section className="border-t pt-4">
      <Person name={w.owner.name} line={['Owner', w.owner.email].filter(Boolean).join(' · ')}>
        <Button asChild variant="outline" size="sm">
          <Link href={at('transfer')} replace scroll={false}>
            Transfer to someone else
          </Link>
        </Button>
      </Person>
    </section>
  );
}

// WSP-18: the owner has seven days to keep it; after them the superadmin completes it here.
function TransferWaiting({ w, now }: { w: WorkspaceDetail; now: number }) {
  const transfer = w.transfer;
  if (!transfer) return null;
  const ready = transfer.readyAt.getTime() <= now;
  const day = Math.min(7, Math.floor((now - transfer.askedAt.getTime()) / DAY) + 1);
  const ref = <input type="hidden" name="workspaceId" value={w.id} />;
  return (
    <section className="grid gap-3 border-t pt-4">
      <Person
        name={ready ? w.owner.name : `${w.owner.name}, until ${formatDate(transfer.readyAt)}`}
        line={
          ready
            ? `The seven days are over. ${transfer.to} becomes the owner when you complete it.`
            : `Then ${transfer.to}, if ${w.owner.name} does not keep it · day ${day} of 7`
        }
      >
        <div className="flex gap-2">
          <ActionForm
            action={platformCancelTransfer}
            submitLabel="Cancel the transfer"
            submitVariant="outline"
            submitSize="sm"
          >
            {ref}
          </ActionForm>
          {ready && (
            <ActionForm
              action={platformCompleteTransfer}
              submitLabel="Complete the transfer"
              submitSize="sm"
              confirm={{
                title: `Make ${transfer.to} the owner?`,
                message: `${w.owner.name} stays in ${w.name} as an Admin. This is written to its activity log.`,
              }}
            >
              {ref}
            </ActionForm>
          )}
        </div>
      </Person>
      <span className="bg-heat-0 h-2 overflow-hidden rounded-full">
        <span className="bg-chart-1 block h-full rounded-full" style={{ width: `${Math.round((100 * day) / 7)}%` }} />
      </span>
      <p className="text-muted-foreground text-xs">Why: {transfer.reason}</p>
    </section>
  );
}

function StepForm({
  w,
  step,
  back,
  modules,
  now,
  report,
}: {
  w: WorkspaceDetail;
  step: Step;
  back: string;
  // Where what it has is changed: the own-domain add-on is turned on there.
  modules: string;
  now: number;
  report?: string;
}) {
  const ref = <input type="hidden" name="workspaceId" value={w.id} />;
  const reason = (hint: string, placeholder?: string) => (
    <Field name="reason" label="Reason" hint={hint}>
      <Textarea
        name="reason"
        required
        minLength={3}
        maxLength={WORKSPACE_LIMITS.suspendedReason}
        rows={3}
        placeholder={placeholder}
      />
    </Field>
  );
  const head = (title: string, text: string) => (
    <div className="pr-11">
      <Link href={back} replace scroll={false} className="more-link mb-3">
        <CaretLeftIcon weight="bold" className="size-4" /> Back to {w.name}
      </Link>
      <h2 className="text-2xl font-semibold tracking-[-0.03em]">{title}</h2>
      <p className="text-muted-foreground mt-2 leading-normal">{text}</p>
    </div>
  );
  switch (step) {
    case 'kind':
      return (
        <>
          {head(
            'Change the kind',
            'What it has becomes this kind’s starting set; an own-domain add-on stays. You can change that after.',
          )}
          <WindowForm action={platformSetKind} back={back} submitLabel="Change kind">
            {ref}
            <KindChoice value={w.kind} />
          </WindowForm>
        </>
      );
    case 'limit':
      return (
        <>
          {head(
            'Students added by hand',
            'How many students who did not buy here are free. Nobody already added is taken out by a smaller number.',
          )}
          <WindowForm action={setHandLimit} back={back} submitLabel="Save changes">
            {ref}
            <Field name="limit" label="Free students by hand" hint="Leave empty for no limit.">
              <Input
                name="limit"
                inputMode="numeric"
                maxLength={7}
                defaultValue={w.hand?.limit ?? ''}
                autoComplete="off"
                className="sm:max-w-40"
              />
            </Field>
          </WindowForm>
        </>
      );
    case 'modules':
      return (
        <>
          {head('What it has', 'Turning something off hides it and keeps its data.')}
          <WindowForm action={platformSetModules} back={back} submitLabel="Save changes">
            {ref}
            <fieldset className="grid gap-2.5 sm:grid-cols-2">
              <legend className="sr-only">Modules</legend>
              {MODULE_KEYS.map((key) => (
                <label
                  key={key}
                  className="has-[[data-state=checked]]:bg-brand-soft/60 bg-muted/60 flex items-center gap-3 rounded-xl px-3 py-2"
                >
                  <Checkbox
                    name="modules[]"
                    value={key}
                    defaultChecked={key === 'core' || w.modules.includes(key)}
                    disabled={key === 'core'}
                  />
                  <span className="grid gap-px leading-snug">
                    <b className="text-sm font-semibold">
                      {MODULE_NAMES[key].name}
                      {key === 'core' && <span className="text-muted-foreground font-normal"> · always on</span>}
                    </b>
                    <span className="text-muted-foreground line-clamp-1 text-xs">{MODULE_NAMES[key].line}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          </WindowForm>
        </>
      );
    case 'enter':
      return (
        <>
          {head(
            `Enter ${w.name}`,
            'You can do everything its owner can, for an hour. The visit is recorded in its activity log.',
          )}
          <WindowForm action={platformEnter} back={back} submitLabel={`Enter ${w.name}`}>
            {ref}
            {reason('Its people see “Platform support” on anything you change.')}
            <div className="bg-muted/70 flex items-center gap-3 rounded-2xl px-4 py-3.5">
              <ProgressRing value={100} size={48} text="1 h" label="The visit lasts an hour" />
              <span className="text-muted-foreground text-[0.8125rem]">
                A black bar stays at the top of every page while you are inside, with{' '}
                <b className="text-foreground">Leave</b>.
              </span>
            </div>
          </WindowForm>
        </>
      );
    case 'suspend':
      return (
        <>
          {head(
            `Suspend ${w.name}?`,
            `Its ${plural(w.members, 'person', 'people')} cannot use it, and its pages are hidden, until you restore it. Nothing is deleted.`,
          )}
          <WindowForm action={platformSuspend} back={back} submitLabel="Suspend workspace" submitVariant="destructive">
            {ref}
            {report && <input type="hidden" name="complaintId" value={report} />}
            <p className="bg-brand-soft rounded-xl px-4 py-3 text-[0.9375rem]">
              {w.paid.orders === 0
                ? 'Nobody here holds anything they paid for in the last six months.'
                : `Its students hold ${plural(w.paid.orders, 'order')}, ${formatRupees(w.paid.amount, true)}, paid for in the last six months and still running.`}
              {w.paid.older > 0 && ` ${plural(w.paid.older, 'older order')} would be for you to look at.`}
            </p>
            {reason('Kept in the activity log. Its people are not shown it.')}
            <Choice
              name="students"
              label="What about its students?"
              defaultValue="keep"
              options={[
                {
                  value: 'keep',
                  label: 'They keep what they have',
                  detail: 'Students still sign in and learn. Nobody new joins, nothing is sold, staff cannot work.',
                },
                {
                  value: 'refund',
                  label: 'Refund them',
                  detail: 'The address closes, and every running order of the last six months is given back.',
                },
              ]}
            />
          </WindowForm>
        </>
      );
    case 'restore':
      return (
        <>
          {head(`Restore ${w.name}?`, `Its ${plural(w.members, 'person', 'people')} can use it again at once.`)}
          <WindowForm action={platformRestore} back={back} submitLabel="Restore workspace">
            {ref}
          </WindowForm>
        </>
      );
    case 'site':
      return (
        <>
          {head(
            'Own domain add-on',
            w.addon.askedAt
              ? `${w.owner.name} asked for it on ${formatDate(w.addon.askedAt)}. It is paid for outside the app: write down here until when.`
              : 'It is paid for outside the app: write down here until when.',
          )}
          <WindowForm action={setSitePaidUntil} back={back} submitLabel="Save changes">
            {ref}
            <Field
              name="paidUntil"
              label="Paid until"
              hint="The last day it is paid for. Its Owner is reminded 14 days and 1 day before. Empty: no day is kept."
            >
              <Input
                name="paidUntil"
                type="date"
                defaultValue={w.addon.paidUntil ? istDayKey(w.addon.paidUntil) : ''}
                className="sm:max-w-48"
              />
            </Field>
            <Field name="note" label="Note" hint="Kept in the activity log: the invoice number, or how it was paid.">
              <Textarea name="note" rows={2} maxLength={SITE_LIMITS.note} />
            </Field>
            <p className="bg-muted/70 text-muted-foreground rounded-2xl px-4 py-3.5 text-[0.8125rem]">
              {w.modules.includes('site') ? (
                <>
                  Own site is <b className="text-foreground">on</b> for this workspace
                  {w.ownDomain
                    ? `: ${w.ownDomain.host}, ${DOMAIN_LABEL[w.ownDomain.status].toLowerCase()}.`
                    : ', and no domain is added yet.'}
                </>
              ) : (
                <>
                  Own site is <b className="text-foreground">off</b> for this workspace. Once it is paid for, turn it on
                  under{' '}
                  <Link href={modules} replace scroll={false} className="text-foreground font-semibold underline">
                    What it has
                  </Link>
                  : its Owner is told by e-mail.
                </>
              )}
            </p>
          </WindowForm>
        </>
      );
    case 'transfer': {
      const readyOn = new Date(now + 7 * DAY);
      return (
        <>
          {head('Transfer to another owner', 'For an owner who cannot be reached.')}
          <WindowForm action={platformAskTransfer} back={back} submitLabel="Tell the owner">
            {ref}
            <Field name="email" label="New owner’s e-mail" hint="Someone who already works in this workspace.">
              <Input name="email" type="email" required autoComplete="off" />
            </Field>
            {reason('Sent to the owner with the notice.')}
            <ol className="bg-muted/70 flex rounded-2xl px-4.5 py-4">
              {[
                { when: 'Today', what: `${w.owner.name} is told by e-mail, with a button to keep it`, now: true },
                { when: short.format(readyOn), what: 'You can complete it here, if they did not', now: false },
              ].map((s) => (
                <li key={s.when} className="grid flex-1 gap-2">
                  <span className="flex items-center">
                    <i
                      className={cn('border-chart-1 size-3.5 rounded-full border-2', s.now ? 'bg-chart-1' : 'bg-card')}
                    />
                    {s.now && <i className="bg-heat-2 h-0.5 flex-1" />}
                  </span>
                  <b className="text-sm font-semibold">{s.when}</b>
                  <span className="text-muted-foreground pr-3.5 text-[0.8125rem]">{s.what}</span>
                </li>
              ))}
            </ol>
          </WindowForm>
        </>
      );
    }
  }
}
