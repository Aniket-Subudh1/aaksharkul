import { z } from 'zod';
import { blankIsMissing, istDate, objectId } from '@/lib/schemas/common';

// M23 (INS-03): adding students to a run from a file, in the worker: so many rows a file, handled so many at a time, and
// so many of those that failed kept to be shown, for so long.
export const RUN_INVITE = { rows: 10_000, chunk: 500, failures: 200, keepDays: 90 } as const;

// M23 (INS-01; J1): a batch's name and its days. The name may be as long as a course's, which a first batch carries.
const fields = {
  title: z.string().trim().min(2, 'Use at least 2 characters.').max(160, 'Use at most 160 characters.'),
  startsOn: istDate,
  endsOn: blankIsMissing(istDate),
};
const inOrder = ({ startsOn, endsOn }: { startsOn: string; endsOn?: string }) => !endsOn || endsOn >= startsOn;
const order = { path: ['endsOn'], message: 'End the batch on or after the day it starts.' };

export const CreateRun = z.object({ courseId: objectId, ...fields }).refine(inOrder, order);
export const UpdateRun = z.object({ offeringId: objectId, ...fields }).refine(inOrder, order);
