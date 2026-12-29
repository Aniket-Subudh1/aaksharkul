import { noteBounced, noteComplained } from '@/lib/data/bounces';
import { AppError } from '@/lib/errors';
import { mailEventsConfigured, parseMailEvent, type MailEvent } from '@/lib/integrations/mail';

// M26 (LCH-09): the mail service's word of an e-mail that came back, or was called spam. One that is not the service's
// is refused; a write that fails answers 500, and the service sends it again. The same twice changes nothing.
export async function POST(request: Request): Promise<Response> {
  if (!mailEventsConfigured()) return new Response(null, { status: 404 });
  let event: MailEvent;
  try {
    event = await parseMailEvent(await request.text());
  } catch (error) {
    if (error instanceof AppError && error.code === 'FORBIDDEN') return new Response(null, { status: 401 });
    throw error;
  }
  if (event.type === 'bounced') await noteBounced(event.emails, new Date());
  if (event.type === 'complained') await noteComplained(event.emails);
  return new Response(null, { status: 200 });
}
