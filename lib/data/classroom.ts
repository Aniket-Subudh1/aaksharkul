import 'server-only';
import { cache } from 'react';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound } from 'next/navigation';
import { isValidObjectId, Types } from 'mongoose';
import {
  contentAccess,
  type ContentAccess,
  can,
  enrolledOfferingIds,
  leads,
  offeringAccess,
  offeringFacts,
  overseer,
  scopeFilter,
} from '@/lib/auth/access';
import { hasModule, requireModule, viewerHas } from '@/lib/auth/modules';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { takesAnyTest } from '@/lib/data/assessments';
import { db } from '@/lib/db';
import { getContent } from '@/lib/data/content';
import { escapeRegex } from '@/lib/data/courses';
import { asPerson } from '@/lib/data/members';
import { offeringNeeds, type OfferingNeeds } from '@/lib/data/offerings';
import { readSnapshot, type EngagementSnapshot } from '@/lib/data/engagement';
import { lessonCounts } from '@/lib/data/learning';
import { getSettings } from '@/lib/data/settings';
import { termChoices } from '@/lib/data/terms';
import { countedScore } from '@/lib/domain/attempts';
import { attendancePct, shortOfAttendance } from '@/lib/domain/attendance';
import { progressOf } from '@/lib/domain/completion';
import { courseChecklist, type CourseChecklist } from '@/lib/domain/course-checklist';
import type { CourseProgressRow } from '@/lib/domain/csv';
import { contactOf } from '@/lib/domain/student-id';
import { quizAveragePct } from '@/lib/domain/grading';
import { istDateToDate, istDayKey, istWeekStart } from '@/lib/domain/time';
import { formatDate } from '@/lib/format';
import { Assessment } from '@/lib/models/assessment';
import { Attendance } from '@/lib/models/attendance';
import { Course } from '@/lib/models/course';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Enrollment } from '@/lib/models/enrollment';
import { Intake } from '@/lib/models/intake';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { LiveSession } from '@/lib/models/live-session';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { Submission } from '@/lib/models/submission';
import { Term } from '@/lib/models/term';
import { NO_ID } from '@/lib/models/tenant';
import { User } from '@/lib/models/user';
import { ASSESSMENT_LIMITS } from '@/lib/schemas/assessment';
import type { EngagementBand, EngagementTrend } from '@/lib/schemas/engagement';
import { pageSize, RichTextDoc } from '@/lib/schemas/common';
import { MAX_LESSONS, type LessonKind } from '@/lib/schemas/content';
import {
  ENROLMENT_STATUSES,
  MAX_ENROLLMENTS,
  type OFFERING_STATUSES,
  type SESSION_KINDS,
} from '@/lib/schemas/structure';
import { withWorkspace, workspaceInScope } from '@/lib/tenancy';

type Status = (typeof OFFERING_STATUSES)[number];

export type MyOfferingRow = {
  id: string;
  // The offering's full title ("DEMO1602 · Programming in C · 2026-ODD · A"); the course card shows its parts.
  title: string;
  code: string;
  courseTitle: string;
  credits: { theory: number; practice: number; project: number };
  // M24: a university's batch, and its section when the class has only that one.
  batch: string | null;
  section: string | null;
  units: number;
  coverKey: string | null;
  termCode: string;
  status: Status;
  faculty: string[];
  // A student sees their own progress through the published lessons; whoever teaches or oversees sees the class.
  view:
    | { as: 'learner'; completed: number; published: number; videoSec: number }
    | { as: 'teacher'; students: number; planPublished: boolean };
};

// Offerings the viewer teaches, assists in (M14, ROL-04), or oversees or runs within their scope (M19).
async function teachingScope(viewer: Viewer) {
  const reach = await Promise.all([scopeFilter(viewer, 'courses.view'), scopeFilter(viewer, 'courses.manage')]);
  return [
    { facultyIds: viewer.staffId },
    { assistantIds: viewer.staffId },
    ...reach.flatMap((filter) => filter?.$or ?? []),
  ];
}

// Whoever oversees or runs every course sees every offering; anyone else those they teach, assist in or oversee within
// their scope, and the active or completed offerings they are enrolled in. The same rules decide who may open a
// classroom.
async function offeringScope(viewer: Viewer) {
  const reach = await Promise.all([scopeFilter(viewer, 'courses.view'), scopeFilter(viewer, 'courses.manage')]);
  if (reach.some((filter) => filter && !filter.$or)) return {};
  return {
    $or: [
      ...(await teachingScope(viewer)),
      {
        status: { $in: ['active', 'completed'] satisfies Status[] },
        _id: { $in: await enrolledOfferingIds(viewer.id) },
      },
    ],
  };
}

export async function listMyOfferings(
  page: number,
  // M16 (MOB-04): `status` narrows a student's list to active or completed courses for the mobile app.
  filters: { q?: string; termId?: string; departmentId?: string; status?: 'active' | 'completed' },
): Promise<{ rows: MyOfferingRow[]; total: number }> {
  const viewer = await requireViewer('member');
  await requireModule('courses');
  await db();
  const [scope, oversees] = await Promise.all([offeringScope(viewer), overseer(viewer)]);
  const q = filters.q?.trim();
  const filter = {
    ...scope,
    ...(q ? { $text: { $search: q } } : {}),
    ...(filters.termId ? { termId: filters.termId } : {}),
    ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
    ...(filters.status ? { status: filters.status } : {}),
  };
  const [docs, total] = await Promise.all([
    Offering.find(filter, {
      title: 1,
      courseId: 1,
      termId: 1,
      departmentId: 1,
      intakeId: 1,
      section: 1,
      credits: 1,
      modules: 1,
      status: 1,
      facultyIds: 1,
      assistantIds: 1,
      coverKey: 1,
    })
      // A word search lists the closest matches first (text score); otherwise the usual order.
      .sort('$text' in filter ? { score: { $meta: 'textScore' }, _id: -1 } : { _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    Offering.countDocuments(filter),
  ]);
  // The same rule as offeringAccess: an offering the viewer neither oversees nor teaches is one they are enrolled in.
  const learns = (o: (typeof docs)[number]) =>
    !o.facultyIds.some((id) => id.equals(viewer.staffId)) &&
    !(o.assistantIds ?? []).some((id) => id.equals(viewer.staffId)) &&
    !oversees(o);
  const learnIds = docs.filter(learns).map((o) => o._id);
  const teachIds = docs.filter((o) => !learns(o)).map((o) => o._id);
  const [terms, intakes, faculty, courses, students, planned, lessonsOf] = await Promise.all([
    Term.find({ _id: { $in: docs.map((o) => o.termId) } }, { code: 1 }).lean(),
    Intake.find({ _id: { $in: docs.flatMap((o) => o.intakeId ?? []) } }, { name: 1 }).lean(),
    User.find({ _id: { $in: docs.flatMap((o) => o.facultyIds) } }, { name: 1 }).lean(),
    Course.find({ _id: { $in: docs.map((o) => o.courseId) } }, { code: 1, title: 1 }).lean(),
    Enrollment.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { offeringId: { $in: teachIds }, status: 'active' } },
      { $group: { _id: '$offeringId', count: { $sum: 1 } } },
    ]),
    Offering.distinct('_id', { _id: { $in: teachIds }, 'plan.publishedAt': { $ne: null } }),
    lessonCounts(learnIds, viewer.id),
  ]);
  const termCodes = new Map(terms.map((t) => [String(t._id), t.code]));
  const batchOf = new Map(intakes.map((b) => [String(b._id), b.name]));
  const names = new Map(faculty.map((f) => [String(f._id), f.name]));
  const courseOf = new Map(courses.map((c) => [String(c._id), c]));
  const studentsOf = new Map(students.map((e) => [String(e._id), e.count]));
  const planPublished = new Set(planned.map(String));
  return {
    rows: docs.map((o): MyOfferingRow => {
      const id = String(o._id);
      const course = courseOf.get(String(o.courseId));
      const lessons = lessonsOf.get(id);
      return {
        id,
        title: o.title,
        code: course?.code ?? '',
        courseTitle: course?.title ?? o.title,
        credits: { theory: o.credits.theory, practice: o.credits.practice, project: o.credits.project },
        batch: batchOf.get(String(o.intakeId)) ?? null,
        section: o.section ?? null,
        units: o.modules.length,
        coverKey: o.coverKey ?? null,
        termCode: termCodes.get(String(o.termId)) ?? '—',
        status: o.status,
        faculty: o.facultyIds.flatMap((fid) => names.get(String(fid)) ?? []),
        view: learns(o)
          ? {
              as: 'learner',
              completed: lessons?.completed ?? 0,
              published: lessons?.published ?? 0,
              videoSec: lessons?.videoSec ?? 0,
            }
          : { as: 'teacher', students: studentsOf.get(id) ?? 0, planPublished: planPublished.has(id) },
      };
    }),
    total,
  };
}

export type HomeSummary = {
  // What /courses lists; null when the viewer has no offering role, and for admins (their tiles count everything).
  myOfferings: number | null;
  // Active enrolments across the offerings the viewer teaches or oversees; null without faculty or hod.
  enrolments: number | null;
  // Home for a student: their active courses, the live classes they attended of those with attendance taken (in all
  // and per course, with whether the course's minimum is missed), and the lessons they completed or started of those
  // published in them.
  student: {
    courses: number;
    attended: number;
    held: number;
    attendance: { id: string; code: string; attended: number; held: number; short: boolean }[];
    completed: number;
    started: number;
    published: number;
  } | null;
  // Hand-ins waiting for marks, and those marked, across the published assessments of the classes the viewer teaches;
  // null without faculty.
  toGrade: number | null;
  graded: number | null;
  admin: {
    programs: number;
    courses: number;
    // Of the term Classes opens with, which `readiness` is about too.
    activeOfferings: number;
    // Members of the workspace, as People lists them: without those let in only by a test's link.
    users: number;
    // Members by role (a person with two roles counts in both).
    people: { id: string; name: string; count: number }[];
    // The classes of the term that runs, or is got ready, by their first gap; null while there are none, or for someone
    // who does not run them.
    readiness: ({ term: { id: string; name: string } } & OfferingNeeds) | null;
  } | null;
};

// What Home's rows call a class. Its full title ends in what tells two sections of one course apart, which a row cuts off,
// so the course stands on one line and its batch and section on the next.
export type ClassLabel = { course: string; group: string | null };

// Those of the classes the viewer teaches, assists in or takes now, by their ids. None without the academic structure,
// where a course is called by its title alone.
export async function listClassLabels(): Promise<Record<string, ClassLabel>> {
  const viewer = await requireViewer('member');
  if (!viewerHas(viewer, 'structure') || !viewerHas(viewer, 'courses')) return {};
  await db();
  const classes = await Offering.find(
    {
      $or: [
        { facultyIds: viewer.staffId, status: { $ne: 'completed' } },
        { assistantIds: viewer.staffId, status: { $ne: 'completed' } },
        { _id: { $in: await enrolledOfferingIds(viewer.id) }, status: 'active' },
      ],
    },
    { title: 1, courseId: 1, intakeId: 1, section: 1 },
  )
    .sort({ _id: -1 })
    .limit(200)
    .lean();
  const [courses, intakes] = await Promise.all([
    Course.find({ _id: { $in: classes.map((o) => o.courseId) } }, { code: 1, title: 1 }).lean(),
    Intake.find({ _id: { $in: classes.flatMap((o) => o.intakeId ?? []) } }, { name: 1 }).lean(),
  ]);
  const nameOf = new Map([
    ...courses.map((c): [string, string] => [String(c._id), [c.code, c.title].filter(Boolean).join(' · ')]),
    ...intakes.map((b): [string, string] => [String(b._id), b.name]),
  ]);
  return Object.fromEntries(
    classes.map((o): [string, ClassLabel] => [
      String(o._id),
      {
        course: nameOf.get(String(o.courseId)) ?? o.title,
        group: [nameOf.get(String(o.intakeId)), o.section].filter(Boolean).join(' ') || null,
      },
    ]),
  );
}

// M19 §6.4, §7.9: what the viewer does in this workspace, for Home and the menu: teaches or assists in a course, is
// enrolled in one, or has a test to take (M20b: given to them in any way, not only by a link). Read once per request.
export const getViewerFacts = cache(async (): Promise<{ teaches: boolean; learns: boolean; takesTests: boolean }> => {
  const viewer = await requireViewer('member');
  await db();
  const staff = new Types.ObjectId(viewer.staffId);
  const [teaches, learns, takesTests] = await Promise.all([
    // A student's session at an address teaches nothing (`staffId` is nobody's): no read for it.
    viewer.learner ? null : Offering.exists({ $or: [{ facultyIds: staff }, { assistantIds: staff }] }),
    // The list Home and My courses read anyway, once a request.
    enrolledOfferingIds(viewer.id),
    takesAnyTest(viewer),
  ]);
  return { teaches: Boolean(teaches), learns: learns.length > 0, takesTests: Boolean(takesTests) };
});

export async function getHomeSummary(): Promise<HomeSummary> {
  const viewer = await requireViewer('member');
  await db();
  // M20: a workspace without courses has none to count (its course permissions are gone with the module).
  const facts = viewerHas(viewer, 'courses')
    ? await getViewerFacts()
    : { teaches: false, learns: false, takesTests: false };
  // Whoever oversees or runs every course has the workspace's tiles instead of a count of their own.
  const seesAll = can(viewer, 'courses.manage', {}) || can(viewer, 'courses.view', {});
  const oversees = viewer.permissions.has('courses.view') || viewer.permissions.has('courses.manage');
  const [myOfferings, enrolments, student, marking, admin] = await Promise.all([
    !seesAll && (facts.teaches || facts.learns || oversees)
      ? Offering.countDocuments(await offeringScope(viewer))
      : null,
    facts.teaches || oversees
      ? Offering.find({ $or: await teachingScope(viewer) }, { _id: 1 })
          .lean()
          .then((taught) =>
            Enrollment.countDocuments({ offeringId: { $in: taught.map((o) => o._id) }, status: 'active' }),
          )
      : null,
    facts.learns ? studentSummary(viewer.id) : null,
    facts.teaches && viewerHas(viewer, 'assessments') ? handIns(viewer.id) : null,
    viewer.permissions.has('workspace.settings') ? adminSummary(viewer) : null,
  ]);
  return {
    myOfferings,
    enrolments,
    student,
    toGrade: marking?.toGrade ?? null,
    graded: marking?.graded ?? null,
    admin,
  };
}

async function studentSummary(studentId: string): Promise<NonNullable<HomeSummary['student']>> {
  const active = await Offering.find(
    { _id: { $in: await enrolledOfferingIds(studentId) }, status: 'active' },
    { courseId: 1, category: 1 },
  ).lean();
  const offeringId = { $in: active.map((o) => o._id) };
  const [marked, published, completed, started, courses, { minPct }] = await Promise.all([
    Attendance.aggregate<{ _id: Types.ObjectId; attended: number; held: number }>([
      { $match: { offeringId, studentId: new Types.ObjectId(studentId), status: { $in: ['present', 'absent'] } } },
      {
        $group: {
          _id: '$offeringId',
          held: { $sum: 1 },
          attended: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
        },
      },
    ]),
    Lesson.countDocuments({ offeringId, published: true }),
    LessonProgress.countDocuments({ offeringId, studentId, completedAt: { $ne: null } }),
    LessonProgress.countDocuments({ offeringId, studentId, completedAt: null }),
    Course.find({ _id: { $in: active.map((o) => o.courseId) } }, { code: 1 }).lean(),
    getSettings('attendanceRule'),
  ]);
  const codeOf = new Map(courses.map((c) => [String(c._id), c.code]));
  const markedOf = new Map(marked.map((row) => [String(row._id), row]));
  // The minimum is as on the People tab; a skill course counts lessons, not live classes (SKL-04), so it has none.
  const attendance = active
    .flatMap((o) => {
      const row = markedOf.get(String(o._id));
      if (!row) return [];
      return [
        {
          id: String(o._id),
          code: codeOf.get(String(o.courseId)) ?? '',
          attended: row.attended,
          held: row.held,
          short: o.category !== 'skill' && shortOfAttendance(row.attended, row.held, minPct),
        },
      ];
    })
    .sort((a, b) => a.code.localeCompare(b.code));
  return {
    courses: active.length,
    attended: marked.reduce((sum, row) => sum + row.attended, 0),
    held: marked.reduce((sum, row) => sum + row.held, 0),
    attendance,
    completed,
    started,
    published,
  };
}

async function handIns(facultyId: string): Promise<{ toGrade: number; graded: number }> {
  const offerings = await Offering.find(
    { $or: [{ facultyIds: facultyId }, { assistantIds: facultyId }], status: { $ne: 'completed' } },
    { _id: 1 },
  )
    .limit(100)
    .lean();
  const published = await Assessment.find(
    { offeringId: { $in: offerings.map((o) => o._id) }, status: 'published' },
    { _id: 1 },
  )
    .limit(100 * ASSESSMENT_LIMITS.perOffering)
    .lean();
  // One count per status on the { assessmentId, status, submittedAt } index.
  const counts =
    published.length === 0
      ? []
      : await Submission.aggregate<{ _id: 'submitted' | 'graded'; n: number }>([
          { $match: { assessmentId: { $in: published.map((a) => a._id) }, status: { $in: ['submitted', 'graded'] } } },
          { $group: { _id: '$status', n: { $sum: 1 } } },
        ]);
  const of = (status: 'submitted' | 'graded') => counts.find((row) => row._id === status)?.n ?? 0;
  return { toGrade: of('submitted'), graded: of('graded') };
}

async function adminSummary(viewer: Viewer): Promise<NonNullable<HomeSummary['admin']>> {
  const [programs, courses, users, roles, { term }] = await Promise.all([
    Program.countDocuments({ status: 'active' }),
    Course.countDocuments(),
    Membership.countDocuments({ candidate: false }),
    Role.find({}, { name: 1 }).sort({ _id: 1 }).limit(40).lean(),
    termChoices(undefined, true),
  ]);
  const [activeOfferings, people, needs] = await Promise.all([
    term ? Offering.countDocuments({ termId: term._id, status: 'active' }) : 0,
    // Each a count on the { workspaceId, roleIds } index.
    Promise.all(
      roles.map(async (r) => ({
        id: String(r._id),
        name: r.name,
        count: await Membership.countDocuments({ roleIds: r._id }),
      })),
    ),
    term && viewer.permissions.has('courses.manage') ? offeringNeeds(term._id) : null,
  ]);
  const classes = needs ? Object.values(needs.counts).reduce((sum, n) => sum + n, 0) : 0;
  return {
    programs,
    courses,
    activeOfferings,
    users,
    people,
    readiness: term && needs && classes > 0 ? { term: { id: String(term._id), name: term.name }, ...needs } : null,
  };
}

export type Classroom = {
  id: string;
  title: string;
  status: Status;
  category: 'ugc' | 'skill';
  termName: string;
  code: string;
  courseTitle: string;
  // M24: a university's batch, and its section when the class has only that one.
  batch: string | null;
  section: string | null;
  credits: { theory: number; practice: number; project: number };
  coverKey: string | null;
  // The offering's teachers; `coordinator` marks the one who keeps the catalogue course (the People tab's staff card).
  faculty: { id: string; name: string; email: string | null; coordinator: boolean }[];
  // M14 (ROL-04): the offering's teaching assistants.
  assistants: { id: string; name: string; email: string | null }[];
  access: ContentAccess;
  // Whoever teaches or runs the offering changes enrolment, the plan, the cover and its teaching assistants; whoever
  // oversees it only looks, and a teaching assistant (`access` assist) does the day-to-day work but not these.
  canTeach: boolean;
  // The header's chips: a student counts only published lessons (M03b).
  // `quizzes` are among the lessons. `published` and `drafts` are what the course checklist counts; 0 for a student.
  stats: {
    modules: number;
    lessons: number;
    quizzes: number;
    videoSec: number;
    students: number;
    published: number;
    drafts: number;
  };
};

// M18 T2: what the header shows beside the offering's own fields, the same for whoever asks, so it is cached.
// The ids come from the offering, which is read for every request, so a change of teachers asks under a new key. The
// tags expire the rest: the count of students (`classroom`), the lesson totals (`content`), the course's code and title
// (`course`), the term's name and the batch's (`structure`). A person's name changes only by an import, and shows after
// the entry's life.
async function readClassroomFacts(
  workspaceId: string,
  offeringId: string,
  // Neither a term nor a batch for a course made from its title.
  termId: string | null,
  intakeId: string | null,
  courseId: string,
  facultyIds: string[],
  assistantIds: string[],
) {
  'use cache';
  cacheLife('facts');
  cacheTag(
    cacheTags.classroom(offeringId),
    cacheTags.content(offeringId),
    cacheTags.course(courseId),
    cacheTags.structure(workspaceId),
  );
  await db();
  return withWorkspace(workspaceId, () =>
    classroomFacts(offeringId, termId, intakeId, courseId, facultyIds, assistantIds),
  );
}

type LessonTotals = {
  count: number;
  videoSec: number;
  published: number;
  publishedVideoSec: number;
  quizzes: number;
  publishedQuizzes: number;
};

async function classroomFacts(
  offeringId: string,
  termId: string | null,
  intakeId: string | null,
  courseId: string,
  facultyIds: string[],
  assistantIds: string[],
) {
  const [term, intake, course, faculty, assistants, lessonTotals, students] = await Promise.all([
    termId ? Term.findById(termId, { name: 1 }).lean() : null,
    intakeId ? Intake.findById(intakeId, { name: 1 }).lean() : null,
    Course.findById(courseId, { code: 1, title: 1, coordinatorId: 1 }).lean(),
    User.find({ _id: { $in: facultyIds } }, { name: 1, email: 1 }).lean(),
    User.find({ _id: { $in: assistantIds } }, { name: 1, email: 1 })
      .sort({ name: 1 })
      .lean(),
    // Both counts in one pass: which one the header shows depends on the viewer's access.
    Lesson.aggregate<LessonTotals>([
      { $match: { offeringId: new Types.ObjectId(offeringId) } },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          videoSec: { $sum: '$durationSec' },
          published: { $sum: { $cond: ['$published', 1, 0] } },
          publishedVideoSec: { $sum: { $cond: ['$published', '$durationSec', 0] } },
          quizzes: { $sum: { $cond: [{ $eq: ['$kind', 'quiz'] }, 1, 0] } },
          publishedQuizzes: { $sum: { $cond: [{ $and: ['$published', { $eq: ['$kind', 'quiz'] }] }, 1, 0] } },
        },
      },
    ]),
    Enrollment.countDocuments({ offeringId, status: 'active' }),
  ]);
  const person = (u: { _id: Types.ObjectId; name: string; email?: string | null }) => ({
    id: String(u._id),
    name: u.name,
    email: u.email ?? null,
  });
  const totals = lessonTotals[0];
  return {
    termName: term?.name ?? null,
    batch: intake?.name ?? null,
    code: course?.code ?? null,
    courseTitle: course?.title ?? null,
    coordinatorId: course?.coordinatorId ? String(course.coordinatorId) : null,
    faculty: faculty.map(person),
    assistants: assistants.map(person),
    lessons: { count: totals?.count ?? 0, quizzes: totals?.quizzes ?? 0, videoSec: totals?.videoSec ?? 0 },
    publishedLessons: {
      count: totals?.published ?? 0,
      quizzes: totals?.publishedQuizzes ?? 0,
      videoSec: totals?.publishedVideoSec ?? 0,
    },
    students,
  };
}

// M18: two trips deep. The viewer and the offering are read side by side; then the access check runs beside the
// header's facts, which do not depend on it, and a refused viewer gets none of them (the check rejects the lot).
export const getClassroom = cache(async (offeringId: string): Promise<Classroom> => {
  const [viewer, offering] = await Promise.all([requireViewer('member'), offeringFacts(offeringId)]);
  if (!offering) notFound();
  const [access, facts] = await Promise.all([
    contentAccess(viewer, offeringId),
    readClassroomFacts(
      await workspaceInScope(),
      String(offering._id),
      offering.termId ? String(offering.termId) : null,
      offering.intakeId ? String(offering.intakeId) : null,
      String(offering.courseId),
      offering.facultyIds.map(String),
      (offering.assistantIds ?? []).map(String),
    ),
  ]);
  const learn = access === 'learn';
  const lessons = learn ? facts.publishedLessons : facts.lessons;
  const { publishedLessons: out } = facts;
  return {
    id: String(offering._id),
    title: offering.title,
    status: offering.status,
    category: offering.category,
    termName: facts.termName ?? '—',
    code: facts.code ?? '',
    courseTitle: facts.courseTitle ?? offering.title,
    batch: facts.batch,
    section: offering.section ?? null,
    credits: {
      theory: offering.credits.theory,
      practice: offering.credits.practice,
      project: offering.credits.project,
    },
    coverKey: offering.coverKey ?? null,
    faculty: facts.faculty.map((f) => ({ ...f, coordinator: f.id === facts.coordinatorId })),
    assistants: facts.assistants,
    access,
    canTeach: leads(access),
    stats: {
      modules: offering.modules.length,
      lessons: lessons.count,
      quizzes: lessons.quizzes,
      videoSec: lessons.videoSec,
      // M20: whoever only builds the course is told nothing of its people.
      students: access === 'build' ? 0 : facts.students,
      published: learn ? 0 : out.count,
      drafts: learn ? 0 : facts.lessons.count - facts.lessons.quizzes - (out.count - out.quizzes),
    },
  };
});

export type PlanRequestRow = { id: string; title: string };

// CRS-06, T10: the faculty home's "publish your plan" list, active offerings the viewer teaches without a plan.
export async function listPlanRequests(): Promise<PlanRequestRow[]> {
  const viewer = await requireViewer('member');
  if (!(await hasModule('structure'))) return [];
  await db();
  const docs = await Offering.find(
    { facultyIds: viewer.staffId, status: 'active', 'plan.publishedAt': null },
    { title: 1 },
  )
    .sort({ _id: -1 })
    .limit(6)
    .lean();
  return docs.map((doc) => ({ id: String(doc._id), title: doc.title }));
}

// `day` is the IST date (YYYY-MM-DD) for the date input; `past` lets the Overview mark the next session.
export type CalendarRow = {
  id: string;
  date: Date;
  day: string;
  topic: string;
  coIds: string[];
  kind: (typeof SESSION_KINDS)[number] | null;
  past: boolean;
};

export type CoursePlan = {
  offeringId: string;
  title: string;
  doc: RichTextDoc | null;
  calendar: CalendarRow[];
  cos: { id: string; code: string; statement: string }[];
  // Sessions in the catalogue course's session plan: the plan page offers to fill the calendar from them.
  sessionPlan: number;
  version: number;
  publishedAt: Date | null;
  changedAt: Date | null;
  students: number;
};

// The plan as saved. Students see it once a version is published (T7); the plan page is for those who teach.
async function readPlan(offeringId: string): Promise<CoursePlan> {
  await db();
  const offering = await Offering.findById(offeringId, { title: 1, courseId: 1, plan: 1, calendar: 1 }).lean();
  if (!offering) notFound();
  const today = istDayKey(new Date());
  const [course, students] = await Promise.all([
    Course.findById(offering.courseId, { cos: 1, sessionPlan: 1 }).lean(),
    Enrollment.countDocuments({ offeringId, status: 'active' }),
  ]);
  return {
    offeringId,
    title: offering.title,
    doc: offering.plan.doc ? RichTextDoc.parse(offering.plan.doc) : null,
    calendar: offering.calendar.map((row) => ({
      id: String(row._id),
      date: row.date,
      topic: row.topic,
      coIds: row.coIds.map(String),
      kind: row.kind ?? null,
      day: istDayKey(row.date),
      past: istDayKey(row.date) < today,
    })),
    cos: course?.cos.map((co) => ({ id: String(co._id), code: co.code, statement: co.statement })) ?? [],
    sessionPlan: course?.sessionPlan.length ?? 0,
    version: offering.plan.version,
    publishedAt: offering.plan.publishedAt ?? null,
    changedAt: offering.plan.changedAt ?? null,
    students,
  };
}

// The Course plan tab for every role (M03b): teachers and admins edit it; a head of department reads it as saved;
// a student reads it once a version is published (null before).
export async function getPlanView(offeringId: string): Promise<{ plan: CoursePlan | null; canTeach: boolean }> {
  const viewer = await requireViewer('member');
  await requireModule('structure');
  const access = await offeringAccess(viewer, offeringId);
  const plan = await readPlan(offeringId);
  if (access === 'learn' && !plan.publishedAt) return { plan: null, canTeach: false };
  return { plan, canTeach: leads(access) };
}

export type SetupStep = { done: boolean; detail: string };
// The first step, the catalogue course itself, comes from its readiness checklist (getOfferingCourse).
export type CourseSetup = {
  plan: SetupStep;
  calendar: SetupStep;
  published: SetupStep;
  content: SetupStep;
};

// M20 (SMP-02): what a course made from its title still needs before students can open it, for whoever teaches, assists
// in or oversees it; nothing for a learner, and nothing where the academic structure keeps its own checklist. A step is
// a lesson that is published, or goes live with the course: the cached lesson tree the Lessons tab reads, and one count
// of the students.
export async function getCourseChecklist(offeringId: string): Promise<CourseChecklist | null> {
  const viewer = await requireViewer('member');
  if (viewerHas(viewer, 'structure')) return null;
  if ((await offeringAccess(viewer, offeringId)) === 'learn') return null;
  await db();
  const [offering, content, activeStudents] = await Promise.all([
    offeringFacts(offeringId),
    getContent(offeringId),
    Enrollment.countDocuments({ offeringId, status: 'active' }),
  ]);
  if (!offering) notFound();
  const lessons = content.modules.flatMap((m) => m.lessons);
  // M21 (J1 step 1): whoever may sell the course also sees how its page stands.
  const page = content.canSell
    ? await Listing.findOne({ itemId: offering.courseId }, { status: 1, summary: 1 }).lean()
    : null;
  return courseChecklist({
    published: lessons.filter((lesson) => lesson.published).length,
    drafts: lessons.filter((lesson) => !lesson.published && lesson.kind !== 'quiz').length,
    activeStudents,
    status: offering.status,
    selling: content.canSell
      ? {
          priced: page !== null,
          summary: Boolean(page?.summary),
          previews: lessons.filter((lesson) => lesson.preview && lesson.published).length,
          onSale: page?.status === 'published',
        }
      : null,
  });
}

export type CourseNumbers = {
  students: number;
  joinedThisWeek: number;
  // Students in the course at the end of each of the last 12 weeks, this one last.
  weeks: number[];
  learnedThisWeek: number;
  finished: number;
};

const WEEK_MS = 7 * 86_400_000;

// Finished at some moment, asked as a range, so that the index of those who finished answers it.
const FINISHED = { $gt: new Date(0) };

// M20 (SMP-03): a published course's numbers on its Overview, for whoever teaches, assists in or oversees it; nothing
// for a learner. A week starts on Monday, and who learned in it is read where Home reads it, so the two agree.
export async function getCourseNumbers(offeringId: string): Promise<CourseNumbers | null> {
  const viewer = await requireViewer('member');
  if ((await offeringAccess(viewer, offeringId)) === 'learn') return null;
  await db();
  const monday = istWeekStart(istDayKey(new Date()));
  const run = new Types.ObjectId(offeringId);
  const active = { offeringId: run, status: 'active' as const };
  const weeksBefore = { $ceil: { $divide: [{ $subtract: [istDateToDate(monday), '$createdAt'] }, WEEK_MS] } };
  const [joined, finished, learned] = await Promise.all([
    // How many weeks ago each of today's students joined: 0 for this week, 12 for that or longer.
    Enrollment.aggregate<{ _id: number; n: number }>([
      { $match: active },
      { $group: { _id: { $min: [{ $max: [weeksBefore, 0] }, 12] }, n: { $sum: 1 } } },
    ]),
    Enrollment.countDocuments({ ...active, completedAt: FINISHED }),
    learnedThisWeek(offeringId),
  ]);
  const ago = (weeks: number) => joined.find((j) => j._id === weeks)?.n ?? 0;
  const students = joined.reduce((sum, j) => sum + j.n, 0);
  // Back from this week: the end of each week before had fewer, by those who joined in the week after it.
  const weeks = [students];
  for (let i = 0; i < 11; i++) weeks.unshift((weeks[0] ?? 0) - ago(i));
  return { students, joinedThisWeek: ago(0), weeks, learnedThisWeek: learned, finished };
}

type StepsDone = { done: number; watchedSec: number; last: Date | null };

// Each of these students' published steps done, minutes watched and last activity in the course: one count each.
async function stepsDone(
  offeringId: string,
  studentIds: Types.ObjectId[],
  published: Types.ObjectId[],
): Promise<Map<string, StepsDone>> {
  const rows = await LessonProgress.aggregate<StepsDone & { _id: Types.ObjectId }>([
    { $match: { offeringId: new Types.ObjectId(offeringId), studentId: { $in: studentIds } } },
    {
      $group: {
        _id: '$studentId',
        done: {
          $sum: { $cond: [{ $and: [{ $gt: ['$completedAt', null] }, { $in: ['$lessonId', published] }] }, 1, 0] },
        },
        watchedSec: { $sum: '$watchedSec' },
        last: { $max: '$updatedAt' },
      },
    },
  ]);
  return new Map(rows.map((row) => [String(row._id), row]));
}

// How many students the progress file reads at a time.
const FILE_PAGE = 1_000;

// M20 (SMP-09): the progress file, for whoever teaches, assists in or oversees the course; nothing for a learner. Every
// student of the run, dropped ones included, a part at a time (M23): each part is four reads, of the enrolments, the
// students' names here, and one count of done steps and last activity per student. A run of one part is in the order of
// names, a longer one in the order its students joined. `parts` runs while the file is being sent, after the request's
// own work, so it names its workspace.
export async function readProgressRows(offeringId: string): Promise<{
  title: string;
  rollNo: boolean;
  students: number;
  parts: () => AsyncGenerator<CourseProgressRow[]>;
} | null> {
  const viewer = await requireViewer('member');
  const access = await offeringAccess(viewer, offeringId);
  if (access === 'learn') return null;
  await db();
  const workspaceId = await workspaceInScope();
  const everyone = { offeringId, status: { $in: ENROLMENT_STATUSES } };
  const [offering, students, steps] = await Promise.all([
    offeringFacts(offeringId),
    Enrollment.countDocuments(everyone),
    Lesson.find({ offeringId, published: true }, { _id: 1 }).limit(MAX_LESSONS).lean(),
  ]);
  if (!offering) notFound();
  const published = steps.map((step) => step._id);
  const part = async (after: Types.ObjectId) => {
    const enrolments = await Enrollment.find(
      { ...everyone, _id: { $gt: after } },
      { studentId: 1, status: 1, createdAt: 1, completedAt: 1 },
    )
      .sort({ _id: 1 })
      .limit(FILE_PAGE)
      .lean();
    const ids = enrolments.map((e) => e.studentId);
    const [people, activityOf] = await Promise.all([
      Membership.find({ userId: { $in: ids } }, { userId: 1, name: 1, email: 1, rollNo: 1 }).lean(),
      stepsDone(offeringId, ids, published),
    ]);
    const personOf = new Map(people.map((p) => [String(p.userId), p]));
    const rows = enrolments.map((e): CourseProgressRow => {
      const person = personOf.get(String(e.studentId));
      const own = activityOf.get(String(e.studentId));
      return {
        name: person?.name ?? '',
        email: person?.email ?? null,
        rollNo: person?.rollNo ?? null,
        status: e.status,
        joinedAt: e.createdAt,
        progress: progressOf(own?.done ?? 0, steps.length),
        completedAt: e.completedAt ?? null,
        lastActiveAt: own?.last ?? null,
      };
    });
    return { rows, last: enrolments.at(-1)?._id };
  };
  return {
    title: offering.title,
    rollNo: viewerHas(viewer, 'structure'),
    students,
    parts: async function* () {
      for (let after = NO_ID; ;) {
        const { rows, last } = await withWorkspace(workspaceId, () => part(after));
        yield students > FILE_PAGE ? rows : rows.sort((a, b) => a.name.localeCompare(b.name, 'en'));
        if (!last || rows.length < FILE_PAGE) return;
        after = last;
      }
    },
  };
}

// The teacher's checklist on Overview: what students need before and while the course runs, in order.
export async function getCourseSetup(offeringId: string): Promise<CourseSetup | null> {
  const viewer = await requireViewer('member');
  if (!(await hasModule('structure'))) return null;
  if ((await offeringAccess(viewer, offeringId)) === 'learn') return null;
  await db();
  const offering = await Offering.findById(offeringId, { plan: 1, 'calendar._id': 1 }).lean();
  if (!offering) notFound();
  const [lessons, published] = await Promise.all([
    Lesson.countDocuments({ offeringId }),
    Lesson.countDocuments({ offeringId, published: true }),
  ]);
  const sessions = offering.calendar.length;
  return {
    plan: { done: Boolean(offering.plan.doc), detail: offering.plan.doc ? 'Written' : 'Not written yet' },
    calendar: {
      done: sessions > 0,
      detail: sessions === 0 ? 'No sessions yet' : `${sessions} session${sessions === 1 ? '' : 's'}`,
    },
    published: {
      done: Boolean(offering.plan.publishedAt),
      detail: offering.plan.publishedAt
        ? `Version ${offering.plan.version}, ${formatDate(offering.plan.publishedAt)}`
        : 'Students have not received it',
    },
    content: {
      done: published > 0,
      detail:
        lessons === 0 ? 'No lessons yet' : `${published} of ${lessons} lesson${lessons === 1 ? '' : 's'} published`,
    },
  };
}

export type RosterRow = {
  // The enrolment.
  id: string;
  studentId: string;
  // Only with the academic structure.
  rollNo: string | null;
  name: string;
  // The e-mail, or the ID of a student without one (contactOf).
  contact: string;
  // Finished: still in the course, and every step was done once.
  status: 'active' | 'finished' | 'dropped';
  // Published steps done.
  progress: { done: number; total: number };
  // The last IST day with any activity; null before the first.
  lastActiveDay: string | null;
  // Finished live classes the student attended (ATT-02); null on a skill course, which counts lessons instead (SKL-02).
  live: { attended: number; held: number; pct: number | null } | null;
  // The nightly snapshot (ENG-02); null before the first.
  engagement: EngagementSnapshot | null;
};

export type RosterFilter = {
  q?: string;
  // `active`: in the course, whether or not they finished it.
  status?: 'active' | 'finished' | 'dropped';
  band?: EngagementBand;
  trend?: EngagementTrend;
  // Roll number, or name where there is none (the default), or the lowest engagement score first.
  sort?: 'engagement';
};

export type Roster = {
  rows: RosterRow[];
  // Students matching the filter.
  total: number;
  // The whole class, whatever the filter. `short` counts active students under the minimum attendance (credit
  // offerings; null for skill ones).
  counts: {
    active: number;
    finished: number;
    dropped: number;
    learnedThisWeek: number;
    short: number | null;
    lowEngagement: number;
  };
  minPct: number | null;
  // When the snapshot was last worked out (null before the first), and the days it looks at.
  engagementAt: Date | null;
  engagementDays: number;
};

// The later of the last day with activity and the day of the last step touched.
const lastDay = (day: string | null | undefined, step: Date | null | undefined): string | null => {
  const days = [day, step && istDayKey(step)].filter((d): d is string => Boolean(d)).sort();
  return days.at(-1) ?? null;
};

const enrolmentStatus = (e: { status: 'active' | 'dropped'; completedAt?: Date | null }): RosterRow['status'] =>
  e.status === 'active' && e.completedAt ? 'finished' : e.status;

// How many did anything in the course since Monday, Indian time.
async function learnedThisWeek(offeringId: string): Promise<number> {
  const [learned] = await EngagementDaily.aggregate<{ n: number }>([
    {
      $match: {
        offeringId: new Types.ObjectId(offeringId),
        day: { $gte: istWeekStart(istDayKey(new Date())) },
      },
    },
    { $group: { _id: '$studentId' } },
    { $count: 'n' },
  ]);
  return learned?.n ?? 0;
}

// A page's published steps, and what each of its students did of them and when they were last active.
async function activityOf(offeringId: string, studentIds: Types.ObjectId[]) {
  const [published, lastActive] = await Promise.all([
    Lesson.find({ offeringId, published: true }, { _id: 1 }).limit(MAX_LESSONS).lean(),
    EngagementDaily.aggregate<{ _id: Types.ObjectId; day: string }>([
      { $match: { offeringId: new Types.ObjectId(offeringId), studentId: { $in: studentIds } } },
      { $group: { _id: '$studentId', day: { $max: '$day' } } },
    ]),
  ]);
  const done = await stepsDone(
    offeringId,
    studentIds,
    published.map((step) => step._id),
  );
  const dayOf = new Map(lastActive.map((row) => [String(row._id), row.day]));
  return (studentId: Types.ObjectId) => {
    const own = done.get(String(studentId));
    return {
      progress: { done: own?.done ?? 0, total: published.length },
      lastActiveDay: lastDay(dayOf.get(String(studentId)), own?.last),
    };
  };
}

// The most people a search in a large run looks at, those who match best first.
const SEARCH_CAP = 2_000;

// M23 (INS-01): the roster of a run of more than MAX_ENROLLMENTS students, whose workspace therefore has none of the
// modules that read a whole class: no attendance, no engagement. The database pages it, the latest to join first, and
// counts it. A word is looked up as People looks it up: whole words of a name, an e-mail in full, an ID; those who
// match best come first, as thousands may share one of the words.
async function largeRoster(offeringId: string, page: number, { q, status }: RosterFilter): Promise<Roster> {
  const word = q?.trim();
  const found = word
    ? await Membership.find(word.includes('@') ? { email: word.toLowerCase() } : { $text: { $search: word } }, {
        userId: 1,
      })
        .sort(word.includes('@') ? { _id: -1 } : { score: { $meta: 'textScore' }, _id: -1 })
        .limit(SEARCH_CAP)
        .lean()
    : null;
  const matching = {
    offeringId,
    status: status === 'dropped' ? status : status ? ('active' as const) : { $in: ENROLMENT_STATUSES },
    ...(status === 'finished' && { completedAt: FINISHED }),
    ...(found && { studentId: { $in: found.map((member) => member.userId) } }),
  };
  const from = (page - 1) * pageSize;
  const listed = Enrollment.find(matching, { studentId: 1, status: 1, completedAt: 1 });
  const place = new Map(found?.map((member, i) => [String(member.userId), i]));
  const placeOf = (enrolment: { studentId: Types.ObjectId }) => place.get(String(enrolment.studentId)) ?? SEARCH_CAP;
  const [enrolments, total, active, finished, dropped, learned] = await Promise.all([
    found
      ? listed.lean().then((all) => all.sort((a, b) => placeOf(a) - placeOf(b)).slice(from, from + pageSize))
      : listed.sort({ _id: -1 }).skip(from).limit(pageSize).lean(),
    Enrollment.countDocuments(matching),
    Enrollment.countDocuments({ offeringId, status: 'active' }),
    Enrollment.countDocuments({ offeringId, status: 'active', completedAt: FINISHED }),
    Enrollment.countDocuments({ offeringId, status: 'dropped' }),
    learnedThisWeek(offeringId),
  ]);
  const studentIds = enrolments.map((e) => e.studentId);
  const [members, activity] = await Promise.all([
    Membership.find({ userId: { $in: studentIds } }, { userId: 1, name: 1, email: 1, loginId: 1 }).lean(),
    activityOf(offeringId, studentIds),
  ]);
  const personOf = new Map(members.map((member) => [String(member.userId), member]));
  return {
    rows: enrolments.flatMap((enrolment) => {
      const person = personOf.get(String(enrolment.studentId));
      if (!person) return [];
      return [
        {
          id: String(enrolment._id),
          studentId: String(enrolment.studentId),
          rollNo: null,
          name: person.name,
          contact: contactOf(person),
          status: enrolmentStatus(enrolment),
          ...activity(enrolment.studentId),
          live: null,
          engagement: null,
        },
      ];
    }),
    total,
    engagementAt: null,
    engagementDays: 0,
    counts: { active, finished, dropped, learnedThisWeek: learned, lowEngagement: 0, short: null },
    minPct: null,
  };
}

// M03b T7: the roster by roll number, or by name where there is none, searched by roll number or email (from the start) or name (anywhere), and
// filtered by status. A run of at most MAX_ENROLLMENTS students (A-83) is read whole and the search runs on that
// bounded set (users by _id); the page then reads only its own rows' lesson progress. A larger one: `largeRoster`.
export async function listRoster(offeringId: string, page: number, filter: RosterFilter = {}): Promise<Roster> {
  const viewer = await requireViewer('member');
  await db();
  // M18: the access check beside the two reads that do not depend on it; a refused viewer gets neither (the check
  // rejects the lot). An id that is not one fails the check and must not reach the reads, which would throw on it.
  const known = isValidObjectId(offeringId);
  const [access, offering, enrolments] = await Promise.all([
    offeringAccess(viewer, offeringId),
    known ? Offering.findById(offeringId, { category: 1 }).lean() : null,
    known
      ? Enrollment.find({ offeringId }, { studentId: 1, status: 1, completedAt: 1, engagement: 1 })
          .limit(MAX_ENROLLMENTS + 1)
          .lean()
      : [],
  ]);
  if (access === 'learn' || !offering) notFound();
  if (enrolments.length > MAX_ENROLLMENTS) return largeRoster(offeringId, page, filter);
  const skill = offering.category === 'skill';
  const shown = enrolments.filter(
    (e) =>
      (!filter.status || filter.status === e.status || filter.status === enrolmentStatus(e)) &&
      (!filter.band || e.engagement?.band === filter.band) &&
      (!filter.trend || e.engagement?.trend === filter.trend),
  );
  const byRoll = viewerHas(viewer, 'structure');
  const order: Record<string, 1> = byRoll ? { rollNo: 1, _id: 1 } : { name: 1, _id: 1 };
  const enrolmentOf = new Map(shown.map((e) => [String(e.studentId), e]));
  const q = filter.q?.trim();
  const memberFilter = {
    userId: { $in: shown.map((e) => e.studentId) },
    ...(q
      ? {
          $or: [
            ...(byRoll ? [{ rollNo: { $regex: `^${escapeRegex(q)}`, $options: 'i' } }] : []),
            { loginId: { $regex: `^${escapeRegex(q)}`, $options: 'i' } },
            { email: { $regex: `^${escapeRegex(q)}`, $options: 'i' } },
            { name: { $regex: escapeRegex(q), $options: 'i' } },
          ],
        }
      : {}),
  };
  const projection = { userId: 1, name: 1, email: 1, rollNo: 1, loginId: 1 };
  const [students, total] =
    filter.sort === 'engagement'
      ? // M10 T4: the lowest score first, those without one last; the matching students are a bounded set (A-83).
        await Membership.find(memberFilter, { userId: 1, rollNo: 1 })
          .sort(order)
          .lean()
          .then(async (matching) => {
            // Scores run 0–100, so 101 sorts after every one.
            const scoreOf = (id: Types.ObjectId) => enrolmentOf.get(String(id))?.engagement?.score ?? 101;
            const ids = matching
              .map((m) => m.userId)
              .sort((a, b) => scoreOf(a) - scoreOf(b))
              .slice((page - 1) * pageSize, page * pageSize);
            const docs = new Map(
              (await Membership.find({ userId: { $in: ids } }, projection).lean()).map((m) => [
                String(m.userId),
                asPerson(m),
              ]),
            );
            return [ids.flatMap((id) => docs.get(String(id)) ?? []), matching.length] as const;
          })
      : await Promise.all([
          Membership.find(memberFilter, projection)
            .sort(order)
            .skip((page - 1) * pageSize)
            .limit(pageSize)
            .lean()
            .then((members) => members.map(asPerson)),
          Membership.countDocuments(memberFilter),
        ]);
  const studentIds = students.map((s) => s._id);
  // M03 T9: each student's finished classes (a row has a status once its class is finalized or marked, A-72), for the
  // whole class at once: the page's rows and the "below the minimum" tile (index offeringId, studentId).
  const liveRead = skill
    ? []
    : Attendance.aggregate<{ _id: Types.ObjectId; attended: number; held: number }>([
        { $match: { offeringId: new Types.ObjectId(offeringId), status: { $in: ['present', 'absent'] } } },
        {
          $group: {
            _id: '$studentId',
            attended: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
            held: { $sum: 1 },
          },
        },
      ]);
  // M18: the page's groups of figures are independent, so they are read together.
  const [activity, live, learned, rule] = await Promise.all([
    activityOf(offeringId, studentIds),
    liveRead,
    learnedThisWeek(offeringId),
    getSettings('attendanceRule'),
  ]);
  const liveById = new Map(live.map((row) => [String(row._id), row]));
  const minPct = skill ? null : rule.minPct;
  const active = enrolments.filter((e) => e.status === 'active');
  return {
    rows: students.flatMap((student) => {
      const enrolment = enrolmentOf.get(String(student._id));
      if (!enrolment) return [];
      const { attended = 0, held = 0 } = liveById.get(String(student._id)) ?? {};
      return [
        {
          id: String(enrolment._id),
          studentId: String(student._id),
          rollNo: byRoll ? (student.rollNo ?? '—') : null,
          name: student.name,
          contact: contactOf(student),
          status: enrolmentStatus(enrolment),
          ...activity(student._id),
          live: skill ? null : { attended, held, pct: attendancePct(attended, held) },
          engagement: readSnapshot(enrolment.engagement),
        },
      ];
    }),
    total,
    engagementAt: enrolments.reduce<Date | null>(
      (latest, e) => (e.engagement && (!latest || e.engagement.computedAt > latest) ? e.engagement.computedAt : latest),
      null,
    ),
    engagementDays: (await getSettings('engagement')).windowDays,
    counts: {
      active: active.length,
      finished: active.filter((e) => e.completedAt).length,
      dropped: enrolments.length - active.length,
      learnedThisWeek: learned,
      lowEngagement: active.filter((e) => e.engagement?.band === 'low').length,
      short:
        minPct === null
          ? null
          : active.filter((e) => {
              const row = liveById.get(String(e.studentId));
              return row !== undefined && shortOfAttendance(row.attended, row.held, minPct);
            }).length,
    },
    minPct,
  };
}

export type CourseStudent = Pick<
  RosterRow,
  'id' | 'studentId' | 'rollNo' | 'name' | 'contact' | 'status' | 'lastActiveDay' | 'engagement'
> & {
  joinedAt: Date;
  completedAt: Date | null;
  // The published steps in their order.
  steps: { id: string; title: string; kind: LessonKind; doneAt: Date | null }[];
  watchedMin: number;
  // Quizzes with an attempt, and the average of those whose results are out (SKL-02); null in a course without any.
  quizzes: { attempted: number; avgPct: number | null } | null;
};

// One student of a course in the side panel of its People tab, dropped ones too, for whoever sees the tab.
export async function getCourseStudent(offeringId: string, enrollmentId: string): Promise<CourseStudent> {
  const viewer = await requireViewer('member');
  if ((await offeringAccess(viewer, offeringId)) === 'learn') notFound();
  await db();
  const enrolment = await Enrollment.findOne({ _id: enrollmentId, offeringId }).lean();
  if (!enrolment) notFound();
  const { studentId } = enrolment;
  const [member, offering, lessons, progress, lastActive, quizzes] = await Promise.all([
    Membership.findOne({ userId: studentId }, { name: 1, email: 1, rollNo: 1, loginId: 1 }).lean(),
    Offering.findById(offeringId, { 'modules._id': 1, 'modules.order': 1 }).lean(),
    Lesson.find({ offeringId, published: true }, { title: 1, kind: 1, moduleId: 1, order: 1 })
      .limit(MAX_LESSONS)
      .lean(),
    LessonProgress.find({ offeringId, studentId }, { lessonId: 1, completedAt: 1, watchedSec: 1, updatedAt: 1 })
      .limit(MAX_LESSONS)
      .lean(),
    EngagementDaily.findOne({ offeringId, studentId }, { day: 1 }).sort({ day: -1 }).lean(),
    Assessment.find(
      { offeringId, mode: 'quiz', status: { $ne: 'draft' } },
      { status: 1, maxMarks: 1, attemptPolicy: 1 },
    )
      .limit(ASSESSMENT_LIMITS.perOffering)
      .lean(),
  ]);
  if (!member || !offering) notFound();
  const attempts =
    quizzes.length === 0
      ? []
      : await Submission.find(
          { assessmentId: { $in: quizzes.map((q) => q._id) }, studentId },
          { assessmentId: 1, attemptNo: 1, status: 1, total: 1 },
        ).lean();
  const progressOn = new Map(progress.map((p) => [String(p.lessonId), p]));
  const moduleOrder = new Map(offering.modules.map((m) => [String(m._id), m.order]));
  const at = (lesson: (typeof lessons)[number]) => moduleOrder.get(String(lesson.moduleId)) ?? Infinity;
  return {
    id: String(enrolment._id),
    studentId: String(studentId),
    rollNo: viewerHas(viewer, 'structure') ? (member.rollNo ?? '—') : null,
    name: member.name,
    contact: contactOf(member),
    status: enrolmentStatus(enrolment),
    joinedAt: enrolment.createdAt,
    completedAt: enrolment.completedAt ?? null,
    lastActiveDay: progress.reduce((day, p) => lastDay(day, p.updatedAt), lastActive?.day ?? null),
    engagement: readSnapshot(enrolment.engagement),
    steps: lessons
      .sort((a, b) => at(a) - at(b) || a.order - b.order)
      .map((lesson) => ({
        id: String(lesson._id),
        title: lesson.title,
        kind: lesson.kind,
        doneAt: progressOn.get(String(lesson._id))?.completedAt ?? null,
      })),
    watchedMin: Math.round(progress.reduce((sum, p) => sum + p.watchedSec, 0) / 60),
    quizzes:
      quizzes.length === 0
        ? null
        : {
            attempted: new Set(attempts.map((a) => String(a.assessmentId))).size,
            avgPct: quizAveragePct(
              quizzes
                .filter((q) => q.status === 'results_published')
                .map((q) => ({
                  counted: countedScore(
                    attempts.filter((a) => a.assessmentId.equals(q._id)),
                    q.attemptPolicy,
                  ),
                  maxMarks: q.maxMarks,
                })),
            ),
          },
  };
}

export type NextUp = {
  live: { id: string; title: string; start: Date; end: Date; status: 'scheduled' | 'live' } | null;
  // The next course-plan session on or after today; a student sees it once the plan is published.
  session: { date: Date; topic: string; cos: string[] } | null;
};

// The Overview's "Up next" (M03b): one indexed read of the next class, and the calendar, stored in date order.
export async function getNextUp(offeringId: string): Promise<NextUp> {
  const viewer = await requireViewer('member');
  const access = await offeringAccess(viewer, offeringId);
  await db();
  const now = new Date();
  const today = istDateToDate(istDayKey(now));
  const [live, offering] = await Promise.all([
    LiveSession.findOne(
      { offeringId, status: { $in: ['scheduled', 'live'] }, scheduledEnd: { $gte: now } },
      { title: 1, scheduledStart: 1, scheduledEnd: 1, status: 1 },
    )
      .sort({ scheduledStart: 1 })
      .lean(),
    Offering.findById(offeringId, { calendar: 1, courseId: 1, 'plan.publishedAt': 1 }).lean(),
  ]);
  // A student sees the calendar once the plan is published. Offerings saved without a plan have none (a lean read
  // applies no default).
  const published = access !== 'learn' || Boolean(offering?.plan?.publishedAt);
  const row = published ? offering?.calendar.find((r) => r.date >= today) : undefined;
  const course = row?.coIds.length
    ? await Course.findById(offering?.courseId, { 'cos._id': 1, 'cos.code': 1 }).lean()
    : null;
  const codes = new Map(course?.cos.map((co) => [String(co._id), co.code]));
  return {
    live:
      live && (live.status === 'scheduled' || live.status === 'live')
        ? {
            id: String(live._id),
            title: live.title,
            start: live.scheduledStart,
            end: live.scheduledEnd,
            status: live.status,
          }
        : null,
    session: row
      ? { date: row.date, topic: row.topic, cos: row.coIds.flatMap((id) => codes.get(String(id)) ?? []) }
      : null,
  };
}

export type ClassProgress = {
  students: number;
  published: number;
  // Students by share of the published lessons finished: under 25%, 25–50%, 50–75%, 75% and more.
  buckets: [number, number, number, number];
  averagePct: number;
  notStarted: number;
  // Present over marked, across the finalized live classes; null before the first one.
  attendancePct: number | null;
};

// "How the class is doing" on a teacher's Overview (M03b). Bounded by the offering's students and lessons.
export async function getClassProgress(offeringId: string): Promise<ClassProgress | null> {
  const viewer = await requireViewer('member');
  if ((await offeringAccess(viewer, offeringId)) === 'learn') return null;
  await db();
  const [enrolled, publishedIds, attendance] = await Promise.all([
    Enrollment.distinct('studentId', { offeringId, status: 'active' }),
    Lesson.distinct('_id', { offeringId, published: true }),
    Attendance.aggregate<{ present: number; total: number }>([
      { $match: { offeringId: new Types.ObjectId(offeringId), status: { $in: ['present', 'absent'] } } },
      {
        $group: {
          _id: null,
          present: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
          total: { $sum: 1 },
        },
      },
    ]),
  ]);
  const done = publishedIds.length
    ? await LessonProgress.aggregate<{ _id: Types.ObjectId; count: number }>([
        {
          $match: {
            offeringId: new Types.ObjectId(offeringId),
            lessonId: { $in: publishedIds },
            completedAt: { $ne: null },
          },
        },
        { $group: { _id: '$studentId', count: { $sum: 1 } } },
      ])
    : [];
  const doneOf = new Map(done.map((d) => [String(d._id), d.count]));
  const pcts = enrolled.map((id) =>
    publishedIds.length ? (100 * (doneOf.get(String(id)) ?? 0)) / publishedIds.length : 0,
  );
  const buckets: ClassProgress['buckets'] = [0, 0, 0, 0];
  for (const pct of pcts) buckets[Math.min(3, Math.floor(pct / 25))] += 1;
  return {
    students: enrolled.length,
    published: publishedIds.length,
    buckets,
    averagePct: pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : 0,
    notStarted: pcts.filter((pct) => pct === 0).length,
    attendancePct: attendance[0] ? attendancePct(attendance[0].present, attendance[0].total) : null,
  };
}
