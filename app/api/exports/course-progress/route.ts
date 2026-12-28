import { z } from 'zod';
import { writeAudit } from '@/lib/audit';
import { hasModule } from '@/lib/auth/modules';
import { getViewer, inViewerWorkspace } from '@/lib/auth/session';
import { readProgressRows } from '@/lib/data/classroom';
import { buildCourseProgressCsv } from '@/lib/domain/csv';
import { objectId } from '@/lib/schemas/common';

const Query = z.object({ offeringId: objectId });
const missing = () => new Response(null, { status: 404 });

// M20 (SMP-09): a course's students and how far each has got, for whoever teaches, assists in or oversees it. A
// generated download cannot be a Server Action, so a page links here. Every download is audited.
export async function GET(request: Request): Promise<Response> {
  const viewer = await getViewer();
  if (!viewer?.workspace || !(await hasModule('courses'))) return missing();
  const query = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return missing();
  const { offeringId } = query.data;
  return inViewerWorkspace(async () => {
    const file = await readProgressRows(offeringId);
    if (!file) return missing();
    await writeAudit({
      actorId: viewer.id,
      action: 'enrollment.exported',
      entity: 'offering',
      entityId: offeringId,
      offeringId,
      after: { rows: file.students },
    });
    const slug = file.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const parts = file.parts();
    const encoder = new TextEncoder();
    let header = true;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value: rows } = await parts.next();
        if (done) return controller.close();
        const lines = buildCourseProgressCsv(rows, { rollNo: file.rollNo, header });
        controller.enqueue(encoder.encode(header ? lines : `\r\n${lines}`));
        header = false;
      },
      async cancel() {
        await parts.return(undefined);
      },
    });
    return new Response(body, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="progress-${slug || 'course'}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  });
}
