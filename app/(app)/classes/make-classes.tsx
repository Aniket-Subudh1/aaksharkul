'use client';

import { Fragment, useState } from 'react';
import { CaretDownIcon } from '@phosphor-icons/react';
import { makeTermClasses } from './actions';
import { FieldErrors } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/cn';
import type { TermPlan } from '@/lib/data/offerings';
import { someOf } from '@/lib/format';

type Batch = TermPlan['batches'][number];

const n = (count: number) => count.toLocaleString('en-IN');
const many = (count: number, one: string, more = `${one}s`) => `${n(count)} ${count === 1 ? one : more}`;
// What a select holds: a semester, '' for a batch that sits this term out, or a mix of them in its year.
const OUT = '';
const MIXED = 'mixed';

// M24 (UNI-10; J1): what making a term's classes would make, year by year, before anything is made. Each batch is taken
// to be in the semester its year and the term's first day say; that can be changed for a year, or for one batch.
export function MakeClasses({ termId, term, plan }: { termId: string; term: string; plan: TermPlan }) {
  const expected = () => Object.fromEntries(plan.batches.map((batch) => [batch.id, String(batch.semester ?? OUT)]));
  const [chosen, setChosen] = useState<Record<string, string>>(expected);
  const [open, setOpen] = useState<number | null>(null);
  const pickOf = (batch: Batch) => chosen[batch.id] ?? OUT;
  const classesOf = (batch: Batch, of: 'courses' | 'classes' | 'chosen' = 'classes') =>
    pickOf(batch) === OUT ? 0 : (batch[of][Number(pickOf(batch)) - 1] ?? 0);
  const total = (batches: readonly Batch[], of: (batch: Batch) => number) =>
    batches.reduce((sum, batch) => sum + of(batch), 0);
  const choose = (batches: readonly Batch[], semester: string) =>
    setChosen((before) => ({
      ...before,
      ...Object.fromEntries(
        batches.map((batch) => [batch.id, Number(semester) > batch.classes.length ? OUT : semester]),
      ),
    }));
  const years = [...new Set(plan.batches.map((batch) => batch.startYear))].toSorted((a, b) => b - a);
  const making = plan.batches.filter((batch) => classesOf(batch) > 0);
  const classes = total(making, (batch) => classesOf(batch));
  const chosenByStudents = total(making, (batch) => classesOf(batch, 'chosen'));
  const unplaced = total(making, (batch) => batch.unplaced);
  const bare = plan.batches.filter((batch) => pickOf(batch) !== OUT && classesOf(batch, 'courses') === 0);
  const unmarked = plan.batches.filter((batch) => pickOf(batch) !== OUT && batch.noPolicy[Number(pickOf(batch)) - 1]);
  // Why nothing would be made for some batches: they have their classes, sit the term out, no marking policy counts for
  // them, or they have no courses then.
  const why = (batches: readonly Batch[]) =>
    batches.every((batch) => pickOf(batch) === OUT)
      ? 'None'
      : batches.some((batch) => unmarked.includes(batch))
        ? 'No policy'
        : batches.some((batch) => classesOf(batch, 'courses') > 0)
          ? 'Made'
          : 'No courses';

  const semesters = (batches: readonly Batch[], label: string) => {
    const picks = new Set(batches.map(pickOf));
    const longest = Math.max(...batches.map((batch) => batch.classes.length));
    return (
      <NativeSelect
        aria-label={label}
        size="sm"
        value={picks.size === 1 ? [...picks][0] : MIXED}
        onChange={(event) => choose(batches, event.target.value)}
      >
        {picks.size > 1 && (
          <NativeSelectOption value={MIXED} disabled>
            Not all the same
          </NativeSelectOption>
        )}
        {Array.from({ length: longest }, (_, i) => (
          <NativeSelectOption key={i} value={String(i + 1)}>
            Semester {i + 1}
          </NativeSelectOption>
        ))}
        <NativeSelectOption value={OUT}>Not this term</NativeSelectOption>
      </NativeSelect>
    );
  };
  const number = (count: number, none: string, word = 'sr-only') =>
    count > 0 ? (
      <>
        <b className="font-semibold">{n(count)}</b>
        <span className={word}> {count === 1 ? 'class' : 'classes'}</span>
      </>
    ) : (
      <span className="text-muted-foreground">{none}</span>
    );
  const row =
    'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_10rem_5rem]';

  return (
    <FormDialog
      openParam="make"
      size="wide"
      icon={<PageIcon name="offerings" className="size-8" />}
      title={`Make the classes of ${term}`}
      description="Each section gets one class for every course of its semester, with its students in it."
      action={makeTermClasses}
      submitLabel={classes > 0 ? `Make ${many(classes, 'class', 'classes')}` : 'Make classes'}
      successMessage="Making the classes."
      onDiscard={() => setChosen(expected)}
    >
      <input type="hidden" name="termId" value={termId} />
      {making.map((batch) => (
        <input key={batch.id} type="hidden" name="batches[]" value={`${batch.id}:${pickOf(batch)}`} />
      ))}
      <div className="text-sm">
        <div
          aria-hidden="true"
          className={cn(row, 'text-muted-foreground border-b pb-2 text-[0.8125rem] max-sm:hidden')}
        >
          <span>Batches</span>
          <span>Semester this term</span>
          <span className="text-right">Classes</span>
        </div>
        <ul>
          {years.map((year) => {
            const batches = plan.batches.filter((batch) => batch.startYear === year);
            const shown = open === year;
            return (
              <Fragment key={year}>
                <li className={cn(row, 'border-b py-2.5')}>
                  <button
                    type="button"
                    aria-expanded={shown}
                    onClick={() => setOpen(shown ? null : year)}
                    className="focus-visible:ring-ring/60 flex min-w-0 items-center gap-2.5 rounded-lg text-left outline-none focus-visible:ring-2 pointer-coarse:min-h-11"
                  >
                    <CaretDownIcon
                      aria-hidden="true"
                      className={cn(
                        'text-muted-foreground size-3.5 shrink-0 transition-transform',
                        !shown && '-rotate-90',
                      )}
                    />
                    <span className="grid min-w-0 leading-snug">
                      <b className="font-semibold">Started in {year}</b>
                      <span className="text-muted-foreground text-xs">
                        {many(batches.length, 'batch', 'batches')} ·{' '}
                        {many(
                          total(batches, (batch) => batch.students),
                          'student',
                        )}
                      </span>
                    </span>
                  </button>
                  <span className="max-sm:order-last max-sm:col-span-2 max-sm:pl-6">
                    {semesters(batches, `The semester of the batches that started in ${year}`)}
                  </span>
                  <span className="text-right tabular-nums">
                    {number(
                      total(batches, (batch) => classesOf(batch)),
                      why(batches),
                      // A phone has no head over the numbers.
                      'text-muted-foreground sm:sr-only',
                    )}
                  </span>
                </li>
                {shown &&
                  batches.map((batch) => (
                    <li key={batch.id} className={cn(row, 'bg-muted/50 -mx-3 border-b px-3 py-2 pl-9')}>
                      <span className="grid min-w-0 leading-snug">
                        <span className="font-medium">{batch.name}</span>
                        <span className="text-muted-foreground text-xs">{many(batch.students, 'student')}</span>
                      </span>
                      <span className="max-sm:order-last max-sm:col-span-2">
                        {semesters([batch], `The semester of ${batch.name}`)}
                      </span>
                      <span className="text-right tabular-nums">{number(classesOf(batch), why([batch]))}</span>
                    </li>
                  ))}
              </Fragment>
            );
          })}
        </ul>
        <FieldErrors name="batches[]" />
        {(unmarked.length > 0 || bare.length > 0 || chosenByStudents > 0 || unplaced > 0 || plan.noSemester > 0) && (
          <ul className="text-muted-foreground mt-3 grid gap-1 text-[0.8125rem]">
            {unmarked.length > 0 && (
              <li>
                No marking policy counts for {someOf(unmarked.map((batch) => batch.name))} yet, so nothing is made for{' '}
                {unmarked.length === 1 ? 'it' : 'them'}.
              </li>
            )}
            {bare.length > 0 && (
              <li>
                {someOf(bare.map((batch) => batch.name))} {bare.length === 1 ? 'has' : 'have'} no courses in the
                semester chosen, so nothing is made for {bare.length === 1 ? 'it' : 'them'}.
              </li>
            )}
            {chosenByStudents > 0 && (
              <li>
                {many(chosenByStudents, 'class is', 'classes are')} of courses that students choose. They start empty:
                add whoever chose one on its People page.
              </li>
            )}
            {unplaced > 0 && (
              <li>
                {many(unplaced, 'student is', 'students are')} in no section yet. They join their classes once they have
                one.
              </li>
            )}
            {plan.noSemester > 0 && (
              <li>
                {many(plan.noSemester, 'course has', 'courses have')} no semester, so no class is made for{' '}
                {plan.noSemester === 1 ? 'it' : 'them'}.
              </li>
            )}
          </ul>
        )}
      </div>
    </FormDialog>
  );
}
