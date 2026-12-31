import { z } from 'zod';
import { objectId } from '@/lib/schemas/common';
import { csvFile } from '@/lib/schemas/structure';

// M08: the marks lock, the exchange with the exam section and grade sheets.
export const COMPONENTS = ['theory', 'practice', 'project'] as const;
export type Component = (typeof COMPONENTS)[number];
export const COMPONENT_WORD: Record<Component, string> = {
  theory: 'theory',
  practice: 'practical',
  project: 'project',
};
// What a least mark is asked in: the internal marks, the exam, or both together.
export const BELOW = ['internal', 'exam', 'together'] as const;
export const GRADE_SHEET_STATUSES = ['incomplete', 'draft', 'published'] as const;
export type GradeSheetStatus = (typeof GRADE_SHEET_STATUSES)[number];
// `endSemRows`: a batch's file; `missing` and `rows`: the most shown on one page.
export const EXAM_LIMITS = { endSemRows: 10_000, missing: 20, rows: 20 } as const;

// The exam section's file and the export share these columns.
export const EXAM_CSV_COLUMNS = [
  'rollno',
  'name',
  'coursecode',
  'termcode',
  'theoryinternal',
  'practiceinternal',
  'projectinternal',
  'theoryexternal',
  'practiceexternal',
  'projectexternal',
] as const;

// An exam mark as the exam section writes it, in its file or in a box: a number with at most two decimals, AB for
// absent, or blank (null). Undefined: none of these. What a paper is out of depends on the course, so `checkEndSemRow`
// and `savedGrid` check that.
export function examMark(raw: string): number | 'AB' | null | undefined {
  const value = raw.trim();
  if (value === '') return null;
  if (value.toUpperCase() === 'AB') return 'AB';
  return /^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(value) ? Number(value) : undefined;
}

const external = (column: string) =>
  z.string().transform((raw, ctx) => {
    const mark = examMark(raw);
    if (mark !== undefined) return mark;
    ctx.addIssue({
      code: 'custom',
      message: `${column} "${raw.trim()}" is not a mark with at most two decimals, or AB.`,
    });
    return z.NEVER;
  });

export const EndSemCsvRow = z.object({
  rollNo: z.string().trim().min(1, 'rollno is empty.').max(40, 'rollno is longer than 40 characters.'),
  courseCode: z
    .string()
    .trim()
    .min(1, 'coursecode is empty.')
    .transform((code) => code.toUpperCase().replace(/\s+/g, '')),
  termCode: z
    .string()
    .trim()
    .min(1, 'termcode is empty.')
    .transform((code) => code.toUpperCase()),
  theory: external('theoryexternal'),
  practice: external('practiceexternal'),
  project: external('projectexternal'),
});
export type EndSemCsvRow = z.infer<typeof EndSemCsvRow>;

const reason = z
  .string()
  .trim()
  .min(10, 'Say why, in at least 10 characters.')
  .max(500, 'Keep the reason to 500 characters.');

export const IntakeTerm = z.object({ termId: objectId, intakeId: objectId });

// The reason is needed only when some students' internal marks are incomplete (M08 decision 2); the form always posts it.
export const LockOffering = z.object({
  offeringId: objectId,
  overrideReason: z.preprocess((value) => (value === '' ? undefined : value), reason.optional()),
});
export const UnlockOffering = z.object({ offeringId: objectId, reason });
export const ImportEndSem = IntakeTerm.extend({ file: csvFile });
export const UnpublishGradeSheets = IntakeTerm.extend({ reason });
