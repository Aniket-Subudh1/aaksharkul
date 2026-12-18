import type { ReactNode } from 'react';
import { saveSettings } from './actions';
import { lastChanged, listed, Row, Rows } from './rows';
import { Field } from '@/components/action-form';
import { DialogStep, FormDialog } from '@/components/form-dialog';
import { NumberInput } from '@/components/number-input';
import { PageIcon } from '@/components/page-icon';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { getSettingsPage, type SettingsPage } from '@/lib/data/settings';
import { coursePercentage, RUBRICS } from '@/lib/domain/evaluation';
import { CRITERION_LABEL } from '@/lib/format';

type Page = SettingsPage<'evaluation'>;
type Part = readonly [field: keyof Page['value'], label: string];

// The policy's parts; their names are fixed and only their marks are settings.
const THEORY: readonly Part[] = [
  ['theoryMidTerm1', 'Mid-term I'],
  ['theoryMidTerm2', 'Mid-term II'],
  ['theoryAssignment', 'Assignment'],
  ['theoryAttendance', 'Attendance'],
  ['theoryEndSem', 'End-semester'],
];
const PRACTICE: readonly Part[] = RUBRICS.practice.map((key) => [key, CRITERION_LABEL[key]]);
const PROJECT_INTERNAL: readonly Part[] = RUBRICS.project.map((key) => [key, CRITERION_LABEL[key]]);
const PROJECT_EXTERNAL: readonly Part[] = [
  ['projectExtRelevance', 'Relevance'],
  ['projectExtReport', 'Report'],
  ['projectExtDefence', 'Defence'],
];
const BANDS = [1, 2, 3, 4] as const;

const asText = (page: Page, parts: readonly Part[]) =>
  listed(parts.map(([field, label]) => `${label} ${page.value[field]}`));

// The marks of the parts of one thing, which add up to its total.
function Marks({ page, parts, title, note }: { page: Page; parts: readonly Part[]; title: string; note: string }) {
  return (
    <div role="group" aria-label={title} className="grid gap-3">
      <div className="grid gap-0.5">
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-muted-foreground text-[0.8125rem]">{note}</p>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3.5 sm:grid-cols-3">
        {parts.map(([field, label]) => (
          <Field key={field} name={field} label={label} hint={`Recommended: ${page.defaults[field]}`}>
            <NumberInput
              name={field}
              min={0}
              max={100}
              step={0.5}
              unit="marks"
              required
              defaultValue={page.value[field]}
              className="w-full"
            />
          </Field>
        ))}
      </div>
    </div>
  );
}

function Part({ title, edit, children }: { title: string; edit: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[0.9375rem] font-semibold">{title}</h3>
        {edit}
      </div>
      <Rows>{children}</Rows>
    </div>
  );
}

function EditPart({ name, title, steps, children }: { name: string; title: string; steps?: 2; children: ReactNode }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm" aria-label={`Edit ${title.toLowerCase()}`}>
          Edit
        </Button>
      }
      openParam={`edit-${name}`}
      icon={<PageIcon name="evaluation" className="size-8" />}
      title={title}
      description="Classes set up from now on follow this."
      steps={steps}
      action={saveSettings}
      submitLabel="Save changes"
      successMessage="Saved. Classes set up from now on follow this."
    >
      <input type="hidden" name="key" value="evaluation" />
      {children}
    </FormDialog>
  );
}

export async function PolicySection() {
  const page = await getSettingsPage('evaluation');
  const p = page.value;
  const example = coursePercentage({ theory: 1, practice: 2, project: 2 }, { theory: 87, practice: 89, project: 92 });
  return (
    <Section icon={<PageIcon name="evaluation" className="size-8" />} title={page.label} description={page.description}>
      <div className="grid gap-5">
        <Part
          title="Theory"
          edit={
            <EditPart name="theory" title="Theory marks" steps={2}>
              <DialogStep n={1}>
                <Marks page={page} parts={THEORY} title="The parts of theory" note="They add up to 100." />
              </DialogStep>
              <DialogStep n={2}>
                <div className="grid gap-0.5">
                  <p className="text-sm font-semibold">Marks for attendance</p>
                  <p className="text-muted-foreground text-[0.8125rem]">
                    From the share of classes attended, highest first. Below the last one it is 0.
                  </p>
                </div>
                {BANDS.map((n) => (
                  <div key={n} role="group" aria-label={`Band ${n}`} className="grid grid-cols-2 gap-4">
                    <Field name={`band${n}Pct`} label="Attended, from">
                      <NumberInput
                        name={`band${n}Pct`}
                        min={1}
                        max={100}
                        step="any"
                        unit="%"
                        required
                        defaultValue={p[`band${n}Pct`]}
                      />
                    </Field>
                    <Field name={`band${n}Marks`} label="Marks">
                      <NumberInput
                        name={`band${n}Marks`}
                        min={0}
                        max={100}
                        step={0.5}
                        required
                        defaultValue={p[`band${n}Marks`]}
                      />
                    </Field>
                  </div>
                ))}
                <Field
                  name="attendanceMinPct"
                  label="Least attendance"
                  hint={`A student below this is shown as short of attendance. Recommended: ${page.defaults.attendanceMinPct} %.`}
                >
                  <NumberInput
                    name="attendanceMinPct"
                    min={1}
                    max={100}
                    step="any"
                    unit="%"
                    required
                    defaultValue={p.attendanceMinPct}
                  />
                </Field>
              </DialogStep>
            </EditPart>
          }
        >
          <Row label="Out of 100">{asText(page, THEORY)}</Row>
          <Row label="Marks for attendance">
            {listed(BANDS.map((n) => `${p[`band${n}Marks`]} from ${p[`band${n}Pct`]} %`))}
          </Row>
          <Row label="Least attendance">{p.attendanceMinPct} %</Row>
        </Part>
        <Part
          title="Practice"
          edit={
            <EditPart name="practice" title="Practice marks">
              <Marks
                page={page}
                parts={PRACTICE}
                title="What the teacher marks"
                note="They add up to 50. The external examiner marks the other 50 with the same parts."
              />
            </EditPart>
          }
        >
          <Row label="Internal, out of 50">{asText(page, PRACTICE)}</Row>
        </Part>
        <Part
          title="Project"
          edit={
            <EditPart name="project" title="Project marks">
              <Marks
                page={page}
                parts={PROJECT_INTERNAL}
                title="Internal, marked by the teacher"
                note="Internal and external add up to 100."
              />
              <Marks
                page={page}
                parts={PROJECT_EXTERNAL}
                title="External, marked by the examiner"
                note="The rest of the 100."
              />
            </EditPart>
          }
        >
          <Row label="Internal">{asText(page, PROJECT_INTERNAL)}</Row>
          <Row label="External">{asText(page, PROJECT_EXTERNAL)}</Row>
        </Part>
        <p className="text-muted-foreground text-[0.8125rem] leading-relaxed">
          A course’s mark is the average of its parts, each out of 100 and weighted by its credits, rounded up once.
          Credits 1-2-2 with theory 87, practice 89 and project 92 give {example} %. {lastChanged(page.updated)}
        </p>
      </div>
    </Section>
  );
}
