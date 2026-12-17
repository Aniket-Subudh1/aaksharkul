'use server';

import { randomBytes } from 'node:crypto';
import { cacheTags } from '@/lib/cache-tags';
import { refresh, updateTag } from 'next/cache';
import { notFound } from 'next/navigation';
import mongoose, { Types } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { canAtRun, requireTeach } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { getCourseChecklist } from '@/lib/data/classroom';
import { presetRoles, rolesGranting } from '@/lib/data/members';
import { db } from '@/lib/db';
import { formatCsvErrors, parseEnrollmentCsv, type CsvError } from '@/lib/domain/csv';
import { activeOn } from '@/lib/domain/membership';
import { parseKey } from '@/lib/domain/uploads';
import { AppError, csvRejected } from '@/lib/errors';
import { deleteObjects } from '@/lib/integrations/storage';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { queueInternalMarks } from '@/lib/queue';
import { CreateCourse, RenameCourse } from '@/lib/schemas/course';
import {
  AddStudent,
  ChangeEnrollments,
  MAX_ENROLLMENTS,
  OfferingRef,
  SetEnrollmentStatus,
  SetOfferingAssistants,
  SetOfferingCover,
} from '@/lib/schemas/structure';

// M20 (SMP-02): with the academic structure on, the catalogue makes courses and owns their titles.
const CATALOGUE_OWNS = 'In this workspace, courses are set up from the catalogue.';

// M20 (SMP-02): a course from its title alone. In one transaction, the course and its one run: a draft with no code,
// credits or term, taught by whoever made it, with a first module and its join link open. They open it next.
export const createCourse = action(
  { input: CreateCourse, can: 'courses.create', module: 'courses' },
  async ({ title }, viewer) => {
    if (viewerHas(viewer, 'structure')) throw new AppError('CONFLICT', CATALOGUE_OWNS);
    await db();
    const courseId = new Types.ObjectId();
    const offeringId = new Types.ObjectId();
    await mongoose.connection.transaction(async (session) => {
      await Course.create([{ _id: courseId, title, status: 'draft' }], { session });
      await Offering.create(
        [
          {
            _id: offeringId,
            courseId,
            title,
            category: 'skill',
            facultyIds: [viewer.staffId],
            credits: { theory: 0, practice: 0, project: 0 },
            modules: [{ title: 'Module 1', order: 0 }],
            status: 'draft',
            joinToken: randomBytes(18).toString('base64url'),
            joinOpen: true,
          },
        ],
        { session },
      );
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
    return { next: `/courses/${String(offeringId)}` };
  },
);

// M20: the course and its runs take the new title together.
export const renameCourse = action(
  { input: RenameCourse, can: 'member', module: 'courses' },
  async ({ offeringId, title }, viewer) => {
    if (viewerHas(viewer, 'structure')) throw new AppError('CONFLICT', CATALOGUE_OWNS);
    await requireTeach(viewer, offeringId);
    await db();
    const offering = await Offering.findById(offeringId, { courseId: 1, title: 1 }).lean();
    if (!offering) notFound();
    if (offering.title === title) return refresh();
    await mongoose.connection.transaction(async (session) => {
      await Course.updateOne({ _id: offering.courseId }, { $set: { title } }, { session });
      await Offering.updateMany({ courseId: offering.courseId }, { $set: { title } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'course.updated',
          entity: 'course',
          entityId: String(offering.courseId),
          offeringId,
          before: { title: offering.title },
          after: { title },
        },
        session,
      );
    });
    updateTag(cacheTags.classroom(offeringId));
    updateTag(cacheTags.course(String(offering.courseId)));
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
    if (!checklist.canPublish) throw new AppError('VALIDATION', 'Publish at least one lesson first.');
    await mongoose.connection.transaction(async (session) => {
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
        },
        session,
      );
    });
    updateTag(cacheTags.classroom(offeringId));
    updateTag(cacheTags.course(String(offering.courseId)));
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

const full = () =>
  new AppError('CONFLICT', `A class holds at most ${MAX_ENROLLMENTS} students, dropped ones included.`);

// All or nothing: one bad row stops the whole file.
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
    const ops: Parameters<typeof Enrollment.bulkWrite>[0] = [];
    let added = 0;
    let dropped = 0;
    for (const { row, rollNo, action: change } of parsed.rows) {
      const studentId = studentIds.get(rollNo);
      if (!studentId) {
        errors.push({ row, message: `No student has roll number ${rollNo}.` });
        continue;
      }
      const active = status.get(String(studentId)) === 'active';
      if (change === 'add' && !active) {
        added++;
        ops.push({
          updateOne: {
            filter: { offeringId, studentId },
            update: { $set: { status: 'active' }, $setOnInsert: { offeringId, studentId } },
            upsert: true,
          },
        });
      } else if (change === 'drop') {
        if (!active) {
          errors.push({ row, message: `${rollNo} is not enrolled in this offering.` });
          continue;
        }
        dropped++;
        ops.push({ updateOne: { filter: { offeringId, studentId }, update: { $set: { status: 'dropped' } } } });
      }
    }
    if (errors.length > 0) throw csvRejected(formatCsvErrors(errors));
    // A-83: students with no row yet add one each.
    const fresh = parsed.rows.filter((r) => r.action === 'add' && !status.has(String(studentIds.get(r.rollNo)))).length;
    if (fresh > 0 && (await Enrollment.countDocuments({ offeringId })) + fresh > MAX_ENROLLMENTS) throw full();

    if (ops.length > 0) {
      await mongoose.connection.transaction(async (session) => {
        await Enrollment.bulkWrite(ops, { session });
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'enrollment.changed',
            entity: 'offering',
            entityId: offeringId,
            offeringId,
            after: { added, dropped, source: 'csv' },
          },
          session,
        );
      });
      // M06: the class's internal marks follow who is in it.
      await queueInternalMarks(offeringId);
    }
    updateTag(cacheTags.classroom(offeringId));
    refresh();
    return { added, dropped };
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
    refresh();
  },
);

// M03b T7: one student by roll number or email; a dropped student is added again. Audited like a CSV change.
export const addStudent = action(
  { input: AddStudent, can: 'member', module: 'courses' },
  async ({ offeringId, who }, viewer) => {
    await requireTeach(viewer, offeringId);
    await db();
    await requireUnlocked(offeringId);
    // M19: a Student of this workspace, found by the e-mail or roll number it keeps for them.
    const member = await Membership.findOne(
      {
        ...activeOn(new Date()),
        roleIds: { $in: await presetRoles('student') },
        // Roll numbers are stored as typed, and are usually written in capitals.
        ...(who.includes('@') ? { email: who.toLowerCase() } : { rollNo: { $in: [who, who.toUpperCase()] } }),
      },
      { userId: 1, rollNo: 1, name: 1 },
    ).lean();
    const student = member && { _id: member.userId, rollNo: member.rollNo, name: member.name };
    if (!student) {
      const message = who.includes('@') ? `No student has the email ${who}.` : `No student has roll number ${who}.`;
      throw new AppError('VALIDATION', message, { who: [message] });
    }
    const current = await Enrollment.findOne({ offeringId, studentId: student._id }, { status: 1 }).lean();
    if (current?.status === 'active') {
      throw new AppError('CONFLICT', `${student.name} is already in this class.`, {
        who: [`${student.name} is already in this class.`],
      });
    }
    if (!current && (await Enrollment.countDocuments({ offeringId })) >= MAX_ENROLLMENTS) throw full();
    await mongoose.connection.transaction(async (session) => {
      await Enrollment.updateOne(
        { offeringId, studentId: student._id },
        { $set: { status: 'active' }, $setOnInsert: { offeringId, studentId: student._id } },
        { upsert: true, session },
      );
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'enrollment.changed',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          after: { added: 1, dropped: 0, source: 'single', rollNo: student.rollNo ?? null },
        },
        session,
      );
    });
    await queueInternalMarks(offeringId);
    updateTag(cacheTags.classroom(offeringId));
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
    await mongoose.connection.transaction(async (session) => {
      await Enrollment.updateOne({ _id: enrollmentId, status: enrolment.status }, { $set: { status } }, { session });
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
      batchId: 1,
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
