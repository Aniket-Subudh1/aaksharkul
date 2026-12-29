import { istDateToDate, istDayKey } from '@/lib/domain/time';

// M19 T8 (WSP-15, WSP-16): when a membership gives access, and what someone who leaves has to hand over.

export type Access = 'active' | 'suspended' | 'ended';

// `endsAt` is the end of the membership's last day in India (00:00 of the next one); without it, it has no end.
export function accessOf(membership: { status: string; endsAt?: Date | null }, now: Date): Access {
  if (membership.status !== 'active') return 'suspended';
  return membership.endsAt && membership.endsAt <= now ? 'ended' : 'active';
}

// The same rule as a filter. `$not` also takes the memberships that have no last day.
export const activeOn = (now: Date) => ({ status: 'active' as const, endsAt: { $not: { $lte: now } } });

// M21 (STO-16): an enrolment or a test's grant that is open: bought for good, or for a time that still runs.
export const openOn = (now: Date) => ({ accessUntil: { $not: { $lte: now } } });

const DAY_MS = 86_400_000;
export const endOfDay = (day: string): Date => new Date(istDateToDate(day).getTime() + DAY_MS);
export const lastDayOf = (endsAt: Date): string => istDayKey(new Date(endsAt.getTime() - 1));

// What is a person's by name in a workspace: the runs they teach or help in, the catalogue courses they look after,
// their own tests and questions, and the meetings to come that they host.
export type Holds = { runs: number; courses: number; tests: number; questions: number; meetings: number };

// Whether someone has to take over. For good: when there is anything. While suspended: when it has a place for a second
// person, which a catalogue course and a question do not.
export const needsHeir = (holds: Holds, leaving: 'removed' | 'suspended') =>
  holds.runs + holds.tests + holds.meetings > 0 || (leaving === 'removed' && holds.courses + holds.questions > 0);

// "Ravi teaches or helps in 3 courses, has 5 tests and 120 questions, and hosts 2 meetings to come."
export function holdsSentence(name: string, holds: Holds): string {
  const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : more}`;
  const own = [
    holds.tests > 0 && many(holds.tests, 'test'),
    holds.questions > 0 && many(holds.questions, 'question'),
  ].filter((part) => part !== false);
  const parts = [
    holds.runs > 0 && `teaches or helps in ${many(holds.runs, 'course')}`,
    holds.courses > 0 && `looks after ${many(holds.courses, 'course')} in the catalogue`,
    own.length > 0 && `has ${own.join(' and ')}`,
    holds.meetings > 0 && `hosts ${many(holds.meetings, 'meeting')} to come`,
  ].filter((part) => part !== false);
  if (parts.length === 0) return `${name} has nothing to hand over.`;
  const last = parts.at(-1);
  return `${name} ${parts.length === 1 ? last : `${parts.slice(0, -1).join(', ')}${parts.length > 2 ? ',' : ''} and ${last}`}.`;
}

// M26 (LCH-09): whether a workspace's invitations wait for tomorrow: more than 5 in 100 of today's came back, once 40
// were sent. The mail service reviews an account at 5 % and may stop it at 10 %, and with it every sign-in code of every
// workspace.
export const invitationsWait = ({ sent, bounced }: { sent: number; bounced: number }): boolean =>
  sent >= 40 && bounced * 100 > sent * 5;
