'use server';

import { randomBytes } from 'node:crypto';
import { cacheTags } from '@/lib/cache-tags';
import { refresh, updateTag } from 'next/cache';
import { notFound } from 'next/navigation';
import mongoose, { Types } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { canAtRun, requireTeach, requireWhole } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import type { Viewer } from '@/lib/auth/session';
import { getCourseChecklist } from '@/lib/data/classroom';
import { assertRoom, enrol, noRoom } from '@/lib/data/enrolment';
import { addMembersByEmail } from '@/lib/data/invitations';
import { assertHandRoom, byHand } from '@/lib/data/hand-limit';
import { presetRoles, rolesGranting } from '@/lib/data/members';
import { standingPurchase } from '@/lib/data/orders';
import { newRun } from '@/lib/data/runs';
import { notify } from '@/lib/data/notify';
import { db } from '@/lib/db';
import { formatCsvErrors, parseEnrollmentCsv, type CsvError } from '@/lib/domain/csv';
import { activeOn } from '@/lib/domain/membership';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { parseKey } from '@/lib/domain/uploads';
import { wordsFor } from '@/lib/domain/words';
import { AppError, csvRejected } from '@/lib/errors';
import { formatRupees } from '@/lib/format';
import { deleteObjects } from '@/lib/integrations/storage';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { Offering } from '@/lib/models/offering';
import { User } from '@/lib/models/user';
import { queueInternalMarks, queueTakenOut } from '@/lib/queue';
import { AddStudents, CreateCourse, RenameCourse, SetJoinLink, type Known } from '@/lib/schemas/course';
import {
  ChangeEnrollments,
  OfferingRef,
  SetEnrollmentStatus,
  SetOfferingAssistants,
  SetOfferingCover,
} from '@/lib/schemas/structure';
import { workspaceInScope } from '@/lib/tenancy';

// M20 (SMP-02): with the academic structure on, the catalogue makes courses and owns their titles.
const CATALOGUE_OWNS = 'In this workspace, courses are set up from the catalogue.';

// M20 (SMP-02): a course from its title alone. In one transaction, the course and its one run: a draft with no code,
// credits or term, taught by whoever made it, with a first module and its join link open. They open it next. M23: where
// courses run in batches, that run is the first of them and starts today.
export const createCourse = action(
  { input: CreateCourse, can: 'courses.create', module: 'courses' },
  async ({ title }, viewer) => {
    if (viewerHas(viewer, 'structure')) throw new AppError('CONFLICT', CATALOGUE_OWNS);
    requireWhole(viewer, 'make a course');
    await db();
    const courseId = new Types.ObjectId();
    const first = newRun({
      courseId,
      title,
      facultyIds: [viewer.staffId],
      ...(viewerHas(viewer, 'batches') && { startsOn: istDateToDate(istDayKey(new Date())) }),
    });
    const { _id: offeringId, modules } = first;
    await mongoose.connection.transaction(async (session) => {
      await Course.create([{ _id: courseId, title, status: 'draft' }], { session });
      await Offering.create([first], { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'course.created',
          entity: 'course',
          entityId: String(courseId),
          offeringId: String(offeringId),
          after: { title, offeringId: String(offeringId) },
        },
        session,
      );
    });
    // Where files chosen with the title become its first lessons.
    return { next: `/courses/${String(offeringId)}`, offeringId: String(offeringId), moduleId: String(modules[0]._id) };
  },
);

// M21 (STO-01): the page that sells a course keeps a copy of its title and of its cover, for the cards and the search.
async function copyToListing(
  of: { itemId: Types.ObjectId } | { offeringId: string },
  change: { $set: { title: string } | { coverKey: string } } | { $unset: { coverKey: 1 } },
): Promise<void> {
  const listing = await Listing.findOneAndUpdate(of, change, { projection: { _id: 1 } }).lean();
  if (!listing) return;
  updateTag(cacheTags.listing(String(listing._id)));
  updateTag(cacheTags.storeWorkspace(await workspaceInScope()));
  updateTag(cacheTags.market());
}

// M20: the course takes the new title, and M23: with it the runs still called like it. A batch with a name of its own
// keeps that.
export const renameCourse = action(
  { input: RenameCourse, can: 'member', module: 'courses' },
  async ({ offeringId, title }, viewer) => {
    if (viewerHas(viewer, 'structure')) throw new AppError('CONFLICT', CATALOGUE_OWNS);
    await requireTeach(viewer, offeringId);
    await db();
    const offering = await Offering.findById(offeringId, { courseId: 1 }).lean();
    const course = offering && (await Course.findById(offering.courseId, { title: 1 }).lean());
    if (!course) notFound();
    if (course.title === title) return refresh();
    const named = { courseId: course._id, title: course.title };
    const following = await Offering.distinct('_id', named);
    await mongoose.connection.transaction(async (session) => {
      await Course.updateOne({ _id: course._id }, { $set: { title } }, { session });
      await Offering.updateMany(named, { $set: { title } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'course.updated',
          entity: 'course',
          entityId: String(course._id),
          offeringId,
          before: { title: course.title },
          after: { title },
        },
        session,
      );
    });
    await copyToListing({ itemId: course._id }, { $set: { title } });
    for (const id of following) updateTag(cacheTags.classroom(String(id)));
    updateTag(cacheTags.course(String(course._id)));
    refresh();
  },
);

// M20 (SMP-02): students can open the course once its checklist allows: the same function the checklist on screen
// reads. Run and course go from draft to active together, once.
export const publishCourse = action(
  { input: OfferingRef, can: 'member', module: 'courses' },
  async ({ offeringId }, viewer) => {
    if (viewerHas(viewer, 'structure')) throw new AppError('CONFLICT', CATALOGUE_OWNS);
    await requireTeach(viewer, offeringId);
    const checklist = await getCourseChecklist(offeringId);
    const offering = await Offering.findById(offeringId, { courseId: 1, status: 1 }).lean();
    if (!checklist || !offering) notFound();
    if (offering.status !== 'draft') throw new AppError('CONFLICT', 'This course is already published.');
    if (!checklist.canPublish) throw new AppError('VALIDATION', 'Add at least one lesson first.');
    await mongoose.connection.transaction(async (session) => {
      // Nobody has seen the course yet, so its draft lessons go live with it (Aniket, 18 Dec 2026). A quiz waits for its
      // own publishing, which checks its questions.
      const lessons = await Lesson.updateMany(
        { offeringId, published: false, kind: { $ne: 'quiz' } },
        { $set: { published: true, publishedAt: new Date() } },
        { session },
      );
      const published = await Offering.updateOne(
        { _id: offeringId, status: 'draft' },
        { $set: { status: 'active' } },
        { session },
      );
      if (published.modifiedCount === 0) throw new AppError('CONFLICT', 'This course is already published.');
      await Course.updateOne({ _id: offering.courseId, status: 'draft' }, { $set: { status: 'active' } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'course.published',
          entity: 'course',
          entityId: String(offering.courseId),
          offeringId,
          after: { lessons: lessons.modifiedCount },
        },
        session,
      );
    });
    updateTag(cacheTags.classroom(offeringId));
    updateTag(cacheTags.content(offeringId));
    updateTag(cacheTags.course(String(offering.courseId)));
    refresh();
  },
);

// Whom the typed IDs or roll numbers name, among this workspace's students. Roll numbers are stored as typed, and are
// usually written in capitals.
async function studentsWithIds(ids: string[]): Promise<Map<string, Types.ObjectId>> {
  if (ids.length === 0) return new Map();
  const capitals = ids.map((id) => id.toUpperCase());
  const found = await Membership.find(
    {
      ...activeOn(new Date()),
      roleIds: { $in: await presetRoles('student') },
      $or: [{ loginId: { $in: capitals } }, { rollNo: { $in: [...ids, ...capitals] } }],
    },
    { userId: 1, loginId: 1, rollNo: 1 },
  ).lean();
  return new Map(
    found.flatMap((m) =>
      ids
        .filter((id) => [m.loginId, m.rollNo?.toUpperCase()].includes(id.toUpperCase()))
        .map((id) => [id, m.userId] as const),
    ),
  );
}

// M20 (SMP-05): what the course knows of those in the list, before anyone is added: in it already, teaching it, or an ID
// that is nobody's. Someone by e-mail whom nobody here knows is simply new, and is not in the answer.
export const checkStudents = action(
  { input: AddStudents, can: 'member', module: 'courses' },
  async ({ offeringId, people: { emails, ids } }, viewer): Promise<Record<string, Known>> => {
    await requireTeach(viewer, offeringId);
    await db();
    const [offering, members, byId] = await Promise.all([
      Offering.findById(offeringId, { facultyIds: 1 }).lean(),
      Membership.find({ email: { $in: emails } }, { email: 1, userId: 1 }).lean(),
      studentsWithIds(ids),
    ]);
    const userOf = new Map(byId);
    for (const m of members) if (m.email) userOf.set(m.email, m.userId);
    const inCourse = await Enrollment.find(
      { offeringId, status: 'active', studentId: { $in: [...userOf.values()] } },
      { studentId: 1 },
    ).lean();
    return Object.fromEntries(
      [...emails, ...ids].flatMap((typed): [string, Known][] => {
        const user = userOf.get(typed);
        if (!user) return ids.includes(typed) ? [[typed, 'unknown']] : [];
        if (offering?.facultyIds.some((id) => id.equals(user))) return [[typed, 'teaches']];
        return inCourse.some((e) => e.studentId.equals(user)) ? [[typed, 'in']] : [];
      }),
    );
  },
);

// M20 (SMP-05): students by e-mail, ID or roll number, one a line. By e-mail, someone new to the workspace becomes one
// of its students and is told (M19's invitation, or "you were added"); everyone is enrolled, a dropped student again.
// Whoever already had an account is told in the app too. A run with no place for all of them takes none; one whose last
// day has passed still takes whom its teacher adds here (M23).
export const addStudents = action(
  { input: AddStudents, can: 'member', module: 'courses' },
  async ({ offeringId, people: { emails, ids } }, viewer) => {
    await requireTeach(viewer, offeringId);
    await db();
    await requireUnlocked(offeringId);
    const [student] = await presetRoles('student');
    const offering = await Offering.findById(offeringId, { title: 1, facultyIds: 1 }).lean();
    if (!student || !offering) throw new AppError('INTERNAL', 'This workspace cannot take students right now.');
    const [accounts, byId] = await Promise.all([
      User.find({ email: { $in: emails } }, { _id: 1, email: 1 }).lean(),
      studentsWithIds(ids),
    ]);
    const nobody = ids.find((id) => !byId.has(id));
    const teacher = accounts.find((a) => offering.facultyIds.some((id) => id.equals(a._id)));
    if (nobody ?? teacher?.email) {
      const message = nobody
        ? `No student here has the ID ${nobody}.`
        : `${teacher?.email} teaches this ${runWord(viewer)}.`;
      throw new AppError('VALIDATION', message, { people: [message] });
    }
    const now = new Date();
    const known = [...accounts.map((a) => a._id), ...byId.values()];
    const strangers = emails.length - accounts.length;
    // M21 (STO-19), M23: both asked before anyone is made a member or written to.
    await assertRoom(offeringId, { known, strangers, now, late: true });
    await assertHandRoom(known, strangers);
    const { added, invited, already } = await addMembersByEmail(viewer, emails, student);
    // The same person may be in the list by their e-mail and by their ID.
    const people = [...new Map([...added, ...already, ...byId.values()].map((id) => [String(id), id])).values()];
    const before = await Enrollment.find(
      { offeringId, studentId: { $in: people } },
      { studentId: 1, status: 1 },
    ).lean();
    const was = new Map(before.map((e) => [String(e.studentId), e.status]));
    const joining = people.filter((id) => was.get(String(id)) !== 'active');
    if (joining.length > 0) {
      await mongoose.connection.transaction(async (session) => {
        const room = await enrol(offeringId, joining, byHand('invite'), session, { now, late: true });
        if (room.state !== 'open') throw noRoom(room);
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'enrollment.changed',
            entity: 'offering',
            entityId: offeringId,
            offeringId,
            after: {
              added: joining.filter((id) => !was.has(String(id))).length,
              again: joining.filter((id) => was.has(String(id))).length,
              already: people.length - joining.length,
              source: 'list',
            },
          },
          session,
        );
      });
      const fresh = new Set(invited.map(String));
      await notify(
        joining.map(String).filter((id) => !fresh.has(id)),
        { kind: 'course.enrolled', title: `You were added to ${offering.title}`, href: `/courses/${offeringId}` },
      );
      await queueInternalMarks(offeringId);
      updateTag(cacheTags.classroom(offeringId));
    }
    refresh();
    return { added: joining.length, already: people.length - joining.length };
  },
);

// M20 (SMP-05): the join link on or off; a link is made the first time it is turned on.
export const setJoinLink = action(
  { input: SetJoinLink, can: 'member', module: 'courses' },
  async ({ offeringId, open }, viewer) => {
    await requireTeach(viewer, offeringId);
    await db();
    const offering = await Offering.findById(offeringId, { joinToken: 1, joinOpen: 1 }).lean();
    if (!offering) notFound();
    if (offering.joinOpen === open && offering.joinToken) return refresh();
    await mongoose.connection.transaction(async (session) => {
      await Offering.updateOne(
        { _id: offeringId },
        { $set: { joinOpen: open, joinToken: offering.joinToken ?? randomBytes(18).toString('base64url') } },
        { session },
      );
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'offering.join_link_changed',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          before: { open: offering.joinOpen },
          after: { open },
        },
        session,
      );
    });
    refresh();
  },
);

// M20 (SMP-05): a new join link; the old one stops working at once.
export const newJoinLink = action(
  { input: OfferingRef, can: 'member', module: 'courses' },
  async ({ offeringId }, viewer) => {
    await requireTeach(viewer, offeringId);
    await db();
    await mongoose.connection.transaction(async (session) => {
      const changed = await Offering.updateOne(
        { _id: offeringId },
        { $set: { joinToken: randomBytes(18).toString('base64url') } },
        { session },
      );
      if (changed.matchedCount === 0) throw new AppError('NOT_FOUND', 'Course not found.');
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'offering.join_link_changed',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          after: { newLink: true },
        },
        session,
      );
    });
    refresh();
  },
);

// Marks locked for the offering freeze its enrolment.
async function requireUnlocked(offeringId: string) {
  const offering = await Offering.findById(offeringId, { lockedAt: 1 }).lean();
  if (!offering) throw new AppError('NOT_FOUND', 'Course offering not found.');
  if (offering.lockedAt)
    throw new AppError('LOCKED', 'Marks are locked for this offering, so enrollment cannot change.');
}

// M20 (SMP-13): a run is named for the workspace's kind: a course, a batch or a class.
const runWord = (viewer: Viewer) => wordsFor(viewer.workspace?.kind ?? 'university').run;

// M21 (STO-17, §8.7): whoever paid for a course is not taken out of it before a refund.
async function refundFirst(studentIds: readonly Types.ObjectId[], offeringId: string): Promise<void> {
  const paid = await standingPurchase(studentIds, offeringId);
  if (!paid) return;
  const member = await Membership.findOne({ userId: paid.learnerId }, { name: 1 }).lean();
  throw new AppError(
    'CONFLICT',
    `${member?.name ?? 'This student'} paid ${formatRupees(paid.amount)} for ${paid.title}. Refund it first.`,
  );
}

// All or nothing: one bad row stops the whole file, and so does a run that is full or has ended (M23).
export const changeEnrollments = action(
  { input: ChangeEnrollments, can: 'member', module: 'courses' },
  async ({ offeringId, file }, viewer) => {
    await requireTeach(viewer, offeringId);
    await db();
    await requireUnlocked(offeringId);

    const parsed = parseEnrollmentCsv(await file.text());
    if (!parsed.ok) throw csvRejected(formatCsvErrors(parsed.errors));

    const students = await Membership.find(
      {
        rollNo: { $in: parsed.rows.map((r) => r.rollNo) },
        ...activeOn(new Date()),
        roleIds: { $in: await presetRoles('student') },
      },
      { userId: 1, rollNo: 1 },
    )
      .lean()
      .then((members) => members.map((m) => ({ _id: m.userId, rollNo: m.rollNo })));
    const studentIds = new Map(students.map((s) => [s.rollNo, s._id]));
    const current = await Enrollment.find(
      { offeringId, studentId: { $in: students.map((s) => s._id) } },
      { studentId: 1, status: 1 },
    ).lean();
    const status = new Map(current.map((e) => [String(e.studentId), e.status]));

    const errors: CsvError[] = [];
    const joining: Types.ObjectId[] = [];
    const dropped: Types.ObjectId[] = [];
    for (const { row, rollNo, action: change } of parsed.rows) {
      const studentId = studentIds.get(rollNo);
      if (!studentId) {
        errors.push({ row, message: `No student has roll number ${rollNo}.` });
        continue;
      }
      const active = status.get(String(studentId)) === 'active';
      if (change === 'add' && !active) {
        joining.push(studentId);
      } else if (change === 'drop') {
        if (!active) {
          errors.push({ row, message: `${rollNo} is not enrolled in this offering.` });
          continue;
        }
        dropped.push(studentId);
      }
    }
    if (errors.length > 0) throw csvRejected(formatCsvErrors(errors));
    const now = new Date();
    if (joining.length > 0) await assertRoom(offeringId, { known: joining, now });
    await assertHandRoom(joining);
    await refundFirst(dropped, offeringId);

    if (joining.length + dropped.length > 0) {
      await mongoose.connection.transaction(async (session) => {
        if (joining.length > 0) {
          const room = await enrol(offeringId, joining, byHand('csv'), session, { now });
          if (room.state !== 'open') throw noRoom(room);
        }
        await Enrollment.updateMany(
          { offeringId, studentId: { $in: dropped } },
          { $set: { status: 'dropped' } },
          { session },
        );
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'enrollment.changed',
            entity: 'offering',
            entityId: offeringId,
            offeringId,
            after: { added: joining.length, dropped: dropped.length, source: 'csv' },
          },
          session,
        );
      });
      // M06: the class's internal marks follow who is in it.
      await queueInternalMarks(offeringId);
      await queueTakenOut({ userIds: dropped.map(String) });
    }
    updateTag(cacheTags.classroom(offeringId));
    refresh();
    return { added: joining.length, dropped: dropped.length };
  },
);

// M03b: the class's cover, kept by its teachers (A-81). The key must be the viewer's own upload for this offering.
export const setOfferingCover = action(
  { input: SetOfferingCover, can: 'member', module: 'courses' },
  async (input, viewer) => {
    await requireTeach(viewer, input.offeringId);
    await db();
    const key = input['cover[]'][0].key;
    const owner = parseKey(key);
    if (
      !owner ||
      owner.purpose !== 'offering-cover' ||
      owner.contextId !== input.offeringId ||
      owner.userId !== viewer.id
    ) {
      throw new AppError('VALIDATION', 'Upload the picture again.', { 'cover[]': ['Upload the picture again.'] });
    }
    const before = await Offering.findOneAndUpdate(
      { _id: input.offeringId },
      { $set: { coverKey: key } },
      { projection: { coverKey: 1 } },
    ).lean();
    if (before?.coverKey) await deleteObjects([before.coverKey]);
    await copyToListing({ offeringId: input.offeringId }, { $set: { coverKey: key } });
    refresh();
  },
);

export const clearOfferingCover = action(
  { input: OfferingRef, can: 'member', module: 'courses' },
  async ({ offeringId }, viewer) => {
    await requireTeach(viewer, offeringId);
    await db();
    const before = await Offering.findOneAndUpdate(
      { _id: offeringId },
      { $unset: { coverKey: 1 } },
      { projection: { coverKey: 1 } },
    ).lean();
    if (before?.coverKey) await deleteObjects([before.coverKey]);
    await copyToListing({ offeringId }, { $unset: { coverKey: 1 } });
    refresh();
  },
);

// M03b T7: drop a student, or add a dropped one again, from the roster. Their progress and attendance are kept.
export const setEnrollmentStatus = action(
  { input: SetEnrollmentStatus, can: 'member', module: 'courses' },
  async ({ offeringId, enrollmentId, status }, viewer) => {
    await requireTeach(viewer, offeringId);
    await db();
    await requireUnlocked(offeringId);
    const enrolment = await Enrollment.findOne({ _id: enrollmentId, offeringId }, { studentId: 1, status: 1 }).lean();
    if (!enrolment) throw new AppError('NOT_FOUND', 'That student is not in this class.');
    if (enrolment.status === status) return refresh();
    const student = await Membership.findOne({ userId: enrolment.studentId }, { rollNo: 1 }).lean();
    // M21 (STO-19): taken back by their teacher, a student is added by hand, whatever brought them the first time.
    if (status === 'active') await assertHandRoom([enrolment.studentId]);
    // M21 (STO-17): a student who paid for this course is refunded first; the refund takes them out.
    if (status === 'dropped') await refundFirst([enrolment.studentId], offeringId);
    await mongoose.connection.transaction(async (session) => {
      if (status === 'active') {
        // M23: taken back, they return to the place they hold, after the run's last day too.
        const room = await enrol(offeringId, [enrolment.studentId], byHand('single'), session, {
          now: new Date(),
          late: true,
        });
        if (room.state !== 'open') throw noRoom(room);
      } else {
        await Enrollment.updateOne({ _id: enrollmentId, status: 'active' }, { $set: { status } }, { session });
      }
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'enrollment.changed',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          after: {
            added: status === 'active' ? 1 : 0,
            dropped: status === 'dropped' ? 1 : 0,
            source: 'roster',
            rollNo: student?.rollNo ?? null,
          },
        },
        session,
      );
    });
    await queueInternalMarks(offeringId);
    if (status === 'dropped') await queueTakenOut({ userIds: [String(enrolment.studentId)] });
    updateTag(cacheTags.classroom(offeringId));
    refresh();
  },
);

// M14 (ROL-04): the class's teaching assistants, chosen by its teachers or whoever runs it (`courses.manage` in scope);
// members whose roles let them teach or assist and who do not already teach it. Audited before and after.
export const setOfferingAssistants = action(
  { input: SetOfferingAssistants, can: 'member', module: 'courses' },
  async ({ offeringId, 'assistants[]': ids }, viewer) => {
    await db();
    const offering = await Offering.findById(offeringId, {
      facultyIds: 1,
      assistantIds: 1,
      departmentId: 1,
    }).lean();
    if (!offering) throw new AppError('NOT_FOUND', 'Offering not found.');
    const teaches = offering.facultyIds.some((id) => id.equals(viewer.staffId));
    if (!teaches && !(await canAtRun(viewer, 'courses.manage', offering))) notFound();
    const wanted = [...new Set(ids)];
    const found = await Membership.find(
      {
        userId: { $in: wanted },
        ...activeOn(new Date()),
        roleIds: { $in: await rolesGranting('courses.create', 'assistant') },
      },
      { userId: 1 },
    )
      .lean()
      .then((members) => members.map((m) => ({ _id: m.userId })));
    if (found.length !== wanted.length) {
      throw new AppError('VALIDATION', 'A teaching assistant must be a teacher in this workspace.');
    }
    if (offering.facultyIds.some((id) => wanted.includes(String(id)))) {
      throw new AppError('VALIDATION', 'Someone who teaches the class is already a teacher, not an assistant.');
    }
    const assistantIds = found.map((u) => u._id);
    await mongoose.connection.transaction(async (session) => {
      await Offering.updateOne({ _id: offeringId }, { $set: { assistantIds } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'offering.assistants_changed',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          before: { assistantIds: (offering.assistantIds ?? []).map(String) },
          after: { assistantIds: assistantIds.map(String) },
        },
        session,
      );
    });
    refresh();
  },
);
