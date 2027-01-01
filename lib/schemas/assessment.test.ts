import { describe, expect, it } from 'vitest';
import { CreateAssessment, GradeSubmission, SaveItem, UpdateAssessmentSettings } from './assessment';

const id = (n: number) => String(n).padStart(24, 'a');
const prompt = JSON.stringify({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Pick one.' }] }],
});
const base = { offeringId: id(1), assessmentId: id(2), prompt, maxMarks: '2', 'cos[]': [id(3)] };
const issues = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  result.error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);

describe('SaveItem', () => {
  it('skips blank option rows and names the key by its place among the filled ones', () => {
    const parsed = SaveItem.parse({ ...base, type: 'mcq', 'option[]': ['', 'float', '', '_total', ''], correct: '3' });
    expect(parsed).toMatchObject({ options: ['float', '_total'], key: { correct: [1] }, coIds: [id(3)], maxMarks: 2 });
  });

  it.each([
    ['one filled option', { type: 'mcq', 'option[]': ['only'], correct: '0' }, 'option[]: Write at least two options.'],
    ['no correct option', { type: 'mcq', 'option[]': ['a', 'b'] }, 'correct: Pick the correct option.'],
    [
      'a blank row marked correct',
      { type: 'mcq', 'option[]': ['a', 'b', ''], correct: '2' },
      'correct: Pick the correct option.',
    ],
    [
      'msq with a blank row ticked',
      { type: 'msq', 'option[]': ['a', 'b', ''], 'correct[]': ['0', '2'] },
      'correct: Tick every correct option.',
    ],
    ['an empty question', { type: 'text', prompt: '' }, 'prompt: Write the question.'],
    [
      'a criterion without marks',
      { type: 'text', 'criterion[]': ['Loop'], 'criterionMarks[]': [''] },
      'criterion[]: Row 1: give it more than 0 marks.',
    ],
  ])('refuses %s', (_, over, message) => {
    expect(issues(SaveItem.safeParse({ ...base, ...over }))).toContain(message);
  });

  it('reads several correct options, a numeric key with a default margin of 0 and a rubric', () => {
    expect(SaveItem.parse({ ...base, type: 'msq', 'option[]': ['a', 'b', 'c'], 'correct[]': ['0', '2'] }).key).toEqual({
      correct: [0, 2],
    });
    expect(SaveItem.parse({ ...base, type: 'numeric', value: '4', tolerance: '' }).key).toEqual({
      value: 4,
      tolerance: 0,
    });
    const rubric = SaveItem.parse({
      ...base,
      type: 'file',
      'criterion[]': ['Diagram', '', 'Labels'],
      'criterionMarks[]': ['1.5', '', '0.5'],
    }).rubric;
    expect(rubric).toEqual([
      { criterion: 'Diagram', maxMarks: 1.5 },
      { criterion: 'Labels', maxMarks: 0.5 },
    ]);
  });

  it('refuses a question type it does not know', () => {
    expect(SaveItem.safeParse({ ...base, type: 'code' }).success).toBe(false);
  });
});

describe('SaveItem, the M04b types (TP-06)', () => {
  it('reads true or false, blanks with their accepted answers, pairs and steps', () => {
    expect(SaveItem.parse({ ...base, type: 'true_false', truth: 'false' }).key).toEqual({ truth: false });
    expect(
      SaveItem.parse({
        ...base,
        type: 'fill_blank',
        template: 'It is ___ and ___.',
        'accepted[]': [' recursive | recursion ', 'base'],
      }).blanks,
    ).toEqual([{ accepted: ['recursive', 'recursion'] }, { accepted: ['base'] }]);
    expect(
      SaveItem.parse({ ...base, type: 'matching', 'left[]': ['Stack', '', 'Queue'], 'right[]': ['Undo', '', 'Jobs'] })
        .pairs,
    ).toEqual([
      { left: 'Stack', right: 'Undo' },
      { left: 'Queue', right: 'Jobs' },
    ]);
    expect(SaveItem.parse({ ...base, type: 'ordering', 'option[]': ['a', '', 'b'] })).toMatchObject({
      options: ['a', 'b'],
      key: { ordered: true },
    });
  });

  it.each([
    ['a sentence without a blank', { type: 'fill_blank', template: 'No blank.', 'accepted[]': [] }, 'template'],
    ['a blank that accepts nothing', { type: 'fill_blank', template: 'A ___', 'accepted[]': [' | '] }, 'accepted[]'],
    ['a pair with one side', { type: 'matching', 'left[]': ['A', 'B'], 'right[]': ['1', ''] }, 'left[]'],
    ['one step', { type: 'ordering', 'option[]': ['only'] }, 'option[]'],
    ['negative marks above the marks', { type: 'true_false', truth: 'true', negativeMarks: '3' }, 'negativeMarks'],
  ])('refuses %s', (_, over, path) => {
    expect(issues(SaveItem.safeParse({ ...base, ...over }))?.[0]).toMatch(
      new RegExp(`^${path.replace(/[[\]]/g, '\\$&')}:`),
    );
  });

  it('keeps negative marks and partial credit only where they mean something', () => {
    expect(SaveItem.parse({ ...base, type: 'text', negativeMarks: '1', partialCredit: 'true' })).toMatchObject({
      negativeMarks: 0,
      partialCredit: false,
    });
    expect(
      SaveItem.parse({ ...base, type: 'msq', 'option[]': ['a', 'b'], 'correct[]': ['0'], partialCredit: 'true' }),
    ).toMatchObject({ partialCredit: true });
  });
});

describe('SaveItem, a second language (INS-07)', () => {
  const hindi = { firstLanguage: 'en', secondLanguage: 'hi', secondPrompt: prompt };
  const mcq = { ...base, type: 'mcq', 'option[]': ['Force', '', 'Mass'], correct: '0' };

  it('takes each text beside its first, row by row, and leaves the key alone', () => {
    const parsed = SaveItem.parse({
      ...mcq,
      ...hindi,
      'secondOption[]': ['बल', '', 'द्रव्यमान'],
      secondExplanation: prompt,
    });
    expect(parsed).toMatchObject({ options: ['Force', 'Mass'], key: { correct: [0] } });
    expect(parsed.second).toEqual({
      first: 'en',
      language: 'hi',
      prompt: JSON.parse(prompt),
      explanation: JSON.parse(prompt),
      options: ['बल', 'द्रव्यमान'],
      template: null,
      pairs: null,
    });
    const pairs = { type: 'matching', 'left[]': ['Force', '', 'Mass'], 'right[]': ['newton', '', 'kilogram'] };
    const seconds = { 'secondLeft[]': ['बल', '', 'द्रव्यमान'], 'secondRight[]': ['न्यूटन', '', 'किलोग्राम'] };
    expect(SaveItem.parse({ ...base, ...hindi, ...pairs, ...seconds }).second).toMatchObject({
      options: null,
      pairs: [
        { left: 'बल', right: 'न्यूटन' },
        { left: 'द्रव्यमान', right: 'किलोग्राम' },
      ],
    });
    const blank = {
      type: 'fill_blank',
      template: '___ is ma.',
      'accepted[]': ['F|बल'],
      secondTemplate: '____ = ma है।',
    };
    const filled = SaveItem.parse({ ...base, ...hindi, ...blank });
    expect(filled).toMatchObject({ blanks: [{ accepted: ['F', 'बल'] }], second: { template: '____ = ma है।' } });
    // A question with no more than its words.
    const truth = { ...base, ...hindi, type: 'true_false', truth: 'true' };
    expect(SaveItem.parse(truth).second).toMatchObject({ options: null, template: null, pairs: null });
  });

  it('is none until its language is picked, whatever else was sent', () => {
    expect(SaveItem.parse(mcq).second).toBeNull();
    expect(SaveItem.parse({ ...mcq, ...hindi, secondLanguage: '', 'secondOption[]': ['बल'] }).second).toBeNull();
  });

  it.each([
    ['no first language', { firstLanguage: '' }, 'firstLanguage: Pick the language the question itself is in.'],
    ['the same twice', { firstLanguage: 'hi' }, 'secondLanguage: Pick another language than the question’s own.'],
    ['one we do not know', { secondLanguage: 'fr' }, 'secondLanguage: Pick from the languages shown.'],
    ['no question', { secondPrompt: '' }, 'secondPrompt: Write the question in Hindi.'],
    [
      'an option in the first alone',
      { 'secondOption[]': ['बल', '', ''] },
      'secondOption[]: Row 3: write it in both languages.',
    ],
    [
      'an option in the second alone',
      { 'secondOption[]': ['बल', 'भार', 'द्रव्यमान'] },
      'secondOption[]: Row 2: write it in both languages.',
    ],
    [
      'an option more than the first has',
      { 'secondOption[]': ['बल', '', 'द्रव्यमान', 'भार'] },
      'secondOption[]: Row 4: write it in both languages.',
    ],
    [
      'a pair with a side missing',
      {
        type: 'matching',
        'left[]': ['a', 'b'],
        'right[]': ['1', '2'],
        'secondLeft[]': ['क', 'ख'],
        'secondRight[]': ['१'],
      },
      'secondLeft[]: Row 2: write it in both languages.',
    ],
    [
      'a sentence with a blank less',
      { type: 'fill_blank', template: '___ and ___', 'accepted[]': ['a', 'b'], secondTemplate: '___ और' },
      'secondTemplate: Give it as many blanks (___) as the first sentence, in the same order.',
    ],
  ])('refuses %s', (_, over, message) => {
    const both = { ...mcq, ...hindi, 'secondOption[]': ['बल', '', 'द्रव्यमान'] };
    expect(issues(SaveItem.safeParse({ ...both, ...over }))).toEqual([message]);
  });
});

describe('SaveItem, code (TP-09)', () => {
  const code = {
    ...base,
    type: 'code',
    'language[]': ['c', 'cpp'],
    'starterLanguage[]': ['c', 'cpp', 'java'],
    'starter[]': ['int main() {\r\n}\r\n', '', 'class Main {}'],
    'caseInput[]': ['2 3\r\n', '', '10 20'],
    'caseExpected[]': ['5', '', '30'],
    'caseWeight[]': ['', '1', '2'],
    'caseHidden[]': ['2'],
  };

  it('keeps the tests that are filled in, with \\n line ends, weights and the hidden one', () => {
    expect(SaveItem.parse(code)).toMatchObject({
      negativeMarks: 0,
      code: {
        languages: ['c', 'cpp'],
        starter: [{ language: 'c', source: 'int main() {\n}\n' }],
        timeLimitSec: 2,
        memoryKb: 128_000,
        runLimit: 10,
        testCases: [
          { input: '2 3\n', expected: '5', hidden: false, weight: 1 },
          { input: '10 20', expected: '30', hidden: true, weight: 2 },
        ],
      },
    });
  });

  it('keeps whether the rows’ order matters for SQL alone (M20d)', () => {
    const sql = { ...code, 'language[]': ['sql'] };
    expect(SaveItem.parse(code)).toMatchObject({ code: { rowOrder: false } });
    expect(SaveItem.parse({ ...code, rowOrder: 'true' })).toMatchObject({ code: { rowOrder: false } });
    expect(SaveItem.parse(sql)).toMatchObject({ code: { languages: ['sql'], rowOrder: false } });
    expect(SaveItem.parse({ ...sql, rowOrder: 'true' })).toMatchObject({ code: { rowOrder: true } });
  });

  it.each([
    ['no language', { 'language[]': [] }, 'language[]: Tick at least one language.'],
    ['no test', { 'caseInput[]': [''], 'caseExpected[]': [''] }, 'caseExpected[]: Write at least one test.'],
    [
      'every test hidden',
      { 'caseHidden[]': ['0', '2'] },
      'caseExpected[]: Leave at least one test visible, so students can try their code on it.',
    ],
    [
      'an input without its output',
      { 'caseExpected[]': ['', '', '30'] },
      'caseExpected[]: Test 1: write the expected output.',
    ],
    ['a weight of 11', { 'caseWeight[]': ['11', '', ''] }, 'caseWeight[]: Test 1: weigh it from 1 to 10.'],
    ['a limit of 31 runs', { runLimit: '31' }, 'runLimit: Allow at most 30 runs.'],
    [
      'SQL beside another language',
      { 'language[]': ['sql', 'python'] },
      'language[]: SQL is asked on its own: its tests are tables.',
    ],
  ])('refuses %s', (_, change, message) => {
    expect(issues(SaveItem.safeParse({ ...code, ...change }))).toEqual([message]);
  });
});

describe('assessment windows', () => {
  const create = {
    offeringId: id(1),
    mode: 'quiz',
    title: 'Quiz 2',
    opensAt: '2026-10-30T10:00',
    closesAt: '2026-10-30T11:00',
  };
  it('closes after it opens', () => {
    expect(CreateAssessment.safeParse(create).success).toBe(true);
    expect(issues(CreateAssessment.safeParse({ ...create, closesAt: '2026-10-30T10:00' }))).toEqual([
      'closesAt: Close it after it opens.',
    ]);
  });
  it('ends late hand-ins at or after closing, and reads unticked boxes as off', () => {
    const settings = { ...create, assessmentId: id(2), attemptsAllowed: '2', attemptPolicy: 'last' };
    expect(UpdateAssessmentSettings.parse({ ...settings, lateUntil: '', durationMin: '' })).toMatchObject({
      lateUntil: undefined,
      durationMin: undefined,
      shuffleItems: false,
      attemptsAllowed: 2,
    });
    expect(issues(UpdateAssessmentSettings.safeParse({ ...settings, lateUntil: '2026-10-30T10:30' }))).toEqual([
      'lateUntil: Late hand-ins end at or after the closing time.',
    ]);
  });
});

describe('counts toward (M06, Q-41)', () => {
  const create = {
    offeringId: id(1),
    mode: 'quiz',
    title: 'Mid-term 1',
    opensAt: '2026-10-30T10:00',
    closesAt: '2026-10-30T11:00',
  };
  it('takes the key of a part, or none, and is left out when the form has no such field', () => {
    expect(CreateAssessment.parse({ ...create, countsToward: 'midTerm1' })).toMatchObject({ countsToward: 'midTerm1' });
    expect(CreateAssessment.parse({ ...create, countsToward: 'none' })).toMatchObject({ countsToward: 'none' });
    expect(CreateAssessment.parse(create).countsToward).toBeUndefined();
    for (const countsToward of ['mid.term', '$set', 'constructor', 'Mid term']) {
      expect(CreateAssessment.safeParse({ ...create, countsToward }).success).toBe(false);
    }
  });
});

describe('GradeSubmission', () => {
  it('needs one marks and one comment field per question, and what it was opened with', () => {
    const ok = {
      offeringId: id(1),
      submissionId: id(2),
      'item[]': [id(3)],
      'marks[]': ['2'],
      'was[]': ['[null,[],\"\"]'],
      'comment[]': [''],
    };
    expect(GradeSubmission.safeParse(ok).success).toBe(true);
    expect(GradeSubmission.safeParse({ ...ok, 'marks[]': [] }).success).toBe(false);
    expect(GradeSubmission.safeParse({ ...ok, 'was[]': [] }).success).toBe(false);
  });
});
