import type { WorkspaceKind } from '@/lib/schemas/modules';

// M20 (SMP-13): the same thing named for the person looking at it. The code keeps one name: a run of a course is an
// offering, whoever teaches it is faculty.
export type Words = {
  // A run of a course, in a sentence: "This course already has 200 assessments."
  run: string;
  // More than one: "2 batches".
  runs: string;
  teacher: string;
  teachers: string;
  // The menu item and the title of the page of people.
  peoplePage: string;
  noTeacher: string;
};

const WORDS: Record<WorkspaceKind, Words> = {
  individual: {
    run: 'course',
    runs: 'courses',
    teacher: 'teacher',
    teachers: 'Teachers',
    peoplePage: 'Students',
    noTeacher: 'No teacher yet',
  },
  institute: {
    run: 'batch',
    runs: 'batches',
    teacher: 'teacher',
    teachers: 'Teachers',
    peoplePage: 'People',
    noTeacher: 'No teacher yet',
  },
  university: {
    run: 'class',
    runs: 'classes',
    teacher: 'faculty',
    teachers: 'Faculty',
    peoplePage: 'People',
    noTeacher: 'No faculty assigned',
  },
};

export function wordsFor(kind: WorkspaceKind): Words {
  return WORDS[kind];
}
