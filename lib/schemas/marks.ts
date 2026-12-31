import { z } from 'zod';
import { isPartKey, objectId } from '@/lib/schemas/common';
import { COMPONENTS } from '@/lib/schemas/exams';
import { MARKING_LIMITS } from '@/lib/schemas/marking';

// M06: continuous evaluation.
export const TRENDS = ['rising', 'dropping', 'steady', 'insufficient'] as const;
export type Trend = (typeof TRENDS)[number];

export const OfferingRef = z.object({ offeringId: objectId });

const list = <T extends z.ZodType>(item: T, max: number) =>
  z.preprocess((value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]), z.array(item).max(max));

// A grid of marks: its parts in order, its students, and each student's marks part by part (blank: not marked yet). What
// each part is out of comes from the class's own rules, so the action checks it.
export const marksGrid = (students: number) => ({
  'part[]': list(z.string().refine(isPartKey), MARKING_LIMITS.parts),
  'student[]': list(objectId, students),
  'mark[]': list(
    z.union([
      z.literal('').transform(() => null),
      z.coerce
        .number({ error: 'Enter a number.' })
        .min(0, 'Marks cannot be negative.')
        .multipleOf(0.01, 'Use at most two decimals.'),
    ]),
    students * MARKING_LIMITS.parts,
  ),
});

// One page of the marks a teacher types for a component.
export const SaveEnteredMarks = z.object({
  offeringId: objectId,
  component: z.enum(COMPONENTS),
  ...marksGrid(100),
});
