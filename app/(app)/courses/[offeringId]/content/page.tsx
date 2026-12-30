import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowSquareOutIcon,
  ArrowsDownUpIcon,
  CaretRightIcon,
  CheckIcon,
  CopyIcon,
  EyeIcon,
  EyeSlashIcon,
  FolderPlusIcon,
  ImageIcon,
  PaperclipIcon,
  PencilSimpleIcon,
  PlayCircleIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  createLesson,
  createQuizStep,
  deleteLesson,
  deleteModule,
  moveLessonToModule,
  reorderLessons,
  reorderModules,
  saveModule,
  setLessonPublished,
  setModulePublished,
} from './actions';
import { CopyLessonsDialog } from './copy-lessons';
import { setLessonPreview } from '../selling/actions';
import { Field, FieldErrors } from '@/components/action-form';
import { EmptyState } from '@/components/data-table';
import { FileUpload } from '@/components/file-upload';
import { Choice } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { LessonThumb } from '@/components/lesson-thumb';
import { LessonDrop, StoppedUploads } from '@/components/lesson-uploads';
import { LinkSpinner } from '@/components/link-spinner';
import { MoreOptions } from '@/components/more-options';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { ProgressRing } from '@/components/progress-ring';
import { RichTextEditor } from '@/components/rich-text-editor';
import { RowMenu, type RowMenuItem } from '@/components/row-menu';
import { SortableList } from '@/components/sortable-list';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import {
  getContent,
  getLessonActivity,
  getMyProgress,
  listCopySources,
  type Content,
  type ContentLesson,
  type ContentModule,
  type CopySource,
  type LearnerProgress,
  type LessonActivity,
} from '@/lib/data/content';
import { listStopped, type StoppedUpload } from '@/lib/data/uploads';
import { cn } from '@/lib/cn';
import { assessmentPath } from '@/lib/domain/test-links';
import { formatDuration } from '@/lib/format';
import { objectId } from '@/lib/schemas/common';
import { MAX_NOTES, type LessonKind } from '@/lib/schemas/content';

export const metadata: Metadata = { title: 'Lessons' };

const KIND: Record<LessonKind, string> = { video: 'Video', document: 'PDF notes', link: 'Link', quiz: 'Quiz' };

const Search = z.object({
  // The module that is open; `none` when the teacher has closed them all.
  module: z
    .union([objectId, z.literal('none')])
    .optional()
    .catch(undefined),
  // The dialog to show: module, module-<id>, lesson-<kind>, move-<lessonId> (URL-driven, M03b).
  new: z.string().max(60).optional().catch(undefined),
});

export default function ContentPage({ params, searchParams }: PageProps<'/courses/[offeringId]/content'>) {
  return <ContentView params={params} searchParams={searchParams} />;
}

async function ContentView({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]/content'>['params'];
  searchParams: PageProps<'/courses/[offeringId]/content'>['searchParams'];
}) {
  await connection();
  const { offeringId } = await params;
  const search = Search.parse(await searchParams);
  // M18: a student's progress is asked for beside the content (it is null for anyone else, at no extra read).
  const [content, progress] = await Promise.all([getContent(offeringId), getMyProgress(offeringId)]);
  if (content.access === 'learn') {
    if (!progress) return null;
    const selected =
      content.modules.find((m) => m.id === search.module) ??
      content.modules.find((m) => m.id === progress.next?.moduleId) ??
      content.modules[0];
    return <Learn content={content} progress={progress} selected={selected} />;
  }
  const viewer = await requireViewer('member');
  const selected =
    search.module === CLOSED ? undefined : (content.modules.find((m) => m.id === search.module) ?? content.modules[0]);
  const [activity, sources, stopped] = await Promise.all([
    getLessonActivity(offeringId, selected?.lessons.map((l) => l.id) ?? []),
    // M23 (INS-02): the batches this one may take its lessons from; whoever only builds lessons reads no other.
    content.canTeach && content.access !== 'build' && viewerHas(viewer, 'batches') ? listCopySources(offeringId) : [],
    content.canTeach ? listStopped(offeringId) : [],
  ]);
  return (
    <Build
      content={content}
      sources={sources}
      stopped={stopped}
      selected={selected}
      activity={activity}
      open={search.new}
      quizzes={viewerHas(viewer, 'assessments') && content.access !== 'build'}
      publishFirst={
        content.draft &&
        !viewerHas(viewer, 'structure') &&
        content.modules.some((m) => m.lessons.some((l) => l.kind !== 'quiz'))
      }
    />
  );
}

const meta = (lesson: ContentLesson) =>
  [
    KIND[lesson.kind],
    lesson.durationSec ? formatDuration(lesson.durationSec) : null,
    lesson.notes > 0 ? `${lesson.notes} note${lesson.notes === 1 ? '' : 's'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

// --- Teacher, administrator; read-only for a head of department (approved 18 Dec 2026: one module open at a time) ---

const ADD: { kind: LessonKind; label: string; name: string }[] = [
  { kind: 'video', label: 'Video', name: 'Add a video' },
  { kind: 'document', label: 'PDF', name: 'Add PDF notes' },
  { kind: 'link', label: 'Link', name: 'Add a link' },
  { kind: 'quiz', label: 'Quiz', name: 'Add a quiz' },
];
const CLOSED = 'none';

// Where a lesson opens: a quiz is built and taken on its own pages, which whoever only builds lessons cannot open.
const placeOf = (lesson: ContentLesson, { offeringId, access, canTeach }: Content) => {
  if (!lesson.assessmentId) return `/courses/${offeringId}/content/${lesson.id}`;
  if (access === 'build') return null;
  return `${assessmentPath(offeringId, lesson.assessmentId)}${canTeach ? '/edit' : ''}`;
};

function Build({
  content,
  sources,
  stopped,
  selected,
  activity,
  open,
  quizzes,
  publishFirst,
}: {
  content: Content;
  sources: CopySource[];
  stopped: StoppedUpload[];
  selected: ContentModule | undefined;
  activity: Map<string, LessonActivity>;
  open: string | undefined;
  quizzes: boolean;
  // The course's own Publish button is the page's main one (UX-25).
  publishFirst: boolean;
}) {
  const { offeringId, canTeach, modules } = content;
  const base = `/courses/${offeringId}/content`;
  const here = (dialog?: string) =>
    `${base}?${new URLSearchParams({ module: selected?.id ?? CLOSED, ...(dialog ? { new: dialog } : {}) })}`;

  const copying = open === 'copy' && sources.length > 0 && (
    <CopyLessonsDialog key={open} offeringId={offeringId} sources={sources} />
  );
  if (modules.length === 0) {
    return (
      <>
        <EmptyState
          icon={<PageIcon name="lessons" />}
          text={
            canTeach
              ? 'Start with a module, for example one per unit of the syllabus. Then add lessons to it.'
              : 'The teacher has not added any modules yet.'
          }
        />
        {canTeach && (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button asChild>
              <Link href={here('module')} scroll={false}>
                <FolderPlusIcon /> Add the first module
              </Link>
            </Button>
            {sources.length > 0 && (
              <Button asChild variant="outline" className="pointer-coarse:h-11">
                <Link href={here('copy')} scroll={false}>
                  <CopyIcon /> Copy from another batch
                </Link>
              </Button>
            )}
          </div>
        )}
        {copying}
        {canTeach && open === 'module' && <ModuleDialog key={open} offeringId={offeringId} />}
      </>
    );
  }

  // New lessons go into the open module, else the last one.
  const target = selected ?? modules.at(-1);
  // A new batch has one empty module: copying the lessons of another is then the likeliest first step.
  const bare = sources.length > 0 && modules.every((m) => m.lessons.length === 0);
  const adding = ADD.find(({ kind }) => open === `lesson-${kind}` && (kind !== 'quiz' || quizzes));
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 gap-0.5">
          <h2 className="text-lg font-semibold tracking-tight">Lessons</h2>
          {canTeach && target && <LessonDrop offeringId={offeringId} moduleId={target.id} moduleTitle={target.title} />}
        </div>
        {canTeach && (
          <div className="flex flex-wrap gap-2">
            {sources.length > 0 && !bare && (
              <Button asChild variant="outline" className="pointer-coarse:h-11">
                <Link href={here('copy')} scroll={false}>
                  <CopyIcon /> Copy from another batch
                </Link>
              </Button>
            )}
            {ADD.filter(({ kind }) => kind !== 'quiz' || quizzes).map(({ kind, label, name }) => (
              <Button
                key={kind}
                asChild
                variant={kind === 'video' && !publishFirst && !bare ? 'default' : 'outline'}
                className="pointer-coarse:h-11"
              >
                <Link href={here(`lesson-${kind}`)} scroll={false} aria-label={name}>
                  <PlusIcon /> {label}
                </Link>
              </Button>
            ))}
          </div>
        )}
      </div>

      {canTeach && target && <StoppedUploads offeringId={offeringId} moduleId={target.id} stopped={stopped} />}
      {bare && (
        <section className="surface flex flex-wrap items-center gap-x-5 gap-y-4 p-5 sm:p-6">
          <PageIcon name="lessons" className="size-12" />
          <div className="grid min-w-0 flex-1 basis-60 gap-1">
            <h3 className="font-semibold">No lessons yet</h3>
            <p className="text-muted-foreground text-sm text-pretty">
              Add the first lesson, or copy them all from another batch of this course.
            </p>
          </div>
          <Button asChild className="max-sm:w-full pointer-coarse:h-11">
            <Link href={here('copy')} scroll={false}>
              <CopyIcon /> Copy from another batch
            </Link>
          </Button>
        </section>
      )}
      <ol className="grid gap-3 sm:gap-4">
        {modules.map((module, index) => (
          <li key={module.id}>
            <ModuleCard
              content={content}
              module={module}
              index={index}
              expanded={module.id === selected?.id}
              activity={activity}
              here={here}
            />
          </li>
        ))}
      </ol>
      {canTeach && (
        <Button
          asChild
          variant="ghost"
          className="text-brand-ink hover:text-brand-ink justify-self-start font-semibold"
        >
          <Link href={here('module')} scroll={false}>
            <PlusIcon /> Add a module
          </Link>
        </Button>
      )}

      {copying}
      {canTeach && open === 'module' && <ModuleDialog key={open} offeringId={offeringId} />}
      {canTeach &&
        modules.map((m) => open === `module-${m.id}` && <ModuleDialog key={open} offeringId={offeringId} module={m} />)}
      {canTeach &&
        target &&
        adding &&
        (adding.kind === 'quiz' ? (
          <QuizDialog key={open} offeringId={offeringId} modules={modules} moduleId={target.id} />
        ) : (
          <LessonDialog key={open} offeringId={offeringId} modules={modules} moduleId={target.id} kind={adding.kind} />
        ))}
      {canTeach &&
        selected?.lessons.map(
          (l) =>
            open === `move-${l.id}` && (
              <MoveDialog key={open} offeringId={offeringId} lesson={l} modules={modules} from={selected.id} />
            ),
        )}
    </div>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ofKind = (module: ContentModule, kind: LessonKind) => module.lessons.filter((l) => l.kind === kind).length;

function ModuleCard({
  content,
  module,
  index,
  expanded,
  activity,
  here,
}: {
  content: Content;
  module: ContentModule;
  index: number;
  expanded: boolean;
  activity: Map<string, LessonActivity>;
  here: (dialog?: string) => string;
}) {
  const { offeringId, canTeach, modules } = content;
  const { lessons } = module;
  const ref = { offeringId, moduleId: module.id };
  const published = lessons.filter((l) => l.published).length;
  // A quiz goes out on its own, as its questions are checked then, and it stays out.
  const files = lessons.filter((l) => l.kind !== 'quiz');
  const drafts = files.filter((l) => !l.published).length;
  const quizzes = lessons.length - files.length;
  const row = (lesson: ContentLesson, i: number) => (
    <LessonRow
      content={content}
      module={module}
      lesson={lesson}
      at={i + 1}
      seen={activity.get(lesson.id)}
      here={here}
    />
  );
  return (
    <section className="surface grid gap-3 px-4 py-3.5 sm:px-5 sm:py-4">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 className="min-w-0 flex-1 basis-56">
          <Link
            href={`/courses/${offeringId}/content?module=${expanded ? CLOSED : module.id}`}
            scroll={false}
            aria-expanded={expanded}
            className="focus-visible:ring-ring/50 -mx-1.5 flex min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1.5 outline-none focus-visible:ring-[3px]"
          >
            <CaretRightIcon className={cn('size-4 shrink-0 transition-transform', expanded && 'rotate-90')} />
            <span className="text-muted-foreground font-semibold tabular-nums">
              {String(index + 1).padStart(2, '0')}
            </span>
            <span className="min-w-0 font-semibold text-balance">{module.title}</span>
            <LinkSpinner />
          </Link>
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground mr-1 text-sm">
            {lessons.length === 0
              ? 'No lessons yet'
              : expanded || published < lessons.length
                ? `${published} of ${lessons.length} published`
                : [
                    files.length > 0 && plural(files.length, 'lesson'),
                    quizzes > 0 && plural(quizzes, 'quiz', 'quizzes'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
          </span>
          {lessons.length > 0 && published === lessons.length && <Badge variant="success">All published</Badge>}
          {canTeach && (
            <RowMenu
              label={module.title}
              {...(drafts > 0 && {
                lead: {
                  kind: 'action',
                  label: 'Publish all',
                  soft: true,
                  action: setModulePublished,
                  fields: { ...ref, published: 'true' },
                },
              })}
              move={{ id: module.id, ids: modules.map((m) => m.id), action: reorderModules, fields: { offeringId } }}
              items={[
                {
                  kind: 'link',
                  label: 'Edit',
                  href: here(`module-${module.id}`),
                  icon: <PencilSimpleIcon />,
                },
                { kind: 'moves' },
                ...(files.length > 0 && drafts === 0
                  ? [
                      {
                        kind: 'action' as const,
                        label: 'Unpublish all',
                        icon: <EyeSlashIcon />,
                        action: setModulePublished,
                        fields: { ...ref, published: 'false' },
                        undo: {
                          message: `Every lesson of “${module.title}” unpublished.`,
                          action: setModulePublished,
                          fields: { ...ref, published: 'true' },
                        },
                      },
                    ]
                  : []),
                lessons.length > 0
                  ? {
                      kind: 'disabled',
                      label: 'Delete module',
                      icon: <TrashIcon />,
                      reason: 'Move or delete its lessons first.',
                    }
                  : {
                      kind: 'action',
                      label: 'Delete module',
                      icon: <TrashIcon />,
                      destructive: true,
                      action: deleteModule,
                      fields: ref,
                      confirm: {
                        title: `Delete “${module.title}”?`,
                        message: 'The empty module is removed. Students never saw it.',
                        confirmLabel: 'Delete module',
                        destructive: true,
                      },
                    },
              ]}
            />
          )}
        </div>
      </header>

      {expanded && (
        <div className="grid gap-2">
          {module.summary && <p className="text-muted-foreground text-sm sm:pl-6.5">{module.summary}</p>}
          {lessons.length > 0 && <Included module={module} />}
          {lessons.length === 0 ? (
            <p className="text-muted-foreground rounded-xl border border-dashed px-4 py-7 text-center text-sm text-balance">
              {canTeach
                ? `No lessons yet. Add the first one to ${module.title} with the buttons above.`
                : 'No lessons in this module yet.'}
            </p>
          ) : canTeach ? (
            <SortableList
              items={lessons.map((l, i) => ({ id: l.id, label: l.title, node: row(l, i) }))}
              action={reorderLessons}
              fields={ref}
              noun="lesson"
              handleAtEnd
              className="gap-0.5 [&>ol]:gap-0.5"
            />
          ) : (
            <ol className="grid gap-0.5">
              {lessons.map((l, i) => (
                <li key={l.id}>{row(l, i)}</li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}

// What the open module holds, at a glance.
function Included({ module }: { module: ContentModule }) {
  const minutes = Math.round(module.lessons.reduce((sum, l) => sum + (l.durationSec ?? 0), 0) / 60);
  const parts: [PageIconName, string, number][] = [
    ['video', plural(ofKind(module, 'video'), 'video'), ofKind(module, 'video')],
    ['document', plural(ofKind(module, 'document'), 'PDF'), ofKind(module, 'document')],
    ['link', plural(ofKind(module, 'link'), 'link'), ofKind(module, 'link')],
    ['quiz', plural(ofKind(module, 'quiz'), 'quiz', 'quizzes'), ofKind(module, 'quiz')],
  ];
  return (
    <p className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-sm sm:pl-6.5">
      <span className="max-sm:hidden">What’s included:</span>
      {parts.map(
        ([icon, text, n]) =>
          n > 0 && (
            <span key={icon} className="flex items-center gap-1.5">
              <PageIcon name={icon} className="size-4.5" /> {text}
            </span>
          ),
      )}
      {minutes > 0 && <span>{minutes} min</span>}
    </p>
  );
}

const STAYS = 'A published quiz stays published: students may have answered it.';

function LessonRow({
  content,
  module,
  lesson,
  at,
  seen,
  here,
}: {
  content: Content;
  module: ContentModule;
  lesson: ContentLesson;
  at: number;
  seen: LessonActivity | undefined;
  here: (dialog?: string) => string;
}) {
  const { offeringId, canTeach, modules } = content;
  const ref = { offeringId, lessonId: lesson.id };
  const quiz = lesson.kind === 'quiz';
  const href = placeOf(lesson, content);
  const edit = (dialog: string) => `/courses/${offeringId}/content/${lesson.id}?new=${dialog}`;
  const publish = {
    kind: 'action' as const,
    label: 'Publish',
    icon: <EyeIcon />,
    action: setLessonPublished,
    fields: { ...ref, published: 'true' },
  };
  const items: RowMenuItem[] = [
    ...(href
      ? [
          {
            kind: 'link' as const,
            label: quiz ? 'Open quiz' : 'Open lesson',
            href,
            icon: <ArrowSquareOutIcon />,
          },
        ]
      : []),
    ...(quiz
      ? []
      : [
          { kind: 'link' as const, label: 'Edit details', href: edit('details'), icon: <PencilSimpleIcon /> },
          ...(lesson.kind === 'link'
            ? []
            : [
                {
                  kind: 'link' as const,
                  label: lesson.kind === 'video' ? 'Replace video' : 'Replace PDF',
                  href: edit('file'),
                  icon: <UploadSimpleIcon />,
                },
              ]),
          { kind: 'link' as const, label: 'Change thumbnail', href: edit('thumb'), icon: <ImageIcon /> },
          { kind: 'link' as const, label: `Notes (${lesson.notes})`, href: edit('notes'), icon: <PaperclipIcon /> },
        ]),
    ...(modules.length > 1
      ? [
          {
            kind: 'link' as const,
            label: 'Move to another module…',
            href: here(`move-${lesson.id}`),
            icon: <ArrowsDownUpIcon />,
          },
        ]
      : []),
    { kind: 'moves' },
    !lesson.published
      ? publish
      : quiz
        ? { kind: 'disabled', label: 'Unpublish', icon: <EyeSlashIcon />, reason: STAYS }
        : {
            kind: 'action',
            label: 'Unpublish',
            icon: <EyeSlashIcon />,
            action: setLessonPublished,
            fields: { ...ref, published: 'false' },
            undo: {
              message: `“${lesson.title}” unpublished.`,
              action: setLessonPublished,
              fields: { ...ref, published: 'true' },
            },
          },
    // M21 (STO-01, J1 step 4): a published video becomes a free preview of the course's page here.
    ...(content.canSell && lesson.kind === 'video' && lesson.published
      ? [
          {
            kind: 'action' as const,
            label: lesson.preview ? 'Remove free preview' : 'Make free preview',
            icon: <PlayCircleIcon />,
            action: setLessonPreview,
            fields: { ...ref, preview: String(!lesson.preview) },
            undo: {
              message: lesson.preview
                ? `“${lesson.title}” is no longer a free preview.`
                : `Anyone can now watch “${lesson.title}” before buying.`,
              action: setLessonPreview,
              fields: { ...ref, preview: String(lesson.preview) },
            },
          },
        ]
      : []),
    { kind: 'separator' },
    lesson.published
      ? { kind: 'disabled', label: 'Delete', icon: <TrashIcon />, reason: quiz ? STAYS : 'Unpublish it first.' }
      : seen && seen.opened > 0
        ? {
            kind: 'disabled',
            label: 'Delete',
            icon: <TrashIcon />,
            reason: 'Students have opened it. Keep it unpublished instead.',
          }
        : {
            kind: 'action',
            label: 'Delete',
            icon: <TrashIcon />,
            destructive: true,
            action: deleteLesson,
            fields: ref,
            confirm: {
              title: `Delete “${lesson.title}”?`,
              message: quiz
                ? 'The quiz and its questions are removed for good. Students never saw it.'
                : 'The lesson, its file, thumbnail and notes are removed for good. Students have not opened it.',
              confirmLabel: quiz ? 'Delete quiz' : 'Delete lesson',
              destructive: true,
            },
          },
  ];
  const working = lesson.stream === 'pending';
  const text = (
    <>
      <span className="line-clamp-2 text-[0.9375rem] leading-snug font-medium">{lesson.title}</span>
      <span className="text-muted-foreground text-[0.8125rem]">
        {!lesson.published && <span className="sm:hidden">{lesson.hidden ? 'Hidden by Aaksharkul' : 'Draft'} · </span>}
        {meta(lesson)}
        {working && <span className="text-brand-ink font-semibold"> · Preparing…</span>}
        {lesson.stream === 'failed' && <span className="text-destructive font-semibold"> · Could not prepare</span>}
        {seen &&
          lesson.published &&
          seen.opened > 0 &&
          (lesson.stream === null || lesson.stream === 'ready') &&
          ` · ${seen.opened} opened, ${seen.done} finished`}
      </span>
    </>
  );
  return (
    <div className="hover:bg-muted/50 flex min-w-0 items-center gap-3 rounded-xl py-1.5 transition-colors sm:px-1.5">
      <span className="text-muted-foreground w-4 shrink-0 text-center text-sm tabular-nums max-sm:hidden">{at}</span>
      <LessonThumb kind={lesson.kind} thumb={lesson.thumb} processing={working} className="w-15 rounded-lg" />
      {href ? (
        <Link
          href={href}
          className="hover:text-brand-ink focus-visible:ring-ring/50 grid min-w-0 flex-1 rounded-md transition-colors outline-none focus-visible:ring-[3px]"
        >
          {text}
        </Link>
      ) : (
        <div className="grid min-w-0 flex-1">{text}</div>
      )}
      {/* M21 (STO-21): a lesson the platform hid after a report; publishing it says why. */}
      <Badge
        variant={lesson.published ? 'success' : lesson.hidden ? 'danger' : 'secondary'}
        className="normal-case max-sm:hidden"
      >
        {lesson.published ? 'Published' : lesson.hidden ? 'Hidden by Aaksharkul' : 'Draft'}
      </Badge>
      {canTeach && (
        <span className="flex shrink-0 items-center gap-0.5">
          <RowMenu
            label={lesson.title}
            items={items}
            {...(!lesson.published && !working && { lead: publish })}
            move={{
              id: lesson.id,
              ids: module.lessons.map((l) => l.id),
              action: reorderLessons,
              fields: { offeringId, moduleId: module.id },
            }}
          />
        </span>
      )}
    </div>
  );
}

function ModuleDialog({ offeringId, module }: { offeringId: string; module?: ContentModule }) {
  const dialog = module ? `module-${module.id}` : 'module';
  return (
    <FormDialog
      openParam={dialog}
      icon={<PageIcon name="modules" className="size-8" />}
      title={module ? 'Edit module' : 'Add a module'}
      description="A module groups related lessons, for example one unit of the syllabus. Students see modules in this order."
      action={saveModule}
      submitLabel={module ? 'Save changes' : 'Add module'}
      successMessage={module ? 'Module saved.' : 'Module added. Now add its first lesson.'}
    >
      <input type="hidden" name="offeringId" value={offeringId} />
      {module && <input type="hidden" name="moduleId" value={module.id} />}
      <Field name="title" label="Module name" hint="Short and specific, such as “Unit 2 · Regression”.">
        <Input name="title" defaultValue={module?.title} maxLength={160} required />
      </Field>
      <Field name="summary" label="One line about it" hint="Shown under the title, to students too.">
        <Textarea name="summary" defaultValue={module?.summary ?? ''} maxLength={300} rows={2} />
      </Field>
    </FormDialog>
  );
}

// Which module it goes into: asked only where there is a choice.
function ModuleField({ modules, moduleId }: { modules: ContentModule[]; moduleId: string }) {
  if (modules.length < 2) return <input type="hidden" name="moduleId" value={moduleId} />;
  return (
    <Choice
      name="moduleId"
      label="Module"
      options={modules.map((m, i) => ({ value: m.id, label: `${i + 1}. ${m.title}` }))}
      defaultValue={moduleId}
    />
  );
}

// A draft lesson is invisible to students until it is published. The type was chosen with the button that opened this.
function LessonDialog({
  offeringId,
  modules,
  moduleId,
  kind,
}: {
  offeringId: string;
  modules: ContentModule[];
  moduleId: string;
  kind: 'video' | 'document' | 'link';
}) {
  return (
    <FormDialog
      openParam={`lesson-${kind}`}
      icon={<PageIcon name={kind} className="size-8" />}
      title={kind === 'video' ? 'Add a video' : kind === 'document' ? 'Add PDF notes' : 'Add a link'}
      description="It stays hidden from students until you publish it."
      action={createLesson}
      submitLabel="Add lesson"
      successMessage="Lesson added as a draft. Publish it when students should see it."
    >
      <input type="hidden" name="offeringId" value={offeringId} />
      <input type="hidden" name="kind" value={kind} />
      {kind === 'video' && (
        <div className="grid gap-2">
          <span className="text-sm font-medium">Video file</span>
          <FileUpload name="video" purpose="lesson-video" contextId={offeringId} titles="title" required />
          <FieldErrors name="video[]" />
        </div>
      )}
      {kind === 'document' && (
        <div className="grid gap-2">
          <span className="text-sm font-medium">PDF file</span>
          <FileUpload name="document" purpose="lesson-doc" contextId={offeringId} titles="title" required />
          <FieldErrors name="document[]" />
        </div>
      )}
      {kind === 'link' && (
        <Field name="url" label="Link" hint="The full address, starting with https://">
          <Input name="url" type="url" placeholder="https://" required />
        </Field>
      )}
      <Field
        name="title"
        label="Title"
        hint={kind === 'link' ? undefined : 'Filled from the file’s name. Change it here.'}
      >
        <Input name="title" maxLength={160} required autoComplete="off" />
      </Field>
      <ModuleField modules={modules} moduleId={moduleId} />
      <MoreOptions note={`Description, picture${kind === 'document' ? ', more PDFs' : ', PDF notes'}`}>
        <div className="grid gap-2">
          <span className="text-sm font-medium">Description</span>
          <RichTextEditor
            name="description"
            label="Description"
            placeholder="What students should look for, or what to do after this lesson."
          />
          <FieldErrors name="description" />
        </div>
        <div className="grid gap-2">
          <span className="text-sm font-medium">Picture</span>
          <FileUpload name="thumb" purpose="lesson-thumb" contextId={offeringId} />
          {kind === 'video' && (
            <p className="text-muted-foreground text-xs">Leave it empty to use a frame from the video.</p>
          )}
          <FieldErrors name="thumb[]" />
        </div>
        <div className="grid gap-2">
          <span className="text-sm font-medium">{kind === 'document' ? 'More PDFs' : 'PDF notes'}</span>
          <FileUpload name="notes" purpose="lesson-doc" contextId={offeringId} multiple max={MAX_NOTES} />
          <p className="text-muted-foreground text-xs">Up to {MAX_NOTES}. Students find them under the lesson.</p>
          <FieldErrors name="notes[]" />
        </div>
      </MoreOptions>
    </FormDialog>
  );
}

function QuizDialog({
  offeringId,
  modules,
  moduleId,
}: {
  offeringId: string;
  modules: ContentModule[];
  moduleId: string;
}) {
  return (
    <FormDialog
      openParam="lesson-quiz"
      icon={<PageIcon name="quiz" className="size-8" />}
      title="Add a quiz"
      description="Students take it between lessons, and it is marked at once. You write its questions next."
      action={createQuizStep}
      submitLabel="Create quiz"
      successMessage="Quiz created."
    >
      <input type="hidden" name="offeringId" value={offeringId} />
      <Field name="title" label="Title">
        <Input
          name="title"
          minLength={3}
          maxLength={160}
          required
          autoComplete="off"
          placeholder="For example: Check your greetings"
        />
      </Field>
      <ModuleField modules={modules} moduleId={moduleId} />
    </FormDialog>
  );
}

function MoveDialog({
  offeringId,
  lesson,
  modules,
  from,
}: {
  offeringId: string;
  lesson: ContentLesson;
  modules: ContentModule[];
  from: string;
}) {
  return (
    <FormDialog
      openParam={`move-${lesson.id}`}
      icon={<PageIcon name="lessons" className="size-8" />}
      title="Move to another module"
      description={`“${lesson.title}” goes to the end of the module you choose.`}
      action={moveLessonToModule}
      submitLabel="Move lesson"
      successMessage="Lesson moved."
    >
      <input type="hidden" name="offeringId" value={offeringId} />
      <input type="hidden" name="lessonId" value={lesson.id} />
      <Choice
        name="moduleId"
        label="Module"
        options={modules.flatMap((m, i) => (m.id === from ? [] : [{ value: m.id, label: `${i + 1}. ${m.title}` }]))}
        defaultValue={modules.find((m) => m.id !== from)?.id}
      />
    </FormDialog>
  );
}

// --- Student (design "Lessons tab as rows", 17 Oct 2026) ---

function Learn({
  content,
  progress,
  selected,
}: {
  content: Content;
  progress: LearnerProgress;
  selected: ContentModule | undefined;
}) {
  const base = `/courses/${content.offeringId}/content`;
  const pct = progress.published === 0 ? 0 : (100 * progress.completed) / progress.published;
  if (content.modules.length === 0 || !selected) {
    return (
      <EmptyState
        icon={<PageIcon name="lessons" />}
        text="Your teacher has not published any lessons yet. Check back soon."
      />
    );
  }
  const next = progress.next;
  const index = content.modules.indexOf(selected);
  return (
    <div className="grid gap-4">
      <section className="surface flex flex-wrap items-center gap-x-6 gap-y-4 p-4 sm:p-5">
        <div className="flex min-w-60 flex-1 items-center gap-4">
          <ProgressRing value={pct} label={`${Math.round(pct)}% of the lessons done`} size={64} />
          <div className="grid gap-0.5">
            <p className="font-semibold">
              {progress.completed} of {progress.published} lessons done
            </p>
            <p className="text-muted-foreground text-sm">
              {progress.watchedMin} min watched
              {progress.attendancePct !== null && ` · attendance ${Math.round(progress.attendancePct)}%`}
            </p>
          </div>
        </div>
        {next && (
          <Link
            href={`${base}/${next.id}`}
            className="bg-muted/70 hover:bg-muted group flex min-w-0 flex-1 basis-96 items-center gap-3 rounded-lg p-2 pr-3 transition-colors"
          >
            {/* Smaller on a phone: with the Resume button it must fit 360 px. */}
            <LessonThumb kind={next.kind} thumb={next.thumb} className="w-20 sm:w-28" />
            <span className="grid min-w-0 flex-1 gap-1">
              <span className="text-primary text-xs font-semibold">
                {progress.completed === 0 && next.progressPct === 0 ? 'Start here' : 'Resume'}
              </span>
              <span className="truncate text-sm font-semibold">{next.title}</span>
              {next.progressPct > 0 && (
                <Progress value={next.progressPct} className="bg-background h-1.5" aria-label="Watched" />
              )}
            </span>
            <span className="bg-primary text-primary-foreground inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium">
              <PlayIcon weight="fill" className="size-4" />{' '}
              {progress.completed === 0 && next.progressPct === 0 ? 'Start' : 'Resume'}
              <LinkSpinner />
            </span>
          </Link>
        )}
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="grid gap-1 lg:sticky lg:top-20">
          {content.modules.map((m, i) => {
            const mine = progress.modules.find((p) => p.id === m.id);
            const done = mine && mine.total > 0 && mine.done === mine.total;
            const active = m.id === selected.id;
            return (
              <Link
                key={m.id}
                href={`${base}?module=${m.id}`}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-w-0 items-start gap-3 rounded-md px-2.5 py-2.5 transition-colors',
                  active ? 'bg-card ring-border ring-1' : 'hover:bg-muted/70',
                )}
              >
                <span
                  className={cn(
                    'grid size-6 shrink-0 place-items-center rounded-sm text-xs font-semibold tabular-nums',
                    done ? 'bg-brand text-foreground' : active ? 'text-foreground font-bold' : 'text-muted-foreground',
                  )}
                >
                  {done ? <CheckIcon weight="bold" className="size-3.5" /> : i + 1}
                </span>
                <span className="grid min-w-0 flex-1 gap-1 leading-tight">
                  <span className="text-[0.8125rem] font-medium text-balance">{m.title}</span>
                  <span className="text-muted-foreground text-xs">
                    {mine?.done ?? 0} of {mine?.total ?? m.lessons.length} done
                  </span>
                  <span className="bg-brand-soft block h-1 overflow-hidden rounded-full">
                    <span
                      className="bg-brand block h-full rounded-full"
                      style={{ width: `${mine && mine.total > 0 ? (100 * mine.done) / mine.total : 0}%` }}
                    />
                  </span>
                </span>
              </Link>
            );
          })}
        </aside>

        <section className="surface grid min-w-0 gap-3 p-4 sm:p-5">
          <header className="grid gap-0.5 border-b pb-4">
            <p className="text-primary text-xs font-semibold">
              Module {index + 1} of {content.modules.length}
            </p>
            <h2 className="text-xl font-semibold tracking-tight text-balance">{selected.title}</h2>
            {selected.summary && <p className="text-muted-foreground text-sm">{selected.summary}</p>}
          </header>
          <ol className="grid gap-1">
            {selected.lessons.map((lesson, i) => {
              const upNext = lesson.id === next?.id;
              return (
                <li key={lesson.id}>
                  <Link
                    href={placeOf(lesson, content) ?? `${base}/${lesson.id}`}
                    className={cn(
                      'group flex min-w-0 items-center gap-3 rounded-md px-2 py-1.5 transition-colors',
                      upNext ? 'bg-muted/70' : 'hover:bg-muted/50',
                    )}
                  >
                    <span
                      className={cn(
                        'grid size-6 shrink-0 place-items-center rounded-full',
                        lesson.completed
                          ? 'bg-brand text-foreground'
                          : upNext
                            ? 'bg-primary text-primary-foreground'
                            : 'ring-border ring-1',
                      )}
                    >
                      {lesson.completed ? (
                        <CheckIcon weight="bold" className="size-3" />
                      ) : upNext ? (
                        <PlayIcon weight="fill" className="size-2.5" />
                      ) : null}
                      <span className="sr-only">{lesson.completed ? 'Done' : 'Not done'}</span>
                    </span>
                    <LessonThumb kind={lesson.kind} thumb={lesson.thumb} className="w-24 sm:w-28" />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="flex min-w-0 items-baseline gap-2 text-sm font-semibold">
                        <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                          {index + 1}.{i + 1}
                        </span>
                        <span className="group-hover:text-primary truncate transition-colors">{lesson.title}</span>
                      </span>
                      <span className="text-muted-foreground truncate text-xs">
                        {meta(lesson)}
                        {lesson.completed
                          ? ' · Done'
                          : lesson.progressPct > 0
                            ? ` · ${Math.floor(lesson.progressPct)}% watched`
                            : ''}
                      </span>
                    </span>
                    {upNext && <Badge className="max-sm:hidden">Up next</Badge>}
                    <LinkSpinner />
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    </div>
  );
}
