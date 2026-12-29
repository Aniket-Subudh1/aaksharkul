import { createHash, timingSafeEqual } from 'node:crypto';
import { connection } from 'next/server';
import { readProblems } from '@/lib/data/platform';
import { env } from '@/lib/env';

const digest = (text: string) => createHash('sha256').update(text).digest();

// M26 (LCH-03): asked every minute by the monitor outside, which rings the owner's phone when the answer is not 200.
// The same lines are on the superadmin's Health page.
export async function GET(request: Request) {
  // Before the settings are read: the build calls this once, on a server that gives a build none.
  await connection();
  const key = env().HEALTH_KEY;
  const given = new URL(request.url).searchParams.get('key') ?? '';
  if (!key || !timingSafeEqual(digest(given), digest(key))) return new Response(null, { status: 404 });
  const problems = await readProblems(new Date());
  return Response.json({ ok: problems.length === 0, problems }, { status: problems.length === 0 ? 200 : 503 });
}
