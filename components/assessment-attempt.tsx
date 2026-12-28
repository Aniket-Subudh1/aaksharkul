import { connection } from 'next/server';
import { notFound, redirect } from 'next/navigation';
import { AssessmentRunner } from '@/components/assessment-runner';
import { RichTextView } from '@/components/rich-text-view';
import { getAttemptForStudent, getPreviewAttempt } from '@/lib/data/assessments';
import { assessmentPath } from '@/lib/domain/test-links';

// T5 ("Runner B", M04 decision 4): the attempt on a page of its own, outside the sidebar and course header, like the
// live room. Without a running attempt the student goes back to the test's page to start one. Shared by a course's
// assessments and standalone tests (M04b).
// M20 (SMP-13): `preview`, the test as a student meets it for whoever manages it, with nothing kept.
export async function AssessmentAttempt({
  params,
  preview = false,
}: {
  params: Promise<{ offeringId?: string; aid: string }>;
  preview?: boolean;
}) {
  await connection();
  const { offeringId, aid } = await params;
  const path = assessmentPath(offeringId ?? null, aid);
  const attempt = preview ? await getPreviewAttempt(aid) : await getAttemptForStudent(aid);
  if (!attempt) redirect(path);
  if (attempt.path !== path) notFound();
  // The questions and the sections' passages are rendered here (RichTextView is server-only) and handed to the runner
  // as nodes.
  const prompts = Object.fromEntries(
    attempt.items.map((item) => [item.id, item.prompt ? <RichTextView doc={item.prompt} /> : null]),
  );
  const seconds = Object.fromEntries(
    attempt.items.flatMap(({ id, second }) =>
      second?.prompt ? [[id, <RichTextView key={id} doc={second.prompt} />]] : [],
    ),
  );
  const passages = Object.fromEntries(
    attempt.sections.flatMap((section) =>
      section.passage ? [[section.id, <RichTextView key={section.id} doc={section.passage} />]] : [],
    ),
  );
  const runner = (
    <AssessmentRunner
      attempt={attempt}
      prompts={prompts}
      seconds={seconds}
      passages={passages}
      serverNow={new Date().getTime()}
    />
  );
  if (!preview) return runner;
  return (
    <>
      <p role="status" className="bg-foreground text-background px-5 py-3 text-center text-[0.9375rem] font-medium">
        You are seeing this as a student. Nothing you do here is kept.
      </p>
      {runner}
    </>
  );
}
