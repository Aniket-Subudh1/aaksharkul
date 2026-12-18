import type { ReactNode } from 'react';
import { scheduleSession, updateSession } from './actions';
import { Field } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { formatDuration, formatPct } from '@/lib/format';
import { LENGTHS_MIN, type AttendanceMode } from '@/lib/schemas/live';

export type SessionValues = {
  id: string;
  title: string;
  day: string;
  startTime: string;
  lengthMin: number;
  attendanceMode: AttendanceMode;
};

// "Schedule a class" on the Live tab and "Edit" on a class (A-68): a date, a start time and a length, with the title
// and date taken from the course calendar when there is a next session.
export function SessionDialog({
  offeringId,
  category,
  thresholdPct,
  session,
  next,
  trigger,
}: {
  offeringId: string;
  category: 'ugc' | 'skill';
  thresholdPct: number;
  session?: SessionValues;
  next?: { title: string; day: string } | null;
  trigger: ReactNode;
}) {
  return (
    <FormDialog
      trigger={trigger}
      // M03b: a new class can also be opened from a link, `?new=schedule`.
      openParam={session ? undefined : 'schedule'}
      icon={<PageIcon name="session" className="size-8" />}
      title={session ? 'Change this class' : 'Schedule a live class'}
      description={
        session
          ? 'Students are told about a new title or time.'
          : 'Students are told straight away. You can start the class 15 minutes early.'
      }
      action={session ? updateSession : scheduleSession}
      submitLabel={session ? 'Save changes' : 'Schedule class'}
      successMessage={session ? 'Class updated.' : 'Class scheduled. Your students have been told.'}
    >
      <input type="hidden" name="offeringId" value={offeringId} />
      {session && <input type="hidden" name="sessionId" value={session.id} />}
      <Field
        name="title"
        label="What is the class about?"
        hint={next && !session ? 'From your course calendar.' : undefined}
      >
        <Input name="title" required maxLength={160} defaultValue={session?.title ?? next?.title} />
      </Field>
      <Field name="date" label="Date">
        <Input name="date" type="date" required defaultValue={session?.day ?? next?.day} className="w-44" />
      </Field>
      <div role="group" aria-label="Time" className="grid grid-cols-2 gap-5 sm:max-w-sm">
        <Field name="startTime" label="Starts at">
          <Input name="startTime" type="time" required defaultValue={session?.startTime ?? '10:00'} />
        </Field>
        <Field name="lengthMin" label="Length">
          <NativeSelect name="lengthMin" defaultValue={String(session?.lengthMin ?? 60)}>
            {LENGTHS_MIN.map((minutes) => (
              <NativeSelectOption key={minutes} value={minutes}>
                {formatDuration(minutes * 60)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
      </div>
      {category === 'skill' ? (
        <>
          <input type="hidden" name="attendanceMode" value="derived" />
          <p className="text-muted-foreground text-sm">
            Attendance on a skill course is automatic: present after {formatPct(thresholdPct)} of the class in the room.
          </p>
        </>
      ) : (
        <Choice
          name="attendanceMode"
          label="Attendance"
          options={[
            {
              value: 'manual',
              label: 'I take attendance in class',
              detail: 'Students who join are ticked present; you correct the list and save.',
            },
            {
              value: 'derived',
              label: 'Automatic',
              detail: `Present after ${formatPct(thresholdPct)} of the class in the room.`,
            },
          ]}
          defaultValue={session?.attendanceMode ?? 'manual'}
        />
      )}
      <p className="text-muted-foreground text-xs">
        A class still open 30 minutes after its end time is ended for you.
      </p>
    </FormDialog>
  );
}
