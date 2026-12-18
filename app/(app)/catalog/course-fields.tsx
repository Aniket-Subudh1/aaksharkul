import { Field } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { NumberInput } from '@/components/number-input';
import { Input } from '@/components/ui/input';
import type { Credits } from '@/lib/domain/catalog';

// The fields of New course (/catalog) and Edit details (/catalog/[id]): title, code, credits, and once it exists, status.
export function CourseFields({
  course,
  codeLocked = false,
}: {
  course?: { code: string | null; title: string; credits: Credits; status: string };
  codeLocked?: boolean;
}) {
  return (
    <>
      <Field name="title" label="Title">
        <Input
          name="title"
          required
          maxLength={160}
          defaultValue={course?.title}
          placeholder="Data Structures with C"
        />
      </Field>
      {codeLocked && course ? (
        <div className="grid gap-1 text-sm">
          <span className="font-medium">Code</span>
          <span>
            {course.code}
            <span className="text-muted-foreground"> · fixed, because the course has been offered</span>
          </span>
          <input type="hidden" name="code" value={course.code ?? ''} />
        </div>
      ) : (
        <Field name="code" label="Code">
          <Input
            name="code"
            required
            maxLength={20}
            defaultValue={course?.code ?? undefined}
            placeholder="CSE2101"
            className="sm:w-56"
          />
        </Field>
      )}
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Credits</legend>
        <div role="group" aria-label="Credits" className="grid grid-cols-3 gap-3 sm:w-80">
          {(['theory', 'practice', 'project'] as const).map((part) => (
            <Field key={part} name={part} label={part.charAt(0).toUpperCase() + part.slice(1)}>
              <NumberInput
                name={part}
                required
                min={0}
                max={30}
                step={0.5}
                defaultValue={course?.credits[part] ?? 0}
                className="w-full"
              />
            </Field>
          ))}
        </div>
        <p className="text-muted-foreground text-xs leading-relaxed">
          With 0 in all three it is a non-credit course: videos and quizzes, without outcomes or marks.
        </p>
      </fieldset>
      {course ? (
        <Choice
          name="status"
          label="Status"
          options={[
            { value: 'active', label: 'Active' },
            { value: 'draft', label: 'Draft' },
            { value: 'archived', label: 'Archived' },
          ]}
          defaultValue={course.status}
        />
      ) : (
        <input type="hidden" name="status" value="active" />
      )}
    </>
  );
}
