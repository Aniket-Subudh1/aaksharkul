import { describe, expect, it } from 'vitest';
import { computeInternalMarks } from './evaluation';
import { externalMaxima, gradeSheetRow, internalMaxima, type External } from './grades';
import { oldGrade, oldInternalMarks, OLD_REVIEW_KEYS, rulesFrom } from './old-marking';
import { KeptRules } from '@/lib/schemas/marking';
import { OldGrades, OldPolicy } from '@/lib/schemas/old-marking';

const policy = OldPolicy.parse({});
const grades = OldGrades.parse({});
const PRACTICE = [
  'practiceConcept',
  'practicePlanning',
  'practiceResult',
  'practiceRecord',
  'practiceConduct',
  'practiceViva',
];
const rubric = (keys: readonly string[], marks: readonly (number | null)[]) =>
  Object.fromEntries(keys.flatMap((key, i) => (marks[i] === null ? [] : [[key, marks[i]]])));

describe('rulesFrom', () => {
  it('says the old default in the new shape, with no least marks (E9)', () => {
    const rules = rulesFrom(policy, grades);
    expect(KeptRules.parse(rules)).toEqual(rules);
    expect(rules.theory).toEqual({
      parts: [
        { key: 'midTerm1', name: 'Mid-term I', max: 15, source: 'assessments', best: null, bands: [] },
        { key: 'midTerm2', name: 'Mid-term II', max: 15, source: 'assessments', best: null, bands: [] },
        { key: 'assignment', name: 'Assignment', max: 5, source: 'assessments', best: null, bands: [] },
        {
          key: 'attendance',
          name: 'Attendance',
          max: 5,
          source: 'attendance',
          best: null,
          bands: [
            { minPct: 90, marks: 5 },
            { minPct: 85, marks: 4 },
            { minPct: 80, marks: 3 },
            { minPct: 75, marks: 2 },
          ],
        },
      ],
      externalMax: 60,
      paperMax: null,
      pass: { internal: null, exam: null, together: null },
    });
    const short = (kind: 'practice' | 'project') => rules[kind].parts.map((p) => [p.key, p.max, p.source]);
    expect(short('practice')).toEqual([5, 10, 10, 10, 5, 10].map((max, i) => [PRACTICE[i], max, 'entered']));
    expect(short('project')).toEqual([5, 5, 10, 10, 10, 10].map((max, i) => [OLD_REVIEW_KEYS[i], max, 'reviews']));
    expect(internalMaxima(rules)).toEqual({ theory: 40, practice: 50, project: 50 });
    expect(externalMaxima(rules)).toEqual({ theory: 60, practice: 50, project: 50 });
    expect(rules).toMatchObject({ rounding: 'up', grades: { absentGrade: 'Ab', showSgpa: true } });
  });
});

// A stream of numbers that is the same each time (mulberry32).
function numbers(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe('the marks of the release before', () => {
  it('are the same to the last decimal by the new rules, for 5,000 students of many policies', () => {
    const next = numbers(24);
    const upTo = (n: number) => Math.floor(next() * (n + 1));
    const some = <T>(value: T) => (next() < 0.12 ? null : value);
    let complete = 0;
    let graded = 0;
    for (let i = 0; i < 5_000; i++) {
      // Halves that add up as the old rules ask, a part of 0 among them now and then.
      const [m1, m2, as, at] = [upTo(40) / 2, upTo(40) / 2, upTo(20) / 2, upTo(20) / 2];
      const top = Math.min(at, 5);
      const own = OldPolicy.parse({
        theoryMidTerm1: m1,
        theoryMidTerm2: m2,
        theoryAssignment: as,
        theoryAttendance: at,
        theoryEndSem: 100 - m1 - m2 - as - at,
        band1Pct: 87.5,
        band1Marks: top,
        band2Marks: Math.floor(top * 2 * 0.8) / 2,
        band3Marks: Math.floor(top * 2 * 0.6) / 2,
        band4Marks: Math.floor(top * 2 * 0.4) / 2,
      });
      const rules = rulesFrom(own, grades);
      const credits = { theory: upTo(4), practice: upTo(2) / 2, project: upTo(1) };
      const counted = Array.from({ length: upTo(8) }, () => {
        const maxMarks = 1 + upTo(99);
        return {
          part: ['midTerm1', 'midTerm2', 'assignment'][upTo(2)],
          counted: (upTo(100) / 100) * maxMarks,
          maxMarks,
        };
      });
      const held = upTo(60);
      const attendance = { attended: Math.min(held, upTo(60)), held };
      const practice = rubric(
        PRACTICE,
        [5, 10, 10, 10, 5, 10].map((max) => some(upTo(max * 100) / 100)),
      );
      const project = rubric(
        OLD_REVIEW_KEYS,
        [5, 5, 10, 10, 10, 10].map((max) => some((upTo(max * 100) / 100 + 1) / 3)),
      );
      const before = oldInternalMarks({ credits, policy: own, counted, attendance, rubrics: { practice, project } });
      const now = computeInternalMarks({
        credits,
        rules,
        counted,
        attendance,
        entered: { practice },
        reviewed: project,
      });
      const theory = now.parts.filter((part) => part.component === 'theory');
      expect(theory).toEqual(before.parts.map((part) => ({ component: 'theory', ...part })));
      expect({ ...now, parts: null }).toEqual({ ...before, parts: null });
      if (!before.complete) continue;
      complete++;
      const max = externalMaxima(rules);
      const externals: External[] = (['theory', 'practice', 'project'] as const).map((component) => {
        const absent = next() < 0.05;
        return { component, marks: absent ? null : upTo(max[component] * 100) / 100, max: max[component], absent };
      });
      const sheet = gradeSheetRow({
        courseCode: 'C1',
        credits,
        rules,
        locked: true,
        internals: now.components,
        externals,
      });
      expect(sheet).toMatchObject({ ok: true, row: { below: [] } });
      if (sheet.ok) {
        const { pct, grade, gradePoint } = sheet.row;
        expect({ pct, grade, gradePoint }).toEqual(oldGrade(credits, before.components, externals, grades));
        graded++;
      }
    }
    // Enough of them were whole for this to say something.
    expect(complete).toBeGreaterThan(1_000);
    expect(graded).toBe(complete);
  });
});
