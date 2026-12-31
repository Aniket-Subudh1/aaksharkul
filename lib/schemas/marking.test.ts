import { describe, expect, it } from 'vitest';
import { FIRST_RULES, MarkingRules, partKey, SaveMarkingPolicy } from './marking';

type Rules = typeof FIRST_RULES;
const changed = (change: (rules: Rules) => void) => {
  const rules = structuredClone(FIRST_RULES);
  change(rules);
  const read = MarkingRules.safeParse(rules);
  return read.success ? [] : read.error.issues.map(({ path, message }) => [path.join('.'), message]);
};
const attendance = (max: number, ...bands: [number, number][]) => ({
  key: 'attendance',
  name: 'Attendance',
  max,
  source: 'attendance' as const,
  best: null,
  bands: bands.map(([minPct, marks]) => ({ minPct, marks })),
});

describe('MarkingRules', () => {
  it('takes what a new university starts from: 40 + 60, 50 + 50, 50 + 50, and 35 % in the exam', () => {
    expect(MarkingRules.parse(FIRST_RULES)).toEqual(FIRST_RULES);
    expect(FIRST_RULES.theory).toMatchObject({ externalMax: 60, pass: { internal: null, exam: 35, together: null } });
  });

  it('asks each kind to add up to 100, and says what it adds up to (E7)', () => {
    expect(changed((rules) => (rules.theory.parts[0].max = 35))).toEqual([
      ['theory.externalMax', 'The theory parts and the exam add up to 95; they must add up to 100.'],
    ]);
    expect(
      changed((rules) => {
        rules.practice.externalMax = 0;
        rules.practice.pass.exam = null;
      }),
    ).toEqual([['practice.externalMax', 'The practical parts add up to 50; they must add up to 100.']]);
  });

  it('lets a kind have no exam, and then asks for one number alone', () => {
    const allInternal = (paperMax: number | null, pass: Rules['practice']['pass']) =>
      changed((rules) => {
        rules.practice = { parts: [{ ...rules.practice.parts[0], max: 100 }], externalMax: 0, paperMax, pass };
      });
    expect(allInternal(null, { internal: null, exam: null, together: 50 })).toEqual([]);
    expect(allInternal(100, { internal: 50, exam: 35, together: 50 })).toEqual([
      ['practice.paperMax', 'There is no exam, so it has no paper.'],
      ['practice.pass.exam', 'There is no exam, so nothing can be asked for in it.'],
      ['practice.pass.internal', 'There is no exam: say the least in all instead.'],
    ]);
  });

  it('keeps the steps of attendance falling and within its marks (E8)', () => {
    const steps = (...bands: [number, number][]) =>
      changed((rules) => {
        rules.theory.parts = [{ ...rules.theory.parts[0], max: 35 }, attendance(5, ...bands)];
      });
    expect(steps([90, 5], [80, 3.75], [75, 2], [70, 2])).toEqual([]);
    expect(steps()).toEqual([['theory.parts.1.bands', 'Say what attendance gives which marks.']]);
    expect(steps([90, 6])).toEqual([['theory.parts.1.bands.0.marks', 'At most 5, the marks of this part.']]);
    expect(steps([80, 3], [90, 4])).toEqual([
      ['theory.parts.1.bands.1.marks', 'At most 3, which 80 % gives.'],
      ['theory.parts.1.bands.1.minPct', 'Another step starts at 80 % already.'],
    ]);
  });

  it('refuses a name or a key twice, the best of what is not a test, and reviews outside a project', () => {
    const second = (over: Partial<Rules['theory']['parts'][number]>) =>
      changed((rules) => {
        rules.theory.parts = [
          { ...rules.theory.parts[0], max: 20 },
          { ...rules.theory.parts[0], key: 'second', name: 'Second', max: 20, ...over },
        ];
      });
    expect(second({})).toEqual([]);
    expect(second({ best: 2 })).toEqual([]);
    expect(second({ name: 'internal ASSESSMENT' })).toEqual([
      ['theory.parts.1.name', 'internal ASSESSMENT is on a row above already.'],
    ]);
    expect(second({ key: 'lab' })).toEqual([['practice.parts.0.key', 'Two parts cannot have the same key.']]);
    expect(second({ max: 0 })).toContainEqual(['theory.parts.1.max', 'Give it marks, or take the part away.']);
    for (const key of ['none', 'constructor', 'toString', 'Second', 'mid-term']) {
      expect(second({ key })).toEqual([['theory.parts.1.key', 'Invalid input']]);
    }
    expect(second({ source: 'entered', best: 2 })).toEqual([
      ['theory.parts.1.best', 'Only a part made of tests can count the best of them.'],
    ]);
    expect(second({ source: 'reviews' })).toEqual([
      ['theory.parts.1.source', 'Only a project is marked by its reviews.'],
    ]);
  });

  it('keeps the grades falling, down to one from 0 %', () => {
    expect(changed((rules) => (rules.grades.scale[1].minPct = 95))).toEqual([
      ['grades.scale.1.minPct', 'O starts at 90 % already.'],
    ]);
    expect(changed((rules) => (rules.grades.scale[1].grade = 'O'))).toEqual([
      ['grades.scale.1.grade', 'Use each grade once.'],
    ]);
    expect(changed((rules) => rules.grades.scale.pop())).toEqual([
      ['grades.scale.6.minPct', 'The lowest grade starts at 0 %, so every mark gets one.'],
      ['grades.scale.6.points', 'It is the grade of whoever does not pass, so it earns 0 points.'],
    ]);
  });

  it('lets the last grade earn points only while nothing is asked for to pass', () => {
    const generous = (exam: number | null) =>
      changed((rules) => {
        for (const kind of ['theory', 'practice', 'project'] as const) rules[kind].pass.exam = exam;
        rules.grades.scale[7].points = 1;
      });
    expect(generous(null)).toEqual([]);
    expect(generous(35)).toEqual([
      ['grades.scale.7.points', 'It is the grade of whoever does not pass, so it earns 0 points.'],
    ]);
  });
});

describe('partKey', () => {
  it.each([
    ['Mid-term I', [], 'midTermI'],
    ['Mid-term I', ['midTermI', 'midTermI2'], 'midTermI3'],
    ['Internal assessment', [], 'internalAssessment'],
    ['Viva, tutorial or case study', [], 'vivaTutorialOrCaseSt'],
    ['2nd test', [], 'part'],
    ['परीक्षा', ['part'], 'part2'],
    // A word every object has, and the form's word for no part.
    ['Constructor', [], 'part'],
    ['None', [], 'part'],
  ])('%s → %s', (name, taken, key) => {
    expect(partKey(name, new Set(taken))).toBe(key);
  });
});

// The editor filled in: theory with the best two of the tests, attendance in steps and a paper of 100 that counts 60,
// lab work with no exam, and a project. The row of a part taken away is empty.
const filled = {
  name: ' Rules of 2026 ',
  fromYear: '2026',
  'programIds[]': ['a'.repeat(24), 'a'.repeat(24)],
  theoryRows: '4',
  theoryKey_0: 'midTerm1',
  theoryName_0: 'Class tests',
  theoryMax_0: '30',
  theorySource_0: 'assessments',
  theoryBest_0: '2',
  theoryName_1: '',
  theoryMax_1: '',
  theorySource_1: 'entered',
  theoryName_2: 'Attendance',
  theoryMax_2: '5',
  theorySource_2: 'attendance',
  theoryName_3: 'Class tests, second half',
  theoryMax_3: '5',
  theorySource_3: 'assessments',
  theoryBest_3: '',
  theorySteps: '2',
  theoryStepPct_0: '90',
  theoryStepMarks_0: '5',
  theoryStepPct_1: '75',
  theoryStepMarks_1: '2.25',
  theoryExam: '60',
  theoryPaper: '100',
  theoryLeastInternal: '40',
  theoryLeastExam: '35',
  theoryLeastTogether: '',
  practiceRows: '1',
  practiceName_0: 'Lab work',
  practiceMax_0: '100',
  practiceSource_0: 'entered',
  practiceBest_0: '3',
  practiceExam: '0',
  practiceLeastTogether: '50',
  projectRows: '1',
  projectName_0: 'Lab work',
  projectMax_0: '50',
  projectSource_0: 'reviews',
  projectExam: '50',
  rounding: 'nearest',
  grades: '3',
  grade_0: 'O',
  gradeFrom_0: '80',
  gradePoints_0: '10',
  grade_1: 'P',
  gradeFrom_1: '40',
  gradePoints_1: '4',
  grade_2: 'F',
  gradeFrom_2: '0',
  gradePoints_2: '0',
  absentGrade: 'Ab',
  absentPoints: '0',
  showSgpa: ['no', 'yes'],
};
const wrong = (over: Record<string, unknown>) => {
  const read = SaveMarkingPolicy.safeParse({ ...filled, ...over });
  return read.success ? [] : read.error.issues.map(({ path, message }) => [path.join('.'), message]);
};

describe('SaveMarkingPolicy', () => {
  it('reads the editor’s boxes as the rules; a part keeps its key, and a new one gets its own', () => {
    const { rules, sourceBoxes, ...head } = SaveMarkingPolicy.parse(filled);
    expect(head).toEqual({
      name: 'Rules of 2026',
      fromYear: 2026,
      programIds: ['a'.repeat(24)],
      courseIds: [],
      policyId: undefined,
      version: undefined,
    });
    expect(rules.theory).toEqual({
      parts: [
        { key: 'midTerm1', name: 'Class tests', max: 30, source: 'assessments', best: 2, bands: [] },
        {
          key: 'attendance',
          name: 'Attendance',
          max: 5,
          source: 'attendance',
          best: null,
          bands: [
            { minPct: 90, marks: 5 },
            { minPct: 75, marks: 2.25 },
          ],
        },
        {
          key: 'classTestsSecondHalf',
          name: 'Class tests, second half',
          max: 5,
          source: 'assessments',
          best: null,
          bands: [],
        },
      ],
      externalMax: 60,
      paperMax: 100,
      pass: { internal: 40, exam: 35, together: null },
    });
    // The number of tests is no question for marks a teacher types, and two kinds may each have a part of one name.
    expect(rules.practice.parts).toEqual([
      { key: 'labWork', name: 'Lab work', max: 100, source: 'entered', best: null, bands: [] },
    ]);
    expect(rules.project.parts[0]).toMatchObject({ key: 'labWork2', name: 'Lab work' });
    expect(sourceBoxes).toEqual({
      midTerm1: 'theorySource_0',
      attendance: 'theorySource_2',
      classTestsSecondHalf: 'theorySource_3',
      labWork: 'practiceSource_0',
      labWork2: 'projectSource_0',
    });
    expect(rules.grades).toMatchObject({ absentGrade: 'Ab', absentPoints: 0, showSgpa: true });
    expect(SaveMarkingPolicy.parse({ ...filled, showSgpa: 'no', fromYear: '' })).toMatchObject({
      fromYear: null,
      rules: { grades: { showSgpa: false } },
    });
  });

  it('says each mistake at its own box, by the row it stands in', () => {
    expect(wrong({})).toEqual([]);
    expect(wrong({ name: ' ', fromYear: '26', theoryName_2: '', theoryMax_3: '5.3', gradePoints_1: 'four' })).toEqual([
      ['name', 'Give the policy a name.'],
      ['fromYear', 'Choose a year.'],
      ['theoryName_2', 'Give the part a name.'],
      ['theoryMax_3', 'Use steps of 0.5.'],
      ['gradePoints_1', 'Points are a number.'],
    ]);
    expect(wrong({ theoryMax_0: '25', theoryStepMarks_1: '6' })).toEqual([
      ['theoryStepMarks_1', 'At most 5, the marks of this part.'],
      ['theoryExam', 'The theory parts and the exam add up to 95; they must add up to 100.'],
    ]);
    expect(wrong({ practicePaper: '100', practiceLeastExam: '35' })).toEqual([
      ['practicePaper', 'There is no exam, so it has no paper.'],
      ['practiceLeastExam', 'There is no exam, so nothing can be asked for in it.'],
    ]);
  });

  it('puts grades and steps in the order of their percentage, wherever each was typed', () => {
    const turned = {
      theoryStepPct_0: '75',
      theoryStepMarks_0: '2.25',
      theoryStepPct_1: '90',
      theoryStepMarks_1: '5',
      grades: '5',
      grade_0: 'F',
      gradeFrom_0: '0',
      gradePoints_0: '0',
      grade_2: '',
      gradeFrom_2: '',
      gradePoints_2: '',
      grade_3: 'A',
      gradeFrom_3: '70',
      gradePoints_3: '8',
      grade_4: 'O',
      gradeFrom_4: '90',
      gradePoints_4: '10',
    };
    const { rules } = SaveMarkingPolicy.parse({ ...filled, ...turned });
    expect(rules.grades.scale).toEqual([
      { grade: 'O', minPct: 90, points: 10 },
      { grade: 'A', minPct: 70, points: 8 },
      { grade: 'P', minPct: 40, points: 4 },
      { grade: 'F', minPct: 0, points: 0 },
    ]);
    expect(rules.theory.parts[1].bands).toEqual([
      { minPct: 90, marks: 5 },
      { minPct: 75, marks: 2.25 },
    ]);
    // What is wrong is still said at the row it was typed in.
    expect(wrong({ ...turned, theoryStepMarks_1: '2', gradePoints_4: '7', gradeFrom_1: '70' })).toEqual([
      ['theoryStepMarks_0', 'At most 2, which 90 % gives.'],
      ['gradeFrom_3', 'P starts at 70 % already.'],
      ['gradePoints_3', 'At most 4, the points of P.'],
    ]);
  });

  it('asks for the first row of a list nobody filled in', () => {
    const noSteps = { theoryStepPct_0: '', theoryStepMarks_0: '', theoryStepPct_1: '', theoryStepMarks_1: '' };
    expect(wrong({ projectName_0: '', projectMax_0: '', ...noSteps })).toEqual([
      ['theoryStepPct_0', 'Enter a percentage.'],
      ['theoryStepMarks_0', 'Enter a number.'],
      ['projectName_0', 'Give the part a name.'],
      ['projectMax_0', 'Enter a number.'],
    ]);
    expect(wrong({ projectExam: '', projectSource_0: '', rounding: '', absentGrade: '' })).toEqual([
      ['projectSource_0', 'Choose where its marks come from.'],
      ['projectExam', 'Enter a number.'],
      ['rounding', 'Choose how the percentage is rounded.'],
      ['absentGrade', 'Give the grade a name.'],
    ]);
    expect(wrong({ grades: '1' })).toContainEqual(['grade_0', 'Keep at least two grades.']);
  });
});
