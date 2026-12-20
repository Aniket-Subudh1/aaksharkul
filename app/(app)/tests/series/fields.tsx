import { Field } from '@/components/action-form';
import { Input } from '@/components/ui/input';
import { SERIES_LIMITS } from '@/lib/schemas/series';

// A series' name and its line for the students: in New series, and in Change name on its page.
export function SeriesFields({ title = '', line = '' }: { title?: string; line?: string }) {
  return (
    <>
      <Field name="title" label="Name">
        <Input
          name="title"
          defaultValue={title}
          required
          minLength={SERIES_LIMITS.titleMin}
          maxLength={SERIES_LIMITS.titleMax}
          placeholder="Sunday mock tests"
        />
      </Field>
      <Field name="line" label="One line for the students">
        <Input
          name="line"
          defaultValue={line}
          maxLength={SERIES_LIMITS.line}
          placeholder="One test every Sunday at 10"
        />
      </Field>
    </>
  );
}
