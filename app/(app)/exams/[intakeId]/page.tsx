import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { CircleNotchIcon, DownloadSimpleIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  computeGradeSheets,
  importEndSem,
  lockCompleteCourses,
  lockOffering,
  publishGradeSheets,
  unlockOffering,
  unpublishGradeSheets,
} from '../actions';
import { ExamSteps, type ExamStep } from '../steps';
import { ExamMarksForm } from './exam-marks-form';
import { requestExport } from '@/app/(app)/exports/actions';
import { ActionForm, Field } from '@/components/action-form';
import { AutoRefresh } from '@/components/auto-refresh';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FileDrop } from '@/components/file-drop';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { GradeSheetCourses } from '@/components/grade-sheet';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { PrintButton } from '@/components/print-button';
import { FactRow, Fold } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/cn';
import {
  getExamGrid,
  getExamIntake,
  getIntakeSheet,
  type ExamIntake,
  type IntakeCourse,
  type SheetView,
} from '@/lib/data/exams';
import { listMyExports, type MyExport } from '@/lib/data/exports';
import { NO_POLICY } from '@/lib/data/locks';
import { formatDate, formatDateTime } from '@/lib/format';
import { BRAND, objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import { GRADE_SHEET_STATUSES, type GradeSheetStatus } from '@/lib/schemas/exams';

export const metadata: Metadata = { title: 'Exams' };

const STEPS = ['lock', 'send', 'marks', 'sheets'] as const;
type StepKey = (typeof STEPS)[number];
const Search = z.object({
  term: objectId.optional().catch(undefined),
  step: z.enum(STEPS).optional().catch(undefined),
  show: z.enum(GRADE_SHEET_STATUSES).optional().catch(undefined),
  page: pageParam.catch(1),
  // Open in the side panel: a class, or a student's grade sheet.
  class: objectId.optional().catch(undefined),
  student: objectId.optional().catch(undefined),
  // The class whose exam marks are typed here.
  type: objectId.optional().catch(undefined),
});

const n = (count: number) => count.toLocaleString('en-IN');
const many = (count: number, one: string, more = `${one}s`) => `${n(count)} ${count === 1 ? one : more}`;
const classes = (count: number) => many(count, 'class', 'classes');
const placeOf = (one: Pick<IntakeCourse, 'code' | 'section'>) =>
  `${one.code} · ${one.section ? `Section ${one.section}` : 'The whole batch'}`;
const nameOf = (one: IntakeCourse) => `${one.title}${one.section ? `, section ${one.section}` : ''}`;
type At = (over: Record<string, string>) => string;

const SHEET: Record<GradeSheetStatus, { label: string; tone: 'success' | 'warning' | 'outline' }> = {
  draft: { label: 'Ready', tone: 'success' },
  incomplete: { label: 'Not complete', tone: 'warning' },
  published: { label: 'Published', tone: 'outline' },
};

// M08, M24 (J3): one batch in a term on its way from the marks teachers gave to grade sheets, in four steps. The step to
// do now is open; the others are a press away, each with how far it is.
export default async function IntakeExamsPage({ params, searchParams }: PageProps<'/exams/[intakeId]'>) {
  await connection();
  const { intakeId } = await params;
  const search = Search.parse(await searchParams);
  const { page } = search;
  const view = await getExamIntake(intakeId, { termId: search.term, status: search.show, page });
  const typed = view.courses.find((one) => one.id === search.type);
  const [grid, sheet] = await Promise.all([
    typed ? getExamGrid(typed.id, page) : null,
    search.student ? getIntakeSheet(intakeId, search.student, view.term.id) : null,
  ]);
  const steps = stepsOf(view);
  const step = search.step ?? steps.find((one) => !one.done)?.key ?? 'sheets';
  const base = `/exams/${view.intake.id}`;
  const only = { kind: 'examExchange', intakeId: view.intake.id, termId: view.term.id } as const;
  const [file] = step === 'send' && view.canManage ? await listMyExports(only) : [];
  const query = { term: view.term.id, step, ...(search.show && { show: search.show }) };
  const at: At = (over) => `${base}?${new URLSearchParams({ ...query, page: String(page), ...over })}`;
  const opened = view.courses.find((one) => one.id === search.class);
  return (
    <>
      <PageHeader
        icon={<PageIcon name="exams" />}
        title={view.intake.name}
        description={`${many(view.students, 'student')} · ${classes(view.courses.length)} with credits`}
        actions={
          <FilterForm action={base}>
            <FilterChoice
              name="term"
              label="Term"
              options={view.terms.map((one) => ({ value: one.id, label: one.label }))}
              defaultValue={view.term.id}
            />
          </FilterForm>
        }
      >
        {view.courses.length === 0 ? (
          <p className="text-muted-foreground py-6 text-center text-sm">
            This batch has no class with credits that is open to its students in {view.term.name}.
          </p>
        ) : (
          <>
            {/* While marks are typed on a phone, the class's list has the screen to itself. */}
            <div className={cn(step === 'marks' && grid && 'max-sm:hidden')}>
              <ExamSteps
                current={step}
                steps={steps.map((one) => ({ ...one, href: `${base}?term=${view.term.id}&step=${one.key}` }))}
              />
            </div>
            {step === 'lock' && <Lock view={view} at={at} page={page} current={opened?.id} />}
            {step === 'send' && <Send view={view} file={file} />}
            {step === 'marks' &&
              (grid ? (
                <ExamMarksForm
                  key={`${grid.id}:${page}`}
                  grid={grid}
                  page={page}
                  query={{ ...query, type: grid.id }}
                  path={base}
                  back={`${base}?term=${view.term.id}&step=marks`}
                />
              ) : (
                <Marks view={view} at={at} page={page} current={opened?.id} />
              ))}
            {step === 'sheets' && (
              <Sheets view={view} at={at} page={page} show={search.show} base={base} current={search.student} />
            )}
          </>
        )}
      </PageHeader>
      {opened && (
        <SidePanel key={opened.id} title={opened.title} description={placeOf(opened)} closeHref={at({})}>
          <ClassPanel
            one={opened}
            canManage={view.canManage}
            type={step === 'marks' && opened.exam && opened.locked ? at({ type: opened.id, page: '1' }) : undefined}
          />
        </SidePanel>
      )}
      {sheet && (
        <SidePanel
          key={search.student}
          title={sheet.student.name}
          description={`${sheet.student.rollNo} · ${sheet.student.batch}`}
          closeHref={at({})}
        >
          <StudentSheet sheet={sheet} />
        </SidePanel>
      )}
    </>
  );
}

const examined = (view: ExamIntake) => view.courses.filter((one) => one.exam);
const isBack = (one: IntakeCourse) => one.endSem >= one.students;
const missingOf = (one: IntakeCourse) => Math.max(0, one.students - one.complete);

function stepsOf(view: ExamIntake): (ExamStep & { key: StepKey })[] {
  const { courses, sheets } = view;
  const { draft, incomplete, published } = sheets.counts;
  const locked = courses.filter((one) => one.locked).length;
  const ready = courses.filter((one) => one.ready).length;
  const exams = examined(view);
  const sent = exams.filter((one) => one.sent).length;
  const back = exams.filter(isBack).length;
  const open = courses.length - locked;
  const says = (parts: (string | false)[]) => parts.filter(Boolean).join(', ');
  return [
    {
      key: 'lock',
      label: 'Lock the marks',
      value: locked,
      of: courses.length,
      unit: 'classes',
      line:
        open === 0
          ? 'All of them'
          : says([ready > 0 && `${n(ready)} ready`, open > ready && `${n(open - ready)} not complete`]),
      done: courses.length > 0 && open === 0,
    },
    {
      key: 'send',
      label: 'Send them',
      value: sent,
      of: exams.length,
      unit: 'classes',
      line:
        exams.length === 0
          ? 'No exam to send for'
          : view.exportRun
            ? `Sent ${formatDate(view.exportRun.at)}`
            : 'Not sent yet',
      done: exams.length === 0 ? open === 0 : sent === exams.length,
    },
    {
      key: 'marks',
      label: 'Exam marks back',
      value: back,
      of: exams.length,
      unit: 'classes',
      line:
        exams.length === 0
          ? 'No exam to wait for'
          : back === exams.length
            ? 'All of them'
            : `${n(exams.length - back)} to come`,
      done: exams.length === 0 ? open === 0 : back === exams.length,
    },
    {
      key: 'sheets',
      label: 'Grade sheets',
      value: published,
      of: sheets.due,
      unit: 'published',
      line:
        draft + incomplete > 0
          ? says([draft > 0 && `${n(draft)} ready`, incomplete > 0 && `${n(incomplete)} not complete`])
          : published > 0
            ? 'All of them'
            : 'Not worked out yet',
      done: published > 0 && draft + incomplete === 0,
    },
  ];
}

// What a step is about, over its list, with what there is to do in it.
function Head({ title, text, children }: { title: string; text: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 pt-1">
      <div className="grid min-w-0 flex-1 basis-72 gap-0.5">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="text-muted-foreground max-w-prose text-sm">{text}</p>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

const Ids = ({ view }: { view: ExamIntake }) => (
  <>
    <input type="hidden" name="termId" value={view.term.id} />
    <input type="hidden" name="intakeId" value={view.intake.id} />
  </>
);

// The worker is at it: how far, while the page is read again every few seconds.
function Working({ words, done, of }: { words: string; done: number; of: number | null }) {
  return (
    <div className="bg-brand-soft/70 grid gap-2.5 rounded-2xl px-4 py-3.5">
      <AutoRefresh seconds={5} />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <p className="flex items-center gap-2.5 font-semibold">
          <CircleNotchIcon className="text-brand-ink size-4.5 shrink-0 animate-spin" />
          {words}
        </p>
        <p className="text-muted-foreground tabular-nums">{n(done)} done. You can leave this page.</p>
      </div>
      <Progress value={of ? (100 * done) / of : 0} aria-label={`${n(done)} done`} className="bg-card h-1.5" />
    </div>
  );
}

// --- Step 1 ---

type Stand = {
  label: string;
  tone: 'success' | 'warning' | 'secondary' | 'outline';
  // What there is to put right comes first in the list.
  rank: number;
  says: string;
};
function standOf(one: IntakeCourse): Stand {
  const { locked, policy, students, ready } = one;
  if (locked) {
    return { label: 'Locked', tone: 'outline', rank: 2, says: `${formatDateTime(locked.at)}, by ${locked.by}.` };
  }
  if (!policy) return { label: 'No marking policy', tone: 'warning', rank: 0, says: NO_POLICY };
  if (!ready) {
    return {
      label: `${n(missingOf(one))} not complete`,
      tone: 'warning',
      rank: 0,
      says: 'They get no grade sheet while marks are missing.',
    };
  }
  if (students === 0) {
    return { label: 'No students', tone: 'secondary', rank: 1, says: 'It has no marks, and can be locked as it is.' };
  }
  return { label: 'Ready to lock', tone: 'success', rank: 1, says: 'Every student has all their marks.' };
}

function Lock({ view, at, page, current }: { view: ExamIntake; at: At; page: number; current?: string }) {
  const { courses, lockRun, canManage } = view;
  const open = courses.filter((one) => !one.locked);
  const ready = open.filter((one) => one.ready).length;
  const busy = lockRun?.status === 'running';
  return (
    <>
      <Head
        title="Lock the internal marks"
        text="Locked marks stay as they are. A class can be unlocked again, with a reason that is kept."
      >
        {canManage && ready > 0 && !busy && (
          <ActionForm
            action={lockCompleteCourses}
            submitLabel={`Lock the ${n(ready)} ${ready === open.length ? '' : 'complete '}${ready === 1 ? 'class' : 'classes'}`}
            successMessage="Locking…"
            confirm={{
              title: `Lock ${classes(ready)}?`,
              message:
                'Their marks are worked out once more, then locked. One with marks missing stays open, for you to lock on its own.',
            }}
          >
            <Ids view={view} />
          </ActionForm>
        )}
      </Head>
      {busy && (
        <Working
          words={`Locking ${classes(lockRun.stats.rows ?? 0)}`}
          done={lockRun.stats.applied + lockRun.stats.failed}
          of={lockRun.stats.rows}
        />
      )}
      <DataTable
        bare
        cards
        current={current}
        columns={[
          classColumn(at),
          {
            header: 'Teachers',
            className: 'max-lg:hidden',
            cell: (one) => one.faculty.join(', ') || <span className="text-muted-foreground">No teacher</span>,
          },
          {
            header: 'Students with all their marks',
            className: 'max-sm:hidden',
            cell: (one) => <Count value={one.complete} of={one.students} />,
          },
          {
            header: 'Status',
            className: 'max-sm:text-right',
            cell: (one) => {
              const { label, tone } = standOf(one);
              return (
                <Badge variant={tone} className="normal-case">
                  {label}
                </Badge>
              );
            },
          },
        ]}
        {...pageOf(
          courses.toSorted((a, b) => standOf(a).rank - standOf(b).rank),
          page,
          view,
          'lock',
        )}
      />
    </>
  );
}

const classColumn = (at: At) => ({
  header: 'Class',
  cell: (one: IntakeCourse) => (
    <Link
      href={at({ class: one.id })}
      scroll={false}
      className="group grid min-w-0 leading-snug outline-none pointer-coarse:min-h-11 pointer-coarse:content-center"
    >
      <span className="text-sm font-semibold text-pretty group-hover:underline group-focus-visible:underline">
        {one.title}
      </span>
      <span className="text-muted-foreground text-xs">{placeOf(one)}</span>
    </Link>
  ),
});

// The batch's classes are all here already, so a page of them is only a part of the list.
const pageOf = (rows: IntakeCourse[], page: number, view: ExamIntake, step: StepKey) => ({
  rows: rows.slice((page - 1) * pageSize, page * pageSize),
  rowKey: (one: IntakeCourse) => one.id,
  total: rows.length,
  page,
  pageSize,
  query: { term: view.term.id, step },
  path: `/exams/${view.intake.id}`,
  empty: 'No class here.',
});

const Count = ({ value, of }: { value: number; of: number }) => (
  <span className="grid max-w-32 gap-1.5">
    <span className="tabular-nums">
      {n(value)} <span className="text-muted-foreground">of {n(of)}</span>
    </span>
    <Progress value={of > 0 ? (100 * value) / of : 0} aria-hidden="true" className="bg-border h-1" />
  </span>
);

// How many students without all their marks are named; the rest are counted.
const NAMED = 8;

// `type`: where its exam marks are typed.
function ClassPanel({ one, canManage, type }: { one: IntakeCourse; canManage: boolean; type?: string }) {
  const id = <input type="hidden" name="offeringId" value={one.id} />;
  const missing = missingOf(one);
  const stand = standOf(one);
  const named = one.incomplete.slice(0, NAMED);
  const marksMissing = !one.locked && !one.ready && one.policy !== null;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {canManage && type && (
          <Button asChild>
            <Link href={type} scroll={false}>
              {one.endSem > 0 ? 'Change exam marks' : 'Type exam marks'}
            </Link>
          </Button>
        )}
        <Button asChild variant="outline">
          <Link href={`/courses/${one.id}/marks`}>See its marks</Link>
        </Button>
      </div>
      <div className="bg-brand-soft/70 flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="grid min-w-0 flex-1 basis-48 gap-0.5">
          <b className="font-semibold">
            {marksMissing ? `${many(missing, 'student is', 'students are')} not complete` : stand.label}
          </b>
          <p className="text-sm">{stand.says}</p>
        </div>
        {canManage && one.locked && (
          <FormDialog
            trigger={
              <Button variant="outline" size="sm">
                Unlock…
              </Button>
            }
            icon={<PageIcon name="locked" className="size-8" />}
            title={`Unlock ${nameOf(one)}?`}
            description="Its teachers can change its marks again. Grade sheets that are not published yet have to be worked out again once it is locked."
            action={unlockOffering}
            submitLabel="Unlock"
            successMessage="Unlocked."
          >
            {id}
            <Reason
              name="reason"
              label="Why unlock it?"
              example="Two answer books were marked again after a complaint."
            />
          </FormDialog>
        )}
        {canManage && one.ready && (
          <ActionForm
            action={lockOffering}
            submitLabel="Lock"
            submitVariant="outline"
            submitSize="sm"
            confirm={{
              title: `Lock ${nameOf(one)}?`,
              message: 'Its marks stay as they are until someone unlocks it and says why.',
            }}
          >
            {id}
            <input type="hidden" name="overrideReason" value="" />
          </ActionForm>
        )}
        {canManage && marksMissing && (
          <FormDialog
            trigger={
              <Button variant="outline" size="sm">
                Lock anyway…
              </Button>
            }
            icon={<PageIcon name="locked" className="size-8" />}
            title={`Lock ${nameOf(one)}?`}
            description={`${many(missing, 'student has', 'students have')} marks missing. Locked like this they get no grade sheet. Nothing is counted as 0.`}
            action={lockOffering}
            submitLabel="Lock anyway"
            successMessage="Locked."
          >
            {id}
            <Reason
              name="overrideReason"
              label="Why lock now?"
              example="The exam section needs the file today; two students are on medical leave."
            />
          </FormDialog>
        )}
      </div>
      {!one.locked && named.length > 0 && (
        <section className="grid gap-1">
          <h3 className="text-sm font-semibold">What is missing</h3>
          {one.noClasses && (
            <p className="text-sm">Attendance was never taken in {BRAND.product}, so nobody has marks for it yet.</p>
          )}
          <ul className="text-sm">
            {named.map((student) => (
              <li key={student.studentId} className="grid gap-0.5 border-b py-2.5 last:border-b-0">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">{student.name}</span>
                  <span className="text-muted-foreground text-xs tabular-nums">{student.rollNo}</span>
                </span>
                <span className="text-muted-foreground text-[0.8125rem]">{student.why}</span>
              </li>
            ))}
          </ul>
          {missing > named.length && (
            <p className="text-muted-foreground text-sm">and {n(missing - named.length)} more</p>
          )}
        </section>
      )}
      <dl className="grid text-sm">
        <FactRow label="Teachers">{one.faculty.join(', ') || 'None'}</FactRow>
        <FactRow label="Marked by">
          {one.policy === null ? (
            'No policy yet'
          ) : one.policy.id === null ? (
            one.policy.name
          ) : (
            <Link
              href={`/settings/marking-policy?policy=${one.policy.id}`}
              className="text-brand-ink underline underline-offset-4"
            >
              {one.policy.name}
            </Link>
          )}
        </FactRow>
        <FactRow label="Credits">{one.credits}</FactRow>
        <FactRow label="Exam marks">{one.exam ? `${n(one.endSem)} of ${n(one.students)}` : 'It has no exam'}</FactRow>
      </dl>
    </>
  );
}

const Reason = ({ name, label, example }: { name: string; label: string; example: string }) => (
  <Field name={name} label={label} hint="At least 10 characters. It is kept in the activity log.">
    <Textarea name={name} required minLength={10} maxLength={500} rows={3} placeholder={example} />
  </Field>
);

// --- Step 2 ---

// The latest file the viewer asked for here, as far as it is.
function LastFile({ file: { name, requestedAt, state } }: { file: MyExport }) {
  if (state.is === 'making') {
    return (
      <p className="bg-brand-soft/70 flex items-center gap-2.5 rounded-2xl px-4 py-3.5 text-sm font-semibold">
        <AutoRefresh seconds={3} />
        <CircleNotchIcon className="text-brand-ink size-4.5 shrink-0 animate-spin" />
        Making your file. We will tell you when it is ready.
      </p>
    );
  }
  if (state.is === 'failed') return <p className="text-destructive text-sm font-medium">{state.why}</p>;
  return (
    <div className="bg-success/10 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-2xl px-4 py-3">
      <div className="grid min-w-0 gap-0.5 text-sm">
        <p className="font-semibold wrap-anywhere">{name}</p>
        <p className="text-muted-foreground">
          {many(state.rows, 'line')}, made {formatDateTime(requestedAt)}. It stays here for a week.
        </p>
      </div>
      <Button asChild>
        <a href={state.href}>
          <DownloadSimpleIcon /> Download
        </a>
      </Button>
    </div>
  );
}

function Send({ view, file }: { view: ExamIntake; file?: MyExport }) {
  const { exportRun: run, courses, canManage } = view;
  const exams = examined(view);
  const locked = exams.filter((one) => one.locked);
  const later = locked.filter((one) => !one.sent).length;
  const open = courses.length - courses.filter((one) => one.locked).length;
  return (
    <>
      <Head
        title="Send the marks to the exam section"
        text="One file for the whole batch, with a line for each student in each locked class that has an exam."
      >
        {canManage && locked.length > 0 && file?.state.is !== 'making' && (
          <ActionForm
            action={requestExport}
            submitLabel="Make the file"
            submitVariant={later > 0 ? 'default' : 'outline'}
            successMessage="Making your file. We will tell you when it is ready."
          >
            <input type="hidden" name="kind" value="examExchange" />
            <input type="hidden" name="format" value="csv" />
            <Ids view={view} />
          </ActionForm>
        )}
      </Head>
      {file && <LastFile file={file} />}
      <div className="grid gap-3 md:grid-cols-2">
        <Half
          title="What is in it"
          lines={['Roll number and name', 'Course and term', 'Internal marks: theory, practical and project']}
        />
        <Half
          title="What the exam section adds"
          lines={[
            'Marks in each exam: theory, practical and project',
            'AB where a student was absent',
            'Then it sends the same file back',
          ]}
        />
      </div>
      <p className="text-sm">
        {run
          ? `Last sent ${formatDateTime(run.at)} by ${run.by}, with ${many(run.stats.applied, 'line')}.`
          : 'It has not been sent yet.'}{' '}
        {run && later > 0 && `${many(later, 'class was', 'classes were')} locked after that, so send it again. `}
        {open > 0 && (
          <span className="text-muted-foreground">
            {many(open, 'class is', 'classes are')} not locked, and not in the file.
          </span>
        )}
      </p>
    </>
  );
}

const Half = ({ title, lines }: { title: string; lines: string[] }) => (
  <section className="bg-muted/60 grid content-start gap-2 rounded-2xl p-4">
    <h3 className="text-sm font-semibold">{title}</h3>
    <ul className="grid gap-1.5 text-sm">
      {lines.map((line) => (
        <li
          key={line}
          className="before:bg-brand flex items-baseline gap-2.5 before:size-1.5 before:shrink-0 before:rounded-full before:content-['']"
        >
          {line}
        </li>
      ))}
    </ul>
  </section>
);

// --- Step 3 ---

function Marks({ view, at, page, current }: { view: ExamIntake; at: At; page: number; current?: string }) {
  const { importRun: run, canManage } = view;
  const exams = examined(view);
  const waits = (one: IntakeCourse) => (!one.locked ? 1 : isBack(one) ? 2 : 0);
  return (
    <>
      <Head
        title="Bring back the exam marks"
        text="Upload the file the exam section sent back, or type the marks here, class by class."
      >
        {canManage && exams.some((one) => one.locked) && (
          <FormDialog
            trigger={<Button>Upload the file</Button>}
            icon={<PageIcon name="exams" className="size-8" />}
            title="The exam section’s file"
            description="It is saved only when every line is right. If one is not, you are told which and why."
            action={importEndSem}
            submitLabel="Upload"
            successMessage="Marks saved."
          >
            <Ids view={view} />
            <Field name="file" label="File" hint="The one you sent, with the exam marks filled in, or AB for absent.">
              <FileDrop name="file" />
            </Field>
            <Button asChild variant="outline" size="sm" className="w-fit">
              <a href="/samples/exam-marks.csv" download>
                <DownloadSimpleIcon /> Download a sample
              </a>
            </Button>
          </FormDialog>
        )}
      </Head>
      {run?.status === 'failed' && <Refused run={run} />}
      <DataTable
        bare
        cards
        current={current}
        columns={[
          classColumn(at),
          {
            header: 'Exam marks here',
            className: 'max-sm:hidden',
            cell: (one) => <Count value={one.endSem} of={one.students} />,
          },
          {
            header: 'Status',
            className: 'max-sm:text-right',
            cell: (one) =>
              !one.locked ? (
                <Badge variant="secondary" className="normal-case">
                  Not locked yet
                </Badge>
              ) : isBack(one) ? (
                <Badge variant="success" className="normal-case">
                  All here
                </Badge>
              ) : (
                <Badge variant="warning" className="normal-case">
                  {n(one.students - one.endSem)} to come
                </Badge>
              ),
          },
          ...(canManage
            ? [
                {
                  header: 'Type them',
                  // On a phone the row's own panel has the button.
                  className: 'w-32 text-right max-sm:hidden [&:is(th)]:text-transparent',
                  cell: (one: IntakeCourse) =>
                    one.locked && (
                      <Button asChild variant="outline" size="sm">
                        <Link href={at({ type: one.id, page: '1' })} scroll={false}>
                          {one.endSem > 0 ? 'Change marks' : 'Type marks'}
                        </Link>
                      </Button>
                    ),
                },
              ]
            : []),
        ]}
        {...pageOf(
          exams.toSorted((a, b) => waits(a) - waits(b)),
          page,
          view,
          'marks',
        )}
      />
      {run?.status === 'succeeded' && (
        <p className="text-muted-foreground text-sm">
          Last file {formatDateTime(run.at)} by {run.by}, with {many(run.stats.applied, 'line')}.
        </p>
      )}
    </>
  );
}

// A file that was not taken: which of its lines are wrong, and why.
function Refused({ run }: { run: NonNullable<ExamIntake['importRun']> }) {
  return (
    <section className="bg-destructive/5 ring-destructive/20 grid gap-2 rounded-2xl p-4 text-sm ring-1">
      <p className="flex items-start gap-2 font-semibold">
        <WarningCircleIcon weight="fill" className="text-destructive mt-0.5 size-4.5 shrink-0" />
        {run.stats.rows === null
          ? 'The last file could not be read, so nothing was saved'
          : `Nothing of the last file was saved: ${many(run.failureCount, 'line needs', 'lines need')} a correction`}
      </p>
      <Fold label="See what is wrong">
        <ul className="divide-destructive/15 border-destructive/15 divide-y border-y">
          {run.failures.slice(0, NAMED).map((one, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
              {(one.row || one.key) && (
                <span className="text-muted-foreground w-44 shrink-0 text-xs tabular-nums">
                  {[one.row && `Line ${one.row}`, one.key].filter(Boolean).join(' · ')}
                </span>
              )}
              <span className="min-w-0 flex-1 basis-56">{one.message}</span>
            </li>
          ))}
        </ul>
      </Fold>
      <p className="text-muted-foreground text-xs">
        {run.failureCount > NAMED && `and ${n(run.failureCount - NAMED)} more. `}
        {formatDateTime(run.at)} by {run.by}. Correct the lines in the file and upload it again.
      </p>
    </section>
  );
}

// --- Step 4 ---

function Sheets({
  view,
  at,
  page,
  show,
  base,
  current,
}: {
  view: ExamIntake;
  at: At;
  page: number;
  show?: GradeSheetStatus;
  base: string;
  current?: string;
}) {
  const { sheetRun: run, canManage } = view;
  const { counts, rows, total } = view.sheets;
  const worked = counts.draft + counts.incomplete + counts.published;
  const busy = run?.status === 'running';
  return (
    <>
      <Head
        title="Publish the grade sheets"
        text={
          run && !busy
            ? `Worked out ${formatDateTime(run.at)}. Students see nothing until you publish.`
            : 'Worked out from the locked marks and the exam marks. Students see nothing until you publish.'
        }
      >
        {worked > 0 && (
          <FilterForm action={base}>
            <input type="hidden" name="term" value={view.term.id} />
            <input type="hidden" name="step" value="sheets" />
            <FilterChoice
              name="show"
              label="Show"
              all={`All ${n(worked)}`}
              options={GRADE_SHEET_STATUSES.map((status) => ({
                value: status,
                label: `${SHEET[status].label} (${n(counts[status])})`,
              }))}
              defaultValue={show}
            />
          </FilterForm>
        )}
        {canManage && !busy && (
          <>
            {counts.published > 0 && (
              <FormDialog
                trigger={<Button variant="outline">Unpublish…</Button>}
                icon={<PageIcon name="results" className="size-8" />}
                title={`Take back ${many(counts.published, 'grade sheet')}?`}
                description="Students stop seeing them, and the exam marks can be changed again. Publish them again when they are right."
                action={unpublishGradeSheets}
                submitLabel="Unpublish"
                successMessage="Unpublished."
              >
                <Ids view={view} />
                <Reason
                  name="reason"
                  label="Why unpublish them?"
                  example="The exam section sent corrected marks for one course."
                />
              </FormDialog>
            )}
            <ActionForm
              action={computeGradeSheets}
              submitLabel={worked > 0 ? 'Work them out again' : 'Work out the grade sheets'}
              submitVariant={worked > 0 ? 'outline' : 'default'}
            >
              <Ids view={view} />
            </ActionForm>
            {counts.draft > 0 && (
              <ActionForm
                action={publishGradeSheets}
                submitLabel={`Publish ${n(counts.draft)}`}
                successMessage="Published."
                confirm={{
                  title: `Publish ${many(counts.draft, 'grade sheet')}?`,
                  message: `Those students see their grades and are told so. Their exam marks cannot change while the sheets are published.${counts.incomplete > 0 ? ` The ${n(counts.incomplete)} that ${counts.incomplete === 1 ? 'is' : 'are'} not complete ${counts.incomplete === 1 ? 'waits' : 'wait'}.` : ''}`,
                }}
              >
                <Ids view={view} />
              </ActionForm>
            )}
          </>
        )}
      </Head>
      {busy && (
        <Working words="Working out the grade sheets" done={run.stats.applied + run.stats.failed} of={run.stats.rows} />
      )}
      {run?.status === 'failed' && (
        <p className="text-destructive flex items-center gap-2 text-sm">
          <WarningCircleIcon weight="fill" className="size-4.5 shrink-0" /> {run.failures[0]?.message}
        </p>
      )}
      {worked > 0 && (
        <>
          <DataTable
            bare
            cards
            current={current}
            columns={[
              {
                header: 'Student',
                cell: (one) => (
                  <Link
                    href={at({ student: one.studentId })}
                    scroll={false}
                    className="group grid min-w-0 leading-snug outline-none pointer-coarse:min-h-11 pointer-coarse:content-center"
                  >
                    <span className="text-sm font-semibold group-hover:underline group-focus-visible:underline">
                      {one.name}
                    </span>
                    <span className="text-muted-foreground text-xs tabular-nums">{one.rollNo}</span>
                  </Link>
                ),
              },
              {
                header: 'SGPA',
                className: 'max-sm:hidden',
                cell: (one) => <span className="font-semibold tabular-nums">{one.sgpa?.toFixed(2) ?? '—'}</span>,
              },
              {
                header: 'Credits',
                className: 'max-md:hidden',
                cell: (one) => <span className="tabular-nums">{one.status === 'incomplete' ? '—' : one.credits}</span>,
              },
              {
                header: 'Status',
                className: 'sm:w-2/5',
                cell: (one) => (
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 max-sm:max-w-40 max-sm:justify-end max-sm:text-right">
                    <Badge variant={SHEET[one.status].tone} className="normal-case">
                      {SHEET[one.status].label}
                    </Badge>
                    {one.missing.length > 0 ? (
                      <span className="text-muted-foreground text-xs">{one.missing.join(', ')}</span>
                    ) : one.flags.length > 0 ? (
                      <span className="text-destructive text-xs font-medium">{one.flags.join(', ')}</span>
                    ) : null}
                  </span>
                ),
              },
            ]}
            rows={rows}
            rowKey={(one) => one.studentId}
            total={total}
            page={page}
            pageSize={pageSize}
            query={{ term: view.term.id, step: 'sheets', ...(show && { show }) }}
            path={base}
            empty="No grade sheet like this."
          />
        </>
      )}
    </>
  );
}

function StudentSheet({ sheet }: { sheet: SheetView }) {
  const { university, term, status, publishedAt, sgpa, credits, missing } = sheet;
  return (
    <>
      {status === 'incomplete' ? (
        <div className="bg-brand-soft/70 grid gap-1.5 rounded-2xl p-4 text-sm">
          <b className="font-semibold">Not complete yet</b>
          <ul className="grid gap-1">
            {missing.map((why) => (
              <li key={why}>{why}</li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          {/* On paper it says whose it is, and of which term. */}
          <p className="hidden font-semibold print:block">
            {university} · Grade sheet · {term.name}
          </p>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <dl className="flex gap-6">
              {sgpa !== null && <Figure label="SGPA" value={sgpa.toFixed(2)} />}
              <Figure label="Credits" value={String(credits)} />
            </dl>
            <PrintButton />
          </div>
          <p className="text-muted-foreground text-sm">
            {status === 'published' && publishedAt ? `Published ${formatDate(publishedAt)}.` : 'Not published yet.'}{' '}
            <span className="print:hidden">
              The student {status === 'published' ? 'sees' : 'will see'} it like this.
            </span>
          </p>
          <GradeSheetCourses sheet={sheet} />
        </>
      )}
    </>
  );
}

const Figure = ({ label, value }: { label: string; value: string }) => (
  <div className="grid gap-1">
    <dt className="eyebrow">{label}</dt>
    <dd className="text-[1.625rem] leading-none font-semibold tracking-[-0.045em] tabular-nums">{value}</dd>
  </div>
);
