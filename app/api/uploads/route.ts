import { viewerHas } from '@/lib/auth/modules';
import { getViewer, inViewerWorkspace, type Viewer } from '@/lib/auth/session';
import { dropVideo, finishVideo, startVideo, videoLinks } from '@/lib/data/uploads';
import { AppError, type ErrorCode } from '@/lib/errors';
import { limit } from '@/lib/rate-limit';
import { UploadStep } from '@/lib/schemas/uploads';

// M22b (VID-12): a lesson's video on its way to storage, one step at a time; none of its bytes pass through here. A route
// and not actions, as an upload may run for hours: a page opened before a deploy can no longer call an action, and every
// action makes the browser forget the pages it holds.

const STATUS: Partial<Record<ErrorCode, number>> = {
  VALIDATION: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTEGRATION: 502,
};

const answer = (body: object, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function take(viewer: Viewer, step: UploadStep): Promise<object> {
  await limit('upload-step', viewer.id, 600, 60 * 60_000);
  if (step.step === 'start') return startVideo(viewer, step);
  if (step.step === 'links') return { urls: await videoLinks(viewer, step.key, step.parts) };
  if (step.step === 'finish') return finishVideo(viewer, step.key);
  await dropVideo(viewer, step.key);
  return {};
}

export async function POST(request: Request): Promise<Response> {
  const viewer = await getViewer();
  if (!viewer) return answer({ message: 'Please sign in again.' }, 401);
  if (!viewer.workspace || !viewerHas(viewer, 'courses')) return answer({ message: 'Not found.' }, 404);
  const step = UploadStep.safeParse(await request.json().catch(() => null));
  if (!step.success) return answer({ message: 'This file cannot be uploaded. Choose it again.' }, 400);
  try {
    return answer(await inViewerWorkspace(() => take(viewer, step.data)));
  } catch (error) {
    if (error instanceof AppError) return answer({ message: error.message }, STATUS[error.code] ?? 500);
    throw error;
  }
}
