import { connection } from 'next/server';
import { notFound, redirect } from 'next/navigation';
import { getContent } from '@/lib/data/content';

// M20 (SMP-13, §4.11): "See it as a student" opens the course's first lesson as a student meets it.
export default async function PreviewPage({ params }: PageProps<'/courses/[offeringId]/preview'>) {
  await connection();
  const { offeringId } = await params;
  const content = await getContent(offeringId);
  if (content.access === 'learn') notFound();
  const first = content.modules.flatMap((m) => m.lessons).find((l) => !l.assessmentId);
  redirect(`/courses/${offeringId}/content${first ? `/${first.id}?as=student` : ''}`);
}
