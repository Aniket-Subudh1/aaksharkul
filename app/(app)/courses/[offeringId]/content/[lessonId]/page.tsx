import { type ReactNode } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowSquareOutIcon,
  CaretDownIcon,
  CheckCircleIcon,
  CheckIcon,
  CircleNotchIcon,
  ClockIcon,
  EyeIcon,
  EyeSlashIcon,
  FilePdfIcon,
  ImageIcon,
  LinkSimpleIcon,
  ListChecksIcon,
  ListNumbersIcon,
  PencilSimpleIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
  UploadSimpleIcon,
  VideoCameraIcon,
  VideoCameraSlashIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react/ssr';
import type { Icon } from '@phosphor-icons/react';
import { z } from 'zod';
import {
  addLessonNotes,
  answerQuestion,
  askQuestion,
  clearLessonThumb,
  completeLesson,
  deleteLesson,
  hideQuestion,
  removeLessonNote,
  replaceLessonFile,
  setLessonPublished,
  setLessonThumb,
  showQuestion,
  takeBackQuestion,
  updateLesson,
} from '../actions';
import { ActionForm, Field, FieldErrors } from '@/components/action-form';
import { AutoRefresh } from '@/components/auto-refresh';
import { FileUpload } from '@/components/file-upload';
import { Choice } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { LessonThumb } from '@/components/lesson-thumb';
import { LinkSpinner } from '@/components/link-spinner';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { ProgressRing } from '@/components/progress-ring';
import { RichTextEditor } from '@/components/rich-text-editor';
import { RichTextView } from '@/components/rich-text-view';
import { RowMenu } from '@/components/row-menu';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { VideoNotice, VideoPlayer } from '@/components/video-player';
import { PageNav } from '@/components/data-table';
import {
  getContent,
  getLesson,
  getLessonActivity,
  getMyProgress,
  type Content,
  type LessonActivity,
  type LessonDetail,
} from '@/lib/data/content';
import { listLessonQuestions, type QuestionRow } from '@/lib/data/lesson-questions';
import { getSettings } from '@/lib/data/settings';
import { cn } from '@/lib/cn';
import { assessmentPath } from '@/lib/domain/test-links';
import { formatBytes, formatDate, formatDateTime, formatDuration, formatPct } from '@/lib/format';
import { page as pageParam } from '@/lib/schemas/common';
import { MAX_NOTES, type LessonKind } from '@/lib/schemas/content';

export const metadata: Metadata = { title: 'Lesson' };

const KIND: Record<LessonKind, { label: string; icon: PageIconName; glyph: Icon }> = {
  video: { label: 'Video', icon: 'video', glyph: VideoCameraIcon },
  document: { label: 'PDF notes', icon: 'document', glyph: FilePdfIcon },
  link: { label: 'Link', icon: 'link', glyph: LinkSimpleIcon },
  quiz: { label: 'Quiz', icon: 'quiz', glyph: ListChecksIcon },
};

export default function LessonPage({ params, searchParams }: PageProps<'/courses/[offeringId]/content/[lessonId]'>) {
  return <LessonView params={params} searchParams={searchParams} />;
}

const Search = z.object({
  questions: pageParam,
  // A notice about a question leads here with its id, and opens the questions on a phone.
  question: z.string().optional().catch(undefined),
  // M20 (SMP-13, §4.11): whoever teaches or builds the course walks through it as a student meets it.
  as: z.literal('student').optional().catch(undefined),
});

async function LessonView({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]/content/[lessonId]'>['params'];
  searchParams: PageProps<'/courses/[offeringId]/content/[lessonId]'>['searchParams'];
}) {
  await connection();
  const { offeringId, lessonId } = await params;
  const { questions: page, question, as } = Search.parse(await searchParams);
  // M18: a student's progress is asked for beside the rest (it is null for anyone else, at no extra read).
  const [lesson, content, { completePct }, { devicesAtOnce }, progress] = await Promise.all([
    getLesson(offeringId, lessonId),
    getContent(offeringId),
    getSettings('lessons'),
    getSettings('video'),
    getMyProgress(offeringId),
  ]);
  // M20 (SMP-07): a quiz between lessons has pages of its own; a link to the step leads there.
  const quizId = content.modules.flatMap((m) => m.lessons).find((l) => l.id === lesson.id)?.assessmentId;
  if (quizId) {
    if (content.access === 'build') notFound();
    redirect(`${assessmentPath(offeringId, quizId)}${content.canTeach ? '/edit' : ''}`);
  }
  if (as === 'student' && content.access !== 'learn') {
    return (
      <>
        <p
          role="status"
          className="bg-foreground text-background mb-4 rounded-2xl px-5 py-3 text-[0.9375rem] font-medium"
        >
          You are seeing this as a student. Nothing you do here is kept.
        </p>
        <Player lesson={lesson} content={content} completePct={completePct} pct={0} questions={null} />
      </>
    );
  }
  // Whoever only builds the course is told nothing of its students, their questions included.
  const asked = content.access === 'build' || !lesson.published ? null : await listLessonQuestions(lesson.id, page);
  const questions = asked && (
    <Questions
      asked={asked}
      page={page}
      lessonId={lesson.id}
      path={`/courses/${offeringId}/content/${lesson.id}`}
      open={Boolean(question)}
      student={content.access === 'learn' && !lesson.ended}
      teacher={content.canTeach || content.access === 'assist'}
    />
  );
  // M21 (STO-16): what was bought for a time has closed. The lesson is its name alone; what they asked stays.
  if (content.access === 'learn' && lesson.ended) {
    return (
      <div className="grid gap-4">
        <section className="surface grid justify-items-start gap-3 p-5 sm:p-6">
          <h1 className="text-xl font-semibold tracking-[-0.02em]">{lesson.title}</h1>
          <p className="text-[0.9375rem]">
            <b className="font-semibold">Your access ended on {formatDate(lesson.ended)}.</b> This lesson is closed.
            Your results and certificate stay on the course’s page, where you can buy it again while it is on sale.
          </p>
          <Button asChild>
            <Link href={`/courses/${offeringId}`}>Go to the course</Link>
          </Button>
        </section>
        {questions}
      </div>
    );
  }
  if (content.access === 'learn') {
    return (
      <Player
        lesson={lesson}
        content={content}
        completePct={completePct}
        devicesAtOnce={devicesAtOnce}
        pct={progress && progress.published > 0 ? (100 * progress.completed) / progress.published : 0}
        questions={questions}
      />
    );
  }
  const activity = (await getLessonActivity(offeringId, [lesson.id])).get(lesson.id) ?? { opened: 0, done: 0 };
  return <Editor lesson={lesson} content={content} activity={activity} questions={questions} />;
}

const fileSrc = (key: string) => `/api/files/${key}`;
const position = (content: Content, lessonId: string) => {
  const order = content.modules.flatMap((m) => m.lessons);
  const at = order.findIndex((l) => l.id === lessonId);
  const unit = content.modules.find((m) => m.lessons.some((l) => l.id === lessonId));
  return {
    previous: order[at - 1],
    next: order[at + 1],
    unit,
    moduleIndex: unit ? content.modules.indexOf(unit) : -1,
    inModule: unit ? unit.lessons.findIndex((l) => l.id === lessonId) : -1,
  };
};

// --- Teacher, administrator; read-only for a head of department (design "Editor A", 17 Oct 2026) ---

function Editor({
  lesson,
  content,
  activity,
  questions,
}: {
  lesson: LessonDetail;
  content: Content;
  activity: LessonActivity;
  questions: ReactNode;
}) {
  const { offeringId, canTeach } = content;
  const { unit } = position(content, lesson.id);
  const ids = (
    <>
      <input type="hidden" name="offeringId" value={offeringId} />
      <input type="hidden" name="lessonId" value={lesson.id} />
    </>
  );
  const thumb = lesson.thumbKey ?? lesson.frameKey;
  const watched = lesson.kind === 'video' && activity.opened > 0;

  return (
    <div className="grid gap-4">
      <nav aria-label="Breadcrumb" className="text-muted-foreground flex min-w-0 items-center gap-2 text-sm">
        <Link
          href={`/courses/${offeringId}/content${unit ? `?module=${unit.id}` : ''}`}
          className="hover:text-foreground flex min-h-6 shrink-0 items-center gap-1.5 transition-colors"
        >
          <ArrowLeftIcon /> {unit?.title ?? 'Content'}
        </Link>
        <span aria-hidden="true">/</span>
        <span className="text-foreground truncate font-medium">{lesson.title}</span>
      </nav>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="grid min-w-0 gap-4">
          <Preview lesson={lesson} />
          <section className="surface grid gap-3 p-5">
            <h2 className="text-base font-semibold">What students see with it</h2>
            {lesson.description ? (
              <RichTextView doc={lesson.description} />
            ) : (
              <p className="text-muted-foreground text-sm">
                No description yet. {canTeach && 'Add one under Details to tell students what to look for.'}
              </p>
            )}
          </section>
          {questions}
        </div>

        <div className="grid gap-4">
          <Card
            title="Status"
            aside={
              <Badge variant={lesson.published ? 'success' : 'secondary'}>
                {lesson.published ? 'Published' : 'Draft'}
              </Badge>
            }
          >
            <p className="text-muted-foreground text-sm">
              {lesson.published
                ? `Students see it${lesson.publishedAt ? ` since ${formatDate(lesson.publishedAt)}` : ''}. ${activity.opened} opened it, ${activity.done} finished.`
                : 'Hidden from students until you publish it.'}
            </p>
            {canTeach && (
              <ActionForm
                action={setLessonPublished}
                submitLabel={lesson.published ? 'Unpublish' : 'Publish'}
                submitVariant={lesson.published ? 'outline' : 'default'}
                submitIcon={lesson.published ? <EyeSlashIcon /> : <EyeIcon />}
                {...(lesson.published && {
                  undo: {
                    message: `“${lesson.title}” unpublished.`,
                    action: setLessonPublished,
                    fields: { offeringId, lessonId: lesson.id, published: 'true' },
                  },
                })}
              >
                {ids}
                <input type="hidden" name="published" value={String(!lesson.published)} />
              </ActionForm>
            )}
          </Card>

          <Card
            title="Details"
            aside={
              canTeach && (
                <FormDialog
                  openParam="details"
                  trigger={
                    <Button variant="outline" size="sm">
                      <PencilSimpleIcon /> Edit
                    </Button>
                  }
                  size="wide"
                  icon={<PageIcon name="lesson" className="size-8" />}
                  title="Edit lesson"
                  description="Change the title, the module it sits in, or what students read with it."
                  action={updateLesson}
                  submitLabel="Save changes"
                  successMessage="Lesson saved."
                >
                  {ids}
                  <Field name="title" label="Title">
                    <Input name="title" defaultValue={lesson.title} maxLength={160} required />
                  </Field>
                  <Choice
                    name="moduleId"
                    label="Module"
                    options={content.modules.map((m, i) => ({ value: m.id, label: `${i + 1}. ${m.title}` }))}
                    defaultValue={lesson.moduleId}
                  />
                  {lesson.kind === 'link' && (
                    <Field name="url" label="Link" hint="The full address, starting with https://">
                      <Input name="url" inputMode="url" defaultValue={lesson.url ?? ''} required />
                    </Field>
                  )}
                  <div className="grid gap-2">
                    <span className="text-sm font-medium">
                      Description <span className="text-muted-foreground font-normal">(optional)</span>
                    </span>
                    <RichTextEditor name="description" label="Description" initial={lesson.description} />
                    <FieldErrors name="description" />
                  </div>
                </FormDialog>
              )
            }
          >
            <dl className="grid gap-2 text-sm">
              <Row label="Title">{lesson.title}</Row>
              <Row label="Module">{unit?.title ?? '—'}</Row>
              <Row label="Type">{KIND[lesson.kind].label}</Row>
              {lesson.url && (
                <Row label="Link">
                  <a
                    href={lesson.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary break-all hover:underline"
                  >
                    {lesson.url}
                  </a>
                </Row>
              )}
            </dl>
          </Card>

          {lesson.kind !== 'link' && (
            <Card
              title={lesson.kind === 'video' ? 'Video' : 'PDF'}
              aside={
                canTeach &&
                !watched && (
                  <FormDialog
                    openParam="file"
                    trigger={
                      <Button variant="outline" size="sm">
                        <UploadSimpleIcon /> Replace
                      </Button>
                    }
                    icon={<PageIcon name={lesson.kind === 'video' ? 'video' : 'document'} className="size-8" />}
                    title={lesson.kind === 'video' ? 'Replace the video' : 'Replace the PDF'}
                    description={
                      lesson.kind === 'video'
                        ? 'The new video is prepared for streaming again. The old file is removed.'
                        : 'Students get the new PDF from now on. The old file is removed.'
                    }
                    action={replaceLessonFile}
                    submitLabel="Replace"
                    successMessage="File replaced."
                  >
                    {ids}
                    {lesson.kind === 'video' ? (
                      <FileUpload name="video" purpose="lesson-video" contextId={offeringId} required />
                    ) : (
                      <FileUpload name="document" purpose="lesson-doc" contextId={offeringId} required />
                    )}
                    <FieldErrors name={lesson.kind === 'video' ? 'video[]' : 'document[]'} />
                  </FormDialog>
                )
              }
            >
              <div className="bg-muted/60 flex items-center gap-3 rounded-md px-3 py-2.5">
                <PageIcon name={KIND[lesson.kind].icon} className="size-8" />
                <div className="grid min-w-0 flex-1 text-sm">
                  <span className="truncate font-medium">{lesson.fileName ?? 'File'}</span>
                  <span className="text-muted-foreground text-xs">
                    {[
                      lesson.durationSec ? formatDuration(lesson.durationSec) : null,
                      lesson.size ? formatBytes(lesson.size) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
              </div>
              {lesson.kind === 'video' && <Prepared stream={lesson.stream} />}
              {watched && (
                <p className="text-muted-foreground text-xs">
                  Students have started watching, so the video cannot be replaced. Add a new lesson instead.
                </p>
              )}
            </Card>
          )}

          <Card
            title="Thumbnail"
            aside={
              canTeach && (
                <FormDialog
                  openParam="thumb"
                  trigger={
                    <Button variant="outline" size="sm">
                      <ImageIcon /> Upload picture
                    </Button>
                  }
                  icon={<PageIcon name="cover" className="size-8" />}
                  title="Upload a thumbnail"
                  description="A JPEG, PNG or WebP picture. It is cropped to 16 by 9 before it uploads."
                  action={setLessonThumb}
                  submitLabel="Use this picture"
                  successMessage="Thumbnail saved."
                >
                  {ids}
                  <FileUpload name="thumb" purpose="lesson-thumb" contextId={offeringId} required />
                  <FieldErrors name="thumb[]" />
                </FormDialog>
              )
            }
          >
            <div className="flex items-center gap-4">
              <LessonThumb
                kind={lesson.kind}
                thumb={thumb}
                processing={lesson.stream?.status === 'pending'}
                className="w-36"
              />
              <div className="grid gap-2 text-sm">
                <span className="text-muted-foreground">
                  {lesson.thumbKey
                    ? 'Your picture.'
                    : lesson.frameKey
                      ? 'A frame from the video.'
                      : lesson.stream?.status === 'pending'
                        ? 'A frame from the video appears once it is processed.'
                        : lesson.kind === 'video'
                          ? 'This video has no frame yet. Upload a picture instead.'
                          : 'The lesson type’s mark. Upload a picture to change it.'}
                </span>
                {canTeach && lesson.thumbKey && (
                  <ActionForm
                    action={clearLessonThumb}
                    submitLabel={lesson.kind === 'video' ? 'Use the video frame' : 'Remove picture'}
                    submitVariant="outline"
                    submitSize="sm"
                  >
                    {ids}
                  </ActionForm>
                )}
              </div>
            </div>
          </Card>

          <Card
            title="Notes"
            aside={
              canTeach &&
              lesson.notes.length < MAX_NOTES && (
                <FormDialog
                  openParam="notes"
                  trigger={
                    <Button variant="outline" size="sm">
                      <PlusIcon /> Add PDF
                    </Button>
                  }
                  icon={<PageIcon name="fileq" className="size-8" />}
                  title="Add notes"
                  description={`PDFs students open beside the lesson. A lesson holds up to ${MAX_NOTES}.`}
                  action={addLessonNotes}
                  submitLabel="Add notes"
                  successMessage="Notes added."
                >
                  {ids}
                  <FileUpload
                    name="notes"
                    purpose="lesson-doc"
                    contextId={offeringId}
                    multiple
                    max={MAX_NOTES - lesson.notes.length}
                    required
                  />
                  <FieldErrors name="notes[]" />
                </FormDialog>
              )
            }
          >
            {lesson.notes.length === 0 ? (
              <p className="text-muted-foreground text-sm">No notes yet. Up to {MAX_NOTES} PDFs.</p>
            ) : (
              <ul className="grid gap-2">
                {lesson.notes.map((note) => (
                  <li key={note.id} className="ring-border/80 flex items-center gap-3 rounded-md px-3 py-2 ring-1">
                    <FilePdfIcon weight="duotone" className="text-destructive size-6 shrink-0" />
                    <a
                      href={fileSrc(note.key)}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-primary grid min-w-0 flex-1 text-sm"
                    >
                      <span className="truncate font-medium">{note.fileName}</span>
                      <span className="text-muted-foreground text-xs">{formatBytes(note.size)}</span>
                    </a>
                    {canTeach && (
                      <RowMenu
                        label={note.fileName}
                        items={[
                          { kind: 'link', label: 'Open', href: fileSrc(note.key), icon: <ArrowSquareOutIcon /> },
                          {
                            kind: 'action',
                            label: 'Remove',
                            icon: <TrashIcon />,
                            destructive: true,
                            action: removeLessonNote,
                            fields: { offeringId, lessonId: lesson.id, noteId: note.id },
                            confirm: {
                              title: `Remove “${note.fileName}”?`,
                              message: 'Students no longer find it under the lesson. The file is deleted.',
                              confirmLabel: 'Remove',
                              destructive: true,
                            },
                          },
                        ]}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {canTeach && (
            <Card title="Delete lesson" danger>
              {lesson.published ? (
                <p className="text-muted-foreground text-sm">Unpublish it first. Students can see it now.</p>
              ) : activity.opened > 0 ? (
                <p className="text-muted-foreground text-sm">
                  Not possible: students have opened it. Keep it unpublished to hide it.
                </p>
              ) : (
                <ActionForm
                  action={deleteLesson}
                  submitLabel="Delete lesson"
                  submitVariant="destructive"
                  submitIcon={<TrashIcon />}
                  confirm={{
                    title: 'Delete this lesson?',
                    message: 'The lesson, its file, thumbnail and notes are removed for good.',
                  }}
                >
                  {ids}
                </ActionForm>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function Card({
  title,
  aside,
  danger = false,
  children,
}: {
  title: string;
  aside?: ReactNode;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={cn('surface grid gap-3 p-4', danger && 'ring-destructive/25')}>
      <div className="flex items-center justify-between gap-3">
        <h2 className={cn('text-sm font-semibold', danger && 'text-destructive')}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

// What became of the file a teacher uploaded.
function Prepared({ stream }: Pick<LessonDetail, 'stream'>) {
  const line = 'text-muted-foreground flex items-start gap-2 text-sm [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0';
  if (stream?.status === 'ready') {
    const count = stream.heights.length;
    return (
      <p className={line}>
        <CheckCircleIcon weight="fill" className="text-success" />
        {`Ready to stream in ${count} ${count === 1 ? 'quality' : 'qualities'}, up to ${Math.max(...stream.heights)}p.`}
      </p>
    );
  }
  if (stream?.status === 'failed') {
    return (
      <p className={cn(line, 'text-destructive')}>
        <WarningCircleIcon weight="fill" />
        We could not prepare this video. Replace it with an MP4 file exported again from your editor.
      </p>
    );
  }
  return (
    <p className={line}>
      <CircleNotchIcon className="text-brand-ink animate-spin motion-reduce:animate-none" />
      Preparing your video for streaming. A long video can take longer than its own length. You can leave this page.
    </p>
  );
}

// The video where it plays, or why it does not yet. `devicesAtOnce` is a learner's: with it the player saves their
// progress and counts their devices.
function LessonVideo({ lesson, unit, devicesAtOnce }: { lesson: LessonDetail; unit?: string; devicesAtOnce?: number }) {
  const picture = lesson.thumbKey ?? lesson.frameKey;
  const poster = picture ? fileSrc(picture) : undefined;
  if (lesson.stream?.status === 'ready') {
    return (
      <VideoPlayer
        key={lesson.fileKey}
        lessonId={devicesAtOnce === undefined ? undefined : lesson.id}
        src={`/api/video/${lesson.id}/master.m3u8`}
        poster={poster}
        title={lesson.title}
        unit={unit}
        durationSec={lesson.durationSec}
        heights={lesson.stream.heights}
        watermark={lesson.watermark}
        devicesAtOnce={devicesAtOnce}
      />
    );
  }
  const failed = lesson.stream?.status === 'failed';
  return (
    <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
      {!failed && <AutoRefresh seconds={20} />}
      {/* eslint-disable-next-line @next/next/no-img-element -- a redirect to storage; next/image would proxy the bytes */}
      {poster && <img src={poster} alt="" className="size-full scale-108 object-cover blur-md" />}
      {failed ? (
        <VideoNotice
          icon={<VideoCameraSlashIcon />}
          title="This video can’t be played right now"
          text={devicesAtOnce ? 'Your teacher can fix it by uploading it again.' : 'Replace it with a new file.'}
        />
      ) : (
        <VideoNotice
          icon={<CircleNotchIcon className="animate-spin motion-reduce:animate-none" />}
          title="This video is being prepared"
          text="It will play here as soon as it is ready."
        />
      )}
    </div>
  );
}

function Preview({ lesson }: { lesson: LessonDetail }) {
  if (lesson.kind === 'video' && lesson.fileKey) {
    return (
      <section className="surface overflow-hidden p-2">
        <LessonVideo lesson={lesson} />
      </section>
    );
  }
  const href = lesson.kind === 'document' && lesson.fileKey ? fileSrc(lesson.fileKey) : lesson.url;
  return (
    <section className="surface flex flex-wrap items-center gap-4 p-5 sm:p-6">
      <PageIcon name={KIND[lesson.kind].icon} className="size-14" />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="truncate font-medium">{lesson.kind === 'document' ? (lesson.fileName ?? 'Lesson PDF') : href}</p>
        <p className="text-muted-foreground text-sm">Students open it in a new tab and mark it done.</p>
      </div>
      {href && (
        <Button asChild variant="outline">
          <a href={href} target="_blank" rel="noreferrer">
            <ArrowSquareOutIcon /> {lesson.kind === 'document' ? 'Open PDF' : 'Open link'}
          </a>
        </Button>
      )}
    </section>
  );
}

// --- Student (Creative Mind's lesson player, Aniket's pick of 15 Dec 2026; it replaces "Player A" of 17 Oct 2026) ---

function Player({
  lesson,
  content,
  completePct,
  pct,
  questions,
  devicesAtOnce,
}: {
  lesson: LessonDetail;
  content: Content;
  completePct: number;
  pct: number;
  questions: ReactNode;
  // A student's. Without it whoever teaches sees the page as a student would: drafts are marked, and nothing is kept.
  devicesAtOnce?: number;
}) {
  const { offeringId } = content;
  const preview = devicesAtOnce === undefined;
  const base = `/courses/${offeringId}/content`;
  const as = preview ? '?as=student' : '';
  const { previous, next, unit, moduleIndex, inModule } = position(content, lesson.id);
  const place = unit && `Module ${moduleIndex + 1} · Lesson ${inModule + 1}`;
  const lessons = content.modules.flatMap((m) => m.lessons);
  const heading = (dark: boolean) => (
    <div className="flex items-start justify-between gap-3">
      <div className="grid min-w-0 gap-1">
        {place && <p className={cn('text-[0.8125rem]', dark ? 'text-white/70' : 'text-muted-foreground')}>{place}</p>}
        <h1 className="text-[1.1875rem] leading-snug font-medium text-balance">{lesson.title}</h1>
      </div>
      <nav aria-label="Lessons" className="flex shrink-0 gap-2">
        {[
          { to: previous, label: 'Previous', icon: ArrowLeftIcon },
          { to: next, label: 'Next', icon: ArrowRightIcon },
        ].map(({ to, label, icon: Glyph }) =>
          to ? (
            <Link
              key={label}
              href={`${base}/${to.id}${as}`}
              aria-label={`${label}: ${to.title}`}
              className={cn(
                'grid size-9 place-items-center rounded-full border transition-colors outline-none *:col-start-1 *:row-start-1 focus-visible:ring-[3px]',
                dark
                  ? 'border-white/30 hover:bg-white/10 focus-visible:ring-white/50'
                  : 'border-input bg-card hover:bg-accent focus-visible:ring-ring/50',
              )}
            >
              <Glyph className="size-4" />
              <LinkSpinner className={dark ? 'bg-foreground' : 'bg-card'} />
            </Link>
          ) : null,
        )}
      </nav>
    </div>
  );

  return (
    <div className="grid items-start gap-4.5 lg:grid-cols-[18rem_minmax(0,1fr)] lg:grid-rows-[auto_1fr] xl:grid-cols-[19rem_minmax(0,1fr)_18rem]">
      {/* On a phone the modules wait in one closed card below the lesson, which has its own previous and next, so the
          page opens within two screens however long the course (UX-22); from 640 px they are always open. */}
      <details data-slot="fold" className="group/fold max-lg:order-last lg:row-span-2 xl:row-span-1">
        <summary className="surface flex cursor-pointer list-none items-center justify-between gap-3 p-4 sm:hidden [&::-webkit-details-marker]:hidden">
          <span className="grid">
            <span className="font-semibold">All lessons</span>
            <span className="text-muted-foreground text-[0.8125rem]">
              {content.modules.length === 1 ? '1 module' : `${content.modules.length} modules`}
            </span>
          </span>
          <CaretDownIcon
            aria-hidden="true"
            className="text-muted-foreground size-4 shrink-0 transition-transform group-open/fold:rotate-180"
          />
        </summary>
        <div className="grid gap-3 max-sm:pt-3">
          {content.modules.map((m, i) => {
            const done = m.lessons.filter((l) => l.completed).length;
            return (
              <details key={m.id} open={m.id === unit?.id} className="surface group/module overflow-hidden">
                <summary className="hover:bg-muted/50 group-open/module:bg-muted/60 flex cursor-pointer list-none items-center gap-3.5 p-4 transition-colors [&::-webkit-details-marker]:hidden">
                  {m.lessons.length > 0 && done === m.lessons.length ? (
                    <span
                      role="img"
                      aria-label="Every lesson done"
                      className="bg-brand text-foreground grid size-11 shrink-0 place-items-center rounded-full"
                    >
                      <CheckIcon weight="bold" className="size-5" />
                    </span>
                  ) : (
                    <ProgressRing
                      value={m.lessons.length === 0 ? 0 : (100 * done) / m.lessons.length}
                      label={`${done} of ${m.lessons.length} lessons done`}
                      size={44}
                    />
                  )}
                  <span className="grid min-w-0 flex-1">
                    <span className="text-muted-foreground text-[0.8125rem]">Module {i + 1}</span>
                    <span className="truncate text-[1.0625rem] font-medium">{m.title}</span>
                  </span>
                  <CaretDownIcon className="text-muted-foreground size-4 shrink-0 transition-transform group-open/module:rotate-180" />
                </summary>
                <ol className="grid gap-0.5 px-3 pt-2 pb-3">
                  {m.lessons.map((l) => {
                    const here = l.id === lesson.id;
                    return (
                      <li
                        key={l.id}
                        className="relative not-last:before:absolute not-last:before:top-8 not-last:before:-bottom-2 not-last:before:left-[1.1875rem] not-last:before:border-l not-last:before:border-dashed"
                      >
                        <Link
                          href={`${base}/${l.id}${as}`}
                          aria-current={here ? 'page' : undefined}
                          className={cn(
                            'hover:bg-muted/60 relative flex items-start gap-3 rounded-lg px-2 py-2 text-[0.9375rem] transition-colors',
                            here && 'font-medium',
                          )}
                        >
                          <span
                            className={cn(
                              'mt-px grid size-5 shrink-0 place-items-center rounded-full',
                              l.completed
                                ? 'bg-brand text-foreground'
                                : here
                                  ? 'bg-brand-soft text-brand-ink ring-brand ring-[1.5px]'
                                  : 'bg-card ring-border ring-[1.5px]',
                            )}
                          >
                            {l.completed ? (
                              <CheckIcon weight="bold" className="size-3" />
                            ) : (
                              here && <PlayIcon weight="fill" className="size-2.5" />
                            )}
                            <span className="sr-only">{l.completed ? 'Done' : 'Not done'}</span>
                          </span>
                          <span className="min-w-0 flex-1">
                            {l.title}
                            {preview && !l.published && (
                              <span className="text-muted-foreground block text-[0.8125rem] font-normal">
                                Draft: students do not see this
                              </span>
                            )}
                          </span>
                          <span className="text-muted-foreground text-[0.8125rem] font-normal whitespace-nowrap tabular-nums">
                            {l.durationSec ? formatDuration(l.durationSec) : KIND[l.kind].label}
                          </span>
                          <LinkSpinner />
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              </details>
            );
          })}
        </div>
      </details>

      <div className="grid min-w-0 gap-4.5">
        {lesson.kind === 'video' && lesson.fileKey ? (
          <section aria-label={lesson.title} className="bg-foreground grid gap-4 rounded-2xl p-3 text-white sm:p-5">
            {heading(true)}
            <LessonVideo lesson={lesson} unit={place} devicesAtOnce={devicesAtOnce} />
          </section>
        ) : (
          <section aria-label={lesson.title} className="surface grid gap-5 p-5">
            {heading(false)}
            <div className="flex flex-wrap items-center gap-4">
              <PageIcon name={KIND[lesson.kind].icon} className="size-14" />
              <div className="grid min-w-0 flex-1 gap-0.5">
                <p className="truncate font-medium">
                  {lesson.kind === 'document' ? (lesson.fileName ?? 'Lesson PDF') : lesson.url}
                </p>
                <p className="text-muted-foreground text-sm">
                  {lesson.completedAt
                    ? `You finished this on ${formatDateTime(lesson.completedAt)}.`
                    : 'Open it, and mark it done when you have finished.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button asChild variant={lesson.completedAt ? 'default' : 'outline'}>
                  <a
                    href={lesson.kind === 'document' && lesson.fileKey ? fileSrc(lesson.fileKey) : (lesson.url ?? '#')}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ArrowSquareOutIcon /> {lesson.kind === 'document' ? 'Open PDF' : 'Open link'}
                  </a>
                </Button>
                {preview ? null : lesson.completedAt ? (
                  <Badge variant="success">Done</Badge>
                ) : (
                  <ActionForm action={completeLesson} submitLabel="Mark as done" submitIcon={<CheckIcon />}>
                    <input type="hidden" name="offeringId" value={offeringId} />
                    <input type="hidden" name="lessonId" value={lesson.id} />
                  </ActionForm>
                )}
              </div>
            </div>
          </section>
        )}

        <section aria-label="About this lesson" className="surface grid gap-4 p-5">
          <h2 className="font-display text-[1.375rem] leading-tight tracking-[-0.04em]">About this lesson</h2>
          {lesson.description ? (
            <RichTextView doc={lesson.description} />
          ) : (
            <p className="text-muted-foreground text-sm">Nothing more to read for this lesson.</p>
          )}
          {lesson.notes.length > 0 && (
            <ul aria-label="Notes" className="grid gap-3">
              {lesson.notes.map((note) => (
                <li key={note.id}>
                  <a
                    href={fileSrc(note.key)}
                    target="_blank"
                    rel="noreferrer"
                    className="border-border/70 bg-muted/50 hover:bg-muted focus-visible:ring-ring/50 flex items-center gap-3 rounded-xl border px-3.5 py-3 transition-colors outline-none focus-visible:ring-[3px]"
                  >
                    <span className="bg-brand-soft text-brand-ink grid size-10 shrink-0 place-items-center rounded-lg text-[0.6875rem] font-semibold">
                      PDF
                    </span>
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate font-medium">{note.fileName}</span>
                      <span className="text-muted-foreground text-[0.8125rem]">{formatBytes(note.size)}</span>
                    </span>
                    <span className="text-brand-ink font-medium">Open</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
        {questions}
      </div>

      <div className="grid content-start gap-4.5 lg:col-start-2 xl:col-start-3">
        <section aria-label="This lesson" className="surface grid gap-4 p-5">
          <dl className="grid gap-3.5 text-[0.9375rem]">
            {[
              { icon: KIND[lesson.kind].glyph, label: 'Lesson type', value: KIND[lesson.kind].label },
              ...(lesson.durationSec
                ? [{ icon: ClockIcon, label: 'Length', value: formatDuration(lesson.durationSec) }]
                : []),
              ...(unit
                ? [
                    {
                      icon: ListNumbersIcon,
                      label: 'In this module',
                      value: `${inModule + 1} of ${unit.lessons.length}`,
                    },
                  ]
                : []),
              {
                icon: CheckCircleIcon,
                label: 'Status',
                value: lesson.completedAt
                  ? 'Done'
                  : lesson.kind === 'video'
                    ? `${formatPct(Math.floor(lesson.progressPct))} watched`
                    : 'Not done yet',
              },
            ].map(({ icon: Glyph, label, value }) => (
              <div key={label} className="flex items-center gap-2.5">
                <Glyph className="size-4.5 shrink-0" />
                <dt className="flex-1 font-medium">{label}</dt>
                <dd className={cn('text-muted-foreground', value === 'Done' && 'text-success font-medium')}>{value}</dd>
              </div>
            ))}
          </dl>
          {lesson.kind === 'video' && !lesson.completedAt && (
            <p className="text-muted-foreground text-[0.8125rem]">
              It counts as done at {formatPct(completePct)} watched; skipped parts do not count.
            </p>
          )}
        </section>
        {unit && (
          <section aria-label="This module" className="surface grid gap-3 p-5">
            <p className="text-muted-foreground text-[0.8125rem]">
              Module {moduleIndex + 1} of {content.modules.length}
            </p>
            <h2 className="font-display text-[1.75rem] leading-tight tracking-[-0.04em] text-balance">{unit.title}</h2>
            {unit.summary && <p className="text-muted-foreground text-sm leading-relaxed">{unit.summary}</p>}
            <div className="mt-2 grid gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <span className="font-medium">The course</span>
                <span className="text-muted-foreground tabular-nums">
                  {lessons.filter((l) => l.completed).length} of {lessons.length} lessons done
                </span>
              </div>
              <Progress value={pct} className="h-2" aria-label={`${Math.round(pct)}% of the lessons done`} />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

// M20 (SMP-12, §4.9): questions under a published lesson. A student asks and sees their own and the answered ones, as
// "A student asked"; whoever teaches answers, and may hide any. Newest first, ten a page. On a phone they start
// closed below the lesson, so the page opens within two screens (UX-22), unless a notice led here.
function Questions({
  asked,
  page,
  lessonId,
  path,
  open,
  student,
  teacher,
}: {
  asked: { rows: QuestionRow[]; total: number };
  page: number;
  lessonId: string;
  path: string;
  open: boolean;
  student: boolean;
  teacher: boolean;
}) {
  return (
    <section aria-label="Questions" className="surface p-5">
      <details data-slot="fold" open={open} className="group/fold">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 sm:pointer-events-none pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
          <h2 className="text-base font-semibold">Questions</h2>
          <CaretDownIcon
            aria-hidden="true"
            className="text-muted-foreground size-4 shrink-0 transition-transform group-open/fold:rotate-180 sm:hidden"
          />
        </summary>
        <div className="grid gap-4 pt-4">
          {student && (
            <ActionForm
              action={askQuestion}
              submitLabel="Ask"
              successMessage="Asked. You get a notice when it is answered."
            >
              <input type="hidden" name="lessonId" value={lessonId} />
              <Field name="text" label="Ask a question about this lesson" hint="Your teacher will see this.">
                <Textarea name="text" required minLength={3} maxLength={1000} rows={3} />
              </Field>
            </ActionForm>
          )}
          {asked.rows.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {student ? 'No questions yet.' : 'No questions yet. Students ask them here.'}
            </p>
          ) : (
            <ul className="grid divide-y">
              {asked.rows.map((q) => (
                <li key={q.id} className="grid gap-2.5 py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground text-[0.8125rem]">
                      {q.mine ? 'You asked' : (q.asker ?? 'A student asked')} · {formatDateTime(q.createdAt)}
                    </span>
                    {q.waiting && <Badge variant="secondary">Waiting for an answer</Badge>}
                    {q.hidden && <Badge variant="outline">Hidden</Badge>}
                  </div>
                  <p className="text-[0.9375rem] whitespace-pre-line">{q.text}</p>
                  {q.replies.map((r, i) => (
                    <div key={i} className="bg-muted/60 grid gap-1 rounded-xl px-3.5 py-2.5">
                      <span className="text-muted-foreground text-[0.8125rem]">
                        {r.staff ? (r.by ?? 'Teacher') : q.mine ? 'You' : (r.by ?? 'The student')} ·{' '}
                        {formatDateTime(r.at)}
                      </span>
                      <p className="text-[0.9375rem] whitespace-pre-line">{r.text}</p>
                    </div>
                  ))}
                  {(teacher || q.mine) && (
                    <details className="group/reply">
                      <summary className="text-brand-ink w-fit cursor-pointer list-none py-1 text-sm font-medium pointer-coarse:py-3 [&::-webkit-details-marker]:hidden">
                        {teacher ? (q.replies.length > 0 ? 'Reply' : 'Answer') : 'Ask further'}
                      </summary>
                      <div className="pt-2">
                        <ActionForm
                          action={teacher ? answerQuestion : askQuestion}
                          submitLabel={teacher ? 'Answer' : 'Send'}
                          submitSize="sm"
                          successMessage="Sent."
                        >
                          <input type="hidden" name="questionId" value={q.id} />
                          <Field name="text" label={teacher ? 'Your answer' : 'Your question'}>
                            <Textarea name="text" required maxLength={2000} rows={3} />
                          </Field>
                        </ActionForm>
                      </div>
                    </details>
                  )}
                  {(teacher || (q.mine && q.replies.length === 0)) && (
                    <div className="flex flex-wrap gap-2">
                      {teacher && (
                        <ActionForm
                          action={q.hidden ? showQuestion : hideQuestion}
                          submitLabel={q.hidden ? 'Show to students' : 'Hide from students'}
                          submitVariant="outline"
                          submitSize="sm"
                        >
                          <input type="hidden" name="questionId" value={q.id} />
                        </ActionForm>
                      )}
                      {q.mine && q.replies.length === 0 && (
                        <ActionForm
                          action={takeBackQuestion}
                          submitLabel="Take back"
                          submitVariant="outline"
                          submitSize="sm"
                          confirm={{ title: 'Take back your question?', message: 'Nobody has answered it yet.' }}
                        >
                          <input type="hidden" name="questionId" value={q.id} />
                        </ActionForm>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {asked.total > 10 && (
            <PageNav
              shown={asked.rows.length}
              total={asked.total}
              page={page}
              pageSize={10}
              param="questions"
              query={{}}
              path={path}
            />
          )}
        </div>
      </details>
    </section>
  );
}
