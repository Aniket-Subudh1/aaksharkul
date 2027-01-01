import type { QueryFilter, Types } from 'mongoose';
import { accessEnded, enrolledOfferingIds, runsOf } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { getViewer, inViewerWorkspace, type Viewer } from '@/lib/auth/session';
import { mayDownload } from '@/lib/data/exports';
import { isPayoutFile } from '@/lib/data/platform-store';
import { db } from '@/lib/db';
import { assessmentModule } from '@/lib/domain/modules';
import { parseKey, sanitizeFileName, videoKeysOf, type KeyOwner } from '@/lib/domain/uploads';
import { presignDownload } from '@/lib/integrations/storage';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { ExportFile } from '@/lib/models/export-file';
import { Invoice } from '@/lib/models/invoice';
import { Lesson, type LessonDoc } from '@/lib/models/lesson';
import { LiveSession } from '@/lib/models/live-session';
import { Assessment } from '@/lib/models/assessment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Submission } from '@/lib/models/submission';
import { TestFile } from '@/lib/models/test-file';
import { withWorkspace } from '@/lib/tenancy';

const missing = () => new Response(null, { status: 404 });

// The offeringAccess rules for "some run of these": staff who teach, assist in, run or oversee it, or a student enrolled
// in it once it is no longer a draft. Route handlers answer 404 themselves instead of calling notFound().
type Runs = { _id: Types.ObjectId | string | { $in: Types.ObjectId[] } } | { courseId: Types.ObjectId | string };

async function works(viewer: Viewer, runs: Runs): Promise<boolean> {
  const own = await runsOf(viewer, ['courses.view', 'courses.manage']);
  return !own.$or || Boolean(await Offering.exists({ ...runs, ...own }));
}

async function studies(viewer: Viewer, runs: Runs): Promise<boolean> {
  const enrolled = await enrolledOfferingIds(viewer.id);
  return Boolean(await Offering.exists({ $and: [runs, { _id: { $in: enrolled } }], status: { $ne: 'draft' } }));
}

async function reach(viewer: Viewer, runs: Runs) {
  if (await works(viewer, runs)) return 'staff';
  return (await studies(viewer, runs)) ? 'student' : null;
}

// M23 (INS-02): batches share their files, so a lesson's file is for whoever works in any run with a lesson that holds
// it, and for a student of a run where such a lesson is published. The answer is a lesson that names the file; every
// one that holds it names it alike. M21 (STO-16): a lesson's video and files close with the access a student paid for;
// its picture stays (`closes`).
async function lessonWith(viewer: Viewer, holds: QueryFilter<LessonDoc>, closes: boolean) {
  const [lesson, runs] = await Promise.all([
    Lesson.findOne(holds, { fileKey: 1, fileName: 1, attachments: 1 }).lean(),
    Lesson.distinct('offeringId', holds),
  ]);
  if (!lesson) return null;
  if (await works(viewer, { _id: { $in: runs } })) return lesson;
  const enrolled = await enrolledOfferingIds(viewer.id);
  for (const run of await Lesson.distinct('offeringId', { ...holds, published: true, offeringId: { $in: enrolled } })) {
    if ((await studies(viewer, { _id: run })) && !(closes && (await accessEnded(viewer.id, String(run)))))
      return lesson;
  }
  return null;
}

// The presigned GET lives 600 s; the browser may reuse this answer for 300 s, so a page of thumbnails costs one check
// each per five minutes rather than one per render.
function redirect(url: string) {
  return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'private, max-age=300' } });
}

// Whoever teaches or oversees the assessment's class — or, for a standalone test (M04b), its owners. Null when the
// assessment does not exist, or while the workspace is without its module (M20b): then nobody is served.
async function assessmentStaff(viewer: Viewer, assessmentId: Types.ObjectId | string): Promise<boolean | null> {
  const assessment = await Assessment.findById(assessmentId, { offeringId: 1, ownerIds: 1 }).lean();
  if (!assessment || !viewerHas(viewer, assessmentModule(Boolean(assessment.offeringId)))) return null;
  return assessment.offeringId
    ? (await reach(viewer, { _id: String(assessment.offeringId) })) === 'staff'
    : assessment.ownerIds.some((id) => id.equals(viewer.staffId));
}

// The account that uploaded a file and those its records moved to or came from (lib/models/membership `moved`).
async function sameStudent(userId: string): Promise<string[]> {
  const own = await Membership.findOne({ userId }, { moved: 1 }).lean();
  const came = await Membership.find({ 'moved.to': userId }, { userId: 1 }).limit(10).lean();
  return [userId, ...(own?.moved ? [String(own.moved.to)] : []), ...came.map((m) => String(m.userId))];
}

// "who may download", re-checked on every request; then a 10-minute presigned GET (S6: no bytes through Next).
export async function GET(_request: Request, context: RouteContext<'/api/files/[...key]'>): Promise<Response> {
  const viewer = await getViewer();
  if (!viewer) return missing();
  const key = (await context.params).key.join('/');
  const owner = parseKey(key);
  if (!owner) return missing();
  await db();
  // M21 (STO-06): a tax invoice or a credit note is its buyer's, in whatever workspace they are now, and the
  // superadmin's. The document names its own file, so a key made up from a real one's parts opens nothing.
  if (owner.purpose === 'invoice') {
    const invoice = await Invoice.findOne({ _id: owner.contextId, fileKey: key }, { buyerId: 1, number: 1 }).lean();
    const theirs = invoice && (String(invoice.buyerId) === viewer.id || viewer.platformRoles.includes('superadmin'));
    if (!invoice || !theirs) return missing();
    return redirect(await presignDownload(key, `${invoice.number.replaceAll('/', '-')}.pdf`));
  }
  // M21 (STO-10): a run's file for the bank holds account numbers in full: the superadmin's alone, and only a file
  // some payout names.
  if (owner.purpose === 'payout-file') {
    if (!viewer.platformRoles.includes('superadmin') || !(await isPayoutFile(key))) return missing();
    return redirect(await presignDownload(key, 'payouts.csv'));
  }
  // M21 (STO-12): a certificate of completion is its learner's, wherever they are signed in, while the course is
  // theirs; and the course's staff's, in their workspace. The enrolment names its own file.
  if (owner.purpose === 'certificate') {
    return withWorkspace(owner.workspaceId, async () => {
      const enrolment = await Enrollment.findOne(
        { _id: owner.contextId, status: 'active', 'certificate.fileKey': key },
        { offeringId: 1, studentId: 1 },
      ).lean();
      if (!enrolment) return missing();
      const offeringId = String(enrolment.offeringId);
      const theirs =
        String(enrolment.studentId) === viewer.id ||
        (owner.workspaceId === viewer.workspace?.id &&
          viewerHas(viewer, 'courses') &&
          (await reach(viewer, { _id: offeringId })) === 'staff');
      if (!theirs) return missing();
      const course = await Offering.findById(offeringId, { title: 1 }).lean();
      return redirect(await presignDownload(key, sanitizeFileName(`Certificate - ${course?.title ?? 'course'}.pdf`)));
    });
  }
  // M19: a key of another workspace is not found, whatever else it names.
  if (owner.workspaceId !== viewer.workspace?.id) return missing();
  return inViewerWorkspace(() => serve(viewer, key, owner));
}

async function serve(viewer: Viewer, key: string, owner: KeyOwner): Promise<Response> {
  // M20b: a file of a module the workspace does not have is not found, as its page is not. A course's files need
  // courses; an answer, a snapshot and a results file need their assessment's module (`assessmentStaff`).
  const ofCourse = ['syllabus', 'offering-cover', 'lesson-video', 'lesson-doc', 'lesson-thumb'].includes(owner.purpose);
  if (ofCourse && !viewerHas(viewer, 'courses')) return missing();
  if (owner.purpose === 'live-recording' && !viewerHas(viewer, 'live')) return missing();

  if (owner.purpose === 'syllabus') {
    const course = await Course.findOne({ _id: owner.contextId, syllabusFileKey: key }, { code: 1 }).lean();
    // Q-53: whoever opens the catalogue (lib/data/courses) opens its PDF too; a student only for a course they study.
    const staff = (['courses.create', 'courses.manage', 'courses.view'] as const).some((p) =>
      viewer.permissions.has(p),
    );
    if (!course || !(staff || (await reach(viewer, { courseId: course._id })))) return missing();
    return redirect(await presignDownload(key, `${course.code} syllabus.pdf`));
  }

  if (owner.purpose === 'offering-cover') {
    if (!(await Offering.exists({ _id: owner.contextId, coverKey: key }))) return missing();
    if (!(await reach(viewer, { _id: owner.contextId }))) return missing();
    return redirect(await presignDownload(key, 'cover.jpg'));
  }

  // M20 (SMP-11): the workspace's logo, for anyone in the workspace: it is on every page of it.
  if (owner.purpose === 'workspace-logo') {
    if (viewer.workspace?.logoKey !== key) return missing();
    return redirect(await presignDownload(key, 'logo.jpg'));
  }

  // M25 (SIT-04): a picture of the workspace's landing page, for whoever builds the page: its editor shows a draft's
  // pictures before anyone else may see them. A visitor gets a published page's through `/api/address/picture`.
  if (owner.purpose === 'site-picture') {
    if (!viewerHas(viewer, 'site') || !viewer.permissions.has('site.manage')) return missing();
    return redirect(await presignDownload(key, 'picture.jpg'));
  }

  if (owner.purpose === 'lesson-video' || owner.purpose === 'lesson-doc' || owner.purpose === 'lesson-thumb') {
    // M22 (VID-06): the video a teacher uploaded is served to no one, only the frame made from it, which shares its
    // prefix; it plays from its pieces (/api/video). A lesson's notes are lesson-doc uploads.
    const holds: QueryFilter<LessonDoc> =
      owner.purpose === 'lesson-video'
        ? { fileKey: { $in: videoKeysOf(key) }, frameKey: key }
        : owner.purpose === 'lesson-doc'
          ? // One or the other: asked for both at once, the database uses the index of neither.
            (await Lesson.exists({ fileKey: key }))
            ? { fileKey: key }
            : { 'attachments.key': key }
          : { thumbKey: key };
    const lesson = await lessonWith(viewer, holds, owner.purpose !== 'lesson-thumb');
    if (!lesson) return missing();
    const name =
      // Lessons saved before M03b have no `attachments` (a lean read applies no default).
      (lesson.attachments ?? []).find((a) => a.key === key)?.fileName ??
      (key === lesson.fileKey ? lesson.fileName : undefined) ??
      (key.endsWith('.jpg') ? 'thumbnail.jpg' : 'lesson');
    return redirect(await presignDownload(key, name));
  }

  if (owner.purpose === 'submission') {
    // The student whose answer it is, the one who uploaded it, and the assessment's staff. The name is the one kept with
    // the answer. M19 T8 (§8.11): a key goes on naming the account that uploaded it, so after a move to another e-mail
    // the answer is looked for with the accounts of that move too (a student has at most 10 attempts, so the search is
    // bounded).
    const staff = await assessmentStaff(viewer, owner.contextId);
    if (staff === null) return missing();
    const holders = staff ? await sameStudent(owner.userId) : [viewer.id];
    const attempts = await Submission.find(
      { assessmentId: owner.contextId, studentId: { $in: holders } },
      { answers: 1 },
    )
      .limit(10 * holders.length)
      .lean();
    const file = attempts
      .flatMap((attempt) => Object.values(attempt.answers ?? {}))
      .flatMap((answer) => answer.files ?? [])
      .find((f) => f.key === key);
    if (!file && owner.userId !== viewer.id) return missing();
    return redirect(await presignDownload(key, file?.fileName ?? 'answer'));
  }

  if (owner.purpose === 'proctor-snapshot') {
    // M04b (TP-08): the assessment's staff only, never the person in the picture; the context is the attempt.
    const attempt = await Submission.findOne(
      { _id: owner.contextId, 'proctor.snapshots.key': key },
      { assessmentId: 1 },
    ).lean();
    if (!attempt || !(await assessmentStaff(viewer, attempt.assessmentId))) return missing();
    return redirect(await presignDownload(key, 'snapshot.jpg'));
  }

  if (owner.purpose === 'test-file') {
    // M04b (TP-12): a file made from a test's results, by its current key only. The Excel export and reports go to the
    // test's staff; a scorecard or certificate to the person it is about as well.
    const file = await TestFile.findOne(
      { key, assessmentId: owner.contextId },
      { submissionId: 1, fileName: 1 },
    ).lean();
    if (!file) return missing();
    const staff = await assessmentStaff(viewer, owner.contextId);
    const theirs = () => Submission.exists({ _id: file.submissionId, studentId: viewer.id });
    if (staff === null || (!staff && !(file.submissionId && (await theirs())))) return missing();
    return redirect(await presignDownload(key, file.fileName ?? 'results'));
  }

  if (owner.purpose === 'export') {
    // M24 (UNI-07): for whoever asked for it alone, and only while they may still see what is in it.
    const file = await ExportFile.findOne({
      _id: owner.contextId,
      key,
      requestedBy: viewer.id,
      status: 'ready',
    }).lean();
    if (!file || !(await mayDownload(viewer, file))) return missing();
    return redirect(await presignDownload(key, file.fileName ?? 'file', 'attachment'));
  }

  if (owner.purpose === 'live-recording') {
    // M03c T5: a saved recording, by its key, for whoever can open the class (its staff and students) or the meeting
    // (its hosts and members). The context is the session.
    const session = await LiveSession.findOne(
      { _id: owner.contextId, recordings: { $elemMatch: { key, status: 'saved' } } },
      { offeringId: 1, meeting: 1 },
    ).lean();
    if (!session) return missing();
    const allowed = session.meeting
      ? session.meeting.hostIds.some((id) => id.equals(viewer.staffId)) ||
        session.meeting.memberIds.some((id) => id.equals(viewer.id))
      : Boolean(session.offeringId && (await reach(viewer, { _id: String(session.offeringId) })));
    if (!allowed) return missing();
    return redirect(await presignDownload(key, 'recording.mp4'));
  }

  return missing();
}
