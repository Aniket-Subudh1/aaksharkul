import { setReminderEmails } from '@/lib/data/reminders';

// M23 (INS-06): the address in a reminder e-mail's `List-Unsubscribe` header (RFC 8058). A mailbox posts to it when
// someone presses its own Unsubscribe, with no cookie; the sealed link says whose reminders stop.
export async function POST(_request: Request, { params }: RouteContext<'/api/reminders/[token]'>): Promise<Response> {
  const token = decodeURIComponent((await params).token);
  return new Response(null, { status: (await setReminderEmails(token, false)) ? 200 : 404 });
}

// A mailbox without that button opens the address instead: the page says what it does, and asks.
export async function GET(_request: Request, { params }: RouteContext<'/api/reminders/[token]'>): Promise<Response> {
  return new Response(null, { status: 303, headers: { Location: `/r/${(await params).token}` } });
}
