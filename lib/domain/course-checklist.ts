import type { OFFERING_STATUSES } from '@/lib/schemas/structure';

// M20 (SMP-02): what a course made from its title still needs before students can open it. `publishCourse` asks the
// same function, so the checklist on screen and the check on publishing cannot disagree. M21 adds its selling steps.
export type CourseStepKey = 'name' | 'lesson' | 'cover' | 'students' | 'publish';
export type CourseStep = { key: CourseStepKey; done: boolean; required: boolean };

export type CourseChecklist = {
  steps: CourseStep[];
  // Required steps not done, publishing aside: what stops it.
  missing: CourseStepKey[];
  canPublish: boolean;
};

export function courseChecklist({
  publishedSteps,
  hasCover,
  activeStudents,
  status,
}: {
  publishedSteps: number;
  hasCover: boolean;
  activeStudents: number;
  status: (typeof OFFERING_STATUSES)[number];
}): CourseChecklist {
  const steps: CourseStep[] = [
    { key: 'name', done: true, required: true },
    { key: 'lesson', done: publishedSteps > 0, required: true },
    { key: 'cover', done: hasCover, required: false },
    { key: 'students', done: activeStudents > 0, required: false },
    { key: 'publish', done: status !== 'draft', required: true },
  ];
  const missing = steps.filter((s) => s.required && !s.done && s.key !== 'publish').map((s) => s.key);
  return { steps, missing, canPublish: status === 'draft' && missing.length === 0 };
}
