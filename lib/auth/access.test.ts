import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const STAFF_FIELDS = '(facultyIds|assistantIds|ownerIds|ownerId|hostIds|coordinatorId)';

// M19 T7b (02 §8.5): on a workspace's address the viewer is a learner, whoever they are elsewhere. Every check that looks
// for a person among a record's teachers, assistants, owners, hosts or coordinators uses `viewer.staffId`, which belongs
// to nobody there; a line that compares one of those with `viewer.id` would give a teacher's month-long session on
// their own students' address the teacher's power.
describe('record checks look for staff by staffId', () => {
  it('no line compares a staff field with viewer.id', () => {
    const grep = spawnSync(
      'git',
      [
        'grep',
        '--untracked',
        '-n',
        '-E',
        // POSIX patterns: git grep -E has no \\b, so a word ends where a letter does not follow.
        `${STAFF_FIELDS}([^A-Za-z]|$).*viewer\\.id([^A-Za-z]|$)|viewer\\.id([^A-Za-z]|$).*${STAFF_FIELDS}([^A-Za-z]|$)`,
        '--',
        'app',
        'lib',
        'components',
        ':!*.test.ts',
      ],
      { encoding: 'utf8' },
    );
    // git grep answers 1 when nothing matches, 0 with the lines that do.
    expect(grep.stdout).toBe('');
    expect(grep.status).toBe(1);
  });
});
