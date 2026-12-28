'use client';

import { useState } from 'react';
import { Field } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { Input } from '@/components/ui/input';
import type { RunCourse, RunRow } from '@/lib/data/runs';

// A batch's few fields (M23 J1): while it is being made the course it is of, then its name and its days. The name is
// filled in from the course until someone types their own.
export function RunFields({
  courses = [],
  courseId,
  run,
  today,
}: {
  courses?: RunCourse[];
  courseId?: string;
  run?: Pick<RunRow, 'title' | 'startsOn' | 'endsOn'>;
  today: string;
}) {
  const nameFor = (id: string | undefined) => {
    const course = courses.find((one) => one.id === id);
    return course ? `${course.title.slice(0, 140)} · Batch ${course.runs + 1}` : '';
  };
  const first = courses.length === 1 ? courses[0].id : courseId;
  const [title, setTitle] = useState(run?.title ?? nameFor(first));
  const [own, setOwn] = useState(run !== undefined);
  return (
    <>
      {!run && (
        <Choice
          name="courseId"
          label="Course"
          placeholder="Choose a course"
          options={courses.map((course) => ({ value: course.id, label: course.title }))}
          defaultValue={first}
          onValueChange={(id) => !own && setTitle(nameFor(id))}
        />
      )}
      <Field name="title" label="Batch name" hint={run ? undefined : 'For example: JEE 2028 · Morning.'}>
        <Input
          name="title"
          required
          minLength={2}
          maxLength={160}
          autoComplete="off"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setOwn(true);
          }}
        />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field name="startsOn" label="Starts on">
          <Input name="startsOn" type="date" required defaultValue={run?.startsOn ?? today} />
        </Field>
        <Field name="endsOn" label="Ends on" hint="After it, nobody new can join. Those in it keep everything.">
          <Input name="endsOn" type="date" defaultValue={run?.endsOn ?? ''} />
        </Field>
      </div>
    </>
  );
}
