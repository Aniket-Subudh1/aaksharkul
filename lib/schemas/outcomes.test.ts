import { describe, expect, it } from 'vitest';
import { AddOutcome, NBA_ENGINEERING_POS, OUTCOME_CELL, OUTCOME_CODE } from '@/lib/schemas/outcomes';

const id = 'a'.repeat(24);

describe('OUTCOME_CODE', () => {
  it.each(['PO1', 'PO9', 'PO10', 'PO15', 'PSO1', 'PSO5'])('takes %s', (code) => {
    expect(OUTCOME_CODE.test(code)).toBe(true);
  });
  it.each(['PO0', 'PO16', 'PO01', 'PSO0', 'PSO6', 'PO', 'CO1', 'po1', 'PO1 ', 'xPO1'])('refuses “%s”', (code) => {
    expect(OUTCOME_CODE.test(code)).toBe(false);
  });
});

describe('OUTCOME_CELL', () => {
  it('is one link of level 1, 2 or 3', () => {
    expect(OUTCOME_CELL.test(`${id}:PO15:1`)).toBe(true);
    expect(OUTCOME_CELL.test(`${id}:PSO5:3`)).toBe(true);
    for (const wrong of [`${id}:PO16:1`, `${id}:PO1:0`, `${id}:PO1:4`, `x:PO1:1`, `${id}:PO1:12`]) {
      expect(OUTCOME_CELL.test(wrong), wrong).toBe(false);
    }
  });
});

describe('NBA_ENGINEERING_POS', () => {
  it('is PO1 to PO11, each of them one a programme could have written', () => {
    expect(NBA_ENGINEERING_POS.map((one) => one.code)).toEqual(Array.from({ length: 11 }, (_, i) => `PO${i + 1}`));
    for (const { kind, name, statement } of NBA_ENGINEERING_POS) {
      expect(AddOutcome.parse({ programId: id, kind, name, statement })).toMatchObject({ name, statement });
    }
  });
});
