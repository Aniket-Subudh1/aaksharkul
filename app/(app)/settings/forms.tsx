import type { ReactNode } from 'react';
import { saveSettings } from './actions';
import { lastChanged, listed, Row, Rows } from './rows';
import { Field, FieldErrors } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { DialogStep, FormDialog } from '@/components/form-dialog';
import { NumberInput } from '@/components/number-input';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { Section } from '@/components/section';
import { GradeScaleEditor } from '@/components/settings-tables';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { getSettingsPage, type SettingsPage } from '@/lib/data/settings';
import { languageNames } from '@/lib/domain/runner';
import { RUNNER_LANGUAGES } from '@/lib/schemas/runner';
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
  video: {
    saved: 'Saved. Videos started from now on follow this.',
    items: [
      { name: 'devicesAtOnce', label: 'Devices at once', unit: 'devices', range: [1, 5] },
      {
        name: 'hd',
        label: '720p',
        text: (v) => (v.hd ? 'On' : 'Off'),
        control: (page) => (
          <TickBox name="hd" label="Make videos in 720p too" on={page.value.hd} hint={page.fieldHelp.hd} />
        ),
      },
    ],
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
  attendanceRule: {
    saved: 'Saved.',
    items: [
      {
        name: 'minPct',
        label: 'Least attendance',
        text: (v) => inUnit(v.minPct, '%') ?? 'None',
        control: (page) => (
          <Field name="minPct" label="Least attendance (optional)" hint={page.fieldHelp.minPct}>
            <NumberInput
              name="minPct"
              min={1}
              max={100}
              step="any"
              unit="%"
              defaultValue={page.value.minPct ?? undefined}
            />
          </Field>
        ),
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
        text: (v) => listed(languageNames(v.languages).map((language) => language.label)),
        control: (page) => (
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Languages</legend>
            {/* An unticked box sends nothing; the empty value keeps "none ticked" from reading as "never set". */}
            <input type="hidden" name="languages" value="" />
            {languageNames(RUNNER_LANGUAGES).map(({ key, label }) => (
              <label key={key} className="flex items-center gap-3 text-sm">
                <Checkbox name="languages" value={key} defaultChecked={page.value.languages.includes(key)} /> {label}
              </label>
            ))}
            <p className="text-muted-foreground text-xs leading-relaxed">{page.fieldHelp.languages}</p>
            <FieldErrors name="languages" />
          </fieldset>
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
          <TickBox name="showSgpa" label="Show SGPA" on={page.value.showSgpa} hint={page.fieldHelp.showSgpa} />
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
  typeof value === 'number'
    ? `${value.toLocaleString('en-IN')}${unit ? `\u00a0${value === 1 ? unit.replace(/s$/, '') : unit}` : ''}`
    : null;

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

function TickBox({ name, label, on, hint }: { name: string; label: string; on: boolean; hint: string }) {
  return (
    <div className="grid gap-2">
      <label className="flex items-center gap-3 text-sm font-medium">
        {/* An unticked box sends nothing, which would read as "never set". */}
        <input type="hidden" name={name} value="no" />
        <Checkbox name={name} value="yes" defaultChecked={on} /> {label}
      </label>
      <p className="text-muted-foreground text-xs leading-relaxed">{hint}</p>
      <FieldErrors name={name} />
    </div>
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
