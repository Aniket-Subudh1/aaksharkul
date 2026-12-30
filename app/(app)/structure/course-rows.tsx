'use client';

import { useId, useState } from 'react';
import { Field } from '@/components/action-form';
import { Choice, Several } from '@/components/choice';
import { MoreOptions } from '@/components/more-options';
import { RowsInput } from '@/components/rows-input';
import { Input } from '@/components/ui/input';
import type { ProgramPlan } from '@/lib/data/structure';

const credits = { kind: 'number', width: '4.25rem', span: 2, max: 30, step: 0.5, optional: 'unsaid' } as const;

// What a programme teaches in its semesters, a row a course (M24, UNI-10). The semesters there are, and the one that
// comes first, follow the programme that is chosen; on a programme's own page that is `programId`.
export function CourseRows({
  plans: all,
  programId,
  semester,
}: {
  plans: ProgramPlan[];
  programId?: string;
  // The one the page shows.
  semester?: number;
}) {
  const id = useId();
  // A course goes into a semester, so nobody can add one before it is known how many there are.
  const plans = all.filter((one) => one.semesters);
  const unsaid = all.filter((one) => !one.semesters).map((one) => one.code);
  const [chosen, setChosen] = useState(programId ?? (plans.length === 1 ? plans[0].id : ''));
  const plan = plans.find((one) => one.id === chosen);
  const semesters = Array.from({ length: plan?.semesters ?? 12 }, (_, i) => i + 1);
  const others = plans
    .filter((one) => one.id !== chosen)
    .map(({ id, code, name }) => ({ value: id, label: code, detail: name }));
  return (
    <>
      {programId ? (
        <input type="hidden" name="programId" value={programId} />
      ) : (
        <Choice
          name="programId"
          label="Programme"
          hint={
            unsaid.length > 0
              ? `Not here, as nobody has said how many semesters they take: ${unsaid.join(', ')}.`
              : undefined
          }
          options={plans.map(({ id, code, name }) => ({ value: id, label: `${code} · ${name}` }))}
          onValueChange={setChosen}
        />
      )}
      <RowsInput
        label="Courses"
        noun="course"
        low
        boxes={[
          {
            key: 'semester',
            label: 'Semester',
            width: '5rem',
            span: 2,
            start: String(semester ?? plan?.next ?? 1),
            follows: 'same',
            options: semesters.map((n) => ({ value: String(n), label: String(n) })),
          },
          {
            key: 'code',
            label: 'Code',
            width: '7rem',
            span: 4,
            kind: 'code',
            max: 20,
            example: 'CSE2101',
            also: ' ',
            once: true,
          },
          {
            key: 'title',
            label: 'Title',
            width: 'minmax(0,1fr)',
            max: 160,
            optional: 'unsaid',
            example: 'Data Structures',
          },
          { key: 'theory', label: 'Theory credits', example: '3', ...credits },
          { key: 'practice', label: 'Practical credits', example: '1', ...credits },
          { key: 'project', label: 'Project credits', example: '0', ...credits },
        ]}
        hint="A new course needs its title and credits. One that is in the catalogue already needs its code alone."
      />
      <MoreOptions title="More options" note={others.length > 0 ? 'Electives, other programmes' : 'Electives'}>
        <Field
          name="group"
          label="Students choose from these"
          hint="Give them a name if students take only some of these courses. Leave it empty where everyone takes them all."
        >
          <Input name="group" maxLength={60} autoComplete="off" list={`${id}-groups`} placeholder="Electives I" />
        </Field>
        <datalist id={`${id}-groups`}>
          {plan?.baskets.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        {others.length > 0 && (
          <Several
            name="alsoIds[]"
            label="These programmes teach them in the same semesters"
            optional
            options={others}
            searchLabel="Search programmes"
          />
        )}
      </MoreOptions>
    </>
  );
}
