import { z } from 'zod';
import { Email } from '@/lib/schemas/auth';
import { blankIsMissing, istDate, objectId } from '@/lib/schemas/common';

// M23 (INS-03): adding students to a run from a file, in the worker: so many rows a file, handled so many at a time, and
// so many of those that failed kept to be shown, for so long.
export const RUN_INVITE = { rows: 10_000, chunk: 500, failures: 200, keepDays: 90 } as const;

// As long as an e-mail address may be; an ID and a name are shorter.
const PERSON = 254;

// A line for each row of the spreadsheet, an empty one for an empty row, so a row that is refused is named as the
// spreadsheet numbers it. On a line, an e-mail address or an ID; the same person twice counts once.
const listOfPeople = z
  .string()
  .max(2_000_000, 'The list is too long. Split it in two.')
  .transform((text, ctx) => {
    const rowOf = new Map<string, number>();
    for (const [at, line] of text.split(/\r?\n/).entries()) {
      const typed = line.trim();
      if (!typed) continue;
      const address = typed.includes('@') ? Email.safeParse(typed) : null;
      if (address?.success === false || typed.length > PERSON) {
        const message = `Row ${at + 1}: “${typed.slice(0, 60)}” is not a full e-mail address.`;
        ctx.addIssue({ code: 'custom', message });
        return z.NEVER;
      }
      const person = address ? address.data : typed.toUpperCase();
      if (!rowOf.has(person)) rowOf.set(person, at + 1);
    }
    if (rowOf.size === 0 || rowOf.size > RUN_INVITE.rows) {
      const message =
        rowOf.size === 0
          ? 'Add at least one e-mail address.'
          : `A list has at most ${RUN_INVITE.rows.toLocaleString('en-IN')} people. Split it in two.`;
      ctx.addIssue({ code: 'custom', message });
      return z.NEVER;
    }
    return [...rowOf].map(([person, row]) => ({ row, person }));
  });
export const AddStudentList = z.object({ offeringId: objectId, people: listOfPeople });

// Everyone who learns in another batch.
export const AddStudentsFromRun = z.object({ offeringId: objectId, fromOfferingId: objectId });

// One row of a list on its way to the worker. `userId`: a student of another batch, whose name `person` is then.
export const InviteRow = z.object({
  row: z.number().int().min(1),
  person: z.string().min(1).max(PERSON),
  userId: objectId.optional(),
});
export type InviteRow = z.infer<typeof InviteRow>;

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
