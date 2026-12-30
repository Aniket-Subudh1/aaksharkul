'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { UserPlusIcon } from '@phosphor-icons/react';
import { addStaff, addStudents, countSections } from './actions';
import { Field } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { RowsElsewhere, RowsInput } from '@/components/rows-input';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import type { PeoplePlaces, RoleOption } from '@/lib/data/people';

const WHO = [
  { value: 'students', label: 'Students' },
  { value: 'staff', label: 'Teachers and staff' },
];
const EMAIL = { key: 'email', label: 'E-mail', width: 'minmax(0,1fr)', kind: 'email', max: 254, once: true } as const;
// A number a college gives its people itself, like 26CSE001 or 21/CS/045.
const OWN = { kind: 'code', max: 30, also: ' ./', once: true } as const;

// M24 (UNI-01; J1): a university's people written on the page, a row each: the students of a section, or those who teach
// and work here. A whole year at once comes from a file beside it.
export function AddPeopleInRows({
  places,
  roles,
  batchId,
  addsBatches,
  leads,
}: {
  places: PeoplePlaces;
  // Those the viewer may give, but Student.
  roles: RoleOption[];
  // The batch the page shows, if it is one of them.
  batchId?: string;
  // Whether the viewer may add the batches themselves.
  addsBatches: boolean;
  // Whether this is the page's main button.
  leads: boolean;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  // Students go into a batch, so before the first one those who teach are added.
  const who = picked ?? (places.batches.length > 0 ? 'students' : 'staff');
  const students = who === 'students';
  // Both stay, so that going from one to the other loses nothing. The one in use stands first, as their boxes have the
  // same names; the other is neither checked nor sent.
  const lists = [
    <fieldset key="students" hidden={!students} disabled={!students} className="grid min-w-0 gap-5">
      {places.batches.length > 0 ? (
        <Students batches={places.batches} batchId={batchId} />
      ) : (
        <NoBatches addsBatches={addsBatches} />
      )}
    </fieldset>,
    <fieldset key="staff" hidden={students} disabled={students} className="grid min-w-0 gap-5">
      <Staff departments={places.departments} roles={roles} />
    </fieldset>,
  ];
  return (
    <FormDialog
      trigger={
        <Button variant={leads ? 'default' : 'outline'}>
          <UserPlusIcon weight="duotone" /> Add people
        </Button>
      }
      openParam="people"
      size="wide"
      icon={<PageIcon name="users" className="size-8" />}
      title="Add people"
      description={
        students
          ? 'A section at a time. Each student joins the classes of their section by themselves.'
          : 'Each of them gets an e-mail to sign in with.'
      }
      action={students ? addStudents : addStaff}
      submitLabel={students ? 'Add students' : 'Add people'}
      successMessage="Added."
    >
      <div>
        <Choice name="who" label="Who are you adding?" options={WHO} defaultValue={who} onValueChange={setPicked} />
        <RowsElsewhere>
          {students
            ? 'Adding these students closes this window, and the teachers and staff you wrote are lost.'
            : 'Adding these people closes this window, and the students you wrote are lost.'}
        </RowsElsewhere>
      </div>
      {students ? lists : lists.toReversed()}
    </FormDialog>
  );
}

// Says it at a box of its own, which stops the button: there is nothing to send yet.
function NoBatches({ addsBatches }: { addsBatches: boolean }) {
  return (
    <>
      <Field name="intakeId" label="Batch">
        <NativeSelect required ref={(el) => el?.setCustomValidity('Students can be added once there is a batch.')}>
          <NativeSelectOption value="">No batch yet</NativeSelectOption>
        </NativeSelect>
      </Field>
      <p className="text-sm">
        There is no batch to put them in yet.{' '}
        {addsBatches ? (
          <Link
            href="/structure"
            className="text-brand-ink inline-flex min-h-6 items-center font-medium underline underline-offset-4 pointer-coarse:min-h-11"
          >
            Add the batches first
          </Link>
        ) : (
          'Someone who looks after the whole academic structure adds the batches.'
        )}
      </p>
    </>
  );
}

function Students({ batches, batchId }: { batches: PeoplePlaces['batches']; batchId?: string }) {
  const [opened] = useState(batchId ?? (batches.length === 1 ? batches[0].id : ''));
  const [chosen, setChosen] = useState(opened);
  // Whether the counts leave the section as it is, chosen or not.
  const [early, setEarly] = useState(false);
  const [here, setHere] = useState<{ batch: string; students: Record<string, number> } | null>(null);
  const sections = batches.find((one) => one.id === chosen)?.sections ?? [];
  const part = useRef<HTMLDivElement>(null);
  // Whether anything was pressed in the window yet, which is when it notes what it holds.
  const pressed = useRef(false);
  useEffect(() => {
    const form = part.current?.closest('form');
    const press = () => {
      pressed.current = true;
    };
    form?.addEventListener('pointerdown', press, true);
    form?.addEventListener('keydown', press, true);
    return () => {
      form?.removeEventListener('pointerdown', press, true);
      form?.removeEventListener('keydown', press, true);
    };
  }, []);
  const counting = sections.length > 0 ? chosen : null;
  useEffect(() => {
    if (!counting) return;
    let current = true;
    void countSections({ intakeId: counting }).then((counted) => {
      if (!current || !counted.ok) return;
      // A section chosen by itself would count as a change of theirs by then, or take the cursor out of the list.
      const there = part.current?.querySelector('[data-field=section]')?.contains(document.activeElement);
      if (there || (pressed.current && counting === opened)) setEarly(true);
      setHere({ batch: counting, students: counted.data });
    });
    return () => {
      current = false;
    };
  }, [counting, opened]);
  const students = here?.batch === chosen ? here.students : null;
  return (
    <div ref={part} className="contents">
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        <Choice
          name="intakeId"
          label="Batch"
          options={batches.map(({ id, name }) => ({ value: id, label: name }))}
          defaultValue={chosen || undefined}
          placeholder="Choose their batch"
          onValueChange={(id) => {
            setChosen(id);
            setEarly(false);
          }}
        />
        {sections.length > 0 && (
          // The first one nobody is in yet, once that is known.
          <Choice
            key={`${chosen}:${students !== null && !early}`}
            name="section"
            label="Section"
            options={sections.map((name) => ({
              value: name,
              label: students ? `${name} · ${said(students[name])}` : name,
            }))}
            defaultValue={students && !early ? sections.find((name) => !students[name]) : undefined}
            placeholder="Choose their section"
            onValueChange={() => {
              if (!students) setEarly(true);
            }}
          />
        )}
      </div>
      <RowsInput
        label="Students"
        noun="student"
        low
        boxes={[
          {
            ...OWN,
            key: 'rollNo',
            label: 'Roll number',
            width: '10rem',
            example: '26CSE001',
            follows: 'next',
            unless: 'email',
          },
          { key: 'name', label: 'Name', width: 'minmax(0,1fr)', max: 120, example: 'Ravi Kumar' },
          { ...EMAIL, optional: true },
        ]}
        hint="Without an e-mail a student signs in with the roll number and a PIN you print."
      />
    </div>
  );
}
const said = (students = 0) =>
  students === 0 ? 'nobody yet' : `${students.toLocaleString('en-IN')} ${students === 1 ? 'student' : 'students'}`;

function Staff({ departments, roles }: { departments: PeoplePlaces['departments']; roles: RoleOption[] }) {
  return (
    <>
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        <Choice
          name="roleId"
          label="What they do here"
          options={roles.map((role) => ({ value: role.id, label: role.name }))}
          defaultValue={roles.find((role) => role.preset === 'teacher')?.id}
        />
        <Choice
          name="departmentId"
          label="Department"
          // An answer like the others, so that nobody is left without one by oversight.
          options={[
            { value: 'none', label: 'No department' },
            ...departments.map((one) => ({ value: one.id, label: one.label })),
          ]}
          defaultValue={departments.length === 1 ? departments[0].id : undefined}
        />
      </div>
      <RowsInput
        label="Who they are"
        noun="person"
        nouns="people"
        low
        boxes={[
          { key: 'name', label: 'Name', width: 'minmax(0,1fr)', max: 120, example: 'Asha Rao' },
          { ...EMAIL, example: 'asha.rao@example.com' },
          { ...OWN, key: 'employeeId', label: 'Employee id', width: '9rem', optional: true, example: 'E101' },
        ]}
      />
    </>
  );
}
