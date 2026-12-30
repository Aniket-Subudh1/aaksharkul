import { saveProject } from './actions';
import { Field } from '@/components/action-form';
import { Choice, Several } from '@/components/choice';
import { DialogStep, FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { RichTextEditor } from '@/components/rich-text-editor';
import { Input } from '@/components/ui/input';
import type { ProjectsView } from '@/lib/data/projects';
import { istDayKey } from '@/lib/domain/time';
import type { RichTextDoc } from '@/lib/schemas/common';

export type ProjectDraft = {
  id: string;
  title: string;
  description: RichTextDoc | null;
  memberIds: string[];
  guideId: string;
  startsOn: Date;
  dueOn: Date;
};

// M07 T3: a team's project — its title, what it is about, its members (a student is in one project only), its guide and
// its dates. Opened from the URL (`?new=project`, or `?new=edit` on the project's page).
export function ProjectDialog({
  offeringId,
  openParam,
  view,
  project,
}: {
  offeringId: string;
  openParam: string;
  view: Pick<ProjectsView, 'students' | 'faculty'>;
  project?: ProjectDraft;
}) {
  const free = view.students.filter((s) => !s.projectId || s.projectId === project?.id);
  return (
    <FormDialog
      openParam={openParam}
      size="wide"
      steps={2}
      icon={<PageIcon name="projects" className="size-8" />}
      title={project ? 'Edit the project' : 'New project'}
      description="A team of this class. A student is in one project at a time."
      action={saveProject}
      submitLabel={project ? 'Save changes' : 'Create project'}
      successMessage={project ? 'Project saved.' : 'Project created.'}
    >
      <input type="hidden" name="offeringId" value={offeringId} />
      {project && <input type="hidden" name="projectId" value={project.id} />}
      <DialogStep n={1}>
        <Field name="title" label="Title">
          <Input
            name="title"
            required
            minLength={3}
            maxLength={160}
            defaultValue={project?.title}
            placeholder="Smart attendance app"
          />
        </Field>
        <Field name="description" label="What it is about (optional)">
          <RichTextEditor name="description" label="What it is about" initial={project?.description ?? null} />
        </Field>
        <div role="group" aria-label="Dates" className="grid grid-cols-2 gap-5 sm:max-w-sm">
          <Field name="startsOn" label="Starts on">
            <Input
              name="startsOn"
              type="date"
              required
              defaultValue={project ? istDayKey(project.startsOn) : undefined}
            />
          </Field>
          <Field name="dueOn" label="Due on">
            <Input name="dueOn" type="date" required defaultValue={project ? istDayKey(project.dueOn) : undefined} />
          </Field>
        </div>
      </DialogStep>
      <DialogStep n={2}>
        {free.length === 0 ? (
          <p className="text-muted-foreground text-[0.8125rem]">Every student of the class is already in a team.</p>
        ) : (
          <Several
            name="member[]"
            label="Team"
            options={free.map((s) => ({ value: s.id, label: s.name, detail: s.rollNo }))}
            defaultValue={project?.memberIds}
            searchLabel="Search students by name or roll number"
          />
        )}
        <Choice
          name="guideId"
          label="Guide"
          options={view.faculty.map((f) => ({ value: f.id, label: f.name }))}
          defaultValue={project?.guideId ?? view.faculty[0]?.id}
        />
      </DialogStep>
    </FormDialog>
  );
}
