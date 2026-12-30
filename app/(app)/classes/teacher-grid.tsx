'use client';

import { useState, type KeyboardEvent } from 'react';
import { findPeople } from '@/app/(app)/meetings/actions';
import { useFormWords, Words } from '@/components/action-form';
import { Combobox, type Option } from '@/components/choice';
import { cn } from '@/lib/cn';
import type { TeacherGrid as Grid } from '@/lib/data/offerings';

type Class = Grid['courses'][number]['classes'][number];

// As many sections side by side as leave a name room: up to three from a tablet on, four and five on a laptop. More go
// on to the next line, each with its own label, as every section does where there is no room.
const ABREAST = 5;
const TABLET = {
  rows: 'sm:scroll-pt-10',
  head: 'max-sm:hidden',
  boxes: 'max-sm:grid-cols-1!',
  box: 'max-sm:grid-cols-[6rem_minmax(0,1fr)]',
  label: 'sm:sr-only',
};
const LAPTOP = {
  rows: 'lg:scroll-pt-10',
  head: 'max-lg:hidden',
  boxes: 'max-lg:grid-cols-1!',
  box: 'max-lg:grid-cols-[6rem_minmax(0,1fr)]',
  label: 'lg:sr-only',
};
const NOBODY: Option = { value: '', label: 'Nobody yet' };

// Whoever teaches here, beyond the batch's own department.
async function beyond(typed: string): Promise<Option[]> {
  const found = await findPeople({ q: typed, scope: 'faculty' });
  return found.ok ? found.data.map(({ id, name, detail }) => ({ value: id, label: name, detail })) : [];
}

// Who teaches a batch's classes (M24, UNI-10): a row a course, a box for each section nobody teaches yet. What is chosen
// stays while another batch is looked at, and is saved together. A class that has its teachers is changed on its own.
export function TeacherGrid({ grid: { batches, batchId, sections, courses, teachers } }: { grid: Grid }) {
  const { errors, righted } = useFormWords();
  const [chosen, setChosen] = useState<Record<string, Option>>({});
  const near = teachers.map(({ id, label }): Option => ({ value: id, label }));
  const abreast = sections.length <= ABREAST;
  const from = sections.length > 3 ? LAPTOP : TABLET;
  const tracks = { gridTemplateColumns: `repeat(${Math.min(Math.max(sections.length, 1), ABREAST)}, minmax(0, 1fr))` };

  function give(classes: Class[], person: Option) {
    setChosen((before) => {
      const next = { ...before };
      for (const { id } of classes) {
        if (person.value) next[id] = person;
        else delete next[id];
      }
      return next;
    });
    for (const { id } of classes) righted(`teacher_${id}`);
  }

  // Enter goes on to the next box; it does not save what is half filled in.
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Enter' || event.defaultPrevented || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    const boxes = [...event.currentTarget.querySelectorAll('input')];
    boxes[boxes.indexOf(event.target) + 1]?.focus();
  }

  const here = courses.flatMap((course) => course.classes);
  const without = here.filter((one) => one.teachers.length === 0);
  const left = without.filter((one) => !chosen[one.id]).length;
  // What was chosen for other batches, whose boxes are not in view, and how many of their classes still have nobody.
  const elsewhere = Object.keys(chosen).filter((id) => !here.some((one) => one.id === id)).length;
  const rest = batches.reduce((sum, one) => sum + (one.id === batchId ? 0 : one.waiting), 0) - elsewhere;
  const row =
    'grid gap-x-5 gap-y-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)] md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]';
  return (
    <div className="grid gap-2.5">
      <div
        data-ux="rows"
        data-scroll-box
        onKeyDown={onKeyDown}
        className={cn(
          '-m-1 p-1 sm:max-h-[min(28rem,50dvh)] sm:overflow-y-auto sm:overscroll-contain sm:border-b',
          from.rows,
        )}
      >
        {abreast && (
          <div
            aria-hidden="true"
            className={cn(
              row,
              'bg-card text-muted-foreground sticky -top-1 z-10 border-b pb-2 text-xs font-medium',
              from.head,
            )}
          >
            <span>Course</span>
            <div style={tracks} className="grid gap-x-3">
              {sections.length === 0 ? (
                <span>Teacher</span>
              ) : (
                sections.map((section) => <span key={section}>Section {section}</span>)
              )}
            </div>
          </div>
        )}
        {courses.map((course) => {
          const open = course.classes.filter((one) => one.teachers.length === 0);
          const first = open.flatMap((one) => chosen[one.id] ?? []).at(0);
          const same = first && open.some((one) => chosen[one.id]?.value !== first.value) ? first : null;
          return (
            <div
              key={course.id}
              role="group"
              aria-label={course.label}
              tabIndex={-1}
              className={cn(row, 'border-b py-2.5 outline-none last:border-b-0')}
            >
              <div className="grid min-w-0 content-center leading-snug">
                <span className="text-sm font-semibold text-pretty">{course.label}</span>
                <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
                  {course.code}
                  {same && (
                    <button
                      type="button"
                      onClick={(event) => {
                        give(open, same);
                        // The button goes, so the cursor stays with its course.
                        event.currentTarget.closest<HTMLElement>('[role=group]')?.focus({ preventScroll: true });
                      }}
                      className="text-brand-ink -my-1 min-h-6 rounded font-medium underline underline-offset-4 pointer-coarse:-my-3.5 pointer-coarse:min-h-11"
                    >
                      {same.label} for all of them
                    </button>
                  )}
                </span>
              </div>
              <div style={tracks} className={cn('grid items-start gap-3', from.boxes)}>
                {(sections.length === 0 || course.classes.some((one) => one.section === null)
                  ? course.classes
                  : sections.map((section) => course.classes.find((one) => one.section === section) ?? section)
                ).map((one) => {
                  if (typeof one === 'string') {
                    return (
                      <span
                        key={one}
                        className={cn('text-muted-foreground flex min-h-9 items-center text-sm', from.head)}
                      >
                        {abreast ? '—' : `${one}: no class`}
                      </span>
                    );
                  }
                  const place = `teacher_${one.id}`;
                  const person = chosen[one.id];
                  const said = errors[place];
                  const name = one.section
                    ? `Section ${one.section}`
                    : one.elective
                      ? 'Those who choose it'
                      : 'The whole batch';
                  return (
                    <div
                      key={one.id}
                      data-field={place}
                      className={cn(
                        'grid min-w-0 items-center gap-x-3 gap-y-1.5',
                        from.box,
                        one.section === null && 'col-span-full',
                      )}
                    >
                      <span className={cn('text-muted-foreground text-xs', abreast && one.section && from.label)}>
                        {name}
                      </span>
                      {one.teachers.length > 0 ? (
                        <span className="flex min-h-9 items-center text-sm">{one.teachers.join(', ')}</span>
                      ) : (
                        <Combobox
                          label={`${course.label}, ${name}`}
                          options={person ? [NOBODY, person, ...near.filter((o) => o.value !== person.value)] : near}
                          value={person?.value ?? ''}
                          placeholder="Nobody yet"
                          required={false}
                          more={beyond}
                          onValueChange={(_, picked) => give([one], picked)}
                          aria-invalid={Boolean(said?.length)}
                          aria-describedby={said?.length ? `${place}-error` : undefined}
                        />
                      )}
                      {said && said.length > 0 && (
                        <div id={`${place}-error`} role="alert" className="col-span-full">
                          <Words errors={said} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <p role="status" className="text-sm font-medium">
        {without.length === 0
          ? 'Every class of this batch has its teacher. To change one, open the class in the list.'
          : left === 0
            ? `All of this batch is filled in. ${rest > 0 ? 'Choose the next batch, or save.' : 'Save the teachers now.'}`
            : `${left} of this batch’s classes ${left === 1 ? 'has' : 'have'} nobody yet.`}
        {elsewhere > 0 && ` ${elsewhere} chosen in other batches ${elsewhere === 1 ? 'is' : 'are'} saved with these.`}
      </p>
      <p className="text-muted-foreground text-xs leading-relaxed">
        {near.length === 0 && 'Nobody teaches in this department yet: add its teachers under People. '}
        Someone of another department is found by typing their name. A second teacher is added on the class itself.
      </p>
      {Object.entries(chosen).map(([id, person]) => (
        <input key={id} type="hidden" name={`teacher_${id}`} value={person.value} />
      ))}
    </div>
  );
}
