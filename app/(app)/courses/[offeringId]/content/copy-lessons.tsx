import { copyLessons } from './actions';
import { Choice } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { Checkbox } from '@/components/ui/checkbox';
import type { CopySource } from '@/lib/data/content';
import { istDateToDate } from '@/lib/domain/time';
import { formatDate } from '@/lib/format';

// M23 (INS-02; J2): another batch's lessons into this one, sharing its videos and files.
export function CopyLessonsDialog({ offeringId, sources }: { offeringId: string; sources: CopySource[] }) {
  return (
    <FormDialog
      openParam="copy"
      icon={<PageIcon name="lessons" className="size-8" />}
      title="Copy lessons"
      description="Every module and lesson of another batch, in the same order. Videos and files are shared, so nothing is uploaded again."
      action={copyLessons}
      submitLabel="Copy lessons"
      successMessage="Copied."
    >
      <input type="hidden" name="offeringId" value={offeringId} />
      <Choice
        name="fromOfferingId"
        label="From batch"
        options={sources.map(({ id, title, startsOn, lessons }) => ({
          value: id,
          label: title,
          detail: [
            ...(startsOn ? [`Started ${formatDate(istDateToDate(startsOn))}`] : []),
            lessons === 1 ? '1 lesson' : `${lessons} lessons`,
          ].join(' · '),
        }))}
        defaultValue={sources[0]?.id}
      />
      <label className="flex items-start gap-3 text-sm leading-snug">
        <Checkbox name="publish" value="true" className="mt-0.5" />
        <span className="grid gap-0.5">
          <b className="font-medium">Publish the copied lessons now</b>
          <span className="text-muted-foreground">
            Otherwise they wait as drafts. Quizzes always come as drafts, without dates.
          </span>
        </span>
      </label>
    </FormDialog>
  );
}
