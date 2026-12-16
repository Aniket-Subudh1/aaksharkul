import { describe, expect, it } from 'vitest';
import {
  courseReadiness,
  creditTotal,
  formatCredits,
  mappingCoverage,
  nextCoCode,
  normalizeCode,
  parseSessionLines,
  syllabusHours,
  type ReadinessInput,
} from './catalog';

const c = (theory: number, practice: number, project: number) => ({ theory, practice, project });

describe('credits', () => {
  it('totals and prints theory, practice and project credits', () => {
    expect(creditTotal(c(1.5, 0, 1.5))).toBe(3);
    expect(formatCredits(c(3, 0, 1))).toBe('3-0-1');
    expect(formatCredits(c(1.5, 0, 1.5))).toBe('1.5-0-1.5');
  });
});

describe('course codes', () => {
  it.each([
    [' demo 1535 ', 'DEMO1535'],
    ['ASAG 1101', 'ASAG1101'],
    ['DEMO-1535', 'DEMO1535'],
    ['SK01', 'SK01'],
  ])('normalizeCode(%s) = %s', (raw, code) => {
    expect(normalizeCode(raw)).toBe(code);
  });
});

describe('session plan lines', () => {
  const sessions = [
    { topic: 'Index of a point with respect to a closed curve', kind: 'theory' as const },
    { topic: 'Residue calculations', kind: 'project' as const },
    { topic: 'Write a program with loops', kind: 'practice' as const },
  ];

  it('reads one session per line with a kind prefix, as the session plan editor posts them', () => {
    const text =
      'Index of a point with respect to a closed curve\nProject: Residue calculations\nPractice: Write a program with loops';
    expect(parseSessionLines(`${text}\n\n  `)).toEqual(sessions);
    expect(parseSessionLines('Lab: Set up Tomcat')).toEqual([{ topic: 'Set up Tomcat', kind: 'practice' }]);
  });
});

describe('course outcomes', () => {
  it('numbers a new CO after the highest code ever given, never reusing one', () => {
    expect(nextCoCode([], 0)).toBe('CO1');
    expect(nextCoCode([{ code: 'CO1' }, { code: 'CO4' }], 0)).toBe('CO5');
    // CO6 was deleted: the course remembers it gave 6, so the next is CO7, not CO6 again.
    expect(nextCoCode([{ code: 'CO1' }, { code: 'CO5' }], 6)).toBe('CO7');
    // A code above the remembered number still counts.
    expect(nextCoCode([{ code: 'CO9' }], 6)).toBe('CO10');
    expect(nextCoCode([{ code: 'Outcome 1' }], 0)).toBe('CO1');
  });

  it('adds up the syllabus hours, written as one number or as theory + practice + project', () => {
    expect(syllabusHours([{ hours: '4+0+2' }, { hours: '6' }, { hours: null }, { hours: '1.5+0+0.5' }])).toBe(14);
    expect(syllabusHours([])).toBe(0);
  });

  it('measures how well each PO and PSO is covered by the mapping', () => {
    // The mock-up's course: four COs; PO1 linked 2, 3, 3, 2; PO6 by CO1 and CO4 at 1; PO4 at 2, 2, 1; nothing to PO7.
    const cells = {
      'a:PO1': 2,
      'b:PO1': 3,
      'c:PO1': 3,
      'd:PO1': 2,
      'b:PO4': 2,
      'c:PO4': 2,
      'd:PO4': 1,
      'a:PO6': 1,
      'd:PO6': 1,
    };
    expect(mappingCoverage(['a', 'b', 'c', 'd', 'e'], ['PO1', 'PO4', 'PO6', 'PO7'], cells)).toEqual({
      outcomes: [
        { code: 'PO1', links: 4, average: 2.5 },
        { code: 'PO4', links: 3, average: 1.67 },
        { code: 'PO6', links: 2, average: 1 },
        { code: 'PO7', links: 0, average: null },
      ],
      uncovered: ['PO7'],
      unmappedCoIds: ['e'],
    });
    expect(mappingCoverage([], ['PO1'], {})).toEqual({
      outcomes: [{ code: 'PO1', links: 0, average: null }],
      uncovered: ['PO1'],
      unmappedCoIds: [],
    });
  });
});

describe('courseReadiness', () => {
  const course: ReadinessInput = {
    credits: c(3, 0, 1),
    hasCoordinator: false,
    objectives: 2,
    cos: [
      { id: '1', bloomLevels: ['understand'] },
      { id: '2', bloomLevels: [] },
    ],
    mappedCoIds: new Set(),
    modules: 7,
    hasSyllabusFile: false,
    textbooks: 1,
    sessions: 43,
  };

  it('lists the steps of a credit course in order (5 of 8 done here)', () => {
    const steps = courseReadiness(course);
    expect(steps.map((s) => s.key)).toEqual([
      'coordinator',
      'objectives',
      'outcomes',
      'bloom',
      'mapping',
      'syllabus',
      'books',
      'sessions',
    ]);
    expect(steps.filter((s) => s.done).length).toBe(5);
  });

  it('drops the outcome steps for a non-credit course', () => {
    expect(courseReadiness({ ...course, credits: c(0, 0, 0) }).map((s) => s.key)).toEqual([
      'coordinator',
      'objectives',
      'syllabus',
      'sessions',
    ]);
  });

  it('counts the mapping done only when every CO has at least one link', () => {
    const mapped = courseReadiness({ ...course, mappedCoIds: new Set(['1']) });
    expect(mapped.find((s) => s.key === 'mapping')?.done).toBe(false);
    expect(
      courseReadiness({ ...course, mappedCoIds: new Set(['1', '2']) }).find((s) => s.key === 'mapping')?.done,
    ).toBe(true);
  });
});
