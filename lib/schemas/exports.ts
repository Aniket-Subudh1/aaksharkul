import { z } from 'zod';
import { blankIsMissing, objectId } from '@/lib/schemas/common';

// The files a university takes out (UNI-07), made by the worker. What each one is called, and what it is made for:
// `programme`; `batch`, in one term or in every term; `term`, a batch in one term; `class`, one class or a batch's
// classes in one term.
export const EXPORTS = {
  outcomes: { name: 'Programme outcomes', of: 'programme' },
  coMap: { name: 'Course outcome map', of: 'programme' },
  attainmentProgramme: { name: 'Programme attainment', of: 'batch' },
  attainmentCourses: { name: 'Attainment by course', of: 'batch' },
  attainmentCos: { name: 'Attainment by course outcome', of: 'class' },
  internalMarks: { name: 'Internal marks', of: 'class' },
  markParts: { name: 'Marks by part', of: 'class' },
  attendance: { name: 'Attendance', of: 'class' },
  gradeSheets: { name: 'Grade sheets', of: 'term' },
  examExchange: { name: 'Marks for the exam section', of: 'term' },
} as const satisfies Record<string, { name: string; of: 'programme' | 'batch' | 'term' | 'class' }>;
export type ExportKind = keyof typeof EXPORTS;
export const EXPORT_KINDS = [
  'outcomes',
  'coMap',
  'attainmentProgramme',
  'attainmentCourses',
  'attainmentCos',
  'internalMarks',
  'markParts',
  'attendance',
  'gradeSheets',
  'examExchange',
] as const satisfies readonly ExportKind[];

export const EXPORT_FORMATS = ['xlsx', 'csv'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const EXPORT_STATUSES = ['making', 'ready', 'failed'] as const;

// `rows`: more than these make no file; `days`: how long one is kept; `recent`: a person's own that their window lists.
export const EXPORT_LIMITS = { rows: 100_000, days: 7, recent: 5 } as const;

// What a file is made for, each named by its id; null where the kind does not ask for it.
export type ExportParams = {
  programId: string | null;
  intakeId: string | null;
  termId: string | null;
  offeringId: string | null;
};

const id = blankIsMissing(objectId);
export const RequestExport = z
  .object({
    kind: z.enum(EXPORT_KINDS),
    format: z.enum(EXPORT_FORMATS),
    programId: id,
    intakeId: id,
    termId: id,
    offeringId: id,
  })
  .transform(({ kind, format, ...given }, ctx) => {
    const { of } = EXPORTS[kind];
    const needs = (box: keyof ExportParams, what: string): string | null => {
      const value = given[box];
      if (!value) ctx.addIssue({ code: 'custom', path: [box], message: `Choose ${what}.` });
      return value ?? null;
    };
    if (kind === 'examExchange' && format !== 'csv') {
      ctx.addIssue({ code: 'custom', path: ['format'], message: 'The exam section takes a CSV file.' });
    }
    const params: ExportParams = { programId: null, intakeId: null, termId: null, offeringId: null };
    if (of === 'programme') params.programId = needs('programId', 'a programme');
    else if (of === 'class' && given.offeringId) params.offeringId = given.offeringId;
    else {
      params.intakeId = needs('intakeId', 'a batch');
      params.termId = of === 'batch' ? (given.termId ?? null) : needs('termId', 'a term');
    }
    return { kind, format, params };
  });
