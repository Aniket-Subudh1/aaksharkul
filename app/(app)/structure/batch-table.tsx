'use client';

import { useId, type KeyboardEvent } from 'react';
import { useFormWords, Words } from '@/components/action-form';
import { NumberInput } from '@/components/number-input';
import type { ProgramPlan } from '@/lib/data/structure';
import { startYears } from '@/lib/domain/setup';
import { MAX_SECTIONS } from '@/lib/schemas/structure';

const YEAR = ['To come', '1st year', '2nd year', '3rd year'];
const yearWords = (year: number) => YEAR[year] ?? `${year}th year`;

// Every programme with the years its students began in, and one number to write for each: how many sections they are in
// (M24, UNI-01). A batch that is here says its sections instead.
export function BatchTable({ plans, today }: { plans: ProgramPlan[]; today: string }) {
  const id = useId();
  const { errors } = useFormWords();
  const rows = plans.flatMap((plan) => (plan.semesters ? [{ ...plan, years: startYears(today, plan.semesters) }] : []));
  // They all begin with the same year; the longest programme has the most.
  const years = rows.map((row) => row.years).toSorted((a, b) => b.length - a.length)[0] ?? [];
  const unsaid = plans.filter((plan) => !plan.semesters).map((plan) => plan.code);
  const tracks = { gridTemplateColumns: `minmax(0,1fr) repeat(${years.length}, 5rem)` };
  // Enter goes on to the next box; it does not save what is half filled in.
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    const boxes = [...event.currentTarget.querySelectorAll('input')];
    boxes[boxes.indexOf(event.target) + 1]?.focus();
  }
  return (
    <div className="grid gap-2.5">
      <div
        data-ux="rows"
        data-scroll-box
        onKeyDown={onKeyDown}
        className="-m-1 grid gap-3 p-1 sm:max-h-[min(24rem,48dvh)] sm:scroll-pt-10 sm:gap-0 sm:overflow-y-auto sm:overscroll-contain sm:border-b"
      >
        <div
          aria-hidden="true"
          style={tracks}
          className="bg-card sticky -top-1 z-10 hidden items-end gap-x-3 border-b pb-2 text-xs sm:grid"
        >
          <span className="text-muted-foreground font-medium">Programme</span>
          {years.map(({ startYear, year }) => (
            <span key={startYear} className="grid leading-tight">
              <b className="font-semibold tabular-nums">{startYear}</b>
              <span className="text-muted-foreground">{yearWords(year)}</span>
            </span>
          ))}
        </div>
        {rows.map((plan) => {
          const boxOf = (startYear: number) => `sections_${plan.id}_${startYear}`;
          const said = years.flatMap(({ startYear }) =>
            (errors[boxOf(startYear)] ?? []).map((words) => `${startYear}: ${words}`),
          );
          return (
            <div
              key={plan.id}
              role="group"
              aria-label={plan.name}
              style={tracks}
              className="grid items-center gap-3 max-sm:grid-cols-4! max-sm:rounded-xl max-sm:border max-sm:p-3.5 sm:gap-y-1.5 sm:border-b sm:py-2 sm:last:border-b-0"
            >
              <span className="grid min-w-0 leading-snug max-sm:col-span-4">
                <b className="text-sm font-semibold">{plan.code}</b>
                <span className="text-muted-foreground text-xs text-pretty">{plan.name}</span>
              </span>
              {years.map(({ startYear, year }) => {
                const here = plan.batches.find((batch) => batch.startYear === startYear);
                if (!here && !plan.years.some((one) => one.startYear === startYear)) {
                  return <span key={startYear} className="max-sm:hidden" />;
                }
                const words = (
                  <span aria-hidden="true" className="grid text-xs leading-tight sm:hidden">
                    <b className="font-semibold tabular-nums">{startYear}</b>
                    <span className="text-muted-foreground">{yearWords(year)}</span>
                  </span>
                );
                if (here) {
                  return (
                    <div key={startYear} className="grid min-w-0 content-start gap-1.5">
                      {words}
                      <span className="text-muted-foreground flex min-h-9 items-center text-sm">
                        <span className="sr-only">{startYear}: here already, </span>
                        {sectionWords(here.sections)}
                      </span>
                    </div>
                  );
                }
                const box = boxOf(startYear);
                return (
                  <label key={startYear} data-field={box} className="grid min-w-0 content-start gap-1.5">
                    {words}
                    <span className="sr-only">
                      Sections of {plan.code} {startYear}
                    </span>
                    <NumberInput
                      name={box}
                      min={1}
                      max={MAX_SECTIONS}
                      enterKeyHint="next"
                      aria-invalid={Boolean(errors[box]?.length)}
                      aria-describedby={errors[box]?.length ? `${id}-${plan.id}` : undefined}
                      className="w-full"
                    />
                  </label>
                );
              })}
              {said.length > 0 && (
                <div id={`${id}-${plan.id}`} role="alert" className="col-span-full grid gap-1">
                  <Words errors={said} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-muted-foreground text-xs leading-relaxed">
        Write 1 where the whole year sits together, and leave a year without students empty. Sections are called A, B, C
        and so on, until you change that on the programme’s page.
        {unsaid.length > 0 && ` Not here, as nobody has said how many semesters they take: ${unsaid.join(', ')}.`}
      </p>
    </div>
  );
}

// "A, B, C", or for many "A to F".
const sectionWords = (sections: string[]) =>
  sections.length === 0
    ? 'Added'
    : sections.length > 3
      ? `${sections[0]} to ${sections[sections.length - 1]}`
      : sections.join(', ');
