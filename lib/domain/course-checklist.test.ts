import { describe, expect, it } from 'vitest';
import { courseChecklist } from './course-checklist';

// M20 §10.3.
describe('courseChecklist', () => {
  it.each([
    [{ publishedSteps: 0, hasCover: false, activeStudents: 0, status: 'draft' }, ['lesson'], false],
    [{ publishedSteps: 1, hasCover: false, activeStudents: 0, status: 'draft' }, [], true],
    [{ publishedSteps: 3, hasCover: true, activeStudents: 12, status: 'active' }, [], false],
    // Every lesson unpublished after publishing: the lesson step shows again.
    [{ publishedSteps: 0, hasCover: true, activeStudents: 5, status: 'active' }, ['lesson'], false],
  ] as const)('%o misses %o; can publish: %s', (input, missing, canPublish) => {
    const list = courseChecklist(input);
    expect(list.missing).toEqual(missing);
    expect(list.canPublish).toBe(canPublish);
  });

  it('lists the steps in order, the cover and students optional', () => {
    const list = courseChecklist({ publishedSteps: 3, hasCover: true, activeStudents: 12, status: 'active' });
    expect(list.steps).toEqual([
      { key: 'name', done: true, required: true },
      { key: 'lesson', done: true, required: true },
      { key: 'cover', done: true, required: false },
      { key: 'students', done: true, required: false },
      { key: 'publish', done: true, required: true },
    ]);
  });
});
