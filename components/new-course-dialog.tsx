'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FilePdfIcon, VideoCameraIcon, XIcon } from '@phosphor-icons/react';
import { createCourse } from '@/app/(app)/courses/actions';
import { Field } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { addLessons, LESSON_FILES, NOT_A_LESSON, purposeOf } from '@/components/lesson-uploads';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { formatBytes } from '@/lib/format';

// M20 (SMP-02): a course needs a name and nothing else; it opens on its Overview, which says what is left. From My
// courses and from a first-time teacher's Home. Files given with the name become its first lessons: they are sent once
// the course is made, so nobody waits here and nothing is stored for a course that never is.
export function NewCourseDialog({ trigger }: { trigger: ReactNode }) {
  const [files, setFiles] = useState<File[]>([]);
  return (
    <FormDialog
      trigger={trigger}
      openParam="course"
      icon={<PageIcon name="course" className="size-8" />}
      title="New course"
      description="Name it, and drop in your videos if you have them."
      action={async (input) => {
        const made = await createCourse(input);
        const lessons = files.filter(purposeOf);
        if (made.ok && lessons.length > 0) addLessons(lessons, made.data);
        return made;
      }}
      submitLabel="Create course"
      successMessage="Created. Opening your course…"
      unsaved={files.length > 0}
    >
      <Field name="title" label="Course title">
        <Input
          name="title"
          required
          minLength={3}
          maxLength={160}
          autoComplete="off"
          placeholder="For example: Spoken English in 30 days"
        />
      </Field>
      <FirstLessons files={files} onFiles={setFiles} />
    </FormDialog>
  );
}

function FirstLessons({ files, onFiles }: { files: File[]; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  // The box starts empty each time it opens.
  useEffect(() => () => onFiles([]), [onFiles]);
  const add = (more: FileList) => onFiles([...files, ...Array.from(more)]);
  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium">
        First lessons <span className="text-muted-foreground font-normal">(optional)</span>
      </span>
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          add(event.dataTransfer.files);
        }}
        className={cn(
          'border-input grid justify-items-center gap-1 rounded-2xl border border-dashed px-4 py-5 text-center transition-colors',
          over && 'border-brand bg-brand-soft/60',
        )}
      >
        <PageIcon name="video" className="mb-1 size-8" />
        <span className="text-sm font-semibold">Drop videos or PDFs here</span>
        <span className="text-muted-foreground max-w-sm text-[0.8125rem] leading-relaxed text-pretty">
          Each file becomes a lesson, named after the file. Students see nothing until you publish.
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2 h-9 px-4"
          onClick={() => input.current?.click()}
        >
          Select files
        </Button>
        <input
          ref={input}
          type="file"
          accept={LESSON_FILES}
          multiple
          hidden
          onChange={(event) => {
            if (event.target.files?.length) add(event.target.files);
            event.target.value = '';
          }}
        />
      </div>
      {files.length > 0 && (
        <ul className="ring-border grid max-h-52 divide-y overflow-y-auto rounded-2xl px-3.5 ring-1">
          {files.map((file, i) => (
            <li key={`${file.name}-${i}`} className="flex items-center gap-3 py-2 text-sm">
              {file.type === 'application/pdf' ? (
                <FilePdfIcon className="text-muted-foreground size-5 shrink-0" />
              ) : (
                <VideoCameraIcon className="text-muted-foreground size-5 shrink-0" />
              )}
              <span className="grid min-w-0 flex-1">
                <span className="truncate font-medium">{file.name}</span>
                {!purposeOf(file) && (
                  <span role="alert" className="text-destructive text-xs">
                    {NOT_A_LESSON}
                  </span>
                )}
              </span>
              <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{formatBytes(file.size)}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${file.name}`}
                onClick={() => onFiles(files.filter((_, at) => at !== i))}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
