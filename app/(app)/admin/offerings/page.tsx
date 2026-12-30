import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import type { Metadata } from 'next';
import { ArrowsClockwiseIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  createOfferings,
  deleteOffering,
  refreshEvaluation,
  setOfferingStatus,
  updateOfferingFaculty,
} from './actions';
import { ActionForm, FieldErrors } from '@/components/action-form';
import { Choice, FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { PeoplePicker } from '@/components/people-picker';
import { RowMenu, type RowMenuItem } from '@/components/row-menu';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  getOfferingStats,
  listIntakesForSelect,
  listCurriculumForSelect,
  listDepartmentFaculty,
  listOfferings,
  listTermsForSelect,
  type OfferingRow,
} from '@/lib/data/offerings';
import { can } from '@/lib/auth/access';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { listDepartmentsForSelect } from '@/lib/data/structure';
import { contactOf } from '@/lib/domain/student-id';
import { NEED_LABEL, statusTone, wordLabel } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import { OFFERING_NEEDS, OFFERING_STATUSES, PROJECT_MODES } from '@/lib/schemas/structure';

export const metadata: Metadata = { title: 'Offerings' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(100).optional().catch(undefined),
  term: objectId.optional().catch(undefined),
  department: objectId.optional().catch(undefined),
  status: z.enum(OFFERING_STATUSES).optional().catch(undefined),
  // Admin Home's readiness bars open the offerings with that first gap.
  need: z.enum(OFFERING_NEEDS).optional().catch(undefined),
  // The New offering dialog's first step: the batch, whose programme's curriculum and faculty it lists.
  batch: objectId.optional().catch(undefined),
});

export default function OfferingsPage({ searchParams }: PageProps<'/admin/offerings'>) {
  return (
    <Preload>
      <Offerings searchParams={searchParams} />
    </Preload>
  );
}

async function Offerings({ searchParams }: { searchParams: PageProps<'/admin/offerings'>['searchParams'] }) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const { page, q, term, department, status, need, batch } = Search.parse(await searchParams);
  // M14 (ROL-02), M19: a scoped viewer (a head of department) sets up their scope's offerings, so there is no
  // department to pick.
  const viewer = await requireViewer('courses.manage');
  const admin = can(viewer, 'courses.manage', {});
  const [{ rows, total }, terms, departments, stats] = await Promise.all([
    listOfferings(page, { q, termId: term, departmentId: department, status, need }),
    listTermsForSelect(),
    admin ? listDepartmentsForSelect() : [],
    getOfferingStats(),
  ]);
  const query = Object.fromEntries(
    Object.entries({ q, term, department, status, need }).filter((entry): entry is [string, string] =>
      Boolean(entry[1]),
    ),
  );
  return (
    <PageHeader
      icon={<PageIcon name="offerings" />}
      title="Offerings"
      description="A course taught to one batch (or section) in one term. Students see an offering once it is active."
      actions={<NewOffering intakeId={batch} terms={terms} />}
      stats={[
        { label: 'Offerings', value: stats.total, icon: <PageIcon name="offerings" className="size-7" /> },
        { label: 'Active', value: stats.active, icon: <PageIcon name="course" className="size-7" /> },
        { label: 'Draft', value: stats.draft, icon: <PageIcon name="draft" className="size-7" /> },
        { label: 'Completed', value: stats.completed, icon: <PageIcon name="completed" className="size-7" /> },
      ]}
    >
      <FilterForm
        action="/admin/offerings"
        submitLabel="Search"
        search={{ name: 'q', label: 'Search offerings', placeholder: 'Course code or title', defaultValue: q }}
      >
        <FilterChoice
          name="term"
          label="Term"
          all="All terms"
          options={terms.map((t) => ({ value: t.id, label: t.label }))}
          defaultValue={term}
        />
        {admin && (
          <FilterChoice
            name="department"
            label="Department"
            all="All departments"
            options={departments.map((d) => ({ value: d.id, label: d.label }))}
            defaultValue={department}
          />
        )}
        <FilterChoice
          name="status"
          label="Status"
          all="Any status"
          options={OFFERING_STATUSES.map((s) => ({ value: s, label: wordLabel(s) }))}
          defaultValue={status}
        />
        <FilterChoice
          name="need"
          label="Readiness"
          all="Any readiness"
          options={OFFERING_NEEDS.map((n) => ({ value: n, label: NEED_LABEL[n] }))}
          defaultValue={need}
        />
      </FilterForm>
      <DataTable
        bare
        columns={[
          { header: 'Offering', cell: (o) => <span className="font-medium">{o.title}</span> },
          { header: 'Term', cell: (o) => o.termCode },
          { header: 'Faculty', cell: (o) => <FacultyCell offering={o} /> },
          { header: 'Students', cell: (o) => o.students, className: 'text-right tabular-nums' },
          { header: 'Status', cell: (o) => <Badge variant={statusTone(o.status)}>{wordLabel(o.status)}</Badge> },
          { header: 'Actions', cell: (o) => <StatusAction offering={o} /> },
        ]}
        rows={rows}
        rowKey={(o) => o.id}
        total={total}
        page={page}
        pageSize={pageSize}
        query={query}
        path="/admin/offerings"
        empty="No offerings match. Create one with New offering."
      />
    </PageHeader>
  );
}

async function NewOffering({
  intakeId,
  terms,
}: {
  intakeId?: string;
  terms: { id: string; label: string; current: boolean }[];
}) {
  const batches = await listIntakesForSelect();
  const batch = batches.find((b) => b.id === intakeId);
  const [courses, faculty] = batch
    ? await Promise.all([listCurriculumForSelect(batch.programId), listDepartmentFaculty(batch.departmentId)])
    : [[], []];
  // The batch's own department, to tick, while it is a short list; a longer one is searched.
  const near = faculty.length <= 8 ? faculty : [];
  return (
    <FormDialog
      trigger={
        <Button>
          <PlusIcon weight="bold" /> New offering
        </Button>
      }
      size="wide"
      icon={<PageIcon name="offerings" className="size-8" />}
      title="New offering"
      description="One offering per ticked section, each with its students enrolled. The course must be in the batch's programme."
      openParam="offering"
      preface={
        <FilterForm action="/admin/offerings" submitLabel="Continue" plain>
          <input type="hidden" name="new" value="offering" />
          <div className="min-w-60 flex-1">
            <Choice
              key={batch?.id}
              name="batch"
              label="Batch"
              options={batches.map((b) => ({ value: b.id, label: `${b.programme} · ${b.label}` }))}
              defaultValue={batch?.id}
              placeholder="Choose a batch"
            />
          </div>
        </FilterForm>
      }
      action={createOfferings}
      submitLabel="Create offerings and enrol students"
      successMessage="Offerings created and students enrolled."
    >
      {!batch ? (
        <p className="text-muted-foreground text-sm">
          Choose the batch first: its programme says which courses and teachers there are.
        </p>
      ) : (
        <div className="group/offering grid gap-5">
          <input type="hidden" name="intakeId" value={batch.id} />
          {!batch.departmentId && (
            <p className="text-warning text-sm">
              {batch.programme} has no department yet. Set it on the programme page first.
            </p>
          )}
          <Choice
            name="courseId"
            label="Course"
            hint={
              courses.length > 0
                ? `From the curriculum of ${batch.programme}.`
                : `${batch.programme} lists no courses yet. Add them on the programme page.`
            }
            options={courses.map((c) => ({ value: c.id, label: c.label, flag: c.project || undefined }))}
            placeholder="Choose a course"
          />
          {/* Shown only when the chosen course has project credits (CSS only); the server checks it either way. */}
          <div className="hidden group-has-[[data-flag]:is(:checked,[data-state=checked])]/offering:block">
            <Choice
              name="projectMode"
              label="How projects are tracked"
              options={PROJECT_MODES.map((mode) => ({
                value: mode,
                label: mode === 'github' ? 'GitHub repositories' : 'Task tracker',
              }))}
              defaultValue="tracker"
            />
          </div>
          <Choice
            name="termId"
            label="Term"
            options={terms.map((t) => ({ value: t.id, label: t.label }))}
            defaultValue={terms.find((t) => t.current)?.id}
            placeholder="Choose a term"
          />
          {batch.sections.length === 0 ? (
            <input type="hidden" name="sections[]" value="*" />
          ) : (
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">Sections</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2.5">
                {batch.sections.map((section) => (
                  <label key={section} className="flex items-center gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      name="sections[]"
                      value={section}
                      defaultChecked
                      className="accent-foreground size-4"
                    />
                    Section {section}
                  </label>
                ))}
              </div>
              <FieldErrors name="sections[]" />
            </fieldset>
          )}
          {near.length > 0 && (
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">Who teaches it</legend>
              <div className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
                {near.map((f) => (
                  <label key={f.id} className="flex items-center gap-2.5 text-sm">
                    <input type="checkbox" name="faculty[]" value={f.id} className="accent-foreground size-4" />
                    {f.label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <PeoplePicker
            name="faculty[]"
            label={near.length > 0 ? 'Someone from another department' : 'Who teaches it'}
            hint="One to five teachers in all."
            initial={[]}
            max={5}
            scope="faculty"
            placeholder="Search by name or e-mail"
          />
          <FieldErrors name="otherFaculty" />
        </div>
      )}
    </FormDialog>
  );
}

function FacultyCell({ offering }: { offering: OfferingRow }) {
  return (
    <div className="flex items-center gap-1">
      <span className="text-sm">{offering.faculty.map((f) => f.name).join(', ') || 'None'}</span>
      <FormDialog
        trigger={
          <Button variant="outline" size="sm" aria-label={`Change faculty of ${offering.title}`}>
            Change
          </Button>
        }
        icon={<PageIcon name="faculty" className="size-8" />}
        title="Change faculty"
        description={offering.title}
        action={updateOfferingFaculty}
        submitLabel="Save faculty"
        successMessage="Faculty saved."
      >
        <input type="hidden" name="offeringId" value={offering.id} />
        <PeoplePicker
          name="faculty[]"
          label="Who teaches it"
          hint="One to five teachers, from any department."
          initial={offering.faculty.map((f) => ({ id: f.id, name: f.name, detail: contactOf(f), staff: true }))}
          max={5}
          scope="faculty"
          placeholder="Search by name or e-mail"
        />
        <FieldErrors name="otherFaculty" />
      </FormDialog>
    </div>
  );
}

function StatusAction({ offering }: { offering: OfferingRow }) {
  if (offering.status === 'completed' && !offering.refreshable) {
    return <span className="text-muted-foreground text-sm">None</span>;
  }
  // M06 (AC-M06-04): rarely needed, so they wait in the row's menu.
  const items: RowMenuItem[] = [];
  if (offering.refreshable) {
    items.push({
      kind: 'action',
      label: 'Refresh the evaluation policy',
      icon: <ArrowsClockwiseIcon />,
      action: refreshEvaluation,
      fields: { offeringId: offering.id },
      confirm: {
        title: 'Refresh the evaluation policy?',
        message:
          'This offering takes the evaluation policy as it is in Settings now, and its internal marks are worked out again with it. The change is audited.',
        confirmLabel: 'Refresh',
      },
    });
  }
  if (offering.status === 'draft') {
    if (items.length > 0) items.push({ kind: 'separator' });
    items.push({
      kind: 'action',
      label: 'Delete',
      icon: <TrashIcon />,
      destructive: true,
      action: deleteOffering,
      fields: { offeringId: offering.id },
      confirm: {
        title: `Delete “${offering.title}”?`,
        message: `It is removed for good${offering.students > 0 ? `, and its ${offering.students === 1 ? 'student is' : `${offering.students} students are`} unenrolled` : ''}. Only a draft with no lessons, classes, assessments, projects or marks can be deleted.`,
        confirmLabel: 'Delete offering',
        destructive: true,
      },
    });
  }
  return (
    <span className="flex items-center gap-1">
      <StatusChange offering={offering} />
      {items.length > 0 && <RowMenu label={offering.title} items={items} />}
    </span>
  );
}

function StatusChange({ offering }: { offering: OfferingRow }) {
  if (offering.status === 'completed') return null;
  const activating = offering.status === 'draft';
  return (
    <ActionForm
      action={setOfferingStatus}
      submitLabel={activating ? 'Activate' : 'Mark completed'}
      submitVariant={activating ? 'default' : 'destructive'}
      submitSize="sm"
      confirm={
        activating
          ? { title: 'Activate this offering?', message: 'Enrolled students will see it in their courses.' }
          : { title: 'Mark this offering completed?', message: 'It cannot be set back to active.' }
      }
    >
      <input type="hidden" name="offeringId" value={offering.id} />
      <input type="hidden" name="status" value={activating ? 'active' : 'completed'} />
    </ActionForm>
  );
}
