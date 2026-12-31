import { describe, expect, it } from 'vitest';
import { EXPORT_KINDS, EXPORTS, RequestExport } from './exports';

const [P, I, T, O] = ['a', 'b', 'c', 'd'].map((letter) => letter.repeat(24));
const none = { programId: null, intakeId: null, termId: null, offeringId: null };
const wrong = (raw: Record<string, string>) =>
  RequestExport.safeParse({ format: 'xlsx', ...raw }).error?.issues.map(({ path, message }) => [path[0], message]);

describe('asking for a file', () => {
  it('knows every kind once', () => {
    expect(new Set(EXPORT_KINDS)).toEqual(new Set(Object.keys(EXPORTS)));
  });

  it('keeps what the kind needs and nothing else', () => {
    const all = { programId: P, intakeId: I, termId: T, offeringId: O, format: 'csv' };
    const params = (kind: string, over = {}) => RequestExport.parse({ kind, ...all, ...over }).params;
    expect(params('outcomes')).toEqual({ ...none, programId: P });
    expect(params('attendance')).toEqual({ ...none, offeringId: O });
    expect(params('attendance', { offeringId: '' })).toEqual({ ...none, intakeId: I, termId: T });
    expect(params('attainmentProgramme', { termId: '' })).toEqual({ ...none, intakeId: I });
    expect(params('gradeSheets')).toEqual({ ...none, intakeId: I, termId: T });
  });

  it('says at its box what is missing', () => {
    expect(wrong({ kind: 'coMap' })).toEqual([['programId', 'Choose a programme.']]);
    expect(wrong({ kind: 'internalMarks', intakeId: I })).toEqual([['termId', 'Choose a term.']]);
    expect(wrong({ kind: 'attainmentCourses' })).toEqual([['intakeId', 'Choose a batch.']]);
    expect(wrong({ kind: 'examExchange', intakeId: I, termId: T })).toEqual([
      ['format', 'The exam section takes a CSV file.'],
    ]);
  });
});
