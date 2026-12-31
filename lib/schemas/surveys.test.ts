import { describe, expect, it } from 'vitest';
import { AnswerSurvey } from './surveys';

const [offeringId, one, two] = ['a', 'b', 'c'].map((c) => c.repeat(24));

describe('AnswerSurvey', () => {
  it('reads a rating of 0 to 3 for each outcome, and nothing else', () => {
    const read = AnswerSurvey.parse({
      offeringId,
      [`rating_${one}`]: '0',
      [`rating_${two}`]: '3',
      [`rating_${'d'.repeat(24)}`]: '4',
      [`rating_${'e'.repeat(24)}`]: '',
      [`rating_${'f'.repeat(24)}`]: ['1', '2'],
      rating_: '1',
      other: '1',
    });
    expect(read.offeringId).toBe(offeringId);
    expect([...read.ratings]).toEqual([
      [one, 0],
      [two, 3],
    ]);
  });
});
