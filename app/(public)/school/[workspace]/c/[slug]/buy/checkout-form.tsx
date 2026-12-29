'use client';

import { useState, useTransition } from 'react';
import { LockSimpleIcon } from '@phosphor-icons/react';
import { ActionForm, Field, FieldErrors } from '@/components/action-form';
import { ListingCover } from '@/components/listing-card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { formatRupees } from '@/lib/format';
import { checkCoupon, placeOrder, saveBuyer } from './actions';

type Counted = { code: string; percent: number; discount: number; amount: number; gst: number };

// M21 §7.1 (STO-04; J2 step 4, J3, J4; the look approved on 27 Dec 2026): step 2 of the checkout. One form, where
// typing is the work (UX-01's exception): the buyer's details, a coupon, the consent, and one button. The details are
// saved to the account, then the order is placed; the answer says where to go: the payment page, or the thing itself
// when there is nothing to pay. No amount is sent from here: the summary only shows what the server worked out.
export function CheckoutForm({
  workspace,
  page,
  gst,
  owned,
  buyer,
  states,
  legal,
  note,
}: {
  workspace: { slug: string; name: string };
  page: { id: string; slug: string; title: string; cover: boolean; price: number; refundNote: string | null };
  gst: number;
  // The buyer already has it: it can only be bought for someone else (STO-22).
  owned: { word: string; opens: string } | null;
  buyer: { name: string; phone: string; state: string; phoneShared: boolean };
  states: readonly (readonly [string, string])[];
  legal: { terms: string; refunds: string };
  note: string;
}) {
  const free = page.price === 0;
  const [coupon, setCoupon] = useState<Counted | null>(null);
  const [asked, setAsked] = useState(false);
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState('');
  const [checking, check] = useTransition();
  const [gift, setGift] = useState(owned !== null);
  const apply = () =>
    check(async () => {
      const counted = await checkCoupon({ workspace: workspace.slug, course: page.slug, coupon: typed });
      setCoupon(counted.ok ? counted.data : null);
      setWrong(counted.ok ? '' : (counted.fieldErrors?.coupon?.[0] ?? counted.message));
    });
  const amount = coupon ? coupon.amount : page.price;
  const pay = amount === 0 ? 'Enrol for free' : `Pay ${formatRupees(amount, true)}`;
  return (
    <div
      data-checkout
      className="grid items-start gap-3 md:grid-cols-[minmax(0,1fr)_21rem] md:gap-5 lg:grid-cols-[minmax(0,1fr)_25rem]"
    >
      <section className="surface rounded-[1.75rem] px-4 pt-4 pb-5 sm:px-6 sm:pt-5.5 sm:pb-6">
        <ActionForm
          action={async (input) => {
            const saved = await saveBuyer(input);
            return saved.ok ? placeOrder(input) : saved;
          }}
          submitLabel={pay}
          fullWidth
          // The one button stays in sight on a phone, whatever the form's length (UX-21).
          stickyFooter
          submitIcon={amount === 0 ? undefined : <LockSimpleIcon aria-hidden="true" />}
        >
          <input type="hidden" name="slug" value={page.slug} />
          <input type="hidden" name="coupon" value={coupon?.code ?? ''} />
          {owned ? (
            <p className="bg-brand-soft rounded-xl px-4 py-3 text-[0.9375rem]">
              You already have this {owned.word}.{' '}
              <a href={owned.opens} className="text-brand-ink font-medium underline underline-offset-2">
                Open it
              </a>
              , or buy it for someone else.
              <input type="hidden" name="who" value="other" />
            </p>
          ) : (
            <label className="flex min-h-6 items-start gap-2.5 text-[0.9375rem]">
              <Checkbox
                name="who"
                value="other"
                checked={gift}
                onCheckedChange={(ticked) => setGift(ticked === true)}
                className="mt-0.5"
              />
              <span>This is for someone else</span>
            </label>
          )}
          {gift && (
            <Field
              name="typed"
              label="Their e-mail, or their ID"
              hint="It becomes theirs. Any refund comes back to you."
            >
              <Input name="typed" required maxLength={254} autoComplete="off" spellCheck={false} />
            </Field>
          )}
          <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
            <Field name="name" label="Your name">
              <Input name="name" required maxLength={120} autoComplete="name" defaultValue={buyer.name} />
            </Field>
            <Field
              name="phone"
              label="Phone number"
              hint="Shown faintly on the videos you watch, so they cannot be shared."
            >
              <span className="border-input bg-card focus-within:ring-ring/50 focus-within:border-ring flex items-center rounded-md border pl-3 focus-within:ring-3">
                <span aria-hidden="true" className="text-muted-foreground text-base sm:text-sm">
                  +91
                </span>
                <Input
                  name="phone"
                  type="tel"
                  inputMode="numeric"
                  required
                  maxLength={11}
                  autoComplete="tel-national"
                  defaultValue={buyer.phone}
                  className="border-0 shadow-none focus-visible:ring-0"
                />
              </span>
            </Field>
          </div>
          <label className="flex min-h-6 items-start gap-2.5 text-[0.9375rem]">
            <Checkbox name="sharePhone" value="true" defaultChecked={buyer.phoneShared} className="mt-0.5" />
            <span>Let {workspace.name} see my number, so they can reach me (optional)</span>
          </label>
          <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2 [&_[data-slot=native-select-wrapper]]:w-full">
            <Field name="state" label="State" hint="For your GST invoice.">
              <NativeSelect name="state" required defaultValue={buyer.state} autoComplete="address-level1">
                <NativeSelectOption value="" disabled>
                  Choose your State
                </NativeSelectOption>
                {states.map(([code, name]) => (
                  <NativeSelectOption key={code} value={code}>
                    {name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            {!free &&
              (asked || coupon ? (
                <div className="grid content-start gap-2">
                  <label htmlFor="checkout-coupon" className="text-sm font-medium">
                    Coupon <span className="text-muted-foreground font-normal">(optional)</span>
                  </label>
                  <span className="flex gap-2">
                    <Input
                      id="checkout-coupon"
                      value={typed}
                      onChange={(event) => setTyped(event.target.value.toUpperCase())}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return;
                        event.preventDefault();
                        apply();
                      }}
                      maxLength={24}
                      autoCapitalize="characters"
                      spellCheck={false}
                      aria-invalid={wrong !== ''}
                      aria-describedby="checkout-coupon-said"
                    />
                    <Button type="button" variant="outline" disabled={checking || typed.trim() === ''} onClick={apply}>
                      Apply
                    </Button>
                  </span>
                  <p
                    id="checkout-coupon-said"
                    role="status"
                    className={wrong ? 'text-destructive text-sm' : 'text-muted-foreground text-[0.8125rem]'}
                  >
                    {wrong || (coupon ? `${coupon.code} takes ${coupon.percent} % off.` : '')}
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setAsked(true)}
                  className="text-brand-ink min-h-11 justify-self-start text-[0.9375rem] font-semibold underline underline-offset-2 sm:mt-7"
                >
                  Have a coupon?
                </button>
              ))}
          </div>
          {!free && (
            <div className="grid gap-1.5">
              <label className="flex min-h-6 items-start gap-2.5 text-[0.9375rem]">
                <Checkbox name="adult" value="true" required className="mt-0.5" />
                <span>I am 18 or older</span>
              </label>
              <FieldErrors name="adult" />
              {!gift && (
                <p className="text-muted-foreground text-[0.8125rem]">
                  For someone under 18, a parent or guardian buys it and ticks “This is for someone else”.
                </p>
              )}
            </div>
          )}
          <div className="grid gap-1.5">
            <label className="flex min-h-6 items-start gap-2.5 text-[0.9375rem]">
              <Checkbox name="consent" value="true" required className="mt-0.5" />
              <span>
                I agree to the{' '}
                <a
                  href={legal.terms}
                  target="_blank"
                  rel="noreferrer"
                  className="text-brand-ink underline underline-offset-2"
                >
                  terms of use
                </a>{' '}
                and the{' '}
                <a
                  href={legal.refunds}
                  target="_blank"
                  rel="noreferrer"
                  className="text-brand-ink underline underline-offset-2"
                >
                  refund policy
                </a>
              </span>
            </label>
            <FieldErrors name="consent" />
            {page.refundNote && <p className="text-muted-foreground text-[0.8125rem]">{page.refundNote}</p>}
          </div>
        </ActionForm>
      </section>
      <aside className="surface rounded-[1.75rem] px-5 py-4.5 max-md:order-first">
        <div className="flex items-center gap-3">
          <ListingCover
            listing={page}
            className="aspect-[16/11] w-21 shrink-0 rounded-xl"
            initialsClassName="text-[2.5rem]"
          />
          <p className="grid min-w-0">
            <span className="truncate font-semibold tracking-[-0.01em]">{page.title}</span>
            <span className="text-muted-foreground truncate text-[0.8125rem]">{workspace.name}</span>
          </p>
        </div>
        <dl className="border-border/70 mt-3.5 grid gap-2 border-t pt-3.5 text-[0.9375rem] tabular-nums">
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Price</dt>
            <dd className="font-medium">{free ? 'Free' : formatRupees(page.price, true)}</dd>
          </div>
          {coupon && (
            <div className="text-success flex justify-between gap-3">
              <dt>Coupon {coupon.code}</dt>
              <dd className="font-semibold">−{formatRupees(coupon.discount, true)}</dd>
            </div>
          )}
          <div className="border-border/70 mt-1.5 flex items-baseline justify-between gap-3 border-t pt-3.5">
            <dt className="font-semibold">You pay</dt>
            <dd className="text-[1.875rem] leading-none font-semibold tracking-[-0.045em]" aria-live="polite">
              {amount === 0 ? 'Nothing' : formatRupees(amount, true)}
            </dd>
          </div>
          {amount > 0 && (
            <p className="text-muted-foreground text-right text-[0.8125rem]">
              Includes GST of {formatRupees(coupon ? coupon.gst : gst, true)}
            </p>
          )}
        </dl>
        <p className="text-muted-foreground border-border/70 mt-3.5 flex gap-2.5 border-t pt-3.5 text-[0.8125rem]">
          <LockSimpleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {note}
        </p>
      </aside>
    </div>
  );
}
