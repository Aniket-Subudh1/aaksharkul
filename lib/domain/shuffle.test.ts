import { describe, expect, it } from 'vitest';
import { inIdOrder, seededShuffle } from './shuffle';

const ten = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];

describe('seededShuffle', () => {
  it('gives the same order for the same seed', () => {
    expect(seededShuffle(ten, '6712a0c1e4b0a1b2c3d4e5f6')).toEqual(seededShuffle(ten, '6712a0c1e4b0a1b2c3d4e5f6'));
  });
  it('gives different orders for different seeds', () => {
    expect(seededShuffle(ten, 'attempt-1')).not.toEqual(seededShuffle(ten, 'attempt-2'));
  });
  it('keeps every item once and leaves the input alone', () => {
    const shuffled = seededShuffle(ten, 'seed');
    expect([...shuffled].sort()).toEqual(ten);
    expect(ten).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']);
  });
});

describe('inIdOrder', () => {
  it('puts a list in the order of its ids and leaves the list as it was', () => {
    const steps = [{ id: 'c' }, { id: 'a' }, { id: 'b' }];
    expect(inIdOrder(steps, (s) => s.id).map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(steps[0].id).toBe('c');
  });
});
