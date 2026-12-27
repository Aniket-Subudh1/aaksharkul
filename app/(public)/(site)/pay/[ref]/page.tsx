import { Suspense } from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { ListingCover } from '@/components/listing-card';
import { PayButton } from '@/components/pay-button';
import { getPayPage } from '@/lib/data/checkout';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { formatRupees } from '@/lib/format';
import { BRAND } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Pay', robots: { index: false } };

// M21 §7.1 (J2 step 6; the look approved on 27 Dec 2026): the one page where the gateway's window opens. It asks for
// no sign-in: its address is a sealed link that names one order for half an hour.
export default function PayPage({ params }: PageProps<'/pay/[ref]'>) {
  return (
    <Suspense>
      <Pay params={params} />
    </Suspense>
  );
}

async function Pay({ params }: Pick<PageProps<'/pay/[ref]'>, 'params'>) {
  await connection();
  const seal = decodeURIComponent((await params).ref);
  const page = await getPayPage(seal);
  if (page.state === 'done') redirect(page.back);
  if (page.state === 'ended') {
    return (
      <section className="surface mx-auto mt-4 grid w-full max-w-[32.5rem] justify-items-center gap-2 rounded-[1.75rem] px-6 py-9 text-center">
        <h1 className="text-[1.375rem] font-semibold tracking-[-0.02em]">This payment link has ended</h1>
        <p className="text-muted-foreground">Go back and press Pay again.</p>
      </section>
    );
  }
  const seller = (await getPlatformSetting('seller')).legalName || BRAND.legal;
  const amount = formatRupees(page.amount, true);
  return (
    <section className="surface mx-auto mt-4 grid w-full max-w-[32.5rem] justify-items-center gap-1 rounded-[1.75rem] px-6 py-8 text-center">
      <ListingCover
        listing={page.listing}
        className="mb-4 aspect-[16/11] w-33 rounded-2xl"
        initialsClassName="text-[3.75rem]"
      />
      <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">{page.listing.title}</h1>
      <p className="text-muted-foreground text-[0.9375rem]">from {page.school}</p>
      <p className="mt-4 text-[2.625rem] leading-none font-semibold tracking-[-0.045em] tabular-nums">{amount}</p>
      <p className="text-muted-foreground mt-2 mb-5 text-sm">
        Includes GST of {formatRupees(page.gst, true)} · Sold by {seller}
      </p>
      <PayButton seal={seal} options={page.options} label={`Pay ${amount}`} back={page.back} />
      <p className="text-muted-foreground mt-3 text-sm">UPI, card or net banking, through Razorpay.</p>
      <a
        href={page.home}
        className="text-brand-ink mt-2 inline-flex min-h-11 items-center text-[0.9375rem] font-semibold underline underline-offset-2"
      >
        Back to {page.school}
      </a>
    </section>
  );
}
