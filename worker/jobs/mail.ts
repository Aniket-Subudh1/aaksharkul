import { DelayedError, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { Types } from 'mongoose';
import { workspaceUrl } from '@/lib/auth/address';
import { invitationSent, invitationsWaitUntil } from '@/lib/data/bounces';
import { presetRoles, takersOf } from '@/lib/data/members';
import { notify } from '@/lib/data/notify';
import { meetingLinkUrl } from '@/lib/auth/meeting-link';
import { passwordLink, sealStop } from '@/lib/auth/tokens';
import { formatCredits } from '@/lib/domain/catalog';
import {
  announcementEmail,
  addedEmail,
  coursePlanEmail,
  dayEmail,
  invitationEmail,
  meetingEmail,
  schoolLook,
  studentInvitationEmail,
  testGivenEmail,
  testTomorrowEmail,
} from '@/lib/domain/email-templates';
import { visibleInSwitcher } from '@/lib/domain/permissions';
import { meetingIcs } from '@/lib/domain/ics';
import { activeOn, openOn } from '@/lib/domain/membership';
import { assessmentPath } from '@/lib/domain/test-links';
import { docOf } from '@/lib/domain/rich-text';
import { env } from '@/lib/env';
import { formatDateTime, formatTime, formatWindow } from '@/lib/format';
import { sendMail } from '@/lib/integrations/mail';
import { PUSH_BATCH, sendPush } from '@/lib/integrations/push';
import { log } from '@/lib/log';
import { Announcement } from '@/lib/models/announcement';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Device } from '@/lib/models/device';
import { Enrollment } from '@/lib/models/enrollment';
import { LiveSession } from '@/lib/models/live-session';
import { Membership } from '@/lib/models/membership';
import { Notification, type NotificationKind } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { Submission } from '@/lib/models/submission';
import { NO_ID } from '@/lib/models/tenant';
import { TestSeries } from '@/lib/models/test-series';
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

// M23 (INS-06): of these accounts, whom the job's workspace may remind by e-mail, each with the two addresses that stop
// it: the page the e-mail links to, and what a mailbox asks for them.
async function toRemind(userIds: readonly (string | Types.ObjectId)[], slug: string) {
  const members = await Membership.find(
    { userId: { $in: userIds }, reminderEmails: { $ne: false }, ...activeOn(new Date()) },
    { userId: 1 },
  ).lean();
  const users = await User.find(
    { _id: { $in: members.map((m) => m.userId) }, status: { $ne: 'disabled' } },
    { name: 1, email: 1 },
  ).lean();
  const memberOf = new Map(members.map((m) => [String(m.userId), String(m._id)]));
  const workspaceId = await workspaceInScope();
  return Promise.all(
    withEmail(users).flatMap(({ _id, name, email }) => {
      const membershipId = memberOf.get(String(_id));
      if (!membershipId) return [];
      return [
        sealStop(workspaceId, membershipId).then((token) => ({
          _id,
          name,
          email,
          stop: workspaceUrl(slug, `/r/${token}`),
          unsubscribe: workspaceUrl(slug, `/api/reminders/${token}`),
        })),
      ];
    }),
  );
}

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
      data: {
        invitation: true as const,
        ...(studies.has(String(u._id))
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
            : addedEmail({ to: u.email, name: u.name, link: `${env().APP_URL}/home?w=${workspace.slug}`, ...from })),
      },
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

// Those of these accounts an e-mail can go to.
const withAccount = async (ids: string[]) =>
  withEmail(await User.find({ _id: { $in: ids }, status: { $ne: 'disabled' } }, { name: 1, email: 1 }).lean());

type Person = { _id: Types.ObjectId; name: string; email: string };
type Mailing<P extends Person> = {
  to: (ids: string[]) => Promise<P[]>;
  of: (person: P) => MailSend;
  jobId: (userId: string) => string;
};

// M20b: tells each of these accounts once: the notice in the app, which also marks them as told, so a second run tells
// only those it is new for; before it, where `mail` is given, an e-mail from the workspace. M23: with `since`, a notice
// from before then does not count, so what moved is told again.
async function tellOnce<P extends Person>(
  ids: readonly Types.ObjectId[],
  notice: { kind: NotificationKind; title: string; href: string },
  { mail, since }: { mail?: Mailing<P>; since?: Date } = {},
): Promise<void> {
  const { kind, href } = notice;
  const before = { userId: { $in: ids }, kind, href, ...(since && { createdAt: { $gte: since } }) };
  const told = new Set((await Notification.distinct('userId', before)).map(String));
  const fresh = [...new Set(ids.map(String))].filter((id) => !told.has(id));
  if (fresh.length === 0) return;
  if (mail) {
    await mailQueue().addBulk(
      (await mail.to(fresh)).map((person) => ({
        name: 'send' as const,
        data: mail.of(person),
        opts: { jobId: mail.jobId(String(person._id)) },
      })),
    );
  }
  const { title } = notice;
  await notify(fresh, { ...notice, title: title.length > 160 ? `${title.slice(0, 159)}…` : title });
}

// COM-03: an assessment published in a course, to its active students, in the app.
async function assessmentPublished(assessmentId: string): Promise<void> {
  const test = await Assessment.findOne(
    { _id: assessmentId, status: { $ne: 'draft' } },
    { title: 1, closesAt: 1, offeringId: 1 },
  ).lean();
  const offering = test?.offeringId && (await Offering.findById(test.offeringId, { title: 1 }).lean());
  if (!test || !offering) return;
  const title = `${test.title} — open until ${formatDateTime(test.closesAt)} (${offering.title})`;
  const href = assessmentPath(String(offering._id), assessmentId);
  for await (const ids of readersOf({ offeringId: offering._id, groupIds: [] })) {
    await tellOnce(ids, { kind: 'assessment.published', title, href });
  }
}

// T6, TP-11: a test's results, to everyone who took it, in the app.
async function resultsPublished(assessmentId: string): Promise<void> {
  const test = await Assessment.findOne(
    { _id: assessmentId, status: 'results_published' },
    { title: 1, offeringId: 1 },
  ).lean();
  if (!test) return;
  const offering = test.offeringId ? await Offering.findById(test.offeringId, { title: 1 }).lean() : null;
  const title = `Results: ${test.title}${offering ? ` (${offering.title})` : ''}`;
  const href = assessmentPath(test.offeringId ? String(test.offeringId) : null, assessmentId);
  for (let after = NO_ID; ;) {
    const taken = await Submission.find({ assessmentId, studentId: { $gt: after } }, { studentId: 1 })
      .sort({ studentId: 1 })
      .limit(500)
      .lean();
    if (taken.length === 0) return;
    after = taken[taken.length - 1].studentId;
    await tellOnce(
      taken.map((attempt) => attempt.studentId),
      { kind: 'results.published', title, href },
    );
  }
}

// M20b (TST-02): a published standalone test, to those it is given to by its own line or by name: an e-mail and the
// notice. Asked for again after who takes it changed, it tells only those it is new for.
async function testGiven(assessmentId: string): Promise<void> {
  const test = await Assessment.findOne(
    { _id: assessmentId, offeringId: null, status: { $ne: 'draft' } },
    { title: 1, opensAt: 1, closesAt: 1, givenTo: 1 },
  ).lean();
  const school = test && (await schoolOfJob());
  if (!test || !school) return;
  const href = assessmentPath(null, assessmentId);
  const when = formatWindow(test.opensAt, test.closesAt);
  for await (const ids of takersOf(test.givenTo, { assessmentId: test._id, by: { $gt: NO_ID } })) {
    await tellOnce(
      ids,
      { kind: 'test.given', title: `${test.title} is on ${when}.`, href },
      {
        mail: {
          to: withAccount,
          of: (person) =>
            testGivenEmail({
              to: person.email,
              name: person.name,
              link: workspaceUrl(school.slug, href),
              school,
              test: test.title,
              when,
            }),
          jobId: (userId) => `mail-test-given-${assessmentId}-${userId}`,
        },
      },
    );
  }
}

// M20b (TST-06): a second chance, to the people it names and the members of its groups, each once: the notice in the
// app alone. A chance taken back, or a test deleted, tells nobody.
async function testChance(assessmentId: string, chanceId: string): Promise<void> {
  const test = await Assessment.findOne(
    { _id: assessmentId, 'chances._id': chanceId },
    { title: 1, offeringId: 1, chances: 1 },
  ).lean();
  const chance = test?.chances?.find((c) => String(c._id) === chanceId);
  if (!test || !chance) return;
  const notice = {
    kind: 'test.given' as const,
    title: `${test.title}: you can take it once more, on ${formatWindow(chance.opensAt, chance.closesAt)}.`,
    href: `${assessmentPath(test.offeringId ? String(test.offeringId) : null, assessmentId)}?chance=${chanceId}`,
  };
  await tellOnce(chance.userIds, notice);
  if (chance.groupIds.length === 0) return;
  for await (const ids of takersOf({ groupIds: chance.groupIds })) await tellOnce(ids, notice);
}

// Everyone who can take a test, 500 at a time: a course's active students; for a test on its own, those it is given to,
// those a link let in, and those a published series that holds it is given to. Someone reached twice comes twice.
async function* takersOfTest(test: { _id: Types.ObjectId } & Pick<AssessmentDoc, 'offeringId' | 'givenTo'>) {
  if (test.offeringId) return yield* takersOf({ batchIds: [test.offeringId] });
  const series = await TestSeries.find({ testIds: test._id, status: 'published' }, { givenTo: 1 }).limit(100).lean();
  yield* takersOf(test.givenTo, { assessmentId: test._id });
  for (const one of series) yield* takersOf(one.givenTo, { seriesId: one._id });
}

// M20b (TST-08): the evening before a standalone test opens, to everyone who can take it: an e-mail, unless they turned
// reminders off (M23), and the notice, each person once: whoever signs in today waits for no code tomorrow.
async function testTomorrow(assessmentId: string): Promise<void> {
  const test = await Assessment.findOne(
    { _id: assessmentId, offeringId: null, status: 'published' },
    { title: 1, opensAt: 1, givenTo: 1 },
  ).lean();
  const school = test && (await schoolOfJob());
  if (!test || !school) return;
  const href = assessmentPath(null, assessmentId);
  const at = formatTime(test.opensAt);
  const advice = 'Sign in once today on the phone or computer you will use, so you do not wait for a code tomorrow.';
  // The advice stays whole in the notice: a long name gives way.
  const room = 160 - `Tomorrow at ${at}: . ${advice}`.length;
  const name = test.title.length > room ? `${test.title.slice(0, room - 1)}…` : test.title;
  for await (const ids of takersOfTest({ ...test, offeringId: null })) {
    await tellOnce(
      ids,
      { kind: 'test.tomorrow', title: `Tomorrow at ${at}: ${name}. ${advice}`, href },
      {
        mail: {
          to: (fresh) => toRemind(fresh, school.slug),
          of: ({ email, name: to, stop, unsubscribe }) =>
            testTomorrowEmail({
              to: email,
              name: to,
              link: workspaceUrl(school.slug, href),
              school,
              test: test.title,
              at,
              stop,
              unsubscribe,
            }),
          jobId: (userId) => `mail-test-tomorrow-${assessmentId}-${userId}`,
        },
      },
    );
  }
}

// M23 (INS-06): a class that starts within 15 minutes, to its run's students, in the app. Told since the check claimed
// it: a class that moves is claimed, and told, again. One that started or was called off meanwhile tells nobody.
async function liveSoon(sessionId: string): Promise<void> {
  const session = await LiveSession.findOne(
    { _id: sessionId, status: 'scheduled', scheduledStart: { $gt: new Date() } },
    { offeringId: 1, title: 1, scheduledStart: 1, soonNotifiedAt: 1 },
  ).lean();
  if (!session?.offeringId || !session.soonNotifiedAt) return;
  const { offeringId, soonNotifiedAt: since } = session;
  const run = await Offering.findOne({ _id: offeringId, status: 'active' }, { title: 1 }).lean();
  if (!run) return;
  const title = `Starts at ${formatTime(session.scheduledStart)}: ${session.title} (${run.title})`;
  const href = `/courses/${String(offeringId)}/live/${sessionId}`;
  for await (const ids of takersOf({ batchIds: [offeringId] })) {
    await tellOnce(ids, { kind: 'live.soon', title, href }, { since });
  }
}

// M23 (INS-06): a test that opened, to everyone who can take it, in the app; told as a class is.
async function testOpen(assessmentId: string): Promise<void> {
  const test = await Assessment.findOne(
    { _id: assessmentId, status: 'published', closesAt: { $gt: new Date() } },
    { offeringId: 1, title: 1, closesAt: 1, openNotifiedAt: 1, givenTo: 1 },
  ).lean();
  if (!test?.openNotifiedAt) return;
  const { offeringId, openNotifiedAt: since } = test;
  const run = offeringId ? await Offering.findOne({ _id: offeringId, status: 'active' }, { title: 1 }).lean() : null;
  if (offeringId && !run) return;
  const title = `Open now, until ${formatDateTime(test.closesAt)}: ${test.title}${run ? ` (${run.title})` : ''}`;
  const href = assessmentPath(offeringId ? String(offeringId) : null, assessmentId);
  for await (const ids of takersOfTest(test)) await tellOnce(ids, { kind: 'test.open', title, href }, { since });
}

// M23 (INS-06): what a run's day holds, by e-mail, to its students who did not turn reminders off. One job writes 500
// of them and, with the same command, asks for the next, which waits behind those: a batch of 50,000 is never in the
// queue all at once.
async function runDay({ offeringId, day, items, after }: Extract<MailJob, { kind: 'runDay' }>): Promise<void> {
  const [run, school] = await Promise.all([Offering.findById(offeringId, { title: 1 }).lean(), schoolOfJob()]);
  if (!run || !school) return;
  const page = await Enrollment.find(
    { offeringId, status: 'active', ...openOn(new Date()), ...(after && { _id: { $gt: after } }) },
    { studentId: 1 },
  )
    .sort({ _id: 1 })
    .limit(500)
    .lean();
  const people = await toRemind(
    page.map((enrolment) => enrolment.studentId),
    school.slug,
  );
  const mails = people.map(({ _id, email, name, stop, unsubscribe }) => ({
    name: 'send' as const,
    data: dayEmail({
      to: email,
      name,
      link: workspaceUrl(school.slug, `/courses/${offeringId}`),
      school,
      run: run.title,
      items: items.map((item) => ({ ...item, href: workspaceUrl(school.slug, item.href) })),
      stop,
      unsubscribe,
    }),
    opts: { jobId: `mail-day-${offeringId}-${day}-${String(_id)}` },
  }));
  const last = page.length === 500 ? String(page[499]._id) : null;
  const next = last && {
    name: 'fanout' as const,
    data: { kind: 'runDay' as const, offeringId, day, items, after: last },
    opts: { jobId: `run-day-${offeringId}-${day}-${last}` },
  };
  await mailQueue().addBulk(next ? [...mails, next] : mails);
}

// M19: a job runs in the workspace it was added in; a message rendered before (a sign-in code) needs none.
const run = (job: Job<MailData, void, MailName>, token?: string): Promise<void> =>
  runInWorkspace(job.name, job.data, () => runIn(job, token));

// M26 (LCH-09): where too many of the day's invitations came back, the rest go tomorrow.
async function send(job: Job<MailData, void, MailName>, token: string | undefined): Promise<void> {
  const { invitation, ...message } = MailSend.parse(job.data);
  if (!invitation) return sendMail(message);
  const until = await invitationsWaitUntil();
  if (until) {
    await job.moveToDelayed(until.getTime(), token);
    throw new DelayedError();
  }
  await sendMail(message);
  await invitationSent();
}

async function runIn(job: Job<MailData, void, MailName>, token: string | undefined): Promise<void> {
  if (job.name === 'send') return send(job, token);
  if (job.name === 'push') return push(job.id ?? String(job.timestamp), PushJob.parse(job.data));
  if (job.name === 'pushSend') return pushSend(PushSend.parse(job.data));
  const mail = MailJob.parse(job.data);
  if (mail.kind === 'invitation') return invite(mail.userIds, mail.invitedBy);
  if (mail.kind === 'meetingInvites') return meetingInvites(mail);
  if (mail.kind === 'announcement') return announcementPosted(mail.announcementId);
  if (mail.kind === 'assessmentPublished') return assessmentPublished(mail.assessmentId);
  if (mail.kind === 'resultsPublished') return resultsPublished(mail.assessmentId);
  if (mail.kind === 'testGiven') return testGiven(mail.assessmentId);
  if (mail.kind === 'testChance') return testChance(mail.assessmentId, mail.chanceId);
  if (mail.kind === 'testTomorrow') return testTomorrow(mail.assessmentId);
  if (mail.kind === 'liveSoon') return liveSoon(mail.sessionId);
  if (mail.kind === 'testOpen') return testOpen(mail.assessmentId);
  if (mail.kind === 'runDay') return runDay(mail);
  return coursePlanPublished(mail.offeringId, mail.version);
}

export function startMailWorker(redisUrl: string): Worker<MailData, void, MailName> {
  const worker = new Worker<MailData, void, MailName>('mail', run, {
    connection: new Redis(redisUrl, { maxRetriesPerRequest: null }),
    concurrency: 10,
    limiter: { max: env().MAIL_PER_SECOND, duration: 1000 },
  });
  worker.on('failed', (job, error) =>
    log.error('job failed', { queue: 'mail', id: job?.id, attemptsMade: job?.attemptsMade, error }),
  );
  return worker;
}
