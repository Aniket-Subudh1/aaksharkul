import type { ReactNode } from 'react';
import { saveSettings } from './actions';
import { lastChanged, listed, Row, Rows } from './rows';
import { Field, FieldErrors } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { DialogStep, FormDialog } from '@/components/form-dialog';
import { NumberInput } from '@/components/number-input';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { Section } from '@/components/section';
import { GradeScaleEditor, LanguagesEditor } from '@/components/settings-tables';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { getRunnerLanguages, getSettingsPage, type SettingsPage } from '@/lib/data/settings';
import type { SettingsKey, SettingsValue } from '@/lib/schemas/settings';

// The marking policy has a section of its own (policy-section.tsx); every other one is shown as text and changed in a
// modal from this table.
export type FormKey = Exclude<SettingsKey, 'evaluation'>;

type Item<K extends SettingsKey> = {
  name: keyof SettingsValue<K> & string;
  label: string;
  unit?: string;
  // A number's smallest and largest value, and its step when it is not 1.
  range?: readonly [min: number, max: number, step?: number | 'any'];
  // What is not a number: how it reads as text, and its control.
  text?: (value: SettingsValue<K>) => ReactNode;
  control?: (page: SettingsPage<K>) => ReactNode;
  // Numbers that are one thing share a line, under this name.
  line?: string;
  // The modal's second step.
  step?: 2;
};
type Form<K extends SettingsKey> = { saved: string; wide?: true; items: readonly Item<K>[] };

const FORMS: { [K in FormKey]: Form<K> } = {
  lessons: {
    saved: 'Saved. New progress follows this.',
    items: [{ name: 'completePct', label: 'Watched share that completes a video', unit: '%', range: [1, 100, 'any'] }],
  },
  attendance: {
    saved: 'Saved. Classes that end from now on follow this.',
    items: [
      {
        name: 'liveThresholdPct',
        label: 'Share of a live class that counts as present',
        unit: '%',
        range: [1, 100, 'any'],
      },
    ],
  },
  codeRunner: {
    saved: 'Saved. New runs follow this.',
    wide: true,
    items: [
      {
        name: 'languages',
        label: 'Languages',
        text: (v) => v.languages.map((l) => l.label).join(', '),
        control: (page) => (
          <>
            <LanguagesEditor name="languages" initial={page.value.languages} hint={page.fieldHelp.languages} />
            <RunnerLanguages />
          </>
        ),
      },
      { name: 'runCooldownSec', label: 'Wait between runs', unit: 'seconds', range: [1, 60] },
    ],
  },
  proctoring: {
    saved: 'Saved. The nightly clean-up follows this from now on.',
    items: [{ name: 'snapshotRetentionDays', label: 'Keep camera snapshots for', unit: 'days', range: [7, 365] }],
  },
  grading: {
    saved: 'Saved. Grade sheets worked out from now on follow this.',
    wide: true,
    items: [
      {
        name: 'scale',
        label: 'Grade scale',
        text: (v) => listed(v.scale.map((g) => `${g.grade} from ${g.minPct} %`)),
        control: (page) => (
          <GradeScaleEditor
            name="scale"
            initial={page.value.scale}
            recommended={page.defaults.scale}
            hint={page.fieldHelp.scale}
          />
        ),
      },
      {
        name: 'absentGrade',
        step: 2,
        label: 'Grade for an absence',
        text: (v) => v.absentGrade,
        control: (page) => (
          <Field name="absentGrade" label="Grade for an absence" hint={page.fieldHelp.absentGrade}>
            <Input name="absentGrade" required maxLength={4} defaultValue={page.value.absentGrade} className="w-28" />
          </Field>
        ),
      },
      { name: 'absentPoints', label: 'Points for an absence', unit: 'points', range: [0, 10, 0.5], step: 2 },
      {
        name: 'showSgpa',
        step: 2,
        label: 'Show SGPA',
        text: (v) => (v.showSgpa ? 'Yes' : 'No'),
        control: (page) => (
          <div className="grid gap-2">
            <label className="flex items-center gap-3 text-sm font-medium">
              {/* An unticked box sends nothing, which would read as "never set". */}
              <input type="hidden" name="showSgpa" value="no" />
              <Checkbox name="showSgpa" value="yes" defaultChecked={page.value.showSgpa} /> Show SGPA
            </label>
            <p className="text-muted-foreground text-xs leading-relaxed">{page.fieldHelp.showSgpa}</p>
            <FieldErrors name="showSgpa" />
          </div>
        ),
      },
    ],
  },
  ceTrend: {
    saved: 'Saved. Marks follow this the next time they are worked out.',
    items: [
      { name: 'window', label: 'Tests looked at', unit: 'tests', range: [3, 12] },
      { name: 'minPoints', label: 'Fewest tests for a trend', unit: 'tests', range: [2, 12] },
      { name: 'slopeThreshold', label: 'Change that counts as a trend', unit: 'points', range: [0.5, 20, 0.5] },
    ],
  },
  attainment: {
    saved: 'Saved. Outcomes worked out from now on follow this; each course shows the settings it used.',
    items: [
      { name: 'targetPct', label: 'Target', unit: '%', range: [1, 100, 'any'] },
      { name: 'level3Pct', label: 'Level 3 from', unit: '%', range: [0, 100, 'any'], line: 'Levels' },
      { name: 'level2Pct', label: 'Level 2 from', unit: '%', range: [0, 100, 'any'], line: 'Levels' },
      { name: 'level1Pct', label: 'Level 1 from', unit: '%', range: [0, 100, 'any'], line: 'Levels' },
      { name: 'cieWeight', label: 'Weight of internal', range: [0, 1, 0.05], line: 'Weights', step: 2 },
      { name: 'seeWeight', label: 'Weight of external', range: [0, 1, 0.05], line: 'Weights', step: 2 },
      {
        name: 'defaultTargetLevel',
        step: 2,
        label: 'Default target level',
        text: (v) => v.defaultTargetLevel,
        control: (page) => (
          <TargetLevel value={page.value.defaultTargetLevel} hint={page.fieldHelp.defaultTargetLevel} />
        ),
      },
    ],
  },
  projects: {
    saved: 'Saved. Project pages follow this from now on.',
    items: [
      { name: 'lastMinuteHours', label: 'Last-minute window', unit: 'hours', range: [1, 168] },
      { name: 'hugeCommitLines', label: 'A large commit', unit: 'lines', range: [100, 100_000] },
      {
        name: 'messageStopWords',
        label: 'Commit words to ignore',
        text: (v) => v.messageStopWords.join(', ') || 'None',
        control: (page) => (
          <Field
            name="messageStopWords"
            label="Commit words to ignore"
            hint={`${page.fieldHelp.messageStopWords} Separate them with commas.`}
          >
            <Input
              name="messageStopWords"
              autoComplete="off"
              autoCapitalize="none"
              defaultValue={page.value.messageStopWords.join(', ')}
            />
          </Field>
        ),
      },
    ],
  },
  engagement: {
    saved: 'Saved. Scores follow this from the next nightly run, or when a teacher works them out again.',
    items: [
      {
        name: 'attendanceWeight',
        label: 'Live classes attended',
        unit: 'points',
        range: [0, 100],
        line: 'Points for each sign',
      },
      { name: 'videoWeight', label: 'Videos watched', unit: 'points', range: [0, 100], line: 'Points for each sign' },
      {
        name: 'timelinessWeight',
        label: 'Work handed in on time',
        unit: 'points',
        range: [0, 100],
        line: 'Points for each sign',
      },
      { name: 'practiceWeight', label: 'Practice', unit: 'points', range: [0, 100], line: 'Points for each sign' },
      { name: 'activityWeight', label: 'Active days', unit: 'points', range: [0, 100], line: 'Points for each sign' },
      { name: 'windowDays', label: 'Days looked at', unit: 'days', range: [7, 90], step: 2 },
      { name: 'highBand', label: 'High from', unit: 'points', range: [1, 100], line: 'Bands', step: 2 },
      { name: 'mediumBand', label: 'Medium from', unit: 'points', range: [1, 100], line: 'Bands', step: 2 },
      { name: 'trendDelta', label: 'Trend from', unit: 'points', range: [1, 50], step: 2 },
    ],
  },
};

const inUnit = (value: unknown, unit?: string) =>
  typeof value === 'number' ? `${value.toLocaleString('en-IN')}${unit ? `\u00a0${unit}` : ''}` : null;

export async function SettingsSection<K extends FormKey>({ name, icon }: { name: K; icon: PageIconName }) {
  const page = await getSettingsPage(name);
  const form: Form<K> = FORMS[name];
  const steps = form.items.some((item) => item.step) ? 2 : 1;
  // One column; the numbers that are one thing side by side.
  const fields = (items: readonly Item<K>[]) =>
    items.map((item, i) => {
      if (item.control) {
        return (
          <div key={item.name} className="grid gap-5">
            {item.control(page)}
          </div>
        );
      }
      if (!item.line) return <NumberField key={item.name} page={page} item={item} />;
      if (items[i - 1]?.line === item.line) return null;
      const together = items.filter((other) => other.line === item.line);
      return (
        <div
          key={item.name}
          role="group"
          aria-label={item.line}
          className={cn('grid gap-x-4 gap-y-5', together.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}
        >
          {together.map((one) => (
            <NumberField key={one.name} page={page} item={one} />
          ))}
        </div>
      );
    });
  return (
    <Section
      icon={<PageIcon name={icon} className="size-8" />}
      title={page.label}
      description={page.description}
      action={
        <FormDialog
          trigger={
            <Button variant="outline" size="sm">
              Edit
            </Button>
          }
          openParam="edit"
          icon={<PageIcon name={icon} className="size-8" />}
          title={page.label}
          description={page.description}
          size={form.wide ? 'wide' : 'default'}
          steps={steps}
          action={saveSettings}
          submitLabel="Save changes"
          successMessage={form.saved}
        >
          <input type="hidden" name="key" value={page.key} />
          {steps === 1
            ? fields(form.items)
            : ([1, 2] as const).map((n) => (
                <DialogStep key={n} n={n}>
                  {fields(form.items.filter((item) => (item.step ?? 1) === n))}
                </DialogStep>
              ))}
        </FormDialog>
      }
    >
      <Rows note={lastChanged(page.updated)}>
        {form.items.map((item) => (
          <Row key={item.name} label={item.label}>
            {item.text ? item.text(page.value) : inUnit(page.value[item.name], item.unit)}
          </Row>
        ))}
      </Rows>
    </Section>
  );
}

function NumberField<K extends FormKey>({ page, item }: { page: SettingsPage<K>; item: Item<K> }) {
  const help: Partial<Record<string, string>> = page.fieldHelp;
  const [min, max, step] = item.range ?? [];
  return (
    <Field
      name={item.name}
      label={item.label}
      hint={`${help[item.name] ?? ''} Recommended: ${inUnit(page.defaults[item.name], item.unit)}.`}
    >
      <NumberInput
        name={item.name}
        min={min}
        max={max}
        step={step}
        unit={item.unit}
        required
        defaultValue={String(page.value[item.name])}
      />
    </Field>
  );
}

// Levels are 1 to 3; one saved earlier with a part of a level stays among the choices until another is picked.
function TargetLevel({ value, hint }: { value: number; hint: string }) {
  const levels = [1, 2, 3].includes(value) ? [1, 2, 3] : [1, 2, 3, value].sort((a, b) => a - b);
  return (
    <Choice
      name="defaultTargetLevel"
      label="Default target level"
      hint={hint}
      options={levels.map((level) => ({ value: String(level), label: String(level) }))}
      defaultValue={String(value)}
    />
  );
}

// The code runner's own list, to find the number of a language being added.
async function RunnerLanguages() {
  const runner = await getRunnerLanguages();
  if (!runner) return <p className="text-muted-foreground text-xs">The code runner did not answer just now.</p>;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer py-0.5 font-medium pointer-coarse:py-3">
        Every language the code runner has ({runner.length})
      </summary>
      <ul className="mt-2 grid max-h-60 gap-1 overflow-y-auto text-[0.8125rem]">
        {runner.map((language) => (
          <li key={language.id} className="flex justify-between gap-3">
            <span>{language.name}</span>
            <b className="tabular-nums">{language.id}</b>
          </li>
        ))}
      </ul>
    </details>
  );
}
