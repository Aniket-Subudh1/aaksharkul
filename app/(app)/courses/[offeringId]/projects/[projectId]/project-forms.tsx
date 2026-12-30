import { linkRepository, saveReview, saveTask } from '../actions';
import { Field } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { NumberInput } from '@/components/number-input';
import { PageIcon } from '@/components/page-icon';
import { RichTextEditor } from '@/components/rich-text-editor';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ProjectView, TaskView } from '@/lib/data/projects';
import { istDayKey, istTimeOfDay } from '@/lib/domain/time';
import { BRAND } from '@/lib/schemas/common';

// M07 T7: a task for one member, due at the end of a day; a new one starts in Backlog and its assignee is told.
export function TaskDialog({
  openParam,
  project,
  task,
}: {
  openParam: string;
  project: ProjectView['project'];
  task?: TaskView;
}) {
  return (
    <FormDialog
      openParam={openParam}
      icon={<PageIcon name="task" className="size-8" />}
      title={task ? 'Edit the task' : 'New task'}
      description={task ? 'Changing the assignee tells the new one.' : 'It starts in Backlog. Its assignee is told.'}
      action={saveTask}
      submitLabel={task ? 'Save changes' : 'Add task'}
      successMessage={task ? 'Task saved.' : 'Task added.'}
    >
      <input type="hidden" name="projectId" value={project.id} />
      {task && <input type="hidden" name="taskId" value={task.id} />}
      <Field name="title" label="Task">
        <Input
          name="title"
          required
          minLength={3}
          maxLength={160}
          defaultValue={task?.title}
          placeholder="Interview 10 residents"
        />
      </Field>
      <Field name="description" label="Details (optional)">
        <RichTextEditor name="description" label="Details" initial={task?.description ?? null} />
      </Field>
      <Choice
        name="assigneeId"
        label="Who does it"
        options={project.members.map((m) => ({ value: m.id, label: m.name }))}
        defaultValue={task?.assignee.id ?? project.members[0]?.id}
      />
      <Field name="dueOn" label="Due on">
        <Input
          name="dueOn"
          type="date"
          required
          defaultValue={task ? istDayKey(task.dueAt) : undefined}
          className="w-44"
        />
      </Field>
    </FormDialog>
  );
}

// M07 T8: a review on a date and time; a new one may be held as a live class, which only the team is told about.
export function ReviewDialog({
  openParam,
  projectId,
  review,
}: {
  openParam: string;
  projectId: string;
  review?: ProjectView['reviews'][number];
}) {
  return (
    <FormDialog
      openParam={openParam}
      icon={<PageIcon name="evaluation" className="size-8" />}
      title={review ? 'Edit the review' : 'New review'}
      description="Marked on the marking policy’s project rubric. The project internal is the average of the reviews."
      action={saveReview}
      submitLabel={review ? 'Save changes' : 'Add review'}
      successMessage={review ? 'Review saved.' : 'Review added.'}
    >
      <input type="hidden" name="projectId" value={projectId} />
      {review && <input type="hidden" name="reviewId" value={review.id} />}
      <Field name="title" label="Title">
        <Input
          name="title"
          required
          minLength={3}
          maxLength={120}
          defaultValue={review?.title}
          placeholder="Mid-semester review"
        />
      </Field>
      <Field name="date" label="Date">
        <Input
          name="date"
          type="date"
          required
          defaultValue={review ? istDayKey(review.heldOn) : undefined}
          className="w-44"
        />
      </Field>
      <Field name="time" label="Time">
        <Input
          name="time"
          type="time"
          required
          defaultValue={review ? istTimeOfDay(review.heldOn) : '10:00'}
          className="w-36"
        />
      </Field>
      {review ? (
        review.sessionId && (
          <p className="text-muted-foreground text-xs">Its live class moves with it, if it has not started.</p>
        )
      ) : (
        <div className="group/live grid gap-5">
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" name="live" value="true" data-flag className="accent-foreground mt-0.5 size-4" />
            <span className="grid">
              Hold it as a live class
              <span className="text-muted-foreground text-xs">Only the team is told; it takes no attendance.</span>
            </span>
          </label>
          <div className="hidden group-has-[[data-flag]:checked]/live:block">
            <Field name="lengthMin" label="Length">
              <NumberInput name="lengthMin" min={15} max={240} unit="minutes" defaultValue={60} required />
            </Field>
          </div>
        </div>
      )}
    </FormDialog>
  );
}

// M07 T5: the team links its repository once the LMS's GitHub App is installed on it.
export function LinkRepositoryDialog({ projectId, installUrl }: { projectId: string; installUrl: string | null }) {
  return (
    <FormDialog
      trigger={<Button size="sm">Link the repository</Button>}
      icon={<PageIcon name="github" className="size-8" />}
      title="Link the repository"
      description={`Install ${BRAND.product}’s GitHub App on it first.`}
      action={linkRepository}
      submitLabel="Link the repository"
      successMessage="Linked. Its commits arrive within a minute."
    >
      <input type="hidden" name="projectId" value={projectId} />
      <Field name="repo" label="Repository" hint="As GitHub shows it, owner/name.">
        <Input name="repo" required placeholder="your-team/smart-attendance" className="font-mono" />
      </Field>
      {installUrl && (
        <a
          href={installUrl}
          target="_blank"
          rel="noreferrer"
          className="text-primary text-[0.8125rem] font-medium hover:underline"
        >
          Install the App on a repository
        </a>
      )}
    </FormDialog>
  );
}
