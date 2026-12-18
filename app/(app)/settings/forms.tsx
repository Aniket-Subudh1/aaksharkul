import type { ReactNode } from 'react';
import { CaretDownIcon } from '@phosphor-icons/react/ssr';
import { saveSettings } from './actions';
import { lastChanged, listed, Row, Rows } from './rows';
import { Field, FieldErrors } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { Section } from '@/components/section';
import { GradeScaleEditor, LanguagesEditor } from '@/components/settings-tables';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { getRunnerLanguages, getSettingsPage, type SettingsPage } from '@/lib/data/settings';
import type { SettingsKey, SettingsValue } from '@/lib/schemas/settings';

// The marking policy has a page of its own; every other section is shown as text and changed in a modal.
export type FormKey = Exclude<SettingsKey, 'evaluation'>;

type Item<K extends SettingsKey> = {
  name: keyof SettingsValue<K> & string;
  label: string;
  unit?: string;
  // What is not a number: how it reads as text, and its control.
  text?: (value: SettingsValue<K>) => ReactNode;
  control?: (page: SettingsPage<K>) => ReactNode;
  // Seldom changed: under More options in the modal.
  more?: true;
};
type Form<K extends SettingsKey> = { saved: string; wide?: true; items: readonly Item<K>[] };

const FORMS: { [K in FormKey]: Form<K> } = {
  lessons: {
    saved: 'Saved. New progress follows this.',
    items: [{ name: 'completePct', label: 'Watched share that completes a video', unit: '%' }],
  },
  attendance: {
    saved: 'Saved. Classes that end from now on follow this.',
    items: [{ name: 'liveThresholdPct', label: 'Share of a live class that counts as present', unit: '%' }],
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
      { name: 'runCooldownSec', label: 'Wait between runs', unit: 'seconds' },
    ],
  },
  proctoring: {
    saved: 'Saved. The nightly clean-up follows this from now on.',
    items: [{ name: 'snapshotRetentionDays', label: 'Keep camera snapshots for', unit: 'days' }],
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
        label: 'Grade for an absence',
        text: (v) => v.absentGrade,
        control: (page) => (
          <Field name="absentGrade" label="Grade for an absence" hint={page.fieldHelp.absentGrade}>
            <Input name="absentGrade" required maxLength={4} defaultValue={page.value.absentGrade} className="w-28" />
          </Field>
        ),
      },
      { name: 'absentPoints', label: 'Points for an absence', unit: 'points' },
      {
        name: 'showSgpa',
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
      { name: 'window', label: 'Tests looked at', unit: 'tests' },
      { name: 'minPoints', label: 'Fewest tests for a trend', unit: 'tests' },
      { name: 'slopeThreshold', label: 'Change that counts as a trend', unit: 'points' },
    ],
  },
  attainment: {
    saved: 'Saved. Outcomes worked out from now on follow this; each course shows the settings it used.',
    items: [
      { name: 'targetPct', label: 'Target', unit: '%' },
      { name: 'level3Pct', label: 'Level 3 from', unit: '%' },
      { name: 'level2Pct', label: 'Level 2 from', unit: '%' },
      { name: 'level1Pct', label: 'Level 1 from', unit: '%' },
      { name: 'cieWeight', label: 'Weight of internal' },
      { name: 'seeWeight', label: 'Weight of external' },
      {
        name: 'defaultTargetLevel',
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
      { name: 'lastMinuteHours', label: 'Last-minute window', unit: 'hours' },
      { name: 'hugeCommitLines', label: 'A large commit', unit: 'lines' },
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
      { name: 'attendanceWeight', label: 'Live classes attended', unit: 'points' },
      { name: 'videoWeight', label: 'Videos watched', unit: 'points' },
      { name: 'timelinessWeight', label: 'Work handed in on time', unit: 'points' },
      { name: 'practiceWeight', label: 'Practice', unit: 'points' },
      { name: 'activityWeight', label: 'Active days', unit: 'points' },
      { name: 'windowDays', label: 'Days looked at', unit: 'days', more: true },
      { name: 'highBand', label: 'High from', unit: 'points', more: true },
      { name: 'mediumBand', label: 'Medium from', unit: 'points', more: true },
      { name: 'trendDelta', label: 'Trend from', unit: 'points', more: true },
    ],
  },
};

const inUnit = (value: unknown, unit?: string) =>
  typeof value === 'number' ? `${value.toLocaleString('en-IN')}${unit ? `\u00a0${unit}` : ''}` : null;

export async function SettingsSection<K extends FormKey>({ name, icon }: { name: K; icon: PageIconName }) {
  const page = await getSettingsPage(name);
  const form: Form<K> = FORMS[name];
  const control = (item: Item<K>) =>
    item.control ? (
      <div key={item.name} className="grid gap-5 sm:col-span-full">
        {item.control(page)}
      </div>
    ) : (
      <NumberField key={item.name} page={page} item={item} />
    );
  const seldom = form.items.filter((item) => item.more);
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
          action={saveSettings}
          submitLabel="Save changes"
          successMessage={form.saved}
        >
          <input type="hidden" name="key" value={page.key} />
          <div className={form.items.length > 1 ? 'grid gap-5 sm:grid-cols-2' : 'grid'}>
            {form.items.filter((item) => !item.more).map(control)}
          </div>
          {seldom.length > 0 && (
            <details className="group ring-border/80 rounded-xl ring-1 [&_summary::-webkit-details-marker]:hidden">
              <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-2.5 text-sm font-medium">
                <CaretDownIcon className="size-4 transition-transform group-not-open:-rotate-90" />
                More options
                <span className="text-muted-foreground truncate font-normal">
                  {seldom.map((item) => item.label.toLowerCase()).join(', ')}
                </span>
              </summary>
              <div className="grid gap-5 border-t px-4 py-4 sm:grid-cols-2">{seldom.map(control)}</div>
            </details>
          )}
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

// A number is a text box with a number keypad and its unit inside it: a wheel or an arrow key never changes it.
function NumberField<K extends FormKey>({ page, item }: { page: SettingsPage<K>; item: Item<K> }) {
  const help: Partial<Record<string, string>> = page.fieldHelp;
  return (
    <Field
      name={item.name}
      label={item.label}
      hint={`${help[item.name] ?? ''} Recommended: ${inUnit(page.defaults[item.name], item.unit)}.`}
    >
      <span className="relative block w-40">
        <Input
          name={item.name}
          inputMode="decimal"
          autoComplete="off"
          required
          defaultValue={String(page.value[item.name])}
          className="pr-18 tabular-nums"
        />
        <span className="text-muted-foreground pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-sm">
          {item.unit}
        </span>
      </span>
    </Field>
  );
}

// Levels are 1 to 3; one saved earlier with a part of a level stays among the choices until another is picked.
function TargetLevel({ value, hint }: { value: number; hint: string }) {
  const levels = [1, 2, 3].includes(value) ? [1, 2, 3] : [1, 2, 3, value].sort((a, b) => a - b);
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Default target level</legend>
      <RadioGroup name="defaultTargetLevel" defaultValue={String(value)} className="flex gap-6">
        {levels.map((level) => (
          <label key={level} className="flex items-center gap-3 text-sm">
            <RadioGroupItem value={String(level)} /> {level}
          </label>
        ))}
      </RadioGroup>
      <p className="text-muted-foreground text-xs leading-relaxed">{hint}</p>
      <FieldErrors name="defaultTargetLevel" />
    </fieldset>
  );
}

// The code runner's own list, to find the number of a language being added.
async function RunnerLanguages() {
  const runner = await getRunnerLanguages();
  if (!runner) return <p className="text-muted-foreground text-xs">The code runner did not answer just now.</p>;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">Every language the code runner has ({runner.length})</summary>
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
