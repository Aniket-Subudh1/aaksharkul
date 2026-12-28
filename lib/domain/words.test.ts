import { describe, expect, it } from 'vitest';
import { wordsFor } from './words';

// M20 §10.2.
describe('wordsFor', () => {
  it.each([
    [
      'individual',
      {
        run: 'course',
        runs: 'courses',
        teacher: 'teacher',
        teachers: 'Teachers',
        peoplePage: 'Students',
        noTeacher: 'No teacher yet',
      },
    ],
    [
      'institute',
      {
        run: 'batch',
        runs: 'batches',
        teacher: 'teacher',
        teachers: 'Teachers',
        peoplePage: 'People',
        noTeacher: 'No teacher yet',
      },
    ],
    [
      'university',
      {
        run: 'class',
        runs: 'classes',
        teacher: 'faculty',
        teachers: 'Faculty',
        peoplePage: 'People',
        noTeacher: 'No faculty assigned',
      },
    ],
  ] as const)('names things for a %s workspace', (kind, words) => {
    expect(wordsFor(kind)).toEqual(words);
  });
});
