import { type ReactNode } from 'react';
import type { Metadata } from 'next';
import { cacheLife } from 'next/cache';
import Link from 'next/link';
import { ArrowLeftIcon } from '@phosphor-icons/react/ssr';
import { saveSettings } from '../actions';
import { lastChanged } from '../rows';
import { ActionForm, Field } from '@/components/action-form';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Preload } from '@/components/preload';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getSettingsPage, type SettingsPage } from '@/lib/data/settings';
import { coursePercentage, RUBRICS } from '@/lib/domain/evaluation';
import { CRITERION_LABEL } from '@/lib/format';

export const metadata: Metadata = { title: 'Marking policy' };

export default function MarkingPolicyPage() {
  return (
    <Preload>
      <MarkingPolicy />
    </Preload>
  );
}

type Policy = SettingsPage<'evaluation'>['value'];
type Part = [field: keyof Policy, label: string];

// The marking policy's parts; their names are fixed and only their marks are settings.
const THEORY: Part[] = [
  ['theoryMidTerm1', 'Mid-term I (online)'],
  ['theoryMidTerm2', 'Mid-term II (presentation)'],
  ['theoryAssignment', 'Assignment'],
  ['theoryAttendance', 'Attendance'],
  ['theoryEndSem', 'End-semester examination'],
];
const PRACTICE: Part[] = RUBRICS.practice.map((key) => [key, CRITERION_LABEL[key]]);
const PROJECT_INTERNAL: Part[] = RUBRICS.project.map((key) => [key, CRITERION_LABEL[key]]);
const PROJECT_EXTERNAL: Part[] = [
  ['projectExtRelevance', 'Relevance'],
  ['projectExtReport', 'Report'],
  ['projectExtDefence', 'Defence'],
];
const BANDS = [1, 2, 3, 4] as const;

function Marks({
  page,
  field,
  label,
  suffix,
}: {
  page: SettingsPage<'evaluation'>;
  field: keyof Policy;
  label: string;
  suffix?: string;
}) {
  return (
    <Field name={field} label={label} hint={`Policy: ${page.defaults[field]}${suffix ?? ''}`}>
      <Input
        name={field}
        inputMode="decimal"
        autoComplete="off"
        required
        defaultValue={page.value[field]}
        className="tabular-nums"
      />
    </Field>
  );
}

function Group({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-4">
      <legend className="mb-1 grid gap-0.5">
        <span className="font-semibold">{title}</span>
        <span className="text-muted-foreground text-sm">{note}</span>
      </legend>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">{children}</div>
    </fieldset>
  );
}

// The marking policy: too long for a modal, so it is the one section of Settings edited on a page of its own (UX-06).
async function MarkingPolicy() {
  'use cache: private';
  cacheLife('screen');
  const page = await getSettingsPage('evaluation');
  const p = page.value;
  const internal = p.theoryMidTerm1 + p.theoryMidTerm2 + p.theoryAssignment + p.theoryAttendance;
  const practice = PRACTICE.reduce((sum, [field]) => sum + p[field], 0);
  const project = [...PROJECT_INTERNAL, ...PROJECT_EXTERNAL].reduce((sum, [field]) => sum + p[field], 0);
  const example = coursePercentage({ theory: 1, practice: 2, project: 2 }, { theory: 87, practice: 89, project: 92 });
  return (
    <>
      <PageHeader
        icon={<PageIcon name="evaluation" />}
        title={page.label}
        description={page.description}
        actions={
          <Button variant="outline" asChild>
            <Link href="/settings?section=evaluation">
              <ArrowLeftIcon /> Settings
            </Link>
          </Button>
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Section
          icon={<PageIcon name="evaluation" className="size-8" />}
          title="Marks of each part"
          description={lastChanged(page.updated)}
        >
          <ActionForm
            action={saveSettings}
            submitLabel="Save policy"
            successMessage="Saved. Offerings created from now on use it."
          >
            <input type="hidden" name="key" value={page.key} />
            <Group
              title="Theory, out of 100"
              note={`Internal ${internal} + end-semester ${p.theoryEndSem} = ${internal + p.theoryEndSem}.`}
            >
              {THEORY.map(([field, label]) => (
                <Marks key={field} page={page} field={field} label={label} />
              ))}
            </Group>
            <Group
              title="Attendance marks"
              note="The attendance part of theory, from the share of classes attended. Below the last band it is 0."
            >
              {BANDS.map((n) => (
                <div key={n} className="col-span-2 grid grid-cols-2 gap-4 sm:col-span-3 sm:grid-cols-3">
                  <Marks page={page} field={`band${n}Pct`} label={`Band ${n}: at least (%)`} suffix=" %" />
                  <Marks page={page} field={`band${n}Marks`} label="Marks" />
                </div>
              ))}
              <Marks page={page} field="attendanceMinPct" label="Minimum attendance (%)" suffix=" %" />
            </Group>
            <Group
              title="Practice rubric, internal 50"
              note={`The external examiner marks the other 50 with the same rubric. Now ${practice} × 2 = ${practice * 2}.`}
            >
              {PRACTICE.map(([field, label]) => (
                <Marks key={field} page={page} field={field} label={label} />
              ))}
            </Group>
            <Group title="Project rubric, internal" note="Marked by the teaching faculty.">
              {PROJECT_INTERNAL.map(([field, label]) => (
                <Marks key={field} page={page} field={field} label={label} />
              ))}
            </Group>
            <Group title="Project rubric, external" note={`Internal and external together: ${project} of 100.`}>
              {PROJECT_EXTERNAL.map(([field, label]) => (
                <Marks key={field} page={page} field={field} label={label} />
              ))}
            </Group>
          </ActionForm>
        </Section>

        <Section
          icon={<PageIcon name="evaluation" className="size-8" />}
          title="How a course mark is calculated"
          description="The policy's own example."
        >
          <div className="grid gap-3 text-sm leading-relaxed">
            <p>
              Each part a course has credits for is marked out of 100. The course percentage is their average weighted
              by the credits, rounded up once.
            </p>
            <p className="bg-muted/50 rounded-md p-4 font-mono text-xs leading-relaxed">
              DECT0901, credits 1-2-2
              <br />
              Theory 87, practice 89, project 92
              <br />
              (87 × 1 + 89 × 2 + 92 × 2) ÷ 5 = 89.8
              <br />
              Rounded up: <span className="font-semibold">{example}</span> → grade O
            </p>
          </div>
        </Section>
      </div>
    </>
  );
}
