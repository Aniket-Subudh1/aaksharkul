import { describe, expect, it } from 'vitest';
import { pageAcross } from '@/lib/domain/pages';

describe('a page of a list in parts', () => {
  it('reads one part, the end of one and the start of the next, or what is left', () => {
    // 23 on now and 5 ended, ten a page: 0–9, 10–19, then 20–22 with the first five ended.
    expect(pageAcross([23, 5], 1, 10)).toEqual([{ part: 0, skip: 0, limit: 10 }]);
    expect(pageAcross([23, 5], 2, 10)).toEqual([{ part: 0, skip: 10, limit: 10 }]);
    expect(pageAcross([23, 5], 3, 10)).toEqual([
      { part: 0, skip: 20, limit: 3 },
      { part: 1, skip: 0, limit: 5 },
    ]);
    expect(pageAcross([23, 5], 4, 10)).toEqual([]);
  });

  it('goes on in the second part where the page before left it', () => {
    expect(pageAcross([3, 20], 1, 10)).toEqual([
      { part: 0, skip: 0, limit: 3 },
      { part: 1, skip: 0, limit: 7 },
    ]);
    expect(pageAcross([3, 20], 2, 10)).toEqual([{ part: 1, skip: 7, limit: 10 }]);
    expect(pageAcross([3, 20], 3, 10)).toEqual([{ part: 1, skip: 17, limit: 3 }]);
  });

  it('starts a page exactly where a part ends, and reads nothing of an empty part', () => {
    expect(pageAcross([10, 4], 2, 10)).toEqual([{ part: 1, skip: 0, limit: 4 }]);
    expect(pageAcross([0, 4], 1, 10)).toEqual([{ part: 1, skip: 0, limit: 4 }]);
    expect(pageAcross([0, 0], 1, 10)).toEqual([]);
    expect(pageAcross([12], 2, 10)).toEqual([{ part: 0, skip: 10, limit: 2 }]);
  });
});
