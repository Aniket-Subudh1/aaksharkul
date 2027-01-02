import type { ReactNode } from 'react';
import { CaretRightIcon, CheckIcon } from '@phosphor-icons/react/ssr';
import { setLessonPublished } from '@/app/(app)/courses/[offeringId]/content/actions';
import { openNotification } from '@/app/(app)/notifications/actions';
import { ActionForm } from '@/components/action-form';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { cn } from '@/lib/cn';
import type { NotificationRow } from '@/lib/data/notifications';
import { formatShortDate, formatTime } from '@/lib/format';
import type { NotificationKind } from '@/lib/models/notification';

// What each kind is called, and its picture.
export const NOTICE: Record<NotificationKind, { label: string; icon: PageIconName }> = {
  'plan.requested': { label: 'Course plan needed', icon: 'plan' },
  'plan.published': { label: 'Course plan published', icon: 'plan' },
  'live.scheduled': { label: 'Live class scheduled', icon: 'live' },
  'live.changed': { label: 'Live class changed', icon: 'session' },
  'live.cancelled': { label: 'Live class cancelled', icon: 'missing' },
  'live.started': { label: 'Live class started', icon: 'live' },
  'meeting.invited': { label: 'Meeting invitation', icon: 'meetings' },
  'meeting.changed': { label: 'Meeting changed', icon: 'meetings' },
  'meeting.cancelled': { label: 'Meeting cancelled', icon: 'missing' },
  'meeting.started': { label: 'Meeting started', icon: 'meetings' },
  'assessment.published': { label: 'New assessment', icon: 'evaluation' },
  'assessment.dueSoon': { label: 'Due soon', icon: 'deadline' },
  'results.published': { label: 'Results published', icon: 'results' },
  'bank.drafted': { label: 'AI drafts', icon: 'sparkle' },
  'task.assigned': { label: 'Project task', icon: 'task' },
  'gradeSheet.published': { label: 'Grade sheet published', icon: 'results' },
  'announcement.posted': { label: 'Announcement', icon: 'notifications' },
  'course.enrolled': { label: 'Added to a course', icon: 'courses' },
  'notice.posted': { label: 'Notice', icon: 'envelope' },
  'question.asked': { label: 'New question', icon: 'chat' },
  'question.answered': { label: 'Question answered', icon: 'chat' },
  'video.ready': { label: 'Video ready', icon: 'lessons' },
  'test.given': { label: 'New test', icon: 'evaluation' },
  'test.tomorrow': { label: 'Test tomorrow', icon: 'deadline' },
  'test.corrected': { label: 'Marks changed', icon: 'results' },
  'test.late': { label: 'Late answers', icon: 'results' },
  'certificate.issued': { label: 'Certificate ready', icon: 'trophy' },
  'access.ending': { label: 'Access ending', icon: 'deadline' },
  'live.soon': { label: 'Class starts soon', icon: 'live' },
  'test.open': { label: 'Test open', icon: 'evaluation' },
  'students.added': { label: 'Students added', icon: 'users' },
  'classes.done': { label: 'Classes', icon: 'offerings' },
  'survey.opened': { label: 'Course survey', icon: 'chat' },
  'export.finished': { label: 'Your file', icon: 'document' },
};

// One of another workspace opens as a page load, through the switch (notifications/open/route.ts).
const OPEN_ELSEWHERE = { method: 'post', action: '/notifications/open' };

// Notices, newest first: the bell's panel and /notifications. Pressing one opens its page and marks it read.
export function NotificationList({ rows, onOpen }: { rows: readonly NotificationRow[]; onOpen?: () => void }) {
  return (
    <ul className="divide-border/80 divide-y divide-dashed">
      {rows.map((row) => {
        const { label, icon } = NOTICE[row.kind];
        return (
          <li key={row.id}>
            <form {...(row.workspace ? OPEN_ELSEWHERE : { action: openNotification, onSubmit: onOpen })}>
              <input type="hidden" name="id" value={row.id} />
              <button
                type="submit"
                className="hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.05] group flex w-full items-start gap-3 px-4.5 py-3 text-left transition-colors outline-none"
              >
                <span className="bg-brand-soft grid size-9 shrink-0 place-items-center rounded-full">
                  <PageIcon name={icon} className="size-5" />
                </span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className={cn('line-clamp-2 text-sm leading-snug wrap-anywhere', !row.read && 'font-semibold')}>
                    {row.title}
                  </span>
                  <span className="text-muted-foreground text-[0.8125rem]">
                    {label} · {formatShortDate(row.createdAt)}, {formatTime(row.createdAt)}
                    {row.workspace && ` · ${row.workspace.name}`}
                  </span>
                </span>
                {row.read ? (
                  <CaretRightIcon className="text-muted-foreground mt-1 size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                ) : (
                  <span className="bg-brand mt-1.5 size-2 shrink-0 rounded-full">
                    <span className="sr-only">Unread</span>
                  </span>
                )}
              </button>
            </form>
            {row.lesson && <div className="-mt-1 pb-3 pl-16.5">{publish(row.lesson)}</div>}
          </li>
        );
      })}
    </ul>
  );
}

// A video that is ready can go out from its notice, without a visit to Lessons.
const publish = ({ offeringId, id, published }: NonNullable<NotificationRow['lesson']>): ReactNode =>
  published ? (
    <p className="text-success flex items-center gap-1.5 text-[0.8125rem] font-medium">
      <CheckIcon weight="bold" className="size-3.5" /> Published
    </p>
  ) : (
    <ActionForm action={setLessonPublished} submitLabel="Publish lesson" submitVariant="outline" submitSize="sm">
      <input type="hidden" name="offeringId" value={offeringId} />
      <input type="hidden" name="lessonId" value={id} />
      <input type="hidden" name="published" value="true" />
    </ActionForm>
  );
