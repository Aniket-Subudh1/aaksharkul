import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { Types } from 'mongoose';
import { workspaceUrl } from '@/lib/auth/address';
import { presetRoles } from '@/lib/data/members';
import { notify } from '@/lib/data/notify';
import { meetingLinkUrl } from '@/lib/auth/meeting-link';
import { passwordLink } from '@/lib/auth/tokens';
import { formatCredits } from '@/lib/domain/catalog';
import {
  announcementEmail,
  addedEmail,
  coursePlanEmail,
  invitationEmail,
  meetingEmail,
  schoolLook,
  studentInvitationEmail,
  testGivenEmail,
} from '@/lib/domain/email-templates';
import { visibleInSwitcher } from '@/lib/domain/permissions';
import { meetingIcs } from '@/lib/domain/ics';
import { activeOn } from '@/lib/domain/membership';
import { assessmentPath } from '@/lib/domain/test-links';
import { docOf } from '@/lib/domain/rich-text';
import { env } from '@/lib/env';
import { formatWindow } from '@/lib/format';
import { sendMail } from '@/lib/integrations/mail';
import { PUSH_BATCH, sendPush } from '@/lib/integrations/push';
import { log } from '@/lib/log';
import { Announcement } from '@/lib/models/announcement';
import { Assessment } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Device } from '@/lib/models/device';
import { Enrollment } from '@/lib/models/enrollment';
import { LiveSession } from '@/lib/models/live-session';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { NO_ID } from '@/lib/models/tenant';
import { TestGrant } from '@/lib/models/test-grant';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue, type MailData, type MailName } from '@/lib/queue';
import { MailJob, MailSend, PushJob, PushSend } from '@/lib/schemas/jobs';
import { OUTCOME_CODES } from '@/lib/schemas/structure';
import { BRAND } from '@/lib/schemas/common';
import { workspaceInScope } from '@/lib/tenancy';
import { runInWorkspace } from '@/worker/gate';

const MINUTE = 60_000;

// T7b (LRN-07): a student who signs in with an ID and a PIN has no e-mail, and is left out of every mailing.
const withEmail = <P extends { email?: string | null }>(people: P[]) =>
  people.flatMap((p) => (p.email ? [{ ...p, email: p.email }] : []));

// The job's workspace as its students' e-mails show it: its name, its kind's building and its address.
async function schoolOfJob() {
  const workspace = await Workspace.findById(await workspaceInScope(), { name: 1, slug: 1, kind: 1, brand: 1 }).lean();
  return (
    workspace && { slug: workspace.slug, ...schoolLook(workspace, workspaceUrl(workspace.slug, '/api/address/logo')) }
  );
}

// M19 (J3): one `mail/send` per person added to the job's workspace: an invitation to choose a name and a password for
// an account still waiting for one, a note that they were added for an account in use. T7b: someone who only studies
// there is told to sign in at its address with a code, from the workspace's name. The job ids make a re-run a no-op
// within the minute.
async function invite(userIds: string[], invitedBy: string | undefined): Promise<void> {
  const [members, roles] = await Promise.all([
    Membership.find({ userId: { $in: userIds } }, { userId: 1, roleIds: 1, candidate: 1 }).lean(),
    Role.find({}, { preset: 1 }).limit(40).lean(),
  ]);
  const presetOf = new Map(roles.map((role) => [String(role._id), role.preset]));
  const studies = new Set(
    members
      .filter(
        (m) => !visibleInSwitcher({ candidate: m.candidate, roleIds: m.roleIds.map(String) }, (id) => presetOf.get(id)),
      )
      .map((m) => String(m.userId)),
  );
  const [users, workspace, inviter] = await Promise.all([
    User.find(
      { _id: { $in: userIds }, status: { $in: ['invited', 'active'] } },
      {
        name: 1,
        email: 1,
        sessionVersion: 1,
        status: 1,
      },
    ).lean(),
    schoolOfJob(),
    invitedBy ? User.findById(invitedBy, { name: 1 }).lean() : null,
  ]);
  if (!workspace) return;
  const from = { workspace: workspace.name, inviter: inviter?.name ?? null };
  const bucket = Math.floor(Date.now() / MINUTE);
  const jobs = await Promise.all(
    withEmail(users).map(async (u) => ({
      name: 'send' as const,
      data: studies.has(String(u._id))
        ? studentInvitationEmail({
            to: u.email,
            name: u.name,
            school: workspace,
            inviter: from.inviter,
            link: workspaceUrl(workspace.slug, '/login'),
          })
        : u.status === 'invited'
          ? invitationEmail({
              to: u.email,
              name: u.name,
              link: await passwordLink({ uid: String(u._id), sv: u.sessionVersion, purpose: 'invite' }),
              ...from,
            })
          : addedEmail({ to: u.email, name: u.name, link: `${env().APP_URL}/home?w=${workspace.slug}`, ...from }),
      opts: {
        jobId: `mail-${studies.has(String(u._id)) ? 'student' : u.status === 'invited' ? 'invite' : 'added'}-${u._id}-${bucket}`,
      },
    })),
  );
  await mailQueue().addBulk(jobs);
}

// M20 (SMP-06, SMP-14): whom a post reaches, 500 at a time by `_id`: a course's active students, or for a notice the
// workspace's students, of its groups when it names some (each once, whatever groups they share).
async function* readersOf(post: { offeringId?: Types.ObjectId | null; groupIds: Types.ObjectId[] }) {
  const students = post.offeringId ? null : await presetRoles('student');
  let after: Types.ObjectId | null = null;
  for (;;) {
    const from = after ? { _id: { $gt: after } } : {};
    const page: { _id: Types.ObjectId; who: Types.ObjectId }[] = post.offeringId
      ? (
          await Enrollment.find({ offeringId: post.offeringId, status: 'active', ...from }, { studentId: 1 })
            .sort({ _id: 1 })
            .limit(500)
            .lean()
        ).map((e) => ({ _id: e._id, who: e.studentId }))
      : (
          await Membership.find(
            {
              roleIds: { $in: students ?? [] },
              ...activeOn(new Date()),
              ...(post.groupIds.length > 0 && { groupIds: { $in: post.groupIds } }),
              ...from,
            },
            { userId: 1 },
          )
            .sort({ _id: 1 })
            .limit(500)
            .lean()
        ).map((m) => ({ _id: m._id, who: m.userId }));
    if (page.length === 0) return;
    after = page[page.length - 1]._id;
    yield page.map((p) => p.who);
  }
}

// M20 (SMP-06, SMP-14): a course's announcement or a workspace's notice, to its readers: an e-mail from the workspace,
// then the notice in the app, which also marks them as told, so a second run tells nobody twice. A deleted post tells
// nobody.
async function announcementPosted(announcementId: string): Promise<void> {
  const post = await Announcement.findOne(
    { _id: announcementId, deletedAt: null },
    { offeringId: 1, groupIds: 1, authorId: 1, title: 1, body: 1 },
  ).lean();
  const body = docOf(post?.body);
  if (!post || !body) return;
  const [offering, author, school] = await Promise.all([
    post.offeringId ? Offering.findById(post.offeringId, { title: 1 }).lean() : null,
    Membership.findOne({ userId: post.authorId }, { name: 1 }).lean(),
    schoolOfJob(),
  ]);
  if (!school || (post.offeringId && !offering)) return;
  const course = offering?.title ?? null;
  const href = post.offeringId
    ? `/courses/${String(post.offeringId)}?announcement=${announcementId}`
    : `/home?notice=${announcementId}`;
  const kind = post.offeringId ? ('announcement.posted' as const) : ('notice.posted' as const);
  for await (const ids of readersOf(post)) {
    const told = new Set((await Notification.distinct('userId', { userId: { $in: ids }, kind, href })).map(String));
    const fresh = ids.filter((id) => !told.has(String(id)));
    if (fresh.length === 0) continue;
    const people = await User.find({ _id: { $in: fresh }, status: { $ne: 'disabled' } }, { name: 1, email: 1 }).lean();
    await mailQueue().addBulk(
      withEmail(people).map((person) => ({
        name: 'send' as const,
        data: announcementEmail({
          to: person.email,
          name: person.name,
          link: workspaceUrl(school.slug, href),
          school,
          course,
          author: author?.name ?? school.name,
          title: post.title,
          body,
        }),
        opts: { jobId: `mail-ann-${announcementId}-${String(person._id)}` },
      })),
    );
    const notice = `${course ?? school.name}: ${post.title}`;
    await notify(fresh.map(String), { kind, title: notice.length > 160 ? `${notice.slice(0, 159)}…` : notice, href });
  }
}

// COM-01: one `mail/send` per active student, each with a job id that makes a re-run of this version a no-op.
async function coursePlanPublished(offeringId: string, version: number): Promise<void> {
  const offering = await Offering.findById(offeringId, { courseId: 1, programId: 1, credits: 1, calendar: 1 }).lean();
  if (!offering) return;
  const course = await Course.findById(offering.courseId, {
    code: 1,
    title: 1,
    modules: 1,
    projects: 1,
    textbooks: 1,
    references: 1,
    syllabusFileKey: 1,
    objectives: 1,
    cos: 1,
  }).lean();
  if (!course) return;
  const [program, enrolled, school] = await Promise.all([
    Program.findById(offering.programId, { outcomeTitles: 1 }).lean(),
    Enrollment.distinct('studentId', { offeringId, status: 'active' }),
    schoolOfJob(),
  ]);
  if (!school) return;
  const code = new Map(course.cos.map((co) => [String(co._id), co.code]));
  const plan = {
    // T7b: students open their course, and its files, at the workspace's address.
    courseHref: workspaceUrl(school.slug, `/courses/${offeringId}`),
    courseCode: course.code ?? null,
    courseTitle: course.title,
    credits: formatCredits(offering.credits),
    calendar: offering.calendar.map((row) => ({
      date: row.date,
      topic: row.topic,
      cos: row.coIds.flatMap((id) => code.get(String(id)) ?? []),
    })),
    modules: course.modules.map(({ title, hours, topics, practicals }) => ({
      title,
      hours: hours ?? null,
      topics,
      practicals,
    })),
    projects: course.projects,
    textbooks: course.textbooks,
    references: course.references,
    syllabusPdfHref: course.syllabusFileKey ? workspaceUrl(school.slug, `/api/files/${course.syllabusFileKey}`) : null,
    objectives: course.objectives,
    cos: course.cos.map(({ code, statement, bloomLevels }) => ({ code, statement, bloomLevels })),
    // In code order, PO1 … PO12 then PSO1 … PSO3.
    outcomes: OUTCOME_CODES.flatMap((code) => {
      const title = program?.outcomeTitles.find((o) => o.code === code)?.title;
      return title ? [{ code, title }] : [];
    }),
  };
  for (let start = 0; start < enrolled.length; start += 500) {
    const students = await User.find(
      { _id: { $in: enrolled.slice(start, start + 500) }, status: { $ne: 'disabled' } },
      { name: 1, email: 1 },
    ).lean();
    await mailQueue().addBulk(
      withEmail(students).map((student) => ({
        name: 'send' as const,
        data: coursePlanEmail({ ...plan, to: student.email, name: student.name }),
        opts: { jobId: `mail-plan-${offeringId}-${version}-${student._id}` },
      })),
    );
  }
}

// M03c T4: one `mail/send` per person named, each with its own calendar file naming only them. The job ids make
// a re-run of this sequence a no-op, so an edit that only adds people sends to the new ones alone; a host's "Send again"
// (`resentAt`) is a new one. T14 (decision 9): everyone's link is their own, and the passcode goes with it.
async function meetingInvites(job: Extract<MailJob, { kind: 'meetingInvites' }>): Promise<void> {
  const session = await LiveSession.findById(job.sessionId, {
    title: 1,
    scheduledStart: 1,
    scheduledEnd: 1,
    meeting: 1,
  }).lean();
  if (!session?.meeting) return;
  const { meeting } = session;
  const [hostUsers, users, school] = await Promise.all([
    User.find({ _id: { $in: meeting.hostIds } }, { name: 1 }).lean(),
    User.find({ _id: { $in: job.userIds }, status: { $ne: 'disabled' } }, { name: 1, email: 1 }).lean(),
    schoolOfJob(),
  ]);
  // T7b: a host's link is on the main site; anyone else's on the workspace's address.
  const away = (userId: unknown) =>
    meeting.hostIds.some((id) => id.equals(String(userId))) ? undefined : school?.slug;
  const hosts = meeting.hostIds.flatMap((id) => hostUsers.find((u) => u._id.equals(id))?.name ?? []);
  const { APP_URL, MAIL_FROM } = env();
  const passcode = meeting.passcode ?? null;
  const event = {
    uid: `meeting-${job.sessionId}@${new URL(APP_URL).host}`,
    sequence: job.sequence,
    method: job.method,
    stamp: new Date(),
    start: session.scheduledStart,
    end: session.scheduledEnd,
    title: session.title,
    organizer: { name: hosts[0] ?? BRAND.product, email: /<([^>]+)>/.exec(MAIL_FROM)?.[1] ?? MAIL_FROM },
  };
  const recipients = [
    ...withEmail(users).map((u) => ({
      key: String(u._id),
      email: u.email,
      name: u.name,
      link: meetingLinkUrl({ kind: 'member', sessionId: job.sessionId, userId: String(u._id) }, away(u._id)),
      guest: false,
    })),
    ...meeting.guests
      .filter((g) => job.guestIds.includes(String(g._id)))
      .map((g) => ({
        key: String(g._id),
        email: g.email,
        name: g.name ?? null,
        link: meetingLinkUrl({ kind: 'guest', guestId: String(g._id) }, school?.slug),
        guest: true,
      })),
    ...job.cancelTo.map((c) => ({
      key: Buffer.from(c.email).toString('base64url'),
      email: c.email,
      name: c.name,
      link: APP_URL,
      guest: false,
    })),
  ];
  await mailQueue().addBulk(
    recipients.map((r) => ({
      name: 'send' as const,
      data: meetingEmail({
        to: r.email,
        name: r.name,
        method: job.method,
        changed: job.changed,
        title: session.title,
        start: session.scheduledStart,
        end: session.scheduledEnd,
        hosts,
        invitedBy: hosts[0] ?? 'A host',
        link: r.link,
        guest: r.guest,
        passcode,
        ics: meetingIcs({
          ...event,
          description: `Your link: ${r.link}${passcode ? `\nPasscode: ${passcode}` : ''}`,
          url: r.link,
          attendee: { name: r.name, email: r.email },
        }),
      }),
      opts: {
        jobId: `mail-meeting-${job.sessionId}-${job.sequence}-${job.method}-${r.key}${job.resentAt ? `-${job.resentAt}` : ''}`,
      },
    })),
  );
}

// MOB-08: the phones of the recipients still signed in to the student app (their session's version is the account's),
// in requests of 100. The job ids make a retry of this job add nothing.
async function push(jobId: string, { userIds, notice }: PushJob): Promise<void> {
  const [devices, users] = await Promise.all([
    Device.find({ userId: { $in: userIds }, expiresAt: { $gt: new Date() } }, { token: 1, userId: 1, sv: 1 }).lean(),
    User.find({ _id: { $in: userIds } }, { sessionVersion: 1 }).lean(),
  ]);
  const version = new Map(users.map((u) => [String(u._id), u.sessionVersion]));
  const tokens = devices.filter((d) => version.get(String(d.userId)) === d.sv).map((d) => d.token);
  const sends = [];
  for (let start = 0; start < tokens.length; start += PUSH_BATCH) {
    sends.push({
      name: 'pushSend' as const,
      data: { tokens: tokens.slice(start, start + PUSH_BATCH), notice },
      opts: { jobId: `push-${jobId}-${start / PUSH_BATCH}` },
    });
  }
  await mailQueue().addBulk(sends);
}

async function pushSend({ tokens, notice }: PushSend): Promise<void> {
  const { title, href, kind } = notice;
  const { gone } = await sendPush(tokens.map((to) => ({ to, title, data: { href, kind } })));
  if (gone.length > 0) await Device.deleteMany({ token: { $in: gone } });
}

// M20b (TST-02): whom a standalone test is given to without a link, 500 at a time by `_id`: the workspace's students
// when it is for everyone, else those of its groups; then the people a member of staff chose by name. Someone reached
// both ways comes twice, and is told once.
async function* takersOf(test: {
  _id: Types.ObjectId;
  givenTo?: { everyone?: boolean | null; groupIds?: Types.ObjectId[] | null } | null;
}) {
  const everyone = Boolean(test.givenTo?.everyone);
  const groupIds = test.givenTo?.groupIds ?? [];
  const students = everyone ? await presetRoles('student') : [];
  const lists = [
    ...(everyone || groupIds.length > 0
      ? [
          (from: object) =>
            Membership.find(
              {
                ...activeOn(new Date()),
                ...(everyone
                  ? { roleIds: { $in: students }, candidate: { $ne: true } }
                  : { groupIds: { $in: groupIds } }),
                ...from,
              },
              { userId: 1 },
            ),
        ]
      : []),
    (from: object) => TestGrant.find({ assessmentId: test._id, by: { $gt: NO_ID }, ...from }, { userId: 1 }),
  ];
  for (const list of lists) {
    let after: Types.ObjectId | null = null;
    for (;;) {
      const page: { _id: Types.ObjectId; userId: Types.ObjectId }[] = await list(after ? { _id: { $gt: after } } : {})
        .sort({ _id: 1 })
        .limit(500)
        .lean();
      if (page.length === 0) break;
      after = page[page.length - 1]._id;
      yield page.map((row) => row.userId);
    }
  }
}

// M20b (TST-02): a published standalone test, to those it is given to: an e-mail from the workspace, then the notice
// in the app, which also marks them as told, so a second run (and a run after who takes it changed) tells only those it
// is new for.
async function testGiven(assessmentId: string): Promise<void> {
  const test = await Assessment.findOne(
    { _id: assessmentId, offeringId: null, status: { $ne: 'draft' } },
    { title: 1, opensAt: 1, closesAt: 1, givenTo: 1 },
  ).lean();
  const school = test && (await schoolOfJob());
  if (!test || !school) return;
  const href = assessmentPath(null, assessmentId);
  const kind = 'test.given' as const;
  const when = formatWindow(test.opensAt, test.closesAt);
  const notice = `${test.title} is on ${when}.`;
  for await (const ids of takersOf(test)) {
    const told = new Set((await Notification.distinct('userId', { userId: { $in: ids }, kind, href })).map(String));
    const fresh = [...new Set(ids.map(String))].filter((id) => !told.has(id));
    if (fresh.length === 0) continue;
    const people = await User.find({ _id: { $in: fresh }, status: { $ne: 'disabled' } }, { name: 1, email: 1 }).lean();
    await mailQueue().addBulk(
      withEmail(people).map((person) => ({
        name: 'send' as const,
        data: testGivenEmail({
          to: person.email,
          name: person.name,
          link: workspaceUrl(school.slug, href),
          school,
          test: test.title,
          when,
        }),
        opts: { jobId: `mail-test-given-${assessmentId}-${String(person._id)}` },
      })),
    );
    await notify(fresh, { kind, title: notice.length > 160 ? `${notice.slice(0, 159)}…` : notice, href });
  }
}

// M20b (TST-06): a second chance, to the people it names and the members of its groups, each once: the notice in the
// app, which also marks them as told. A chance taken back, or a test deleted, tells nobody.
async function testChance(assessmentId: string, chanceId: string): Promise<void> {
  const test = await Assessment.findOne(
    { _id: assessmentId, 'chances._id': chanceId },
    { title: 1, offeringId: 1, chances: 1 },
  ).lean();
  const chance = test?.chances?.find((c) => String(c._id) === chanceId);
  if (!test || !chance) return;
  const href = `${assessmentPath(test.offeringId ? String(test.offeringId) : null, assessmentId)}?chance=${chanceId}`;
  const kind = 'test.given' as const;
  const notice = `${test.title}: you can take it once more, on ${formatWindow(chance.opensAt, chance.closesAt)}.`;
  const title = notice.length > 160 ? `${notice.slice(0, 159)}…` : notice;
  const tell = async (ids: readonly Types.ObjectId[]) => {
    const told = new Set((await Notification.distinct('userId', { userId: { $in: ids }, kind, href })).map(String));
    const fresh = [...new Set(ids.map(String))].filter((id) => !told.has(id));
    if (fresh.length > 0) await notify(fresh, { kind, title, href });
  };
  await tell(chance.userIds);
  if (chance.groupIds.length === 0) return;
  let after: Types.ObjectId | null = null;
  for (;;) {
    const page: { _id: Types.ObjectId; userId: Types.ObjectId }[] = await Membership.find(
      { ...activeOn(new Date()), groupIds: { $in: chance.groupIds }, ...(after ? { _id: { $gt: after } } : {}) },
      { userId: 1 },
    )
      .sort({ _id: 1 })
      .limit(500)
      .lean();
    if (page.length === 0) return;
    after = page[page.length - 1]._id;
    await tell(page.map((member) => member.userId));
  }
}

// M19: a job runs in the workspace it was added in; a message rendered before (a sign-in code) needs none.
const run = (job: Job<MailData, void, MailName>): Promise<void> => runInWorkspace(job.name, job.data, () => runIn(job));

async function runIn(job: Job<MailData, void, MailName>): Promise<void> {
  if (job.name === 'send') return sendMail(MailSend.parse(job.data));
  if (job.name === 'push') return push(job.id ?? String(job.timestamp), PushJob.parse(job.data));
  if (job.name === 'pushSend') return pushSend(PushSend.parse(job.data));
  const mail = MailJob.parse(job.data);
  if (mail.kind === 'invitation') return invite(mail.userIds, mail.invitedBy);
  if (mail.kind === 'meetingInvites') return meetingInvites(mail);
  if (mail.kind === 'announcement') return announcementPosted(mail.announcementId);
  if (mail.kind === 'testGiven') return testGiven(mail.assessmentId);
  if (mail.kind === 'testChance') return testChance(mail.assessmentId, mail.chanceId);
  return coursePlanPublished(mail.offeringId, mail.version);
}

export function startMailWorker(redisUrl: string): Worker<MailData, void, MailName> {
  const worker = new Worker<MailData, void, MailName>('mail', run, {
    connection: new Redis(redisUrl, { maxRetriesPerRequest: null }),
    concurrency: 10,
  });
  worker.on('failed', (job, error) =>
    log.error('job failed', { queue: 'mail', id: job?.id, attemptsMade: job?.attemptsMade, error }),
  );
  return worker;
}
