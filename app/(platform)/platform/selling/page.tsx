import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { CheckIcon, MinusIcon, WarningIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveAddonPrice, savePlatformSetting, savePolicy } from './actions';
import { Field, FieldErrors } from '@/components/action-form';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { RichTextEditor } from '@/components/rich-text-editor';
import { Welcome } from '@/components/welcome';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { getPlatformSettings } from '@/lib/data/platform-settings';
import { addonTotal, GST_BPS, rupees } from '@/lib/domain/money';
import { payoutTaxBps, type StoreNeed } from '@/lib/domain/store';
import { cn } from '@/lib/cn';
import { formatDate, formatRupees } from '@/lib/format';
import {
  INDIAN_STATES,
  platformKey,
  POLICIES,
  STATE_CODES,
  STORE_LIMITS,
  type PlatformKey,
  type PlatformSettings,
  type Policy,
} from '@/lib/schemas/store';

export const metadata: Metadata = { title: 'Selling settings' };

const Search = z.object({ section: platformKey.catch('seller') });

const SECTIONS: Record<PlatformKey, { label: string; line: string }> = {
  seller: { label: 'Seller', line: 'Printed on every invoice, on Contact us and at the foot of each page.' },
  grievance: { label: 'Grievance officer', line: 'Named on Contact us; complaints reach this person.' },
  tax: { label: 'Tax', line: 'The service code printed on invoices, and your accountant’s word on them.' },
  rules: { label: 'Rules', line: 'The refund window, the own-link window and when payouts are sent.' },
  fees: { label: 'Fees', line: 'What the platform keeps of a sale, by where the learner came from.' },
  payoutTax: {
    label: 'Tax on payouts',
    line: 'The tax held back from each payout, at the rate your accountant gives.',
  },
  policies: { label: 'Policies', line: 'What buyers and teachers agree to. Each save is a new version.' },
  addon: { label: 'Own domain', line: 'What a workspace pays a year for a domain of its own.' },
};
const POLICY_NAME: Record<Policy, string> = {
  terms: 'Terms of use',
  teachers: 'Teacher terms',
  refunds: 'Refund and cancellation policy',
  privacy: 'Privacy notice',
};
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const list = new Intl.ListFormat('en-IN');
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

// M21 §7.4 (STO-13; J9; UX-11): the platform's settings for selling on one page: the sections on the left, the chosen
// one on the right as text with its Edit. The banner says whether anything may be sold, and what is still needed.
export default async function SellingSettingsPage({ searchParams }: PageProps<'/platform/selling'>) {
  await connection();
  const { section } = Search.parse(await searchParams);
  const { values, changedAt, needs } = await getPlatformSettings();
  const missing = needs.filter((need) => !need.given);
  const given = needs.length - missing.length;
  const standing = (key: PlatformKey) => standingOf(key, values, needs);
  const changed = changedAt[section];
  return (
    <>
      <Welcome
        scene="institute"
        plain
        eyebrow="Selling settings"
        title={missing.length === 0 ? 'The store is open' : 'The store is closed'}
        text={
          missing.length === 0
            ? 'Everything it needs is given. Courses can be sold.'
            : `It opens by itself when the last of these is given: ${list.format(missing.map((need) => need.name))}.`
        }
      >
        <div className="flex w-full items-center gap-3">
          <span
            role="img"
            aria-label={`${given} of ${needs.length} given`}
            className="bg-card/70 h-2 w-full max-w-80 overflow-hidden rounded-full"
          >
            <span
              className="bg-brand block h-full rounded-full"
              style={{ width: `${(100 * given) / needs.length}%` }}
            />
          </span>
          <span className="text-sm font-semibold whitespace-nowrap">
            {given} of {needs.length} given
          </span>
        </div>
      </Welcome>
      <div className="grid items-start gap-4 lg:grid-cols-[16.25rem_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="surface grid gap-0.5 p-2 max-lg:hidden">
          {platformKey.options.map((key) => {
            const { ok, words } = standing(key);
            return (
              <Link
                key={key}
                href={`/platform/selling?section=${key}`}
                scroll={false}
                aria-current={key === section ? 'page' : undefined}
                className="hover:bg-foreground/[0.04] aria-[current=page]:bg-brand-soft flex min-h-11 items-center gap-2.5 rounded-[0.625rem] px-2.5 py-1.5 text-[0.9375rem] leading-tight font-medium"
              >
                <span
                  className={cn(
                    'grid size-5.5 shrink-0 place-items-center rounded-full',
                    ok === null
                      ? 'bg-muted text-muted-foreground'
                      : ok
                        ? 'bg-success/10 text-success'
                        : 'bg-destructive/10 text-destructive',
                  )}
                >
                  {ok === null ? (
                    <MinusIcon className="size-3" />
                  ) : ok ? (
                    <CheckIcon className="size-3" />
                  ) : (
                    <WarningIcon className="size-3" />
                  )}
                </span>
                <span className="min-w-0 flex-1">{SECTIONS[key].label}</span>
                <span className="text-muted-foreground text-xs font-normal whitespace-nowrap">{words}</span>
              </Link>
            );
          })}
        </nav>
        <div className="lg:hidden sm:[&_form>div]:ml-0">
          <FilterForm action="/platform/selling">
            <NativeSelect key={section} name="section" aria-label="Section" defaultValue={section}>
              {platformKey.options.map((key) => (
                <NativeSelectOption key={key} value={key}>
                  {SECTIONS[key].label} ({standing(key).words.toLowerCase()})
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FilterForm>
        </div>
        <section className="surface grid min-w-0 gap-4 p-4 sm:p-5">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[0.9375rem] font-semibold tracking-tight">{SECTIONS[section].label}</h2>
              <p className="text-muted-foreground text-[0.8125rem]">
                {SECTIONS[section].line}
                {changed && ` Last changed on ${formatDate(changed)}.`}
              </p>
            </div>
            {section !== 'policies' && (
              <FormDialog
                key={section}
                trigger={<Button variant="outline">Edit</Button>}
                title={SECTIONS[section].label}
                description={SECTIONS[section].line}
                action={section === 'addon' ? saveAddonPrice : savePlatformSetting}
                submitLabel="Save changes"
                successMessage="Saved."
              >
                <input type="hidden" name="key" value={section} />
                <Fields section={section} values={values} />
              </FormDialog>
            )}
          </header>
          {section === 'policies' ? <Policies policies={values.policies} /> : <Values section={section} v={values} />}
        </section>
      </div>
    </>
  );
}

// How a section stands in the list: what the store still needs of it, or, for the tax on payouts, whether the rate is
// confirmed (payouts wait for it; the store does not). The add-on's price is asked of nobody: without one it stands
// as neither.
function standingOf(
  key: PlatformKey,
  values: PlatformSettings,
  needs: StoreNeed[],
): { ok: boolean | null; words: string } {
  if (key === 'addon') {
    const { price } = values.addon;
    return price === null ? { ok: null, words: 'No price' } : { ok: true, words: formatRupees(price) };
  }
  if (key === 'payoutTax') {
    const confirmed = payoutTaxBps(values.payoutTax) !== null;
    return { ok: confirmed, words: confirmed ? 'Confirmed' : 'Not confirmed' };
  }
  const missing = needs.filter((need) => need.section === key && !need.given).length;
  return { ok: missing === 0, words: missing === 0 ? 'Given' : `${missing} missing` };
}

const notGiven = (
  <Badge variant="danger" className="normal-case">
    Not given
  </Badge>
);
const shown = (value: string) => (value === '' ? notGiven : value);

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-border/70 grid divide-y border-y">
      {rows.map(([label, value]) => (
        <div key={label} className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 py-2">
          <dt className="text-muted-foreground w-full text-sm sm:w-1/3 sm:max-w-56">{label}</dt>
          <dd className="min-w-0 flex-1 text-[0.9375rem] wrap-anywhere whitespace-pre-line">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Values({ section, v }: { section: Exclude<PlatformKey, 'policies'>; v: PlatformSettings }) {
  if (section === 'addon') {
    const { price } = v.addon;
    return (
      <Rows
        rows={[
          [
            'Price a year, before GST',
            price === null ? (
              <span className="flex flex-wrap items-center gap-2">
                Not set
                <span className="text-muted-foreground text-sm">
                  A workspace that asks reads “Ask us for the price”.
                </span>
              </span>
            ) : (
              formatRupees(price)
            ),
          ],
          ...(price === null
            ? []
            : [[`With ${GST_BPS / 100} % GST`, formatRupees(addonTotal(price).total)] satisfies [string, ReactNode]]),
        ]}
      />
    );
  }
  if (section === 'seller') {
    return (
      <Rows
        rows={[
          ['Legal name', shown(v.seller.legalName)],
          ['Address', shown(v.seller.address)],
          ['State', v.seller.state === '' ? notGiven : INDIAN_STATES[v.seller.state]],
          ['GSTIN', shown(v.seller.gstin)],
          ['Support e-mail', shown(v.seller.email)],
          ['Support phone', shown(v.seller.phone)],
        ]}
      />
    );
  }
  if (section === 'grievance') {
    return (
      <Rows
        rows={[
          ['Name', shown(v.grievance.name)],
          ['Designation', shown(v.grievance.designation)],
          ['E-mail', shown(v.grievance.email)],
          ['Phone', shown(v.grievance.phone)],
          ['Address', shown(v.grievance.address)],
        ]}
      />
    );
  }
  if (section === 'tax') {
    return (
      <Rows
        rows={[
          ['Service code (SAC)', shown(v.tax.sac)],
          [
            'Accountant’s confirmation',
            v.tax.confirmed
              ? `Confirmed${v.tax.confirmedOn ? ` on ${formatDate(new Date(`${v.tax.confirmedOn}T00:00:00Z`))}` : ''}`
              : notGiven,
          ],
        ]}
      />
    );
  }
  if (section === 'rules') {
    return (
      <Rows
        rows={[
          ['Refund window', plural(v.rules.refundDays, 'day')],
          ['Own-link window', plural(v.rules.linkDays, 'day')],
          ['Payout day', DAYS[v.rules.payoutDay]],
          ['Hold after a bank change', plural(v.rules.holdHours, 'hour')],
        ]}
      />
    );
  }
  if (section === 'fees') {
    return (
      <Rows
        rows={[
          ['Own link or coupon', `${v.fees.ownPct} %`],
          ['Marketplace', `${v.fees.marketPct} %`],
        ]}
      />
    );
  }
  return (
    <Rows
      rows={[
        ['Rate', v.payoutTax.ratePct === null ? notGiven : `${v.payoutTax.ratePct} %`],
        [
          'Accountant’s confirmation',
          v.payoutTax.confirmed ? (
            'Confirmed'
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              <Badge variant="warning" className="normal-case">
                Not confirmed
              </Badge>
              <span className="text-muted-foreground text-sm">Payouts cannot be prepared until it is.</span>
            </span>
          ),
        ],
      ]}
    />
  );
}

// A tick box sends nothing when it is not ticked, which would leave the stored value as it was: `no` goes first.
function Tick({ name, label, checked }: { name: string; label: string; checked: boolean }) {
  return (
    <div className="grid gap-2">
      <label className="flex items-start gap-3 text-sm font-medium">
        <input type="hidden" name={name} value="no" />
        <Checkbox name={name} value="yes" defaultChecked={checked} className="mt-0.5" /> {label}
      </label>
      <FieldErrors name={name} />
    </div>
  );
}

function Fields({ section, values }: { section: Exclude<PlatformKey, 'policies'>; values: PlatformSettings }) {
  if (section === 'addon') {
    const { price } = values.addon;
    return (
      <Field
        name="price"
        label="Price a year, before GST (rupees)"
        hint="In rupees. Leave it empty, and a workspace that asks reads “Ask us for the price”."
      >
        <span className="border-input bg-card focus-within:border-ring focus-within:ring-ring/50 flex max-w-44 items-center rounded-md border pl-3 focus-within:ring-3">
          <span aria-hidden="true" className="text-muted-foreground">
            ₹
          </span>
          <Input
            name="price"
            inputMode="decimal"
            maxLength={12}
            defaultValue={price === null ? '' : price % 100 === 0 ? String(price / 100) : rupees(price)}
            autoComplete="off"
            className="border-0 shadow-none focus-visible:ring-0"
          />
        </span>
      </Field>
    );
  }
  if (section === 'seller') {
    const v = values.seller;
    return (
      <>
        <Field name="legalName" label="Legal name">
          <Input name="legalName" maxLength={160} defaultValue={v.legalName} autoComplete="off" />
        </Field>
        <Field name="address" label="Address">
          <Textarea name="address" rows={2} maxLength={STORE_LIMITS.address} defaultValue={v.address} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="state" label="State">
            <NativeSelect name="state" defaultValue={v.state}>
              <NativeSelectOption value="">Choose a State</NativeSelectOption>
              {STATE_CODES.map((code) => (
                <NativeSelectOption key={code} value={code}>
                  {INDIAN_STATES[code]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field name="gstin" label="GSTIN" hint="15 characters.">
            <Input name="gstin" maxLength={15} defaultValue={v.gstin} autoComplete="off" className="uppercase" />
          </Field>
          <Field name="email" label="Support e-mail">
            <Input name="email" type="email" inputMode="email" maxLength={254} defaultValue={v.email} />
          </Field>
          <Field name="phone" label="Support phone">
            <Input name="phone" type="tel" inputMode="tel" maxLength={18} defaultValue={v.phone} />
          </Field>
        </div>
      </>
    );
  }
  if (section === 'grievance') {
    const v = values.grievance;
    return (
      <>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="name" label="Name">
            <Input name="name" maxLength={STORE_LIMITS.name} defaultValue={v.name} autoComplete="off" />
          </Field>
          <Field name="designation" label="Designation">
            <Input name="designation" maxLength={STORE_LIMITS.name} defaultValue={v.designation} autoComplete="off" />
          </Field>
          <Field name="email" label="E-mail">
            <Input name="email" type="email" inputMode="email" maxLength={254} defaultValue={v.email} />
          </Field>
          <Field name="phone" label="Phone">
            <Input name="phone" type="tel" inputMode="tel" maxLength={18} defaultValue={v.phone} />
          </Field>
        </div>
        <Field name="address" label="Address">
          <Textarea name="address" rows={2} maxLength={STORE_LIMITS.address} defaultValue={v.address} />
        </Field>
      </>
    );
  }
  if (section === 'tax') {
    const v = values.tax;
    return (
      <>
        <Field name="sac" label="Service code (SAC)" hint="4 to 8 digits, as your accountant gives it.">
          <Input name="sac" inputMode="numeric" maxLength={8} defaultValue={v.sac} autoComplete="off" />
        </Field>
        <Tick
          name="confirmed"
          label="A chartered accountant has confirmed these tax settings and the invoice format"
          checked={v.confirmed}
        />
        <Field name="confirmedOn" label="Confirmed on">
          <Input name="confirmedOn" type="date" defaultValue={v.confirmedOn} />
        </Field>
      </>
    );
  }
  if (section === 'rules') {
    const v = values.rules;
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="refundDays" label="Refund window" hint="Days, 1 to 30.">
          <Input name="refundDays" inputMode="numeric" maxLength={2} defaultValue={v.refundDays} required />
        </Field>
        <Field name="linkDays" label="Own-link window" hint="Days, 1 to 90.">
          <Input name="linkDays" inputMode="numeric" maxLength={2} defaultValue={v.linkDays} required />
        </Field>
        <Field name="payoutDay" label="Payout day">
          <NativeSelect name="payoutDay" defaultValue={String(v.payoutDay)}>
            {DAYS.map((day, index) => (
              <NativeSelectOption key={day} value={index}>
                {day}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field name="holdHours" label="Hold after a bank change" hint="Hours, 0 to 720.">
          <Input name="holdHours" inputMode="numeric" maxLength={3} defaultValue={v.holdHours} required />
        </Field>
      </div>
    );
  }
  if (section === 'fees') {
    const v = values.fees;
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="ownPct" label="Own link or coupon" hint="Per cent, 0 to 50.">
          <Input name="ownPct" inputMode="decimal" maxLength={5} defaultValue={v.ownPct} required />
        </Field>
        <Field name="marketPct" label="Marketplace" hint="Per cent, 0 to 50.">
          <Input name="marketPct" inputMode="decimal" maxLength={5} defaultValue={v.marketPct} required />
        </Field>
      </div>
    );
  }
  const v = values.payoutTax;
  return (
    <>
      <Field name="ratePct" label="Rate" hint="Per cent, as your accountant gives it. Nothing is assumed.">
        <Input name="ratePct" inputMode="decimal" maxLength={5} defaultValue={v.ratePct ?? ''} />
      </Field>
      <Tick name="confirmed" label="A chartered accountant has confirmed this rate" checked={v.confirmed} />
    </>
  );
}

// Each policy is several screens of text, so it is written in the full-screen editor (UX-06), one at a time.
function Policies({ policies }: { policies: PlatformSettings['policies'] }) {
  return (
    <ul className="divide-border/70 grid divide-y border-y">
      {POLICIES.map((policy) => {
        const { doc, version, updatedAt } = policies[policy];
        return (
          <li key={policy} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1.5 py-2">
            <span className="min-w-0 flex-1 basis-56 text-[0.9375rem] font-medium">{POLICY_NAME[policy]}</span>
            {doc ? (
              <span className="text-muted-foreground text-sm">
                Version {version}
                {updatedAt && ` · ${formatDate(updatedAt)}`}
              </span>
            ) : (
              <Badge variant="danger" className="normal-case">
                Not written
              </Badge>
            )}
            <FormDialog
              trigger={
                <Button variant="outline" size="sm">
                  Edit<span className="sr-only"> {POLICY_NAME[policy]}</span>
                </Button>
              }
              size="full"
              title={POLICY_NAME[policy]}
              description="Saving makes a new version. A buyer’s order keeps the version they agreed to."
              action={savePolicy}
              submitLabel="Save policy"
              successMessage="Saved as a new version."
            >
              <input type="hidden" name="policy" value={policy} />
              <div className="grid gap-2">
                <RichTextEditor
                  name="doc"
                  label={POLICY_NAME[policy]}
                  initial={doc}
                  placeholder="Write the policy here."
                />
                <FieldErrors name="doc" />
              </div>
            </FormDialog>
          </li>
        );
      })}
    </ul>
  );
}
