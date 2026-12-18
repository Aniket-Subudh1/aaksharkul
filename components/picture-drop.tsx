'use client';

import { useRef, useState, type ReactNode } from 'react';
import { CameraIcon, CircleNotchIcon } from '@phosphor-icons/react';
import { sendFile, toJpeg } from '@/components/file-upload';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { TAB_WORKSPACE, type ActionResult } from '@/lib/errors';
import { UPLOAD_PURPOSES } from '@/lib/schemas/uploads';

// A picture changed where it is shown, as a cover or a profile picture is on Facebook (Aniket, 18 Dec 2026): a camera
// button on it, or a picture dropped on it. It is cropped to its purpose's frame in the browser, sent straight to
// storage and saved at once, and shows from the moment it is chosen. The caller gives it a new `key` when the saved
// picture changes.
export function PictureDrop({
  purpose,
  contextId,
  name,
  fields,
  action,
  label,
  iconOnly = false,
  className,
  buttonClassName,
  children,
}: {
  purpose: 'offering-cover' | 'workspace-logo';
  contextId: string;
  // The file's field, and the others the action reads.
  name: string;
  fields?: Record<string, string>;
  action: (input: FormData) => Promise<ActionResult<unknown>>;
  label: string;
  iconOnly?: boolean;
  className?: string;
  buttonClassName?: string;
  children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const { contentTypes, image } = UPLOAD_PURPOSES[purpose];
  const busy = progress !== null;

  async function save(file: File | undefined) {
    if (!file || busy) return;
    setError(null);
    setProgress(0);
    try {
      const picture = await toJpeg(file, image.width, image.height);
      setPreview(URL.createObjectURL(picture));
      const value = await sendFile(picture, { purpose, contextId }, setProgress);
      const body = new FormData();
      for (const [field, text] of Object.entries(fields ?? {})) body.set(field, text);
      body.append(`${name}[]`, JSON.stringify(value));
      const workspace = document.querySelector<HTMLElement>('[data-ws]')?.dataset.ws;
      if (workspace) body.set(TAB_WORKSPACE, workspace);
      const result = await action(body);
      if (!result.ok) throw new Error(result.message);
    } catch (cause) {
      setPreview(null);
      setError(cause instanceof Error ? cause.message : 'The picture could not be saved. Try again.');
    } finally {
      setProgress(null);
    }
  }

  return (
    <div
      className={cn('relative', className)}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void save(event.dataTransfer.files[0]);
      }}
    >
      {children}
      {preview && (
        // eslint-disable-next-line @next/next/no-img-element -- an object URL of the picture being saved
        <img src={preview} alt="" className="absolute inset-0 size-full rounded-[inherit] object-cover" />
      )}
      {over && (
        <span className="ring-brand bg-brand/15 pointer-events-none absolute inset-0 rounded-[inherit] ring-2" />
      )}
      <input
        ref={input}
        type="file"
        accept={contentTypes.join(',')}
        hidden
        onChange={(event) => {
          void save(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <Button
        type="button"
        variant="outline"
        size={iconOnly ? 'icon' : 'sm'}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : undefined}
        aria-busy={busy}
        disabled={busy}
        onClick={() => input.current?.click()}
        className={cn('bg-card hover:bg-card absolute rounded-full print:hidden', buttonClassName)}
      >
        {busy ? <CircleNotchIcon className="animate-spin" /> : <CameraIcon />}
        {!iconOnly && (busy ? `Saving ${progress}%` : label)}
      </Button>
      {error && (
        <p
          role="alert"
          className="bg-card text-destructive absolute top-3 left-3 max-w-[calc(100%-1.5rem)] rounded-lg px-3 py-1.5 text-sm font-medium shadow-sm"
        >
          {error}
        </p>
      )}
    </div>
  );
}
