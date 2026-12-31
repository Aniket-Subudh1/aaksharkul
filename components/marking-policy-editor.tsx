'use client';

import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { CheckCircleIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { saveMarkingPolicy } from '@/app/(app)/settings/marking-policy/actions';
import { Field, FieldErrors } from '@/components/action-form';
import { Choice, Several, type Option } from '@/components/choice';
import { DialogStep, FormDialog } from '@/components/form-dialog';
import { MoreOptions } from '@/components/more-options';
import { NumberInput } from '@/components/number-input';
import { RowsInput, type RowBox } from '@/components/rows-input';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import type { PolicyChoices } from '@/lib/data/marking-policies';
import type { Values } from '@/lib/domain/rows';
import { COMPONENT_LABEL, formatMarks, SOURCE_LABEL } from '@/lib/format';
import { COMPONENTS, type Component } from '@/lib/schemas/exams';
import { MARKING_LIMITS, PART_SOURCES, type MarkingRules, type PartSource } from '@/lib/schemas/marking';

// M24 (UNI-09): what a course's marks are made of, as one bar out of 100: its internal parts, then the exam. What is
// still to be shared out stays empty.
export function SplitBar({ parts, exam, className }: { parts: readonly number[]; exam: number; className?: string }) {
  const internal = parts.reduce((sum, max) => sum + max, 0);
  const all = Math.max(100, internal + exam);
  return (
    <span aria-hidden="true" className={cn('bg-border flex h-1.5 gap-0.5 overflow-hidden rounded-full', className)}>
      {parts.map(
        (max, i) => max > 0 && <span key={i} className="bg-chart-1" style={{ width: `${(100 * max) / all}%` }} />,
      )}
      {exam > 0 && <span className="bg-chart-2" style={{ width: `${(100 * exam) / all}%` }} />}
    </span>
  );
}

// What its two colours are.
export function SplitKey({ internal, exam }: { internal?: number; exam?: number }) {
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
      {[
        { label: 'Internal marks', of: internal, colour: 'bg-chart-1' },
        { label: 'Exam', of: exam, colour: 'bg-chart-2' },
      ].map(({ label, of, colour }) => (
        <li key={label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={cn('size-2 rounded-[3px]', colour)} />
          {label}
          {of !== undefined && <b className="text-foreground font-semibold">{formatMarks(of)}</b>}
        </li>
      ))}
    </ul>
  );
}

type Grade = { grade: string; minPct: number };

// How 0 to 100 % is shared out among the grades (the look Aniket chose for the scale, F3): the higher the grade, the
// deeper its colour; the last, which nobody passes with, in red.
export function GradeBar({ scale }: { scale: readonly Grade[] }) {
  const up = scale.toSorted((a, b) => a.minPct - b.minPct);
  const bands = up.map((one, i) => ({ ...one, to: up[i + 1]?.minPct ?? 100 }));
  const drawn = up.length > 1 && up[0].minPct === 0 && bands.every((one) => one.grade && one.to > one.minPct);
  if (!drawn) {
    return (
      <p className="text-muted-foreground text-xs">Shown once each grade starts at a % of its own, the last at 0.</p>
    );
  }
  // One too close to the last shown has no room for its number.
  const ticks = bands.reduce<number[]>(
    (shown, { minPct }) => (shown.length === 0 || minPct - (shown.at(-1) ?? 0) >= 5 ? [...shown, minPct] : shown),
    [],
  );
  return (
    <div className="grid gap-1">
      <div
        role="img"
        aria-label={bands.map((one) => `${one.grade} from ${one.minPct} to ${one.to} %`).join(', ')}
        className="flex gap-0.5 overflow-hidden rounded-lg"
      >
        {bands.map(({ grade, minPct, to }, i) => (
          <span
            key={minPct}
            title={`${grade}: ${minPct}–${to} %`}
            style={{
              width: `${to - minPct}%`,
              background:
                i === 0
                  ? 'color-mix(in oklab, var(--destructive) 16%, var(--card))'
                  : `color-mix(in oklab, var(--brand) ${Math.round(18 + (72 * i) / (bands.length - 1))}%, var(--card))`,
            }}
            className="grid h-8 min-w-0 place-items-center overflow-hidden text-[0.6875rem] font-semibold"
          >
            {grade}
          </span>
        ))}
      </div>
      <div aria-hidden="true" className="text-muted-foreground relative h-4 text-[0.6875rem] tabular-nums">
        {ticks.map((from) => (
          <span key={from} style={{ left: `${from}%` }} className={cn('absolute', from > 0 && '-translate-x-1/2')}>
            {from}
          </span>
        ))}
        <span className="absolute right-0">100</span>
      </div>
    </div>
  );
}

const BEST: Option[] = Array.from({ length: MARKING_LIMITS.best }, (_, i) => ({
  value: String(i + 1),
  label: `The best ${i + 1}`,
}));

type Now = { internal: number; exam: number };
const nowOf = ({ parts, externalMax }: MarkingRules[Component]): Now => ({
  internal: parts.reduce((sum, part) => sum + part.max, 0),
  exam: externalMax,
});
const numberIn = (text: string | undefined) => Number(text) || 0;

// What a policy is before anyone changes it here: the one that is open, or what a new one starts from.
export type PolicyStart = {
  policyId?: string;
  // When it was last changed.
  updatedAt?: string;
  name: string;
  fromYear: number | null;
  programIds: readonly string[];
  courseIds: readonly string[];
  rules: MarkingRules;
};

// The full-screen editor of a marking policy (UX-06). A new one is gone through section by section; one that is there
// opens at any of them and is saved from any.
export function MarkingPolicyEditor({
  start,
  choices,
  from,
}: {
  start: PolicyStart;
  choices: PolicyChoices;
  // The policy a new one starts as a copy of.
  from?: string;
}) {
  const { rules } = start;
  const isNew = start.policyId === undefined;
  const [now, setNow] = useState({
    theory: nowOf(rules.theory),
    practice: nowOf(rules.practice),
    project: nowOf(rules.project),
  });
  return (
    <FormDialog
      openParam={isNew ? 'policy' : 'edit'}
      size="full"
      title={isNew ? 'New marking policy' : start.name}
      description={
        !isNew
          ? 'Classes that are there keep the rules they have, until you give them these.'
          : from
            ? `It starts as a copy of ${from}. Change what is different.`
            : 'It starts with what most rule books say. Change what yours says otherwise.'
      }
      steps={[
        { title: 'Whom it is for' },
        ...COMPONENTS.map((kind) => ({ title: COMPONENT_LABEL[kind], note: <Sum {...now[kind]} /> })),
        { title: 'Percentage and grades' },
      ]}
      free={!isNew}
      action={saveMarkingPolicy}
      submitLabel="Save marking policy"
      successMessage="Saved."
    >
      <DialogStep n={1}>
        {start.policyId && <input type="hidden" name="policyId" value={start.policyId} />}
        {start.updatedAt && <OpenedAt at={start.updatedAt} />}
        <div className="grid items-start gap-5 sm:grid-cols-2">
          <Field name="name" label="Name" hint="Teachers read it beside their marks.">
            <Input name="name" required maxLength={60} defaultValue={start.name} autoComplete="off" />
          </Field>
          <Choice
            name="fromYear"
            label="For batches that began in"
            hint="A later policy takes over from its own year on."
            options={choices.years}
            none="Any year"
            defaultValue={start.fromYear === null ? '' : String(start.fromYear)}
          />
        </div>
        <Several
          name="programIds[]"
          label="Programmes"
          optional
          options={choices.programmes}
          defaultValue={start.programIds}
          searchLabel="Search programmes"
          hint="Tick none, and it is for every programme."
        />
        <MoreOptions
          title="Only for some courses"
          note="Such as laboratories without an exam"
          open={start.courseIds.length > 0}
        >
          <Several
            name="courseIds[]"
            label="Courses"
            optional
            options={choices.courses}
            defaultValue={start.courseIds}
            searchLabel="Search by code or title"
            hint="Choose none, and it is for every course. A policy for a course goes before one for its programme."
          />
        </MoreOptions>
      </DialogStep>
      {COMPONENTS.map((kind, i) => (
        <DialogStep key={kind} n={i + 2}>
          <KindFields
            kind={kind}
            rules={rules[kind]}
            sources={choices.sources}
            onNow={(next) => setNow((before) => ({ ...before, [kind]: next }))}
          />
        </DialogStep>
      ))}
      <DialogStep n={5}>
        <GradeFields rules={rules} />
      </DialogStep>
    </FormDialog>
  );
}

// The policy as it was when the window opened. The page behind it is read again after every press, and what it says by
// then is not what the boxes here were filled with.
function OpenedAt({ at }: { at: string }) {
  const [opened] = useState(at);
  return <input type="hidden" name="updatedAt" value={opened} />;
}

// "40 + 60", and in red what it comes to where that is not 100.
function Sum({ internal, exam }: Now) {
  const total = internal + exam;
  return (
    <span className={cn(total !== 100 && 'text-destructive font-medium')}>
      {exam > 0 ? `${formatMarks(internal)} + ${formatMarks(exam)}` : `${formatMarks(internal)}, no exam`}
      {total !== 100 && ` = ${formatMarks(total)}`}
    </span>
  );
}

function KindFields({
  kind,
  rules,
  sources,
  onNow,
}: {
  kind: Component;
  rules: MarkingRules[Component];
  sources: readonly PartSource[];
  onNow: (now: Now) => void;
}) {
  const at = (box: string) => `${kind}${box}`;
  const { pass } = rules;
  const attended = rules.parts.find((part) => part.source === 'attendance');
  const [parts, setParts] = useState<Values[]>(() =>
    rules.parts.map((part) => ({
      [at('Key')]: part.key,
      [at('Name')]: part.name,
      [at('Max')]: String(part.max),
      [at('Source')]: part.source,
      [at('Best')]: part.best === null ? '' : String(part.best),
    })),
  );
  const [exam, setExam] = useState(String(rules.externalMax));
  const [start] = useState(parts);
  const marks = parts.map((part) => numberIn(part[at('Max')]));
  const internal = marks.reduce((sum, max) => sum + max, 0);
  const examMax = numberIn(exam);
  const hasExam = examMax > 0;
  // The list of sections says what stands here, also when the window opens anew after what was typed was discarded.
  const tell = useEffectEvent(() => onNow({ internal, exam: examMax }));
  useEffect(() => tell(), [internal, examMax]);
  const boxes: RowBox[] = [
    { key: at('Key'), label: 'Key', width: '', kind: 'hidden' },
    { key: at('Name'), label: 'Part', width: 'minmax(0,1.3fr)', span: 4, max: 40, example: 'Mid-term tests' },
    { key: at('Max'), label: 'Marks', width: '5rem', span: 2, kind: 'number', max: 100, step: 0.5, example: '20' },
    {
      key: at('Source'),
      label: 'Where the marks come from',
      width: 'minmax(0,1.3fr)',
      options: PART_SOURCES.filter(
        (source) =>
          // One it has already is there to keep, also where its module is off by now.
          rules.parts.some((part) => part.source === source) ||
          (sources.includes(source) && (source !== 'reviews' || kind === 'project')),
      ).map((source) => ({ value: source, label: SOURCE_LABEL[source] })),
      start: kind === 'theory' ? 'assessments' : 'entered',
    },
    {
      key: at('Best'),
      label: 'Which tests count',
      width: '8.5rem',
      options: BEST,
      none: 'All of them',
      when: { box: at('Source'), is: 'assessments' },
    },
  ];
  return (
    <>
      <Total internal={internal} parts={marks} exam={examMax} />
      <RowsInput
        label="Internal marks"
        noun="part"
        boxes={boxes}
        count={at('Rows')}
        initial={start}
        least={2}
        most={MARKING_LIMITS.parts}
        short
        onRows={setParts}
      />
      {/* Each a group of its own: beside one another on a laptop, so that the section is seen whole. */}
      <div className="grid items-start gap-x-8 gap-y-5 md:auto-cols-fr md:grid-flow-col">
        <div hidden={!parts.some((part) => part[at('Source')] === 'attendance')}>
          <RowsInput
            label="What attendance gives"
            noun="step"
            boxes={[
              {
                key: at('StepPct'),
                label: 'From %',
                width: 'minmax(0,7rem)',
                span: 2,
                kind: 'number',
                max: 100,
                example: '95',
              },
              {
                key: at('StepMarks'),
                label: 'Marks',
                width: 'minmax(0,7rem)',
                span: 2,
                kind: 'number',
                max: 100,
                step: 0.25,
                example: '10',
              },
            ]}
            count={at('Steps')}
            initial={(attended?.bands ?? []).map((band) => ({
              [at('StepPct')]: String(band.minPct),
              [at('StepMarks')]: String(band.marks),
            }))}
            least={2}
            most={MARKING_LIMITS.bands}
            short
            hint="Of the live classes held. Below the last step it gives none."
          />
        </div>
        <Group title={kind === 'theory' ? 'End-of-course exam' : 'Examiner at the end'}>
          <Field name={at('Exam')} label="It counts for" hint="0 where there is none.">
            <NumberInput
              name={at('Exam')}
              required
              min={0}
              max={100}
              step={0.5}
              unit="marks"
              value={exam}
              onChange={(event) => setExam(event.target.value)}
            />
          </Field>
          <WithExam there={hasExam}>
            <Field name={at('Paper')} label="The paper is out of" hint={`Empty: the same, ${exam}.`}>
              <NumberInput
                name={at('Paper')}
                min={1}
                max={500}
                unit="marks"
                defaultValue={rules.paperMax ?? undefined}
              />
            </Field>
          </WithExam>
        </Group>
        <Group title="What a student needs at least">
          <WithExam there={hasExam}>
            <Least name={at('LeastExam')} label="In the exam" pct={pass.exam} of={examMax} />
            <Least name={at('LeastInternal')} label="In the internal marks" pct={pass.internal} of={internal} />
          </WithExam>
          <Least
            name={at('LeastTogether')}
            label={hasExam ? 'In both together' : 'In all'}
            pct={pass.together}
            of={100}
          />
        </Group>
      </div>
    </>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <fieldset className="grid gap-3">
    <legend className="pb-3 text-sm font-semibold">{title}</legend>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-6 gap-y-4">{children}</div>
  </fieldset>
);

// What is asked only where there is an exam. It keeps what was typed while the box that says so is emptied to be typed anew.
const WithExam = ({ there, children }: { there: boolean; children: ReactNode }) => (
  <fieldset hidden={!there} disabled={!there} className="contents">
    {children}
  </fieldset>
);

// A least mark as a share, and what that comes to.
function Least({ name, label, pct, of }: { name: string; label: string; pct: number | null; of: number }) {
  const [typed, setTyped] = useState(pct === null ? '' : String(pct));
  const least = numberIn(typed);
  return (
    <Field
      name={name}
      label={label}
      hint={least > 0 && of > 0 ? `${formatMarks((least * of) / 100)} of ${formatMarks(of)} marks` : 'Nothing asked'}
    >
      <NumberInput
        name={name}
        min={1}
        max={100}
        step="any"
        unit="%"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
    </Field>
  );
}

function Total({ parts, internal, exam }: { parts: number[]; internal: number; exam: number }) {
  const total = internal + exam;
  const off = 100 - total;
  return (
    <div className="bg-muted/60 grid gap-2.5 rounded-2xl px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-muted-foreground text-sm">
          <b className="text-foreground text-[1.375rem] leading-none font-semibold tracking-[-0.045em] tabular-nums">
            {formatMarks(total)}
          </b>{' '}
          of 100 marks
        </p>
        <SplitKey internal={internal} exam={exam} />
        <p
          role="status"
          className={cn(
            'flex items-center gap-1.5 text-sm font-medium',
            off === 0 ? 'text-success' : 'text-destructive',
          )}
        >
          {off === 0 ? <CheckCircleIcon weight="fill" /> : <WarningCircleIcon weight="fill" />}
          {off === 0
            ? 'It adds up'
            : off > 0
              ? `${formatMarks(off)} still to share out`
              : `${formatMarks(-off)} too many`}
        </p>
      </div>
      <SplitBar parts={parts} exam={exam} className="h-2.5" />
    </div>
  );
}

function GradeFields({ rules: { rounding, grades } }: { rules: MarkingRules }) {
  const [scale, setScale] = useState<Values[]>(() =>
    grades.scale.map((one) => ({
      grade: one.grade,
      gradeFrom: String(one.minPct),
      gradePoints: String(one.points),
    })),
  );
  const [start] = useState(scale);
  return (
    <>
      <div className="bg-muted/60 grid gap-2.5 rounded-2xl px-4 py-3">
        <p className="text-sm font-medium">Which percentage earns which grade</p>
        <GradeBar
          scale={scale.map((one) => ({
            grade: one.grade.trim(),
            minPct: one.gradeFrom.trim() === '' ? NaN : Number(one.gradeFrom),
          }))}
        />
      </div>
      <div className="grid items-start gap-x-10 gap-y-5 md:grid-cols-[minmax(0,1fr)_minmax(0,19rem)]">
        <RowsInput
          label="Grades"
          noun="grade"
          count="grades"
          boxes={[
            { key: 'grade', label: 'Grade', width: '5.5rem', span: 2, max: 4, once: true, example: 'O' },
            { key: 'gradeFrom', label: 'From %', width: '6rem', span: 2, kind: 'number', max: 100, step: 0.01 },
            { key: 'gradePoints', label: 'Points', width: '6rem', span: 2, kind: 'number', max: 10, step: 0.5 },
          ]}
          initial={start}
          most={MARKING_LIMITS.grades}
          short
          onRows={setScale}
          hint="In any order. The one from 0 % is for whoever does not pass."
        />
        <div className="grid gap-5">
          <Choice
            name="rounding"
            label="The course percentage is rounded"
            options={[
              { value: 'nearest', label: 'To the nearest whole number', detail: '69.5 becomes 70, 69.4 becomes 69' },
              { value: 'up', label: 'Up to a whole number', detail: '69.1 becomes 70' },
              { value: 'none', label: 'Not at all', detail: '69.13 stays 69.13' },
            ]}
            defaultValue={rounding}
          />
          <div className="grid grid-cols-2 gap-4">
            <Field name="absentGrade" label="Absent in the exam">
              <Input name="absentGrade" required maxLength={4} defaultValue={grades.absentGrade} autoComplete="off" />
            </Field>
            <Field name="absentPoints" label="Its points">
              <NumberInput
                name="absentPoints"
                required
                min={0}
                max={10}
                step={0.5}
                defaultValue={grades.absentPoints}
                className="w-full"
              />
            </Field>
          </div>
          <div className="grid gap-1.5">
            <input type="hidden" name="showSgpa" value="no" />
            <label className="flex items-start gap-2.5 text-sm">
              <Checkbox name="showSgpa" value="yes" defaultChecked={grades.showSgpa} className="mt-0.5" />
              Show the SGPA on grade sheets
            </label>
            <FieldErrors name="showSgpa" />
          </div>
        </div>
      </div>
    </>
  );
}
