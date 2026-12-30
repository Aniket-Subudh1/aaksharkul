'use client';

import { useState, type ReactNode } from 'react';
import { Choice } from '@/components/choice';
import type { CourseOption } from '@/lib/data/offerings';
import { PROJECT_MODES } from '@/lib/schemas/structure';

// The course of a new class, and who takes it. One that its programme's students choose starts with those who chose it,
// who come from any section: so it is one class for the whole batch, unless someone wants one for each. `children` stand
// between the two: the sections.
export function CourseAndStudents({
  courses,
  sectioned,
  children,
}: {
  courses: CourseOption[];
  sectioned: boolean;
  children: ReactNode;
}) {
  // An only course is chosen already (`Choice`).
  const [courseId, setCourseId] = useState(courses.length === 1 ? courses[0].id : '');
  const [together, setTogether] = useState(true);
  const course = courses.find((one) => one.id === courseId);
  const elective = String(course?.elective ?? false);
  const whole = Boolean(course?.elective && sectioned && together);
  return (
    <>
      <Choice
        name="courseId"
        label="Course"
        options={courses.map(({ id, label }) => ({ value: id, label }))}
        placeholder="Choose a course"
        onValueChange={setCourseId}
      />
      {course?.project && (
        <Choice
          name="projectMode"
          label="How projects are tracked"
          options={PROJECT_MODES.map((mode) => ({
            value: mode,
            label: mode === 'github' ? 'GitHub repositories' : 'Task tracker',
          }))}
          defaultValue="tracker"
        />
      )}
      {course?.elective && sectioned && (
        <label className="flex items-center gap-2.5 text-sm pointer-fine:-my-0.5 pointer-fine:py-0.5">
          <input
            type="checkbox"
            checked={together}
            onChange={(event) => setTogether(event.target.checked)}
            className="accent-foreground size-4"
          />
          One class for the whole batch
        </label>
      )}
      {/* The sections stay, so that one taken out is still out when they are asked for again. */}
      {whole && <input type="hidden" name="sections[]" value="*" />}
      <fieldset hidden={whole} disabled={whole} className="contents">
        {children}
      </fieldset>
      <Choice
        key={elective}
        name="elective"
        label="Who takes it"
        options={[
          { value: 'false', label: sectioned && !whole ? 'Everyone in these sections' : 'Everyone in this batch' },
          { value: 'true', label: 'Those who choose it; I will add them' },
        ]}
        defaultValue={elective}
      />
    </>
  );
}
