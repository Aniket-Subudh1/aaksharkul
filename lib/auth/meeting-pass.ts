import 'server-only';
import { cookies } from 'next/headers';
import { getIronSession, type SessionOptions } from 'iron-session';
import { hostCookie } from '@/lib/domain/hosts';
import { env } from '@/lib/env';

// M03c T14 (decision 9): what a right passcode gives a browser — one meeting, as the person whose link it was, for 12
// hours (A-223; a meeting lasts at most 6). Sealed like the session cookie, so nobody can write their own. Joining
// another meeting replaces it.
type MeetingPass = { sessionId?: string; personId?: string };

// A cookie of the one host it was given on: a meeting's link may lead to a workspace's own domain.
function options(): SessionOptions {
  const { APP_URL, SESSION_PASSWORD } = env();
  return {
    cookieName: hostCookie('lms_meeting', APP_URL),
    password: SESSION_PASSWORD,
    ttl: 60 * 60 * 12,
    cookieOptions: { secure: new URL(APP_URL).protocol === 'https:', sameSite: 'lax', httpOnly: true, path: '/' },
  };
}

const pass = async () => getIronSession<MeetingPass>(await cookies(), options());

export async function grantMeetingPass(sessionId: string, personId: string): Promise<void> {
  const p = await pass();
  p.sessionId = sessionId;
  p.personId = personId;
  await p.save();
}

// The person this browser may be in the meeting as, or null.
export async function meetingPassHolder(sessionId: string): Promise<string | null> {
  const p = await pass();
  return p.sessionId === sessionId && p.personId ? p.personId : null;
}
