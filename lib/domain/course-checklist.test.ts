import { describe, expect, it } from 'vitest';
import { courseChecklist } from './course-checklist';

// M20 §10.3.
describe('courseChecklist', () => {
  it.each([
    [{ published: 0, drafts: 0, activeStudents: 0, status: 'draft' }, ['lesson'], false],
    // A draft lesson goes live with the course, so it is enough.
    [{ published: 0, drafts: 3, activeStudents: 0, status: 'draft' }, [], true],
    [{ published: 1, drafts: 0, activeStudents: 0, status: 'draft' }, [], true],
    [{ published: 3, drafts: 0, activeStudents: 12, status: 'active' }, [], false],
    // Every lesson unpublished after publishing: the lesson step shows again, drafts or not.
    [{ published: 0, drafts: 3, activeStudents: 5, status: 'active' }, ['lesson'], false],
  ] as const)('%o misses %o; can publish: %s', (input, missing, canPublish) => {
    const list = courseChecklist(input);
    expect(list.missing).toEqual(missing);
    expect(list.canPublish).toBe(canPublish);
  });

  it('lists the steps in order, the students optional', () => {
    const list = courseChecklist({ published: 3, drafts: 0, activeStudents: 12, status: 'active' });
    expect(list.steps).toEqual([
      { key: 'name', done: true, required: true },
      { key: 'lesson', done: true, required: true },
      { key: 'students', done: true, required: false },
      { key: 'publish', done: true, required: true },
    ]);
  });
});
