import { type ReactNode } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowsClockwiseIcon, WarningIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { changeSurveyDay, closeSurvey, openSurvey, requestAttainment } from './actions';
import { ActionForm, Field } from '@/components/action-form';
import { CourseOutcomes } from '@/components/course-outcomes';
import { DataTable, EmptyState } from '@/components/data-table';
import { Export } from '@/components/export-window';
import { FormDialog } from '@/components/form-dialog';
import {
  LevelBar,
  LevelBox,
  LevelNote,
  levelText,
  OutcomeCode,
  OutcomeValues,
  Reached,
  ReachTiles,
} from '@/components/outcome-values';
import { PageIcon } from '@/components/page-icon';
import { FactRow, Fold, Section } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { TabNav } from '@/components/tab-nav';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { requireModule } from '@/lib/auth/modules';
import { getOfferingAttainment, type AttainmentRecord, type OfferingAttainmentView } from '@/lib/data/attainment-views';
import { getOfferingCourse, getOutcomeColumns } from '@/lib/data/courses';
import { getSettings } from '@/lib/data/settings';
import { getClassSurvey, type ClassSurvey } from '@/lib/data/surveys';
import { lastDayOf } from '@/lib/domain/membership';
import { istDayKey } from '@/lib/domain/time';
import { formatDate, formatDateTime, formatMarks, formatPct } from '@/lib/format';
import { objectId } from '@/lib/schemas/common';
import { OUTCOME_CODE } from '@/lib/schemas/outcomes';
import { SURVEY_LIMITS } from '@/lib/schemas/surveys';

export const metadata: Metadata = { title: 'Outcomes' };

// The window to show (co, co-<id>, mapping, survey, survey-day, export); where attainment is worked out, which part is
// open; and the course outcome, or the programme's, whose details are in the side panel.
const Search = z.object({
  new: z.string().max(60).optional().catch(undefined),
  view: z.enum(['attainment', 'programme', 'outcomes']).catch('attainment'),
  co: objectId.optional().catch(undefined),
  outcome: z.string().regex(OUTCOME_CODE).optional().catch(undefined),
});
// Those that belong to the course's own outcomes.
const isCourseWindow = (open: string | undefined) => open === 'co' || open === 'mapping' || open?.startsWith('co-');

export default function OutcomesPage({ params, searchParams }: PageProps<'/courses/[offeringId]/outcomes'>) {
  return <Outcomes params={params} searchParams={searchParams} />;
}

async function Outcomes({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]/outcomes'>['params'];
  searchParams: PageProps<'/courses/[offeringId]/outcomes'>['searchParams'];
}) {
  await connection();
  await requireModule('outcomes');
  const { offeringId } = await params;
  const { new: open, view, co, outcome } = Search.parse(await searchParams);
  const [course, outcomes, attainment, survey, settings] = await Promise.all([
    getOfferingCourse(offeringId),
    getOutcomeColumns(offeringId),
    getOfferingAttainment(offeringId),
    getClassSurvey(offeringId),
    getSettings('attainment'),
  ]);
  if (course.mode !== 'credit') {
    return (
      <EmptyState
        icon={<PageIcon name="outcomes" className="size-8" />}
        text="This is a non-credit course, so it has no course outcomes."
      />
    );
  }
  // How far the outcomes are reached comes first for whoever teaches or oversees the class. Once it is worked out, what
  // that adds to the programme and the outcomes with their map are parts of their own, so none makes another a long page;
  // a window of theirs opens there. Worked out before the course had any outcome, it says nothing yet: they come first.
  const path = `/courses/${offeringId}/outcomes`;
  const record = attainment?.record;
  const adds = record && record.outcomes.length > 0;
  const parts = record &&
    record.cos.length > 0 && [
      { view: 'attainment', href: path, label: 'Attainment' },
      ...(adds ? [{ view: 'programme', href: `${path}?view=programme`, label: 'Programme' }] : []),
      { view: 'outcomes', href: `${path}?view=outcomes`, label: 'Course outcomes' },
    ];
  const asked = view === 'programme' && !adds ? 'attainment' : view;
  const showing = parts && !isCourseWindow(open) ? asked : 'outcomes';
  const asks = survey && course.cos.length > 0 && (
    <SurveyCard offeringId={offeringId} data={survey} days={settings.surveyDays} />
  );
  return (
    <div className="grid gap-4">
      {parts && <TabNav tabs={parts} open={parts.find((one) => one.view === showing)?.href} />}
      {record && showing === 'attainment' && (
        <Attained offeringId={offeringId} record={record} canRecompute={attainment.canRecompute} path={path} co={co}>
          {asks}
        </Attained>
      )}
      {record && showing === 'programme' && (
        <ForProgramme record={record} path={`${path}?view=programme`} open={outcome} />
      )}
      {showing === 'outcomes' && (
        <>
          <CourseOutcomes
            course={course}
            outcomes={outcomes}
            base={parts ? `${path}?view=outcomes` : path}
            open={open}
            offeringId={offeringId}
          />
          {!parts && asks}
          {!parts && attainment && course.cos.length > 0 && (
            <NotYet offeringId={offeringId} canRecompute={attainment.canRecompute} />
          )}
        </>
      )}
    </div>
  );
}

const Again = ({ offeringId, label }: { offeringId: string; label: string }) => (
  <ActionForm
    action={requestAttainment}
    submitLabel={label}
    submitVariant="outline"
    submitIcon={<ArrowsClockwiseIcon />}
    successMessage="On its way. The new values show here within a minute."
  >
    <input type="hidden" name="offeringId" value={offeringId} />
  </ActionForm>
);

const NotYet = ({ offeringId, canRecompute }: { offeringId: string; canRecompute: boolean }) => (
  <Section
    icon={<PageIcon name="attainment" className="size-8" />}
    title="Attainment"
    description="How far the class reaches each outcome shows here by itself, once the results of a test are published."
    action={canRecompute && <Again offeringId={offeringId} label="Work it out now" />}
  >
    {null}
  </Section>
);

// --- Attainment ---

// The record as the worker wrote it, with the settings and the map it used.
function Attained({
  offeringId,
  record,
  canRecompute,
  path,
  co,
  children,
}: {
  offeringId: string;
  record: AttainmentRecord;
  canRecompute: OfferingAttainmentView['canRecompute'];
  path: string;
  co: string | undefined;
  // The survey, under what the class reached.
  children: ReactNode;
}) {
  const { config, see } = record;
  // Nothing is said of an exam the course does not have.
  const exam = record.exam || see !== null;
  const target = config.defaultTargetLevel;
  const nameOf = new Map(record.outcomes.map(({ code, name }) => [code, name]));
  const one = record.cos.find((each) => each.coId === co);
  const surveyed = record.cos.some((each) => each.indirect !== null);
  const reachedCos = record.cos.filter((each) => each.met).length;
  const reachedPos = record.outcomes.filter((each) => (each.overall ?? -1) >= target).length;
  const sat = see ? see.considered + see.withoutMarks : 0;
  const tiles = [
    {
      label: 'Course outcomes reached',
      value: reachedCos,
      of: record.cos.length,
      line: `At level ${formatMarks(target)} or above`,
    },
    {
      label: 'Programme outcomes reached',
      value: reachedPos,
      of: record.outcomes.length,
      line: 'Of those this course supports',
    },
    {
      label: 'Exam marks in',
      value: see?.considered ?? 0,
      of: sat,
      line: see ? `Exam level ${see.level}` : exam ? 'None yet' : 'This course has no exam',
    },
  ];
  return (
    <>
      <Section
        icon={<PageIcon name="attainment" className="size-8" />}
        title="Attainment"
        description={`Worked out ${formatDateTime(record.computedAt)}${record.computedBy ? ` by ${record.computedBy}` : ''}.`}
        action={
          <>
            {canRecompute && <Again offeringId={offeringId} label="Work it out again" />}
            <Export kinds={['attainmentCos']} of={{ offeringId }} path={path} />
          </>
        }
      >
        <ReachTiles tiles={tiles} />
        <DataTable
          bare
          cards
          current={co}
          columns={[
            {
              header: 'Course outcome',
              className: 'max-sm:col-span-2',
              cell: (row) => (
                <Link
                  href={`${path}?co=${row.coId}`}
                  scroll={false}
                  className="group flex min-w-0 items-center gap-3 outline-none pointer-coarse:-my-1.5 pointer-coarse:min-h-11"
                >
                  <OutcomeCode code={row.code} />
                  <span className="line-clamp-2 min-w-0 text-sm leading-snug font-medium group-hover:underline group-focus-visible:underline">
                    {row.statement}
                  </span>
                </Link>
              ),
            },
            {
              header: 'Students who reach it',
              className: 'max-xl:hidden',
              cell: (row) =>
                row.cie ? (
                  <span className="whitespace-nowrap tabular-nums">
                    {row.cie.attained} <span className="text-muted-foreground">of {row.cie.assessed}</span>
                  </span>
                ) : (
                  <span className="text-muted-foreground whitespace-nowrap">No test asks it</span>
                ),
            },
            {
              header: 'Level',
              className: 'sm:w-1/5 max-sm:pl-16!',
              cell: (row) => <LevelBar value={row.value} target={target} />,
            },
            {
              header: 'Direct',
              className: 'max-sm:min-w-10 max-sm:text-right',
              cell: (row) => <b className="text-sm font-semibold tabular-nums">{levelText(row.value)}</b>,
            },
            ...(surveyed
              ? [
                  {
                    header: 'Students say',
                    className: 'max-xl:hidden',
                    cell: (row: AttainmentRecord['cos'][number]) => (
                      <span className="tabular-nums">{levelText(row.indirect)}</span>
                    ),
                  },
                ]
              : []),
            {
              header: `Level ${formatMarks(target)}`,
              className: 'max-sm:hidden',
              cell: (row) => <Reached value={row.value} target={target} />,
            },
          ]}
          rows={record.cos}
          rowKey={(row) => row.coId}
          empty="The course had no outcomes when this was worked out."
        />
        <LevelNote target={target} />
        {record.warnings.length > 0 && (
          <div className="bg-warning/10 grid gap-1.5 rounded-2xl px-4 py-3 text-[0.8125rem]">
            <p className="flex items-center gap-2 font-semibold">
              <WarningIcon weight="fill" className="text-warning size-4" />
              Worth knowing
            </p>
            <ul className="grid list-disc gap-1 pl-9">
              {record.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </div>
        )}
        <Fold label="How this is worked out" always>
          <ul className="text-muted-foreground grid gap-1.5 text-[0.8125rem] leading-relaxed">
            <li>
              A student reaches an outcome with {config.targetPct} % of the marks of the questions that ask it, in the
              tests whose results are published.
            </li>
            <li>
              From how many do, comes a level: 3 from {config.level3Pct} % of the students, 2 from {config.level2Pct} %,
              1 from {config.level1Pct} %.
              {exam && ' The exam has one level for the whole course, worked out the same way.'}
            </li>
            <li>
              {exam
                ? `Direct is ${config.internalPct} % the level of the tests and ${100 - config.internalPct} % that of the exam.`
                : 'Direct is the level of the tests, as this course has no exam.'}
            </li>
          </ul>
        </Fold>
      </Section>
      {children}
      {one && (
        <SidePanel key={one.coId} title={one.code} description={one.statement} closeHref={path}>
          <LevelBox value={one.value} target={target} />
          <dl className="grid text-sm">
            <FactRow label="Students who reach it">
              {one.cie ? `${one.cie.attained} of ${one.cie.assessed} (${formatPct(one.cie.pct)})` : 'No test asks it'}
            </FactRow>
            <FactRow label="Level of the tests">{one.cie?.level ?? '—'}</FactRow>
            {exam && (
              <FactRow label="Level of the exam">
                {see ? `${see.level} (${formatPct(see.pct)})` : 'No marks yet'}
              </FactRow>
            )}
            {record.survey && (
              <FactRow label="Students say">
                {one.indirect !== null
                  ? `${formatMarks(one.indirect)}, from ${record.survey.responses} answers`
                  : record.survey.responses < SURVEY_LIMITS.leastAnswers
                    ? 'Too few answers'
                    : 'Not asked: it is newer than the survey'}
              </FactRow>
            )}
          </dl>
          <section className="grid gap-2">
            <h3 className="text-sm font-semibold">What it supports</h3>
            <ul className="grid gap-2">
              {record.cells
                .filter((cell) => cell.coId === one.coId)
                .map((cell) => (
                  <li key={cell.outcome} className="flex items-center gap-3 text-sm">
                    <OutcomeCode code={cell.outcome} />
                    <span className="min-w-0 flex-1">{nameOf.get(cell.outcome) ?? 'Another programme’s'}</span>
                    <span className="text-muted-foreground shrink-0">{LINK[cell.level - 1]}</span>
                  </li>
                ))}
            </ul>
          </section>
        </SidePanel>
      )}
    </>
  );
}

const LINK = ['Slight', 'Moderate', 'Strong'];

// --- What the class adds to its programme ---

function ForProgramme({
  record: { config, cos, cells, outcomes },
  path,
  open,
}: {
  record: AttainmentRecord;
  path: string;
  // The code of the one whose details are in the side panel.
  open: string | undefined;
}) {
  const target = config.defaultTargetLevel;
  const one = outcomes.find((each) => each.code === open);
  return (
    <>
      <Section
        icon={<PageIcon name="outcomes" className="size-8" />}
        title="What it adds to the programme"
        description="Each programme outcome through the course outcomes that support it: a strong link counts more."
      >
        <OutcomeValues
          rows={outcomes}
          target={target}
          directPct={config.directPct}
          current={open}
          href={(code) => `${path}&outcome=${code}`}
        />
      </Section>
      {one && (
        <SidePanel key={one.code} title={one.name} description={one.code} closeHref={path}>
          <LevelBox value={one.overall} target={target} parts={one} />
          {one.statement && <p className="text-sm leading-relaxed">{one.statement}</p>}
          <section className="grid gap-3">
            <h3 className="text-sm font-semibold">The course outcomes that support it</h3>
            <ul className="grid gap-3.5">
              {cells
                .filter((cell) => cell.outcome === one.code)
                .sort((a, b) => b.level - a.level)
                .map((cell) => {
                  const co = cos.find((each) => each.coId === cell.coId);
                  return (
                    co && (
                      <li
                        key={cell.coId}
                        className="grid grid-cols-[auto_minmax(0,1fr)_4rem] items-center gap-x-3 gap-y-1.5 text-sm"
                      >
                        <OutcomeCode code={co.code} />
                        <span>{co.statement}</span>
                        <span className="text-muted-foreground text-right">{LINK[cell.level - 1]}</span>
                        <span className="col-start-2">
                          <LevelBar value={co.value} target={target} />
                        </span>
                        <b className="text-right font-semibold tabular-nums">{levelText(co.value)}</b>
                      </li>
                    )
                  );
                })}
            </ul>
          </section>
        </SidePanel>
      )}
    </>
  );
}

// --- The survey at the end of the course ---

function SurveyCard({
  offeringId,
  data: { canRun, draft, survey },
  days,
}: {
  offeringId: string;
  data: ClassSurvey;
  // How long a new one is open, by the settings.
  days: number;
}) {
  const today = new Date();
  const ahead = (count: number) => istDayKey(new Date(today.getTime() + count * 86_400_000));
  // Keyed: the one takes the other's place, and would say what the other one says.
  const window = (openParam: string, first: boolean) => (
    <FormDialog
      key={openParam}
      trigger={<Button variant="outline">{first ? 'Open survey' : 'Change the day'}</Button>}
      openParam={openParam}
      icon={<PageIcon name="chat" className="size-8" />}
      title={first ? 'Open survey' : 'Change the day'}
      description={
        first
          ? 'Every student of this class is told, and answers once. A class has one survey.'
          : 'Students can answer until the end of this day.'
      }
      action={first ? openSurvey : changeSurveyDay}
      submitLabel={first ? 'Open survey' : 'Save changes'}
      successMessage={first ? 'The survey is open. Your students have been told.' : 'Saved.'}
    >
      <input type="hidden" name="offeringId" value={offeringId} />
      <Field
        name="closesOn"
        label="Closes on"
        hint={`At the end of the day, ${SURVEY_LIMITS.days} days from now at most.`}
      >
        <Input
          type="date"
          name="closesOn"
          required
          min={ahead(1)}
          max={ahead(SURVEY_LIMITS.days)}
          defaultValue={survey ? lastDayOf(survey.closesAt) : ahead(days)}
        />
      </Field>
    </FormDialog>
  );
  // It closes as a day ends, or the moment someone closes it.
  const day = survey && formatDate(new Date(survey.closesAt.getTime() - 1));
  return (
    <Section
      icon={<PageIcon name="chat" className="size-8" />}
      title="Survey at the end of the course"
      description={
        survey
          ? survey.open
            ? `Open until the end of ${day}.`
            : `Closed ${day}.`
          : 'Students say how well they can do each course outcome now.'
      }
      action={
        canRun &&
        (survey?.open ? (
          <>
            {window('survey-day', false)}
            <ActionForm
              action={closeSurvey}
              submitLabel="Close survey"
              submitVariant="outline"
              confirm={{
                title: 'Close the survey?',
                message: 'Students who have not answered can no longer answer.',
              }}
            >
              <input type="hidden" name="offeringId" value={offeringId} />
            </ActionForm>
          </>
        ) : (
          !survey && !draft && window('survey', true)
        ))
      }
    >
      {survey ? (
        <div className="grid gap-2">
          <p className="text-muted-foreground text-sm">
            <b className="text-foreground text-lg font-semibold tabular-nums">{survey.answered}</b> of {survey.students}{' '}
            students answered
          </p>
          <Progress
            value={survey.students > 0 ? (100 * survey.answered) / survey.students : 0}
            aria-hidden="true"
            className="h-1.5"
          />
          <p className="text-muted-foreground text-[0.8125rem]">
            {survey.open
              ? 'What they say shows once it is closed, as the class’s averages. Nobody sees who said what.'
              : survey.answered < SURVEY_LIMITS.leastAnswers
                ? `It counts from ${SURVEY_LIMITS.leastAnswers} answers, so that nobody’s answer can be told.`
                : 'Each course outcome shows their average, under “Students say”.'}
          </p>
        </div>
      ) : (
        <p className="text-muted-foreground text-[0.8125rem]">
          {!canRun
            ? 'Not open yet. Its teacher opens it.'
            : draft
              ? 'Open the class to its students first: they are the ones who answer.'
              : 'One question for each outcome, on their phone or computer. The class’s averages count in the programme’s outcomes, beside the marks.'}
        </p>
      )}
    </Section>
  );
}
