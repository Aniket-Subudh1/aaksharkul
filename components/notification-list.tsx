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
import type { ModuleKey } from '@/lib/schemas/modules';

// What each kind is called, its picture, and the module it comes from.
export const NOTICE: Record<NotificationKind, { label: string; icon: PageIconName; module: ModuleKey }> = {
  'plan.requested': { label: 'Course plan needed', icon: 'plan', module: 'structure' },
  'plan.published': { label: 'Course plan published', icon: 'plan', module: 'structure' },
  'live.scheduled': { label: 'Live class scheduled', icon: 'live', module: 'live' },
  'live.changed': { label: 'Live class changed', icon: 'session', module: 'live' },
  'live.cancelled': { label: 'Live class cancelled', icon: 'missing', module: 'live' },
  'live.started': { label: 'Live class started', icon: 'live', module: 'live' },
  'meeting.invited': { label: 'Meeting invitation', icon: 'meetings', module: 'live' },
  'meeting.changed': { label: 'Meeting changed', icon: 'meetings', module: 'live' },
  'meeting.cancelled': { label: 'Meeting cancelled', icon: 'missing', module: 'live' },
  'meeting.started': { label: 'Meeting started', icon: 'meetings', module: 'live' },
  'assessment.published': { label: 'New assessment', icon: 'evaluation', module: 'assessments' },
  'assessment.dueSoon': { label: 'Due soon', icon: 'deadline', module: 'assessments' },
  'results.published': { label: 'Results published', icon: 'results', module: 'assessments' },
  'bank.drafted': { label: 'AI drafts', icon: 'sparkle', module: 'ai' },
  'task.assigned': { label: 'Project task', icon: 'task', module: 'projects' },
  'gradeSheet.published': { label: 'Grade sheet published', icon: 'results', module: 'evaluation' },
  'announcement.posted': { label: 'Announcement', icon: 'notifications', module: 'courses' },
  'course.enrolled': { label: 'Added to a course', icon: 'courses', module: 'courses' },
  'notice.posted': { label: 'Notice', icon: 'envelope', module: 'core' },
  'question.asked': { label: 'New question', icon: 'chat', module: 'courses' },
  'question.answered': { label: 'Question answered', icon: 'chat', module: 'courses' },
  'video.ready': { label: 'Video ready', icon: 'lessons', module: 'courses' },
  'test.given': { label: 'New test', icon: 'evaluation', module: 'tests' },
  'test.tomorrow': { label: 'Test tomorrow', icon: 'deadline', module: 'tests' },
  'test.corrected': { label: 'Marks changed', icon: 'results', module: 'tests' },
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
