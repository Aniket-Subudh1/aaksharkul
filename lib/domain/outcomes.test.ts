import { describe, expect, it } from 'vitest';
import { byOutcomeCode, nextCode, outcomeColumns, removable } from '@/lib/domain/outcomes';
import { NBA_ENGINEERING_POS, type Outcome, type OutcomeKind } from '@/lib/schemas/outcomes';

const some = (kind: OutcomeKind, n: number): Outcome[] =>
  Array.from({ length: n }, (_, i) => ({
    code: `${kind.toUpperCase()}${i + 1}`,
    kind,
    name: `${kind} ${i + 1}`,
    statement: '',
  }));

describe('nextCode', () => {
  it('is the place after the last of its kind', () => {
    expect(nextCode([], 'po')).toBe('PO1');
    expect(nextCode(NBA_ENGINEERING_POS, 'po')).toBe('PO12');
    expect(nextCode(NBA_ENGINEERING_POS, 'pso')).toBe('PSO1');
    expect(nextCode([...some('po', 14), ...some('pso', 4)], 'po')).toBe('PO15');
    expect(nextCode([...some('po', 14), ...some('pso', 4)], 'pso')).toBe('PSO5');
  });
  it('is none after 15 POs or 5 PSOs', () => {
    expect(nextCode(some('po', 15), 'po')).toBeNull();
    expect(nextCode(some('pso', 5), 'pso')).toBeNull();
    expect(nextCode(some('po', 15), 'pso')).toBe('PSO1');
  });
});

describe('removable', () => {
  it('is the last of its kind alone', () => {
    const outcomes = [...some('po', 11), ...some('pso', 2)];
    expect(outcomes.filter((one) => removable(outcomes, one.code)).map((one) => one.code)).toEqual(['PO11', 'PSO2']);
    expect(removable(outcomes, 'PO12')).toBe(false);
    expect(removable([], 'PO1')).toBe(false);
  });
});

describe('byOutcomeCode', () => {
  it('puts PO10 after PO9 and the PSOs last', () => {
    expect(['PSO2', 'PO10', 'PO9', 'PSO1', 'PO1'].sort(byOutcomeCode)).toEqual(['PO1', 'PO9', 'PO10', 'PSO1', 'PSO2']);
  });
});

describe('outcomeColumns', () => {
  it('is every code of the programmes, in the words that come first', () => {
    const others = some('po', 3).map((one) => ({ ...one, name: `Other ${one.code}` }));
    expect(outcomeColumns([...some('pso', 1), ...some('po', 2), ...others], [])).toEqual([
      { code: 'PO1', name: 'po 1', statement: '' },
      { code: 'PO2', name: 'po 2', statement: '' },
      { code: 'PO3', name: 'Other PO3', statement: '' },
      { code: 'PSO1', name: 'pso 1', statement: '' },
    ]);
  });
  it('keeps what the map links to and no programme has, without words', () => {
    expect(outcomeColumns(some('po', 1), ['PO12', 'PO1', 'PO12'])).toEqual([
      { code: 'PO1', name: 'po 1', statement: '' },
      { code: 'PO12', name: '', statement: '' },
    ]);
  });
});
