import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, SLUG_PATTERN } from '@/lib/schemas/workspace';
import { entersWorkspace, slugFromName } from './workspace';

// M19 §10.1.
describe('slugFromName', () => {
  it.each([
    ["Asha's Physics Classes", 'asha-s-physics-classes'],
    ['  Ravi  Coding--Club ', 'ravi-coding-club'],
    ['Café Maths 2026', 'caf-maths-2026'],
  ])('%s → %s', (name, slug) => {
    expect(slugFromName(name)).toBe(slug);
  });

  it('gives nothing without a suffix when the name is too short, reserved or has no a–z letters', () => {
    expect(slugFromName('गणित कक्षा')).toBeNull();
    expect(slugFromName('AB')).toBeNull();
    expect(slugFromName('Admin')).toBeNull();
    // T7b: the address is a web address; a body's name alone is the platform's, a name with it is free.
    expect(slugFromName('NEET')).toBeNull();
    expect(slugFromName('Sign in')).toBeNull();
    expect(slugFromName('NEET Physics')).toBe('neet-physics');
  });

  it('never makes an address with two hyphens together, kept for names in other scripts', () => {
    expect(slugFromName('xn -- abc')).toBe('xn-abc');
    expect(SLUG_PATTERN.test('xn--abc')).toBe(false);
  });

  it('falls back on w-<suffix> for such names, and adds the suffix to a usable one', () => {
    expect(slugFromName('गणित कक्षा', 'k3x9')).toBe('w-k3x9');
    expect(slugFromName('AB', 'k3x9')).toBe('w-k3x9');
    expect(slugFromName('Admin', 'k3x9')).toBe('w-k3x9');
    expect(slugFromName("Asha's Physics Classes", 'k3x9')).toBe('asha-s-physics-classes-k3x9');
  });

  it('keeps at most 32 characters, cutting at a hyphen in the second half', () => {
    const word = 'a'.repeat(60);
    expect(slugFromName(word)).toBe('a'.repeat(32));
    expect(slugFromName('Asha Physics Classes for the Board Exams')).toBe('asha-physics-classes-for-the');
    // A hyphen in the first half would leave too little: the word is cut instead.
    expect(slugFromName(`ab ${'c'.repeat(40)}`)).toBe(`ab-${'c'.repeat(29)}`);
  });

  it('always makes an address the model accepts', () => {
    for (const name of ["Asha's Physics Classes", '  Ravi  Coding--Club ', 'a'.repeat(60), 'Admin']) {
      const slug = slugFromName(name, 'k3x9');
      expect(slug).toMatch(SLUG_PATTERN);
      expect(slug?.length).toBeLessThanOrEqual(40);
      expect(RESERVED_SLUGS.has(slug ?? '')).toBe(false);
    }
  });
});

// M19 §7.2.
describe('entersWorkspace', () => {
  it.each([
    ['/switch?w=asha&next=%2Fcourses', true],
    ['/courses?w=asha', true],
    ['/courses?page=2&w=asha', true],
    ['/courses?page=2', false],
    ['/courses?next=%2Fx%3Fw%3Dasha', false],
    ['/switching', false],
    ['/home', false],
  ])('%s → %s', (path, expected) => {
    expect(entersWorkspace(path)).toBe(expected);
  });
});
