'use client';

import type { ReactNode } from 'react';
import { addCourses, addDepartments, addIntakes, addPrograms, addSchools, addTerms } from './actions';
import { BatchTable } from './batch-table';
import { CourseRows } from './course-rows';
import type { Option } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { RowsInput, type RowBox } from '@/components/rows-input';
import type { DepartmentOption, ProgramPlan } from '@/lib/data/structure';
import { termName } from '@/lib/domain/setup';
import type { ActionResult } from '@/lib/errors';

// What a university adds several of at a time (M24 J1), each in a window its page holds from the start and the address
// opens (`?new=departments`), or a button beside it does. Nothing that is here already is changed from these.

type Adds = {
  what: string;
  icon: PageIconName;
  description: string;
  action: (input: FormData) => Promise<ActionResult<unknown>>;
  trigger?: ReactNode;
  // A row of five boxes needs the room.
  size?: 'wide' | 'full';
};

const Adding = ({
  what,
  icon,
  description,
  action,
  trigger,
  size = 'wide',
  children,
}: Adds & { children: ReactNode }) => (
  <FormDialog
    {...(trigger ? { trigger } : { openParam: what })}
    size={size}
    icon={<PageIcon name={icon} className="size-8" />}
    title={`Add ${what}`}
    description={description}
    action={action}
    submitLabel={`Add ${what}`}
    successMessage="Added."
  >
    {children}
  </FormDialog>
);

const named = (example: string, max = 120): RowBox => ({
  key: 'name',
  label: 'Name',
  width: 'minmax(0,1fr)',
  max,
  example,
});
// Written from the name until someone writes another.
const shortCode = (example: string, max = 10, width = '7.5rem'): RowBox => ({
  key: 'code',
  label: 'Short code',
  width,
  kind: 'code',
  max,
  example,
  letters: 'name',
  once: true,
});

export const AddSchools = ({ trigger }: { trigger?: ReactNode }) => (
  <Adding
    what="schools"
    icon="structure"
    description="A school groups departments, and its dean sees every class of them. Leave this out if you have none."
    action={addSchools}
    trigger={trigger}
  >
    <RowsInput label="Your schools" noun="school" boxes={[named('School of Engineering'), shortCode('SE')]} />
  </Adding>
);

export const AddDepartments = ({ schools }: { schools: Option[] }) => (
  <Adding
    what="departments"
    icon="departments"
    description="Programmes, courses and teachers belong to a department."
    action={addDepartments}
  >
    <RowsInput
      label="Your departments"
      noun="department"
      boxes={[
        named('Computer Science and Engineering'),
        shortCode('CSE'),
        ...(schools.length > 0
          ? [
              {
                key: 'schoolId',
                label: 'School',
                width: '15rem',
                none: 'No school',
                follows: 'same' as const,
                options: schools,
              },
            ]
          : []),
      ]}
      hint="The short code is what lists show."
    />
  </Adding>
);

export const AddProgrammes = ({
  departments,
  department,
  outcomes,
}: {
  departments: DepartmentOption[];
  department?: string;
  // Whether the university keeps outcomes, and is asked which ones a programme starts from.
  outcomes: boolean;
}) => (
  <Adding
    what="programmes"
    icon="programmes"
    description="What a student is admitted to, like a B.Tech. in one branch."
    action={addPrograms}
    size={outcomes ? 'full' : 'wide'}
  >
    <RowsInput
      label="Your programmes"
      noun="programme"
      boxes={[
        named('B.Tech. Computer Science and Engineering', 160),
        shortCode('BTCSE', 20),
        {
          key: 'departmentId',
          label: 'Department',
          width: outcomes ? '10rem' : '7rem',
          span: 4,
          follows: 'same',
          // The code alone, which leaves the programme's name its room.
          options: departments.map(({ id, code, name }) => ({ value: id, label: code, detail: name })),
          start: department ?? (departments.length === 1 ? departments[0].id : ''),
        },
        {
          key: 'semesters',
          label: 'Semesters',
          width: '5rem',
          span: 2,
          kind: 'number',
          max: 12,
          start: '8',
          follows: 'same',
        },
        ...(outcomes
          ? [
              {
                key: 'start',
                label: 'Outcomes',
                width: '14rem',
                follows: 'same' as const,
                options: [
                  { value: 'engineering', label: 'NBA’s 11 for engineering' },
                  { value: 'none', label: 'None yet' },
                ],
                start: 'engineering',
              },
            ]
          : []),
      ]}
      hint="Batches and classes are called by the short code, like BTCSE 2026–30."
    />
  </Adding>
);

export const AddTerms = ({ today, lastTerm }: { today: string; lastTerm: string | null }) => {
  const next = termName(lastTerm ?? today, lastTerm !== null);
  return (
    <Adding
      what="terms"
      icon="terms"
      description="Each semester with its first and last day. Classes and marks belong to a term."
      action={addTerms}
    >
      <RowsInput
        label="Your terms"
        noun="term"
        least={2}
        boxes={[
          {
            ...named('', 80),
            once: true,
            start: next,
            // A year that is still being typed (0202) names no term.
            from: { box: 'startsOn', as: (day) => (day >= '2000' ? termName(day) : '') },
          },
          { key: 'startsOn', label: 'First day', width: '10rem', kind: 'date' },
          { key: 'endsOn', label: 'Last day', width: '10rem', kind: 'date', after: 'startsOn' },
        ]}
      />
    </Adding>
  );
};

export const AddCourses = (props: { plans: ProgramPlan[]; programId?: string; semester?: number }) => (
  <Adding
    what="courses"
    icon="curriculum"
    description="What each semester teaches. A term’s classes are made from it."
    action={addCourses}
  >
    <CourseRows {...props} />
  </Adding>
);

// Every programme by the years its students began in (`BatchTable`).
export const AddBatches = (props: { plans: ProgramPlan[]; today: string }) => (
  <Adding
    what="batches"
    icon="batches"
    description="The students of a programme who began in the same year. Write how many sections they are in."
    action={addIntakes}
  >
    <BatchTable {...props} />
  </Adding>
);
