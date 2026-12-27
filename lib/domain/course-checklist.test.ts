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

  // M21 (J1 step 1): the selling steps follow the course's own and never stop its publishing.
  it('adds the four selling steps where the course is sold, two of them optional', () => {
    const none = { priced: false, summary: false, previews: 0, onSale: false };
    const draft = courseChecklist({ published: 0, drafts: 1, activeStudents: 0, status: 'draft', selling: none });
    expect(draft.steps.slice(4)).toEqual([
      { key: 'price', done: false, required: true },
      { key: 'summary', done: false, required: false },
      { key: 'previews', done: false, required: false },
      { key: 'sell', done: false, required: true },
    ]);
    expect(draft).toMatchObject({ missing: [], canPublish: true });
    const sold = courseChecklist({
      published: 3,
      drafts: 0,
      activeStudents: 2,
      status: 'active',
      selling: { priced: true, summary: true, previews: 2, onSale: true },
    });
    expect(sold.steps.slice(4).map((step) => step.done)).toEqual([true, true, true, true]);
    expect(
      courseChecklist({ published: 1, drafts: 0, activeStudents: 0, status: 'draft', selling: null }).steps,
    ).toHaveLength(4);
  });
});
