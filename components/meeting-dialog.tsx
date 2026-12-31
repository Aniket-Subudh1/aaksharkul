import type { ReactNode } from 'react';
import { saveMeeting } from '@/app/(app)/meetings/actions';
import { Field } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { MeetingPeople } from '@/components/meeting-people';
import { PageIcon } from '@/components/page-icon';
import { Fact } from '@/components/section';
import { Input } from '@/components/ui/input';
import type { MeetingDetail } from '@/lib/data/meetings';
import { istDayKey, istTimeOfDay } from '@/lib/domain/time';
import { formatDay, formatTime } from '@/lib/format';

// M03c T4, mock-up R2-A: "New meeting" on the Meetings page (`?new=meeting`) and "Edit" on a meeting's page. Everyone
// invited gets an email with their own link, the passcode (T14) and a calendar file; people from the LMS also get a
// notification.
// T19 (decision 13): while it runs only its people change, so the rest is text; "Invite people" in the room opens it
// here (`?new=people`).
export function MeetingDialog({
  meeting,
  trigger,
  from,
}: {
  meeting?: MeetingDetail;
  trigger?: ReactNode;
  // The workspace's name, for the words about whom it may invite.
  from: string;
}) {
  const start = meeting?.session.scheduledStart;
  const end = meeting?.session.scheduledEnd;
  const running = meeting?.session.state === 'live';
  return (
    <FormDialog
      trigger={trigger}
      openParam={meeting ? 'people' : 'meeting'}
      size="wide"
      icon={<PageIcon name={running ? 'people' : 'meetings'} className="size-8" />}
      title={running ? 'People in this meeting' : meeting ? 'Change this meeting' : 'New meeting'}
      description={
        running
          ? 'It is running: people you add get their link and the passcode now and can join at once; people you take off leave it.'
          : meeting
            ? 'A new time or title is sent to everyone again; people you add are invited, people you take off are told.'
            : 'Everyone invited gets an email with their own link, the passcode and a calendar file.'
      }
      action={saveMeeting}
      submitLabel={running ? 'Save and invite' : meeting ? 'Save and tell everyone' : 'Schedule and send invitations'}
      successMessage={
        running
          ? 'Saved. The people you added are being invited.'
          : meeting
            ? 'Meeting changed.'
            : 'Meeting scheduled. The invitations are on their way.'
      }
    >
      {meeting && <input type="hidden" name="meetingId" value={meeting.id} />}
      {meeting && start && end && running ? (
        <>
          <dl className="text-sm">
            <Fact label="When">
              {formatDay(start)}, {formatTime(start)} to {formatTime(end)}
            </Fact>
          </dl>
          <input type="hidden" name="title" value={meeting.session.title} />
          <input type="hidden" name="date" value={istDayKey(start)} />
          <input type="hidden" name="startTime" value={istTimeOfDay(start)} />
          <input type="hidden" name="endTime" value={istTimeOfDay(end)} />
        </>
      ) : (
        <>
          <Field name="title" label="Title">
            <Input name="title" required maxLength={160} defaultValue={meeting?.session.title} />
          </Field>
          <Field name="date" label="Date">
            <Input
              name="date"
              type="date"
              required
              defaultValue={start ? istDayKey(start) : undefined}
              className="w-44"
            />
          </Field>
          <div role="group" aria-label="Time" className="grid grid-cols-2 gap-5 sm:max-w-sm">
            <Field name="startTime" label="Starts">
              <Input name="startTime" type="time" required defaultValue={start ? istTimeOfDay(start) : '16:00'} />
            </Field>
            <Field name="endTime" label="Ends">
              <Input name="endTime" type="time" required defaultValue={end ? istTimeOfDay(end) : '17:00'} />
            </Field>
          </div>
        </>
      )}
      <MeetingPeople
        from={from}
        owner={meeting?.owner ?? null}
        initial={{
          coHosts: meeting?.coHosts ?? [],
          members: meeting?.members ?? [],
          guests: meeting?.guests?.map((g) => g.email) ?? [],
        }}
      />
    </FormDialog>
  );
}
