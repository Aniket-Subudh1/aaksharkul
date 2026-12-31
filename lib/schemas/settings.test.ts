import { describe, expect, it } from 'vitest';
import { SETTINGS } from './settings';

describe('code questions (TP-09, M20d)', () => {
  const schema = SETTINGS.codeRunner.schema;
  it('offers the runner’s six languages and a 3 s wait until a workspace says otherwise', () => {
    expect(schema.parse({})).toEqual({
      languages: ['c', 'cpp', 'java', 'javascript', 'python', 'sql'],
      runCooldownSec: 3,
    });
  });
  it('reads the form’s ticked boxes, in the runner’s order, and a stored list again', () => {
    // The form always sends an empty value with the boxes that are ticked.
    const parsed = schema.parse({ languages: ['', 'sql', 'c'], runCooldownSec: '5' });
    expect(parsed).toEqual({ languages: ['c', 'sql'], runCooldownSec: 5 });
    expect(schema.parse(parsed)).toEqual(parsed);
  });
  it('keeps the keys of a list stored before M20d, when each language had Judge0’s number', () => {
    const stored = {
      languages: [
        { key: 'python', label: 'Python (3.8.1)', runnerId: 71 },
        { key: 'c', label: 'C (GCC 9.2.0)', runnerId: 50 },
        { key: 'pascal', label: 'Pascal', runnerId: 67 },
      ],
      runCooldownSec: 4,
    };
    expect(schema.parse(stored)).toEqual({ languages: ['c', 'python'], runCooldownSec: 4 });
  });
  it.each([
    ['no box ticked', { languages: '' }],
    ['only a language the runner does not have', { languages: ['', 'pascal'] }],
    ['a wait of 0 seconds', { runCooldownSec: '0' }],
    ['a wait of 61 seconds', { runCooldownSec: '61' }],
  ])('refuses %s', (_, input) => {
    expect(schema.safeParse(input).success).toBe(false);
  });
});

describe('live-class attendance', () => {
  const attendance = SETTINGS.attendance.schema;
  it('defaults to 75 % of the class and takes a percentage', () => {
    expect(attendance.parse({})).toEqual({ liveThresholdPct: 75 });
    expect(attendance.parse({ liveThresholdPct: '80' })).toEqual({ liveThresholdPct: 80 });
    expect(attendance.safeParse({ liveThresholdPct: '0' }).success).toBe(false);
    expect(attendance.safeParse({ liveThresholdPct: '101' }).success).toBe(false);
  });
});

describe('performance trend (M06)', () => {
  const ceTrend = SETTINGS.ceTrend.schema;
  it('defaults to the last 6 results, at least 3, and 2 points', () => {
    expect(ceTrend.parse({})).toEqual({ window: 6, minPoints: 3, slopeThreshold: 2 });
    expect(ceTrend.parse({ window: '8', minPoints: '4', slopeThreshold: '2.5' })).toEqual({
      window: 8,
      minPoints: 4,
      slopeThreshold: 2.5,
    });
  });
  it('needs no more results for a trend than it looks at', () => {
    expect(ceTrend.safeParse({ window: '4', minPoints: '5' }).error?.issues[0]).toMatchObject({ path: ['minPoints'] });
  });
});

describe('project metrics (M07)', () => {
  const projects = SETTINGS.projects.schema;
  it('defaults to 48 hours, 1,000 lines and the stock messages, and reads the form’s lines', () => {
    expect(projects.parse({})).toMatchObject({ lastMinuteHours: 48, hugeCommitLines: 1000 });
    expect(projects.parse({}).messageStopWords).toContain('wip');
    expect(projects.parse({ messageStopWords: 'Update\n  WIP , done\n' }).messageStopWords).toEqual([
      'update',
      'wip',
      'done',
    ]);
    expect(projects.safeParse({ lastMinuteHours: '0' }).success).toBe(false);
  });
});

describe('attainment (M09)', () => {
  const attainment = SETTINGS.attainment.schema;
  const errors = (value: Record<string, unknown>) => {
    const result = attainment.safeParse(value);
    return result.success ? [] : result.error.issues.map((issue) => issue.message);
  };

  it('defaults to the worked example’s values and reads the form’s strings', () => {
    expect(attainment.parse({})).toEqual({
      targetPct: 60,
      level3Pct: 70,
      level2Pct: 60,
      level1Pct: 50,
      cieWeight: 0.5,
      seeWeight: 0.5,
      defaultTargetLevel: 2,
      directPct: 80,
      surveyDays: 14,
    });
    expect(attainment.parse({ directPct: '0' }).directPct).toBe(0);
    expect(attainment.parse({ cieWeight: '0.4', seeWeight: '0.6', defaultTargetLevel: '2.5' })).toMatchObject({
      cieWeight: 0.4,
      seeWeight: 0.6,
      defaultTargetLevel: 2.5,
    });
  });

  it.each([
    [{ level3Pct: 60, level2Pct: 60 }, 'Use less than 60 %, the level 3 threshold.'],
    [{ level2Pct: 50, level1Pct: 55 }, 'Use less than 50 %, the level 2 threshold.'],
    [{ cieWeight: 0.6, seeWeight: 0.5 }, 'The weights add up to 1.1; they must add up to 1.'],
    [{ cieWeight: 0.33 }, 'Use steps of 0.05.'],
    [{ defaultTargetLevel: 3.5 }, 'Use a level from 0 to 3.'],
    [{ directPct: 82 }, 'Use steps of 5 %.'],
    [{ directPct: 105 }, 'Use 0 to 100 %.'],
    [{ directPct: -5 }, 'Use 0 to 100 %.'],
    [{ surveyDays: 0 }, 'Use 1 to 60 days.'],
    [{ surveyDays: 61 }, 'Use 1 to 60 days.'],
  ])('refuses %j', (value, message) => {
    expect(errors(value)).toContain(message);
  });
});
