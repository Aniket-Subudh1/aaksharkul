import type { ReactNode } from 'react';
import { createCourse } from '@/app/(app)/courses/actions';
import { Field } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { Input } from '@/components/ui/input';

// M20 (SMP-02): a course needs a name and nothing else; it opens on its Overview, which says what is left. From My
// courses and from a first-time teacher's Home.
export function NewCourseDialog({ trigger }: { trigger: ReactNode }) {
  return (
    <FormDialog
      trigger={trigger}
      openParam="course"
      icon={<PageIcon name="course" className="size-8" />}
      title="New course"
      description="Give it a name. You can change it later and add everything else inside."
      action={createCourse}
      submitLabel="Create course"
      successMessage="Created. Opening your course…"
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
    </FormDialog>
  );
}
