import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ReportForm } from './report-form';

export const metadata: Metadata = { title: 'Report a page', robots: { index: false } };

// M21 §7.1 (STO-21, J13): **Report this page**, at the foot of every page of a workspace's address, opens this. No
// sign-in is needed. The page itself reads nothing of the request, so it is kept once like the workspace's others;
// the form reads which page was reported from its own address.
export default function ReportPage() {
  return (
    <section className="surface mx-auto grid w-full max-w-xl gap-5 p-5 sm:p-6">
      <header className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-[-0.03em]">Report this page</h1>
        <p className="text-muted-foreground text-[0.9375rem]">
          Tell Aaksharkul, which runs this site, what is wrong. We look at every report, and act within the time the law
          gives its kind.
        </p>
      </header>
      <Suspense>
        <ReportForm />
      </Suspense>
    </section>
  );
}
