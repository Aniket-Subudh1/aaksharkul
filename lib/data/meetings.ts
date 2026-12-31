import 'server-only';
import { notFound } from 'next/navigation';
import { isValidObjectId, Types } from 'mongoose';
import { peopleInScope, roomAccess, type RoomRole } from '@/lib/auth/access';
import { meetingPassHolder } from '@/lib/auth/meeting-pass';
import { linkHolderOf, meetingLinkUrl } from '@/lib/auth/meeting-link';
import { requireModule } from '@/lib/auth/modules';
import { getViewer, requireViewer, type Viewer } from '@/lib/auth/session';
import { escapeRegex } from '@/lib/data/courses';
import {
  roomBreakout,
  roomControls,
  roomPolls,
  savedRecordings,
  START_EARLY_MS,
  toRow,
  type LiveSessionRow,
  type RecordingRow,
  type RoomBoard,
  type RoomBreakout,
  type RoomControls,
  type RoomPoll,
} from '@/lib/data/live';
import { presetRoles, rolesGranting } from '@/lib/data/members';
import { modulesOf } from '@/lib/data/workspaces';
import { activeOn } from '@/lib/domain/membership';
import { moduleOn } from '@/lib/domain/modules';
import { contactOf } from '@/lib/domain/student-id';
import { db } from '@/lib/db';
import { joinToken, recordingEnabled } from '@/lib/integrations/live';
import { Enrollment } from '@/lib/models/enrollment';
import { LiveSession, type LiveSessionDoc } from '@/lib/models/live-session';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { User } from '@/lib/models/user';
import { pageSize } from '@/lib/schemas/common';
import { ALL_RIGHTS, type PEOPLE_SCOPES } from '@/lib/schemas/live';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

// M03c T4: a meeting is a live session without a course; the Meetings page lists the ones the viewer hosts
// or is invited to, and its own page and room follow its people (roomAccess).

type PeopleScope = (typeof PEOPLE_SCOPES)[number];
// `staff`: the people who may be made co-hosts (whose roles let them host meetings).
export type Person = { id: string; name: string; detail: string; staff: boolean };

// A member of the workspace as the people picker reads them (M19: from memberships, which keep name, e-mail and
// roll number for this workspace).
type Candidate = {
  userId: Types.ObjectId;
  name: string;
  email?: string | null;
  rollNo?: string | null;
  loginId?: string | null;
  roleIds: Types.ObjectId[];
};
const CANDIDATE_FIELDS = { userId: 1, name: 1, email: 1, rollNo: 1, loginId: 1, roleIds: 1 } as const;

const holds = (p: Candidate, granting: Types.ObjectId[]) => p.roleIds.some((id) => granting.some((r) => r.equals(id)));

// Whom a host may invite — other hosts, and the people they can already see: those their membership reaches for whoever
// sees the workspace's people, oversees or runs its courses (everyone, a head of department their department's, someone
// limited to batches those of them), and those enrolled in the classes they teach.
async function invitable(viewer: Viewer, people: Candidate[], hosts: Types.ObjectId[]): Promise<Candidate[]> {
  const others = people.filter((p) => !holds(p, hosts)).map((p) => p.userId);
  if (others.length === 0) return people;
  const staff = new Types.ObjectId(viewer.staffId);
  const sees = (['members.view', 'courses.view', 'courses.manage'] as const).some((p) => viewer.permissions.has(p));
  const [teaches, seen] = await Promise.all([
    Offering.find({ $or: [{ facultyIds: staff }, { assistantIds: staff }] }, { _id: 1 }).lean(),
    sees ? peopleInScope(viewer, others) : [],
  ]);
  const taught =
    teaches.length > 0
      ? await Enrollment.distinct('studentId', {
          offeringId: { $in: teaches.map((o) => o._id) },
          studentId: { $in: others },
          status: 'active',
        })
      : [];
  const ok = new Set([...taught.map(String), ...seen]);
  return people.filter((p) => holds(p, hosts) || ok.has(String(p.userId)));
}

const personOf = (p: Candidate, hosts: Types.ObjectId[]): Person => ({
  id: String(p.userId),
  name: p.name,
  detail: p.rollNo ?? contactOf(p),
  staff: holds(p, hosts),
});

// The people picker (T4): an email finds that person; a roll number or words search the memberships' text index, closest
// first. Ten at most; an offering's teachers and assistants are those who may teach (`courses.create`) or hold the
// Assistant preset, an heir (WSP-15) is one who may teach, and staff (a test's helpers) are everyone with a role besides
// Student. Those who teach are few, so the beginnings of their names find them too. The viewer is left out, except as a
// teacher.
export async function findPeople(viewer: Viewer, q: string, scope: PeopleScope): Promise<Person[]> {
  await db();
  const teaching = scope === 'faculty' || scope === 'heir';
  const words = { $text: { $search: q } };
  const begun = {
    $and: q.split(/\s+/).map((word) => ({ name: { $regex: `(^|[\\s.])${escapeRegex(word)}`, $options: 'i' } })),
  };
  const [hosts, roles] = await Promise.all([
    rolesGranting('meetings.host'),
    teaching
      ? rolesGranting('courses.create', ...(scope === 'faculty' ? (['assistant'] as const) : []))
      : scope === 'students' || scope === 'staff'
        ? presetRoles('student')
        : null,
  ]);
  let found: Candidate[] = [];
  for (const match of q.includes('@') ? [{ email: q.toLowerCase() }] : teaching ? [begun, words] : [words]) {
    if (found.length > 0) break;
    found = await Membership.find(
      {
        ...match,
        ...activeOn(new Date()),
        candidate: false,
        ...(scope === 'all'
          ? {}
          : { roleIds: scope === 'staff' ? { $elemMatch: { $nin: roles ?? [] } } : { $in: roles ?? hosts } }),
        ...(teaching || scope === 'students' ? {} : { userId: { $ne: new Types.ObjectId(viewer.id) } }),
      },
      CANDIDATE_FIELDS,
    )
      .sort('$text' in match ? { score: { $meta: 'textScore' } } : { name: 1 })
      .limit(30)
      .lean<Candidate[]>();
  }
  const shown = scope === 'all' ? await invitable(viewer, found, hosts) : found;
  return shown.slice(0, 10).map((p) => personOf(p, hosts));
}

// A pasted list (the meeting's people field): each email or roll number that is someone the viewer may invite, with
// that person; the keys that match nobody are left out, for the field to treat as guests or report.
export async function matchPeople(viewer: Viewer, keys: string[]): Promise<{ key: string; person: Person }[]> {
  await db();
  const emails = keys.filter((k) => k.includes('@')).map((k) => k.toLowerCase());
  const rollNos = keys.filter((k) => !k.includes('@')).map((k) => k.toUpperCase());
  const [hosts, found] = await Promise.all([
    rolesGranting('meetings.host'),
    Membership.find(
      {
        $or: [{ email: { $in: emails } }, { rollNo: { $in: rollNos } }],
        ...activeOn(new Date()),
        candidate: false,
        userId: { $ne: new Types.ObjectId(viewer.id) },
      },
      CANDIDATE_FIELDS,
    )
      .limit(keys.length)
      .lean<Candidate[]>(),
  ]);
  const allowed = await invitable(viewer, found, hosts);
  return keys.flatMap((key) => {
    const person = allowed.find((p) => p.email === key.toLowerCase() || p.rollNo === key.toUpperCase());
    return person ? [{ key, person: personOf(person, hosts) }] : [];
  });
}

// The people a save names must all be ones the viewer may invite (co-hosts hosts); returns them for the emails.
export async function requireInvitable(viewer: Viewer, coHostIds: string[], memberIds: string[]): Promise<Person[]> {
  const ids = [...coHostIds, ...memberIds];
  if (ids.length === 0) return [];
  const [hosts, found] = await Promise.all([
    rolesGranting('meetings.host'),
    Membership.find({ userId: { $in: ids }, ...activeOn(new Date()) }, CANDIDATE_FIELDS).lean<Candidate[]>(),
  ]);
  const allowed = await invitable(viewer, found, hosts);
  const ok = new Set(allowed.map((p) => String(p.userId)));
  const staffOk = coHostIds.every((id) => found.some((p) => String(p.userId) === id && holds(p, hosts)));
  return ids.every((id) => ok.has(id)) && staffOk ? allowed.map((p) => personOf(p, hosts)) : [];
}

export type MeetingRow = LiveSessionRow & { hosts: string; hosting: boolean; people: number; guests: number };

export type MeetingList = {
  canSchedule: boolean;
  upcoming: MeetingRow[];
  upcomingTotal: number;
  past: MeetingRow[];
  pastTotal: number;
};

type MeetingDoc = Pick<
  LiveSessionDoc,
  | 'title'
  | 'status'
  | 'attendanceMode'
  | 'scheduledStart'
  | 'scheduledEnd'
  | 'startedAt'
  | 'endedAt'
  | 'finalizedAt'
  | 'meeting'
> & { _id: Types.ObjectId };

const MEETING_FIELDS = {
  title: 1,
  status: 1,
  attendanceMode: 1,
  scheduledStart: 1,
  scheduledEnd: 1,
  startedAt: 1,
  endedAt: 1,
  finalizedAt: 1,
  meeting: 1,
} as const;

async function rows(docs: MeetingDoc[], viewer: Viewer, now: Date): Promise<MeetingRow[]> {
  const hostIds = docs.flatMap((d) => d.meeting?.hostIds ?? []);
  const hosts = await User.find({ _id: { $in: hostIds } }, { name: 1 }).lean();
  const nameOf = (id: Types.ObjectId) => hosts.find((u) => u._id.equals(id))?.name ?? 'Someone';
  return docs.map((doc) => ({
    ...toRow(doc, now),
    hosts: (doc.meeting?.hostIds ?? []).map(nameOf).join(', '),
    hosting: doc.meeting?.hostIds.some((id) => id.equals(viewer.staffId)) === true,
    people: doc.meeting?.memberIds.length ?? 0,
    guests: doc.meeting?.guests.length ?? 0,
  }));
}

// The Meetings page: still ahead (or running), soonest first; then past and cancelled ones, latest first. Both page
// (indexes meeting.hostIds and meeting.memberIds with scheduledStart).
export async function listMeetings(upcomingPage: number, pastPage: number): Promise<MeetingList> {
  const viewer = await requireViewer('member');
  await requireModule('live');
  await db();
  const now = new Date();
  const mine = {
    kind: 'meeting' as const,
    $or: [
      { 'meeting.hostIds': new Types.ObjectId(viewer.staffId) },
      { 'meeting.memberIds': new Types.ObjectId(viewer.id) },
    ],
  };
  const ahead = { $or: [{ status: 'live' as const }, { status: 'scheduled' as const, scheduledEnd: { $gte: now } }] };
  const over = {
    $or: [
      { status: { $in: ['ended' as const, 'cancelled' as const] } },
      { status: 'scheduled' as const, scheduledEnd: { $lt: now } },
    ],
  };
  const [upcoming, upcomingTotal, past, pastTotal] = await Promise.all([
    LiveSession.find({ $and: [mine, ahead] }, MEETING_FIELDS)
      .sort({ scheduledStart: 1 })
      .skip((upcomingPage - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    LiveSession.countDocuments({ $and: [mine, ahead] }),
    LiveSession.find({ $and: [mine, over] }, MEETING_FIELDS)
      .sort({ scheduledStart: -1 })
      .skip((pastPage - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    LiveSession.countDocuments({ $and: [mine, over] }),
  ]);
  const [upcomingRows, pastRows] = await Promise.all([rows(upcoming, viewer, now), rows(past, viewer, now)]);
  return {
    canSchedule: viewer.permissions.has('meetings.host'),
    upcoming: upcomingRows,
    upcomingTotal,
    past: pastRows,
    pastTotal,
  };
}

// T14: a guest has joined once they have given a name; a removed one stays out until a host lets them back.
export type GuestState = 'invited' | 'joined' | 'removed';

export type MeetingDetail = {
  id: string;
  session: LiveSessionRow;
  role: Exclude<RoomRole, 'watch'>;
  // The scheduler, who stays a host; then the co-hosts.
  owner: Person;
  coHosts: Person[];
  members: Person[];
  // Hosts only: who was invited by email and where they are.
  guests: { id: string; email: string; name: string | null; state: GuestState }[] | null;
  // T14, hosts only: the passcode (null for a meeting scheduled before passcodes) and each person's own link, by id,
  // to copy or send again.
  invitation: { passcode: string | null; links: Record<string, string> } | null;
  canStartAt: Date;
  canEdit: boolean;
  recordings: RecordingRow[];
};

function guestState(doc: Pick<LiveSessionDoc, 'removed'>, guest: { _id: Types.ObjectId; name?: string | null }) {
  if (doc.removed?.some((r) => r.userId.equals(guest._id))) return 'removed';
  return guest.name ? 'joined' : 'invited';
}

async function findMeeting(viewer: Viewer, meetingId: string) {
  if (!isValidObjectId(meetingId)) notFound();
  const access = await roomAccess(viewer, meetingId);
  if (access.kind !== 'meeting' || access.role === 'watch') notFound();
  const doc = await LiveSession.findById(meetingId, {
    ...MEETING_FIELDS,
    roomName: 1,
    studentsMay: 1,
    removed: 1,
    recordings: 1,
    polls: 1,
    breakout: 1,
    board: 1,
  }).lean();
  if (!doc?.meeting) notFound();
  return { doc: { ...doc, meeting: doc.meeting }, role: access.role };
}

// The meeting's own page (and the edit dialog): when, who, and for hosts the guests.
export async function getMeeting(meetingId: string): Promise<MeetingDetail> {
  const viewer = await requireViewer('member');
  await requireModule('live');
  const { doc, role } = await findMeeting(viewer, meetingId);
  const now = new Date();
  const session = toRow(doc, now);
  const [hosts, members] = await Promise.all([
    rolesGranting('meetings.host'),
    Membership.find({ userId: { $in: [...doc.meeting.hostIds, ...doc.meeting.memberIds] } }, CANDIDATE_FIELDS).lean<
      Candidate[]
    >(),
  ]);
  const person = (id: Types.ObjectId): Person => {
    const m = members.find((x) => x.userId.equals(id));
    return m ? personOf(m, hosts) : { id: String(id), name: 'Someone', detail: '', staff: false };
  };
  const [owner, ...coHosts] = doc.meeting.hostIds.map(person);
  const sessionId = String(doc._id);
  return {
    id: meetingId,
    session,
    role,
    owner,
    coHosts,
    members: doc.meeting.memberIds.map(person),
    guests:
      role === 'host'
        ? doc.meeting.guests.map((g) => ({
            id: String(g._id),
            email: g.email,
            name: g.name ?? null,
            state: guestState(doc, g),
          }))
        : null,
    invitation:
      role === 'host'
        ? {
            passcode: doc.meeting.passcode ?? null,
            links: Object.fromEntries([
              ...doc.meeting.hostIds.map((id) => [
                String(id),
                meetingLinkUrl({ kind: 'member', sessionId, userId: String(id) }),
              ]),
              ...doc.meeting.memberIds.map((id) => [
                String(id),
                meetingLinkUrl({ kind: 'member', sessionId, userId: String(id) }, viewer.workspace ?? undefined),
              ]),
              ...doc.meeting.guests.map((g) => [
                String(g._id),
                meetingLinkUrl({ kind: 'guest', guestId: String(g._id) }, viewer.workspace ?? undefined),
              ]),
            ]),
          }
        : null,
    canStartAt: new Date(doc.scheduledStart.getTime() - START_EARLY_MS),
    // T19: hosts change its people and cancel it while it runs too.
    canEdit: role === 'host' && (session.state === 'upcoming' || session.state === 'live'),
    recordings: await savedRecordings(doc),
  };
}

export type MeetingRoom = {
  session: LiveSessionRow;
  host: boolean;
  join: { serverUrl: string; token: string } | null;
  removed: boolean;
  controls: RoomControls | null;
  canRecord: boolean;
  polls: RoomPoll[];
  breakout: RoomBreakout | null;
  board: RoomBoard | null;
  invited: number;
  canStartAt: Date;
};

// The meeting's room, for its hosts and members: a token while it runs (not for someone a host removed), and the host
// controls with the waiting guests.
export async function getMeetingRoom(meetingId: string): Promise<MeetingRoom> {
  const viewer = await requireViewer('member');
  await requireModule('live');
  const { doc, role } = await findMeeting(viewer, meetingId);
  const session = toRow(doc, new Date());
  const host = role === 'host';
  const removed = !host && (doc.removed ?? []).some((r) => r.userId.equals(viewer.id));
  const live = doc.status === 'live';
  const [join, controls, polls, breakout] = await Promise.all([
    live && !removed
      ? joinToken({
          roomName: doc.roomName,
          userId: viewer.id,
          name: viewer.name,
          role: host ? 'host' : 'participant',
          rights: { ...ALL_RIGHTS, ...doc.studentsMay },
        })
      : null,
    live && host ? roomControls(doc) : null,
    live && !removed ? roomPolls(doc, viewer.id, host) : [],
    live && !removed ? roomBreakout(doc, viewer.id, host, new Date()) : null,
  ]);
  return {
    session,
    host,
    join,
    removed,
    controls,
    canRecord: live && host && recordingEnabled(),
    polls,
    breakout,
    board: live && doc.board ? { studentsDraw: doc.board.studentsDraw, by: String(doc.board.by) } : null,
    invited: doc.meeting.hostIds.length + doc.meeting.memberIds.length + doc.meeting.guests.length,
    canStartAt: new Date(doc.scheduledStart.getTime() - START_EARLY_MS),
  };
}

// T14 (decision 9): whom a personal link names, in which meeting, while they are still invited to it — a guest by their
// guest id, a member or co-host by their account.
// M19: a meeting's personal link, and a guest's pass, work signed out; the meeting says which workspace it is in.
// Its ids are unique on the platform, so the look-up across workspaces reads that alone.
export async function meetingWorkspaceOf(ref: { token: string } | { sessionId: string }): Promise<string | null> {
  const holder = 'token' in ref ? linkHolderOf(ref.token) : null;
  const filter =
    'sessionId' in ref
      ? { _id: ref.sessionId }
      : holder?.kind === 'guest'
        ? { 'meeting.guests._id': holder.guestId }
        : holder
          ? { _id: holder.sessionId }
          : null;
  const id = 'sessionId' in ref ? ref.sessionId : holder?.kind === 'guest' ? holder.guestId : holder?.sessionId;
  if (!filter || !id || !isValidObjectId(id)) return null;
  await db();
  const doc = await acrossWorkspaces(() => LiveSession.findOne(filter, { workspaceId: 1 }).lean());
  // M20: a meeting of a workspace without live classes is not found, whoever holds its link.
  return doc && moduleOn(await modulesOf(String(doc.workspaceId)), 'live') ? String(doc.workspaceId) : null;
}

export async function findLinkedMeeting(token: string) {
  const holder = linkHolderOf(token);
  if (!holder) return null;
  const ids = holder.kind === 'guest' ? [holder.guestId] : [holder.sessionId, holder.userId];
  if (!ids.every((id) => isValidObjectId(id))) return null;
  await db();
  const fields = { ...MEETING_FIELDS, roomName: 1, studentsMay: 1, removed: 1, board: 1, polls: 1 } as const;
  if (holder.kind === 'guest') {
    const id = new Types.ObjectId(holder.guestId);
    const doc = await LiveSession.findOne({ kind: 'meeting', 'meeting.guests._id': id }, fields).lean();
    const guest = doc?.meeting?.guests.find((g) => g._id.equals(id));
    if (!doc?.meeting || !guest) return null;
    const person = { kind: 'guest' as const, id: holder.guestId, name: guest.name ?? null, email: guest.email };
    return { doc: { ...doc, meeting: doc.meeting }, person };
  }
  const userId = new Types.ObjectId(holder.userId);
  const [doc, user, member] = await Promise.all([
    LiveSession.findOne(
      { _id: holder.sessionId, kind: 'meeting', $or: [{ 'meeting.hostIds': userId }, { 'meeting.memberIds': userId }] },
      fields,
    ).lean(),
    User.findOne({ _id: userId, status: { $ne: 'disabled' } }, { name: 1, email: 1 }).lean(),
    // The link opens without signing in, so it closes with their place in the workspace.
    Membership.exists({ userId, ...activeOn(new Date()) }),
  ]);
  if (!doc?.meeting || !user || !member) return null;
  const person = { kind: 'member' as const, id: holder.userId, name: user.name, email: user.email ?? null };
  return { doc: { ...doc, meeting: doc.meeting }, person };
}

export type MeetingLink = {
  sessionId: string;
  session: LiveSessionRow;
  hosts: string;
  // A guest may have given no name; a member may have no e-mail (T7b, a student with an ID).
  person:
    { kind: 'guest'; name: string | null; email: string } | { kind: 'member'; name: string; email: string | null };
  // Signed in as the person the link names: their own room opens instead.
  signedIn: boolean;
  removed: boolean;
  asksPasscode: boolean;
  // While it runs, for a browser holding this person's pass (T14).
  join: { serverUrl: string; token: string } | null;
  // T15 (A-225): the polls as someone taking part sees them, while they are in.
  polls: RoomPoll[];
  board: RoomBoard | null;
  invited: number;
};

// The page a personal link opens, signed out. Not found when the link is altered or its person was taken off.
export async function getMeetingLink(token: string): Promise<MeetingLink> {
  const workspaceId = await meetingWorkspaceOf({ token });
  if (!workspaceId) notFound();
  return withWorkspace(workspaceId, () => meetingLink(token));
}

async function meetingLink(token: string): Promise<MeetingLink> {
  const linked = await findLinkedMeeting(token);
  if (!linked) notFound();
  const { doc, person } = linked;
  const sessionId = String(doc._id);
  const [viewer, holder, hosts] = await Promise.all([
    getViewer(),
    meetingPassHolder(sessionId),
    User.find({ _id: { $in: doc.meeting.hostIds } }, { name: 1 }).lean(),
  ]);
  const removed = (doc.removed ?? []).some((r) => r.userId.equals(person.id));
  const live = doc.status === 'live';
  const inside = live && !removed && holder === person.id;
  return {
    sessionId,
    session: toRow(doc, new Date()),
    hosts: doc.meeting.hostIds.map((id) => hosts.find((u) => u._id.equals(id))?.name ?? 'Someone').join(', '),
    person,
    signedIn: person.kind === 'member' && viewer?.id === person.id,
    removed,
    asksPasscode: Boolean(doc.meeting.passcode),
    // Everyone in by link is a guest in the room, a member or co-host too: hosting and breakout rooms need signing in
    // (A-221, A-201).
    join: inside
      ? await joinToken({
          roomName: doc.roomName,
          userId: person.id,
          name: person.kind === 'member' ? person.name : (person.name ?? person.email),
          role: 'guest',
          rights: { ...ALL_RIGHTS, ...doc.studentsMay },
        })
      : null,
    polls: inside ? await roomPolls(doc, person.id, false) : [],
    board: live && doc.board ? { studentsDraw: doc.board.studentsDraw, by: String(doc.board.by) } : null,
    invited: doc.meeting.hostIds.length + doc.meeting.memberIds.length + doc.meeting.guests.length,
  };
}
