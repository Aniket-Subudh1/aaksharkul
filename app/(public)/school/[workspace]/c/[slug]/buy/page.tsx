import { Suspense, type ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { permanentRedirect, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { ArrowLeftIcon, CheckIcon } from '@phosphor-icons/react/ssr';
import { logout } from '@/app/(auth)/actions';
import { AutoRefresh } from '@/components/auto-refresh';
import { Button } from '@/components/ui/button';
import { workspaceUrl } from '@/lib/auth/address';
import { getCheckout } from '@/lib/data/checkout';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { env } from '@/lib/env';
import { BRAND } from '@/lib/schemas/common';
import { INDIAN_STATES, type SaleItem } from '@/lib/schemas/store';
import { CheckoutForm } from './checkout-form';

export const metadata: Metadata = { title: 'Checkout', robots: { index: false } };

const WORD: Record<SaleItem, string> = { course: 'course', test: 'test', series: 'test series' };
const STATES = Object.entries(INDIAN_STATES).sort(([, a], [, b]) => a.localeCompare(b));

// M21 §7.1 (STO-04; J2 to J4): the checkout of one page on sale, at its workspace's address. Live: the price, who
// is buying and how their order stands are read on every visit. Signing in is the address's own (M19 §8.9), which
// lets in a new person for a page on sale; it comes back here.
export default function BuyPage(props: PageProps<'/school/[workspace]/c/[slug]/buy'>) {
  return (
    <Suspense>
      <Checkout {...props} />
    </Suspense>
  );
}

function Message({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section
      data-checkout
      className="surface mx-auto grid w-full max-w-[32.5rem] justify-items-center gap-2 rounded-[1.75rem] px-6 py-9 text-center"
    >
      <h1 className="text-[1.5rem] leading-tight font-semibold tracking-[-0.03em] text-balance">{title}</h1>
      <p className="text-muted-foreground text-[0.9375rem]">{children}</p>
      {action && <div className="mt-3">{action}</div>}
    </section>
  );
}

async function Checkout({ params, searchParams }: PageProps<'/school/[workspace]/c/[slug]/buy'>) {
  await connection();
  const [{ workspace, slug }, { paid }] = await Promise.all([params, searchParams]);
  const checkout = await getCheckout(workspace, slug);
  const { page, buyer, order } = checkout;
  // M25 (SIT-03): the address leads to the workspace's own domain while one is connected.
  if (checkout.workspace.domain && checkout.workspace.domain !== workspace) {
    permanentRedirect(workspaceUrl(checkout.workspace, `/c/${page.slug}/buy`));
  }
  if (!buyer) redirect(`/login?next=${encodeURIComponent(`/c/${page.slug}/buy`)}`);
  const word = WORD[page.item];
  const open = (label: string) => (
    <Button asChild className="h-11 rounded-full px-5.5 text-[0.9375rem]">
      <Link href={checkout.opens}>{label}</Link>
    </Button>
  );
  const back = (
    <Link
      href={`/c/${page.slug}`}
      className="text-brand-ink inline-flex min-h-11 items-center gap-2 px-1 text-[0.9375rem] font-semibold"
    >
      <ArrowLeftIcon aria-hidden="true" className="size-4" />
      Back to the {word}
    </Link>
  );
  // A return from paying, before the gateway's word has arrived: nothing to press, and the page asks again by itself.
  if (order && order.status === 'paid' && order.problem === 'amount') {
    return (
      <Message title="We are checking your payment">
        What was paid for order {order.ref} differs from its price, so a person will look at it. We will write to{' '}
        {buyer.email} within a day.
      </Message>
    );
  }
  if (order && (order.status === 'paid' || (order.status === 'created' && paid !== undefined))) {
    return (
      <Message title="Confirming your payment…">
        This usually takes a few seconds. You do not need to pay again.
        <AutoRefresh seconds={3} />
      </Message>
    );
  }
  if (order?.status === 'refunding' && (order.problem === 'full' || order.problem === 'ended')) {
    return (
      <Message
        title={
          order.problem === 'full'
            ? 'This course filled up while you were paying'
            : 'This course ended before your payment came'
        }
      >
        Your money is on its way back to how you paid. It takes 5 to 7 working days.
      </Message>
    );
  }
  // STO-22 (J14): bought for someone else, it is theirs, and the buyer is told so here.
  if (paid !== undefined && order?.status === 'fulfilled' && order.gift) {
    return (
      <Message
        title={`Done. ${page.title} is theirs now.`}
        action={
          <Button asChild variant="outline" className="h-11 rounded-full px-5.5 text-[0.9375rem]">
            <Link href="/purchases">See your purchases</Link>
          </Button>
        }
      >
        We have told them who gave it and how to open it.
        {page.pricing === 'paid' && ` Your receipt and GST invoice are on their way to ${buyer.email}.`}
      </Message>
    );
  }
  if (checkout.state === 'owned' && paid !== undefined && order?.status === 'fulfilled') {
    return (
      <Message title={`You’re in. ${page.title} is ready.`} action={open('Start learning')}>
        {page.pricing === 'paid' && `Your receipt and GST invoice are on their way to ${buyer.email}.`}
      </Message>
    );
  }
  // Whoever already has it may still buy it for someone else: the form opens with that chosen.
  const owned = checkout.state === 'owned';
  if (checkout.state !== 'open' && !owned) {
    return (
      <>
        {back}
        <Message title={checkout.state === 'closed' ? 'Selling opens soon' : `This ${word} cannot be bought now`}>
          {checkout.state === 'closed'
            ? 'Nothing can be bought here yet. Come back in a little while.'
            : checkout.state === 'full'
              ? 'Every seat is taken.'
              : 'Its last day has passed.'}
        </Message>
      </>
    );
  }
  const [rules, seller] = await Promise.all([getPlatformSetting('rules'), getPlatformSetting('seller')]);
  const days = `${rules.refundDays} ${rules.refundDays === 1 ? 'day' : 'days'}`;
  const sold = `Sold by ${seller.legalName || BRAND.legal}`;
  const steps = ['Sign in', 'Your details', page.pricing === 'free' ? 'Enrol' : 'Pay'];
  return (
    <>
      {back}
      <div className="grid gap-1 px-1">
        <ol className="text-muted-foreground flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.9375rem]">
          {steps.map((step, i) => (
            <li
              key={step}
              aria-current={i === 1 ? 'step' : undefined}
              className="aria-[current=step]:text-foreground [&:not(:last-child)]:after:bg-border flex items-center gap-2 aria-[current=step]:font-semibold [&:not(:last-child)]:after:ml-0.5 [&:not(:last-child)]:after:h-px [&:not(:last-child)]:after:w-3 [&:not(:last-child)]:after:content-[''] sm:[&:not(:last-child)]:after:w-9"
            >
              <span
                className={
                  i === 0
                    ? 'bg-success grid size-5.5 place-items-center rounded-full text-white'
                    : i === 1
                      ? 'bg-foreground text-background grid size-5.5 place-items-center rounded-full text-xs font-semibold'
                      : 'ring-border grid size-5.5 place-items-center rounded-full text-xs ring-1'
                }
              >
                {i === 0 ? <CheckIcon weight="bold" aria-label="Done" className="size-3" /> : i + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
        <h1 className="mt-2 text-[1.625rem] leading-tight font-semibold tracking-[-0.035em]">Your details</h1>
        <form action={logout} className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-[0.9375rem]">
          Buying {page.title} as {buyer.email ?? buyer.name} ·
          <button type="submit" className="text-brand-ink min-h-6 underline underline-offset-2">
            Not you? Sign out
          </button>
        </form>
      </div>
      <CheckoutForm
        workspace={checkout.workspace}
        page={{
          id: page.id,
          slug: page.slug,
          title: page.title,
          cover: false,
          price: page.price,
          refundNote:
            page.pricing === 'free' || page.item === 'course'
              ? null
              : 'You can ask for your money back until you start the first test.',
        }}
        gst={checkout.gst}
        owned={owned ? { word, opens: checkout.opens } : null}
        buyer={{
          name: buyer.name,
          phone: buyer.phone?.replace(/^91/, '') ?? '',
          state: buyer.state ?? '',
          phoneShared: buyer.phoneShared,
        }}
        states={STATES}
        legal={{ terms: `${env().APP_URL}/legal/terms`, refunds: `${env().APP_URL}/legal/refunds` }}
        note={
          page.pricing === 'free'
            ? `${sold}. Nothing is charged.`
            : `Paid through Razorpay by UPI, card or net banking. ${sold}; your money back within ${days}.`
        }
      />
    </>
  );
}
