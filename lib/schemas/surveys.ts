import { z } from 'zod';
import { istDate, objectId } from '@/lib/schemas/common';

// The survey at the end of a course (UNI-04): each student says how well they can do each course outcome now. The place of
// an answer is its rating, 0 to 3.
export const RATINGS = ['Not at all', 'A little', 'Fairly well', 'Very well'] as const;
// It is open for this many days at most. Below the least answers nothing is said of them, as a few would tell whose is whose.
export const SURVEY_LIMITS = { days: 60, leastAnswers: 5 } as const;

export const SurveyDay = z.object({ offeringId: objectId, closesOn: istDate });
export const SurveyRef = z.object({ offeringId: objectId });

const RATING = /^rating_([a-f\d]{24})$/;
// A radio group for each outcome: `rating_<coId>`.
export const AnswerSurvey = z.looseObject({ offeringId: objectId }).transform(({ offeringId, ...boxes }) => ({
  offeringId,
  ratings: new Map(
    Object.entries(boxes).flatMap(([box, value]) => {
      const coId = RATING.exec(box)?.[1];
      const rating = RATINGS.findIndex((_, i) => String(i) === value);
      return coId && rating >= 0 ? [[coId, rating] as const] : [];
    }),
  ),
}));
