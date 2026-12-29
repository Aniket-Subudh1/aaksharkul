'use client';

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowClockwiseIcon, CaretDownIcon, CheckCircleIcon, UploadSimpleIcon, XIcon } from '@phosphor-icons/react';
import { createLesson, removeStopped } from '@/app/(app)/courses/[offeringId]/content/actions';
import { ActionForm } from '@/components/action-form';
import { sendFile, videoDuration } from '@/components/file-upload';
import { dropVideo, keysOnTheWay } from '@/components/send-video';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import type { StoppedUpload } from '@/lib/data/uploads';
import { lessonTitle } from '@/lib/domain/uploads';
import { TAB_WORKSPACE } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { UPLOAD_PURPOSES } from '@/lib/schemas/uploads';

// Videos and PDFs that become draft lessons, one for each file, in the order they were given (approved 18 Dec 2026:
// dropped anywhere on Lessons, or chosen with a new course). They are kept for the tab, not for a page, so they go on
// while the person works elsewhere in the app; one is sent at a time, which keeps their order.

const PURPOSES = ['lesson-video', 'lesson-doc'] as const;
export const NOT_A_LESSON = 'Only MP4, MOV or WebM videos and PDFs can be lessons.';
export const purposeOf = (file: File) =>
  PURPOSES.find((purpose) => UPLOAD_PURPOSES[purpose].contentTypes.some((type) => type === file.type));

export const LESSON_FILES = PURPOSES.flatMap((purpose) => [...UPLOAD_PURPOSES[purpose].contentTypes]).join(',');

type Place = { offeringId: string; moduleId: string };
type Upload = Place & {
  id: string;
  file: File;
  workspace: string | undefined;
  state: 'waiting' | 'sending' | 'saving' | 'added' | 'failed';
  progress: number;
  // M22b: a video's upload on the server, and whether it waits for a connection.
  key?: string;
  offline?: boolean;
  error?: string;
};

const NONE: Upload[] = [];
let uploads = NONE;
let running = false;
// The one being sent.
let sending: { id: string; stop: AbortController } | undefined;
// Videos taken off the list here: the page may have been read before the store let go of them.
const dropped = new Set<string>();
const listeners = new Set<() => void>();

function set(next: Upload[]) {
  uploads = next;
  for (const tell of listeners) tell();
}
const has = (id: string) => uploads.some((upload) => upload.id === id);
const patch = (id: string, change: Partial<Upload>) =>
  set(uploads.map((upload) => (upload.id === id ? { ...upload, ...change } : upload)));
// For good: the store lets go of what has arrived of a video.
function remove({ id, key }: Upload) {
  if (sending?.id === id) sending.stop.abort();
  if (key) {
    dropVideo(key);
    dropped.add(key);
  }
  set(uploads.filter((upload) => upload.id !== id));
}
const clear = (offeringId: string) => set(uploads.filter((upload) => upload.offeringId !== offeringId));

function subscribe(tell: () => void) {
  listeners.add(tell);
  return () => void listeners.delete(tell);
}

const stay = (event: BeforeUnloadEvent) => event.preventDefault();

export function addLessons(files: Iterable<File>, to: Place) {
  const workspace = document.querySelector<HTMLElement>('[data-ws]')?.dataset.ws;
  set([
    ...uploads,
    ...Array.from(files, (file): Upload => {
      const known = purposeOf(file) !== undefined;
      return {
        id: crypto.randomUUID(),
        file,
        ...to,
        workspace,
        state: known ? 'waiting' : 'failed',
        progress: 0,
        error: known ? undefined : NOT_A_LESSON,
      };
    }),
  ]);
  void run();
}

async function run() {
  if (running) return;
  running = true;
  window.addEventListener('beforeunload', stay);
  for (let next = waiting(); next; next = waiting()) await make(next);
  window.removeEventListener('beforeunload', stay);
  running = false;
}
const waiting = () => uploads.find((upload) => upload.state === 'waiting');

async function make({ id, file, offeringId, moduleId, workspace }: Upload) {
  const purpose = purposeOf(file);
  if (!purpose) return;
  const stop = new AbortController();
  sending = { id, stop };
  patch(id, { state: 'sending', offline: false, error: undefined });
  try {
    const sent = await sendFile(
      file,
      { purpose, contextId: offeringId, durationSec: await videoDuration(file) },
      {
        signal: stop.signal,
        onProgress: (progress) => patch(id, { progress }),
        onWaiting: (offline) => patch(id, { offline }),
        onKey: (key) => patch(id, { key }),
      },
    );
    if (!has(id)) return;
    patch(id, { state: 'saving', progress: 100 });
    const kind = purpose === 'lesson-video' ? 'video' : 'document';
    const body = new FormData();
    body.set('offeringId', offeringId);
    body.set('moduleId', moduleId);
    body.set('kind', kind);
    body.set('title', lessonTitle(file.name));
    body.append(`${kind}[]`, JSON.stringify(sent));
    if (workspace) body.set(TAB_WORKSPACE, workspace);
    // A tab opened before a deploy can no longer call an action, and a video may take hours to arrive.
    const made = await createLesson(body).catch(() => null);
    if (!made) {
      throw new Error(
        'The file arrived, but the lesson could not be added. Press Retry, or reload the page and choose the file again.',
      );
    }
    if (!made.ok) throw new Error(made.message);
    patch(id, { state: 'added' });
  } catch (error) {
    patch(id, { state: 'failed', error: error instanceof Error ? error.message : 'The upload failed. Try again.' });
  }
}

const STATE = { waiting: 'Waiting', saving: 'Adding…', added: 'Added' } as const;
const plural = (n: number) => `${n} lesson${n === 1 ? '' : 's'}`;

// What is on its way into this course, over the foot of the page, as Google Drive shows its uploads.
export function LessonUploads({ offeringId }: { offeringId: string }) {
  const mine = useSyncExternalStore(
    subscribe,
    () => uploads,
    () => NONE,
  ).filter((upload) => upload.offeringId === offeringId);
  const added = mine.filter((upload) => upload.state === 'added').length;
  const failed = mine.filter((upload) => upload.state === 'failed').length;
  const busy = added + failed < mine.length;
  const finished = mine.length > 0 && added === mine.length;
  const offline = mine.some((upload) => upload.state === 'sending' && upload.offline);
  const router = useRouter();
  useEffect(() => {
    if (!finished) return;
    const timer = setTimeout(() => clear(offeringId), 8000);
    return () => clearTimeout(timer);
  }, [finished, offeringId]);
  if (mine.length === 0) return null;
  return (
    <section
      aria-label="Files being added"
      className="bg-card ring-border shadow-elevated fixed right-3 bottom-3 left-3 z-40 rounded-2xl ring-1 sm:left-auto sm:w-96 print:hidden"
    >
      <details open className="group [&_summary::-webkit-details-marker]:hidden">
        <summary className="focus-visible:ring-ring/50 flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl py-2 pr-2 pl-4 outline-none focus-visible:ring-[3px]">
          <span className="grid min-w-0 flex-1">
            <span role="status" className="text-sm font-semibold">
              {offline
                ? 'No connection'
                : busy
                  ? `Adding ${plural(mine.length)}, ${added} done`
                  : `${plural(added)} added`}
              {failed > 0 && `, ${failed} not added`}
            </span>
            <span className="text-muted-foreground text-xs">
              {busy
                ? `${offline ? 'It goes on by itself. ' : ''}Keep this tab open until they are done.`
                : added > 0
                  ? 'Drafts: students see them once you publish.'
                  : 'See below what went wrong.'}
            </span>
          </span>
          <CaretDownIcon className="text-muted-foreground size-4 transition-transform group-not-open:rotate-180" />
          {!busy && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close"
              onClick={(event) => {
                event.preventDefault();
                clear(offeringId);
                // What arrived of a video that failed is named on Lessons from now on.
                if (failed > 0) router.refresh();
              }}
            >
              <XIcon />
            </Button>
          )}
        </summary>
        <ul className="grid max-h-60 divide-y overflow-y-auto border-t px-4">
          {mine.map((upload) => (
            <li key={upload.id} className="grid gap-1.5 py-2.5">
              <span className="flex min-w-0 items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{upload.file.name}</span>
                {upload.state === 'added' && <CheckCircleIcon weight="fill" className="text-success size-4 shrink-0" />}
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                  {upload.state === 'sending'
                    ? `${upload.progress}%`
                    : upload.state === 'failed'
                      ? null
                      : STATE[upload.state]}
                </span>
                {upload.state === 'failed' && purposeOf(upload.file) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      patch(upload.id, { state: 'waiting', error: undefined });
                      void run();
                    }}
                  >
                    <ArrowClockwiseIcon /> Retry
                  </Button>
                )}
                {upload.state !== 'added' && upload.state !== 'saving' && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${upload.state === 'failed' ? 'Remove' : 'Cancel'} ${upload.file.name}`}
                    onClick={() => remove(upload)}
                  >
                    <XIcon />
                  </Button>
                )}
              </span>
              {upload.state === 'sending' && (
                <Progress value={upload.progress} className="h-1" aria-label={`Uploading ${upload.file.name}`} />
              )}
              {upload.error && (
                <span role="alert" className="text-destructive text-xs">
                  {upload.error}
                </span>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

// Each file chosen becomes a lesson of the module that is open.
function LessonPicker({ ref, to }: { ref: RefObject<HTMLInputElement | null>; to: Place }) {
  return (
    <input
      ref={ref}
      type="file"
      accept={LESSON_FILES}
      multiple
      hidden
      onChange={(event) => {
        if (event.target.files?.length) addLessons(event.target.files, to);
        event.target.value = '';
      }}
    />
  );
}

// M22b (VID-12): the viewer's videos that stopped on their way, on Lessons: with the tab they were sent from, or for good.
export function StoppedUploads({ offeringId, moduleId, stopped }: Place & { stopped: StoppedUpload[] }) {
  const input = useRef<HTMLInputElement>(null);
  const here = useSyncExternalStore(
    subscribe,
    () => uploads,
    () => NONE,
  );
  // What another tab is sending has not stopped: nothing is named before that is known. Asked once what stops at this
  // moment, as with a modal that closes, has let go of its lock. What this tab has listed is known by its size, as a file
  // that waits its turn has no key yet.
  const [onTheWay, setOnTheWay] = useState<Awaited<ReturnType<typeof keysOnTheWay>>>();
  useEffect(() => {
    const timer = setTimeout(() => void keysOnTheWay().then(setOnTheWay));
    return () => clearTimeout(timer);
  }, [stopped]);
  const left = stopped.filter(
    ({ key, size }) =>
      onTheWay && !onTheWay.has(key) && !dropped.has(key) && !here.some((upload) => upload.file.size === size),
  );
  if (left.length === 0) return null;
  return (
    <section aria-label="Videos not here completely" className="surface px-4 sm:px-5">
      <LessonPicker ref={input} to={{ offeringId, moduleId }} />
      <ul className="divide-y">
        {left.map(({ key, name, until }) => (
          <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5">
            <span className="grid min-w-0 flex-1 basis-60 gap-0.5">
              <span className="text-[0.9375rem] font-medium break-words">{name} is not here completely</span>
              <span className="text-muted-foreground text-[0.8125rem] text-pretty">
                Choose the file again and it goes on from where it stopped. What has arrived is kept until{' '}
                {formatDate(until)}.
              </span>
            </span>
            <span className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
                <UploadSimpleIcon /> Choose the file
              </Button>
              <ActionForm
                action={removeStopped}
                submitLabel="Remove"
                submitVariant="outline"
                submitSize="sm"
                confirm={{
                  title: `Remove “${name}”?`,
                  message: 'What has arrived of it is deleted. The file on your device stays as it is.',
                }}
              >
                <input type="hidden" name="key" value={key} />
              </ActionForm>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Files dropped anywhere on the Lessons page, or several chosen at once, into the module that is open.
export function LessonDrop({ offeringId, moduleId, moduleTitle }: Place & { moduleTitle: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const add = useEffectEvent((files: FileList) => addLessons(files, { offeringId, moduleId }));
  useEffect(() => {
    // A modal has its own drop area, and a row dragged to a new place carries no files. Next keeps the screen before
    // this one in the page, hidden, so a modal counts only while it can be seen.
    const ours = (event: DragEvent) =>
      Boolean(event.dataTransfer?.types.includes('Files')) &&
      ![...document.querySelectorAll('[role=dialog], [role=alertdialog]')].some(
        (modal) => modal.getClientRects().length,
      );
    const onOver = (event: DragEvent) => {
      if (!ours(event)) return;
      event.preventDefault();
      setOver(true);
    };
    // Leaving the window has no element it goes to.
    const onLeave = (event: DragEvent) => event.relatedTarget === null && setOver(false);
    const onDrop = (event: DragEvent) => {
      setOver(false);
      if (!ours(event) || !event.dataTransfer) return;
      event.preventDefault();
      add(event.dataTransfer.files);
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);
  return (
    <>
      <p className="text-muted-foreground text-sm">
        <span className="pointer-coarse:hidden">Drop videos and PDFs anywhere on this page, or </span>
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="text-brand-ink focus-visible:ring-ring/50 rounded-sm font-semibold underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] pointer-coarse:py-2"
        >
          <span className="pointer-coarse:hidden">choose several</span>
          <span className="hidden pointer-coarse:inline">Choose several files</span>
        </button>
        <span className="hidden pointer-coarse:inline"> at once</span>: each file becomes a lesson.
      </p>
      <LessonPicker ref={input} to={{ offeringId, moduleId }} />
      {over && (
        <div className="bg-background/80 pointer-events-none fixed inset-0 z-50 grid place-items-center p-6 backdrop-blur-xs">
          <p className="bg-card ring-brand shadow-elevated flex items-center gap-3 rounded-2xl px-6 py-5 text-base font-semibold ring-2">
            <UploadSimpleIcon className="text-brand-ink size-6 shrink-0" />
            Drop to add to “{moduleTitle}”
          </p>
        </div>
      )}
    </>
  );
}
