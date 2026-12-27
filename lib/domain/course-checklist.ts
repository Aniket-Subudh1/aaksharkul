import type { OFFERING_STATUSES } from '@/lib/schemas/structure';

// M20 (SMP-02): what a course made from its title still needs before students can open it. `publishCourse` asks the
// same function, so the bar on screen and the check on publishing cannot disagree. M21 adds its selling steps. The cover
// is not a step: it is changed on the course's banner (Aniket, 18 Dec 2026).
export type CourseStepKey = 'name' | 'lesson' | 'students' | 'publish' | 'price' | 'summary' | 'previews' | 'sell';
export type CourseStep = { key: CourseStepKey; done: boolean; required: boolean };

export type CourseChecklist = {
  steps: CourseStep[];
  // Required steps not done, publishing aside: what stops it.
  missing: CourseStepKey[];
  canPublish: boolean;
};

export function courseChecklist({
  published,
  drafts,
  activeStudents,
  status,
  selling = null,
}: {
  // The course's published steps, and the draft ones that go live with it: every kind but a quiz, which is published on
  // its own once it has questions.
  published: number;
  drafts: number;
  activeStudents: number;
  status: (typeof OFFERING_STATUSES)[number];
  // M21 (J1 step 1): where the workspace sells, for whoever may sell the course: how its page stands. Its steps follow
  // the course's own and never stop the course itself from being published.
  selling?: { priced: boolean; summary: boolean; previews: number; onSale: boolean } | null;
}): CourseChecklist {
  const steps: CourseStep[] = [
    { key: 'name', done: true, required: true },
    { key: 'lesson', done: published + (status === 'draft' ? drafts : 0) > 0, required: true },
    { key: 'students', done: activeStudents > 0, required: false },
    { key: 'publish', done: status !== 'draft', required: true },
  ];
  const missing = steps.filter((s) => s.required && !s.done && s.key !== 'publish').map((s) => s.key);
  const sells: CourseStep[] = selling
    ? [
        { key: 'price', done: selling.priced, required: true },
        { key: 'summary', done: selling.summary, required: false },
        { key: 'previews', done: selling.previews > 0, required: false },
        { key: 'sell', done: selling.onSale, required: true },
      ]
    : [];
  return { steps: [...steps, ...sells], missing, canPublish: status === 'draft' && missing.length === 0 };
}
