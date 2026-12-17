import { roundHalfUp } from '@/lib/domain/round';

// M20 (SMP-08): when a learner has finished a course. A video is done at the workspace's share watched; PDF notes or a
// link when marked done; a quiz step when an attempt is handed in.
export function videoDone(progressPct: number, completePct: number): boolean {
  return progressPct >= completePct;
}

export type CourseProgress = { done: number; total: number; complete: boolean; pct: number };

// Steps done of those there are; nothing of nothing is 0 %, never complete.
export function progressOf(done: number, total: number): CourseProgress {
  return {
    done,
    total,
    complete: total > 0 && done === total,
    pct: total === 0 ? 0 : roundHalfUp((100 * done) / total, 2),
  };
}

// Only published steps count: an unpublished one is neither owed nor credited.
export function courseProgress(steps: readonly { published: boolean; done: boolean }[]): CourseProgress {
  const published = steps.filter((s) => s.published);
  return progressOf(published.filter((s) => s.done).length, published.length);
}

// The first completion is kept: a step added later does not take it back.
export function completionDate(
  current: Date | null,
  progress: Pick<CourseProgress, 'complete'>,
  now: Date,
): Date | null {
  return current ?? (progress.complete ? now : null);
}
