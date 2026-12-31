import { z } from 'zod';
import { isPartKey, list, objectId } from '@/lib/schemas/common';
import { COMPONENTS } from '@/lib/schemas/exams';
import { MARKING_LIMITS } from '@/lib/schemas/marking';

// M06: continuous evaluation.
export const TRENDS = ['rising', 'dropping', 'steady', 'insufficient'] as const;
export type Trend = (typeof TRENDS)[number];

export const OfferingRef = z.object({ offeringId: objectId });

// A page of a grid of marks: its parts in order, its students, and for each student, part by part, what is in the box now
// (blank: not marked yet), what was in it when the page was opened, and what the part was out of then. `savedGrid` holds
// them against the class's own rules and the marks it has by now.
export const marksGrid = (students: number) => {
  const boxes = students * MARKING_LIMITS.parts;
  return {
    'part[]': list(z.string().refine(isPartKey), MARKING_LIMITS.parts),
    'student[]': list(objectId, students),
    'mark[]': list(z.string(), boxes),
    'was[]': list(z.string(), boxes),
    'of[]': list(z.coerce.number(), boxes),
  };
};

// One page of the marks a teacher types for a component.
export const SaveEnteredMarks = z.object({
  offeringId: objectId,
  component: z.enum(COMPONENTS),
  ...marksGrid(100),
});

// M24: one page of a class's exam marks, its parts the exams it has.
export const SaveExamMarks = z.object({ offeringId: objectId, ...marksGrid(100) });
