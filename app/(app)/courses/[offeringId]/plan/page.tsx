import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  SparkleIcon,
  TrashIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  addPlanSession,
  deletePlanSession,
  fillCalendarFromCourse,
  publishPlan,
  savePlan,
  updatePlanSession,
} from './actions';
import { ActionForm, Field, FieldErrors } from '@/components/action-form';
import { Choice, Several } from '@/components/choice';
import { EmptyState } from '@/components/data-table';
import { DateTile } from '@/components/date-tile';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { RichTextEditor } from '@/components/rich-text-editor';
import { RichTextView } from '@/components/rich-text-view';
import { RowMenu } from '@/components/row-menu';
import { Fact, Section } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requireModule } from '@/lib/auth/modules';
import { getPlanView, type CalendarRow, type CoursePlan } from '@/lib/data/classroom';
import { istDateToDate, istWeekStart } from '@/lib/domain/time';
import { cn } from '@/lib/cn';
import { formatDate, formatDay } from '@/lib/format';
import { objectId } from '@/lib/schemas/common';
import { SESSION_KINDS } from '@/lib/schemas/structure';

export const metadata: Metadata = { title: 'Course plan' };

const KIND: Record<(typeof SESSION_KINDS)[number], { label: string; tone: string }> = {
  theory: { label: 'Theory', tone: 'bg-primary/10 text-primary' },
  practice: { label: 'Practice', tone: 'bg-teal/10 text-teal' },
  project: { label: 'Project', tone: 'bg-gold/15 text-foreground' },
};
// Monday to Saturday, numbered as Date.getDay() does (classDates).
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const shortDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
const WEEK_MS = 7 * 86_400_000;

const Search = z.object({
  new: z.string().max(60).optional().catch(undefined),
  // The session whose details are in the side panel.
  session: objectId.optional().catch(undefined),
});

export default function PlanPage({ params, searchParams }: PageProps<'/courses/[offeringId]/plan'>) {
  return (
    <Preload>
      <Plan params={params} searchParams={searchParams} />
    </Preload>
  );
}

// Design "Course plan A" (17 Oct 2026): the plan text beside the sessions, grouped by week; a session opens in a side
// panel, and is added and edited in its own dialog. Teachers and admins edit; everyone else reads.
async function Plan({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]/plan'>['params'];
  searchParams: PageProps<'/courses/[offeringId]/plan'>['searchParams'];
}) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const { offeringId } = await params;
  const { new: open, session } = Search.parse(await searchParams);
  const { plan, canTeach } = await getPlanView(offeringId);
  if (!plan) {
    return (
      <EmptyState
        icon={<PageIcon name="plan" />}
        text="Your teacher has not published the course plan yet. You will get a notification and an email when they do."
      />
    );
  }
  const editing = plan.calendar.find((row) => open === `session-${row.id}`);
  const shown = plan.calendar.find((row) => row.id === session);
  return (
    <div className="grid gap-4">
      {canTeach && <PublishBar plan={plan} />}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <Section
          icon={<PageIcon name="plan" />}
          title="How the course will run"
          description="Teaching approach, assessment and what you expect of students."
          action={canTeach && <PlanDocDialog plan={plan} />}
        >
          {plan.doc ? (
            <RichTextView doc={plan.doc} />
          ) : (
            <p className="text-muted-foreground text-sm">
              {canTeach ? 'Not written yet. Use Edit to write it.' : 'Not written yet.'}
            </p>
          )}
        </Section>
        <Section
          icon={<PageIcon name="session" />}
          title="Sessions"
          description={
            plan.calendar.length === 0
              ? 'No sessions yet.'
              : `${plan.calendar.length} session${plan.calendar.length === 1 ? '' : 's'} · ${plan.calendar.filter((r) => r.past).length} done · dates keep them in order.`
          }
          action={
            canTeach && (
              <div className="flex flex-wrap gap-2">
                {plan.sessionPlan > 0 && <FillDialog plan={plan} />}
                <SessionDialog plan={plan} />
              </div>
            )
          }
        >
          <Sessions plan={plan} canTeach={canTeach} />
        </Section>
      </div>
      {shown && <SessionPanel plan={plan} row={shown} canTeach={canTeach} />}
      {canTeach && editing && <SessionDialog key={open} plan={plan} row={editing} />}
    </div>
  );
}

function PublishBar({ plan }: { plan: CoursePlan }) {
  const ready = Boolean(plan.doc) && plan.calendar.length > 0;
  const changed = plan.publishedAt && plan.changedAt && plan.changedAt > plan.publishedAt;
  if (plan.publishedAt && !changed) {
    return (
      <p className="text-muted-foreground text-[0.8125rem]">
        Version {plan.version} was published {formatDate(plan.publishedAt)}. Students see the plan as it is saved.
      </p>
    );
  }
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-3 rounded-md px-4 py-3 text-[0.8125rem] ring-1',
        changed ? 'bg-gold/10 ring-gold/30' : 'bg-card ring-border',
      )}
    >
      <WarningCircleIcon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        {changed ? (
          <>
            <b className="font-semibold">Changed since version {plan.version}</b> (published{' '}
            {formatDate(plan.publishedAt ?? new Date())}). Publish version {plan.version + 1} to notify and email the{' '}
            {plan.students} students.
          </>
        ) : ready ? (
          <>
            <b className="font-semibold">Not published yet.</b> Students see the plan once you publish it; they get a
            notification and an email.
          </>
        ) : (
          <>
            <b className="font-semibold">Not published yet.</b> Write the plan and add at least one session, then
            publish it.
          </>
        )}
      </span>
      {ready && (
        <ActionForm
          action={publishPlan}
          submitLabel={plan.publishedAt ? `Publish version ${plan.version + 1}` : 'Publish plan'}
          submitIcon={<PaperPlaneTiltIcon />}
          successMessage="Published. Students are being notified."
          confirm={{
            title: plan.publishedAt ? `Publish version ${plan.version + 1}?` : 'Publish the course plan?',
            message: `Every enrolled student (${plan.students}) gets a notification and an email with the plan, the sessions, the syllabus and the course outcomes.`,
          }}
        >
          <input type="hidden" name="offeringId" value={plan.offeringId} />
          <input type="hidden" name="version" value={plan.version} />
        </ActionForm>
      )}
    </div>
  );
}

function Sessions({ plan, canTeach }: { plan: CoursePlan; canTeach: boolean }) {
  if (plan.calendar.length === 0) {
    return (
      <p className="text-muted-foreground rounded-md border border-dashed px-4 py-8 text-center text-sm">
        {canTeach
          ? 'Add the first session, or fill them from the course’s session plan.'
          : 'No sessions have been scheduled yet.'}
      </p>
    );
  }
  const next = plan.calendar.find((row) => !row.past);
  const codes = new Map(plan.cos.map((co) => [co.id, co.code]));
  const firstWeek = istDateToDate(istWeekStart(plan.calendar[0].day)).getTime();
  const weeks = Map.groupBy(plan.calendar, (row) => istWeekStart(row.day));
  return (
    <div className="grid gap-1">
      {[...weeks].map(([monday, rows]) => {
        const start = istDateToDate(monday);
        const number = Math.round((start.getTime() - firstWeek) / WEEK_MS) + 1;
        return (
          <section key={monday} className="grid gap-0.5">
            <h3 className="eyebrow border-b pt-3 pb-1.5 first:pt-0">
              Week {number} · {shortDay.format(start)} – {shortDay.format(new Date(start.getTime() + 5 * 86_400_000))}
            </h3>
            <ol className="grid">
              {rows.map((row) => (
                <SessionRow
                  key={row.id}
                  row={row}
                  index={plan.calendar.indexOf(row)}
                  next={row === next}
                  codes={codes}
                  plan={plan}
                  canTeach={canTeach}
                />
              ))}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

function SessionRow({
  row,
  index,
  next,
  codes,
  plan,
  canTeach,
}: {
  row: CalendarRow;
  index: number;
  next: boolean;
  codes: Map<string, string>;
  plan: CoursePlan;
  canTeach: boolean;
}) {
  return (
    <li
      className={cn(
        'flex min-w-0 items-center gap-3 rounded-md px-1.5 py-2',
        next && 'bg-muted/70',
        row.past && 'opacity-60',
      )}
    >
      <DateTile date={row.date} tone={row.past ? 'past' : 'plan'} className="size-11" />
      <div className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 items-baseline gap-2 text-[0.8125rem] font-medium">
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{index + 1}</span>
          <Link href={`?session=${row.id}`} scroll={false} className="min-h-6 truncate hover:underline">
            {row.topic}
          </Link>
          {next && <span className="text-primary shrink-0 text-xs font-semibold">Next</span>}
        </span>
        {(row.coIds.length > 0 || row.kind) && (
          <span className="flex flex-wrap items-center gap-1">
            {row.coIds.map((id) => (
              <span key={id} className="bg-primary/10 text-primary rounded-sm px-1.5 text-[0.6875rem] font-semibold">
                {codes.get(id)}
              </span>
            ))}
            {row.kind && (
              <span className={cn('rounded-sm px-1.5 text-[0.6875rem] font-medium', KIND[row.kind].tone)}>
                {KIND[row.kind].label}
              </span>
            )}
          </span>
        )}
      </div>
      {canTeach && (
        <RowMenu
          label={row.topic}
          items={[
            { kind: 'link', label: 'Edit', href: `?new=session-${row.id}`, icon: <PencilSimpleIcon /> },
            { kind: 'separator' },
            {
              kind: 'action',
              label: 'Delete',
              icon: <TrashIcon />,
              destructive: true,
              action: deletePlanSession,
              fields: { offeringId: plan.offeringId, rowId: row.id },
              undo: putBack(plan, row),
            },
          ]}
        />
      )}
    </li>
  );
}

const putBack = (plan: CoursePlan, row: CalendarRow) => ({
  message: `“${row.topic}” is out of the plan.`,
  action: addPlanSession,
  fields: {
    offeringId: plan.offeringId,
    date: row.day,
    topic: row.topic,
    'cos[]': row.coIds,
    ...(row.kind && { kind: row.kind }),
  },
});

function SessionPanel({ plan, row, canTeach }: { plan: CoursePlan; row: CalendarRow; canTeach: boolean }) {
  const covers = plan.cos.filter((co) => row.coIds.includes(co.id));
  return (
    <SidePanel
      title={row.topic}
      description={`Session ${plan.calendar.indexOf(row) + 1} of ${plan.calendar.length}`}
      closeHref="?"
    >
      <dl className="grid gap-4 text-sm">
        <Fact label="Date">{formatDay(row.date)}</Fact>
        <Fact label="Kind">{row.kind ? KIND[row.kind].label : 'Not set'}</Fact>
        <Fact label="Course outcomes it covers">
          {covers.length === 0
            ? 'None chosen'
            : covers.map((co) => (
                <span key={co.id} className="block font-normal">
                  <b className="font-semibold">{co.code}</b> {co.statement}
                </span>
              ))}
        </Fact>
      </dl>
      {canTeach && (
        <div>
          <Button asChild>
            <Link href={`?new=session-${row.id}`} scroll={false}>
              Edit
            </Link>
          </Button>
        </div>
      )}
    </SidePanel>
  );
}

function PlanDocDialog({ plan }: { plan: CoursePlan }) {
  return (
    <FormDialog
      openParam="plan-doc"
      trigger={
        <Button variant="outline" size="sm">
          <PencilSimpleIcon /> Edit
        </Button>
      }
      size="wide"
      icon={<PageIcon name="plan" className="size-8" />}
      title="How the course will run"
      description="How you teach it, how students are assessed and what you expect of them."
      action={savePlan}
      submitLabel="Save changes"
      successMessage="Plan saved."
    >
      <input type="hidden" name="offeringId" value={plan.offeringId} />
      <div className="grid gap-2">
        <RichTextEditor
          name="doc"
          label="How the course will run"
          initial={plan.doc}
          placeholder="For example: two lectures and one lab a week; a quiz after each unit; the project is due in week 12…"
        />
        <FieldErrors name="doc" />
      </div>
    </FormDialog>
  );
}

// Add (no row) or edit one session; the edit dialog is mounted only while ?new=session-<id> is in the URL.
function SessionDialog({ plan, row }: { plan: CoursePlan; row?: CalendarRow }) {
  return (
    <FormDialog
      openParam={row ? `session-${row.id}` : 'session'}
      trigger={
        row ? undefined : (
          <Button size="sm">
            <PlusIcon /> Add session
          </Button>
        )
      }
      icon={<PageIcon name="session" />}
      title={row ? 'Edit session' : 'Add a session'}
      description="Sessions are kept in date order. Students see changes once you publish the plan again."
      action={row ? updatePlanSession : addPlanSession}
      submitLabel={row ? 'Save changes' : 'Add session'}
      successMessage={row ? 'Session saved.' : 'Session added.'}
    >
      <input type="hidden" name="offeringId" value={plan.offeringId} />
      {row && <input type="hidden" name="rowId" value={row.id} />}
      <Field name="topic" label="Topic">
        <Input name="topic" defaultValue={row?.topic} maxLength={200} required placeholder="Simple linear regression" />
      </Field>
      <Field name="date" label="Date">
        <Input type="date" name="date" defaultValue={row?.day} required className="w-44" />
      </Field>
      <Choice
        name="kind"
        label="Kind"
        none="Not set"
        options={SESSION_KINDS.map((kind) => ({ value: kind, label: KIND[kind].label }))}
        defaultValue={row?.kind ?? ''}
      />
      {plan.cos.length > 0 && (
        <Several
          name="cos[]"
          label="Course outcomes it covers"
          optional
          options={plan.cos.map((co) => ({ value: co.id, label: co.code, detail: co.statement }))}
          defaultValue={row?.coIds}
        />
      )}
    </FormDialog>
  );
}

// the catalogue course's session plan, dated from the first class on the weekdays classes are held.
function FillDialog({ plan }: { plan: CoursePlan }) {
  return (
    <FormDialog
      openParam="fill"
      trigger={
        <Button variant="outline" size="sm">
          <SparkleIcon /> Fill from the session plan
        </Button>
      }
      icon={<PageIcon name="sparkle" className="size-8" />}
      title="Fill from the course’s session plan"
      description={`The course has ${plan.sessionPlan} sessions in order. Choose the first class and the days you teach, and they are dated for you. Edit any of them afterwards.`}
      action={fillCalendarFromCourse}
      submitLabel="Fill sessions"
      successMessage="Sessions filled."
    >
      <input type="hidden" name="offeringId" value={plan.offeringId} />
      <Field name="firstDay" label="First class">
        <Input type="date" name="firstDay" required className="w-44" />
      </Field>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Class days</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2.5">
          {WEEKDAYS.map((day, i) => (
            <label key={day} className="flex items-center gap-2.5 text-sm">
              <input type="checkbox" name="weekdays[]" value={i + 1} className="accent-foreground size-4" />
              {day}
            </label>
          ))}
        </div>
        <FieldErrors name="weekdays[]" />
      </fieldset>
      {plan.calendar.length > 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="replace" value="true" className="accent-destructive size-4" />
          Replace the {plan.calendar.length} sessions already in the plan
        </label>
      )}
      <FieldErrors name="replace" />
    </FormDialog>
  );
}
