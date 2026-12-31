import { coIndirect } from '@/lib/domain/attainment';
import { endOfDay } from '@/lib/domain/membership';
import { istDayKey } from '@/lib/domain/time';
import { SURVEY_LIMITS } from '@/lib/schemas/surveys';

type Answer = readonly { coId: string; rating: number }[];

// When a survey that takes answers through `day` closes; null for a day that is not ahead, or too far.
export function surveyEnd(day: string, now: Date): Date | null {
  const today = istDayKey(now);
  const [end, last] = [endOfDay(day), endOfDay(today).getTime() + SURVEY_LIMITS.days * 86_400_000];
  return day > today && end.getTime() <= last ? end : null;
}

// What a class said of each course outcome, once enough of it has.
export function surveyMeans(answers: readonly Answer[]): ReadonlyMap<string, number | null> {
  if (answers.length < SURVEY_LIMITS.leastAnswers) return new Map();
  const ratings = new Map<string, number[]>();
  for (const { coId, rating } of answers.flat()) ratings.set(coId, [...(ratings.get(coId) ?? []), rating]);
  return new Map([...ratings].map(([coId, theirs]) => [coId, coIndirect(theirs)]));
}

// Why a survey that is over counts for nothing; null where it counts.
export function surveyWarning(answers: number): string | null {
  if (answers >= SURVEY_LIMITS.leastAnswers) return null;
  if (answers === 0) return 'Nobody answered the survey, so each value is by the marks alone.';
  return `The survey has ${answers} ${answers === 1 ? 'answer' : 'answers'}. It counts from ${SURVEY_LIMITS.leastAnswers}, so that nobody’s answer can be told, and each value is by the marks alone.`;
}
