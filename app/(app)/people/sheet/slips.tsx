'use client';

import Link from 'next/link';
import { ArrowLeftIcon } from '@phosphor-icons/react';
import type { IdSheet } from '../actions';
import { useKeptSheet } from './kept-sheet';
import { Lockup } from '@/components/lockup';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { PrintButton } from '@/components/print-button';
import { Button } from '@/components/ui/button';

const A_PAGE = 10;

// J10 step 1 (mock-up of 17 Dec 2026): two columns of five slips on an A4 page, black on white, to cut out and hand over.
export function Slips() {
  const sheet = useKeptSheet();
  const back = (
    <Button variant="outline" asChild>
      <Link href="/people">
        <ArrowLeftIcon /> People
      </Link>
    </Button>
  );
  if (!sheet) {
    return (
      <PageHeader
        icon={<PageIcon name="key" />}
        title="Sign-in slips"
        description="These PINs were shown once. Give a new PIN to anyone who needs one."
        actions={back}
      />
    );
  }
  const pages = Array.from({ length: Math.ceil(sheet.slips.length / A_PAGE) }, (_, i) =>
    sheet.slips.slice(i * A_PAGE, (i + 1) * A_PAGE),
  );
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          icon={<PageIcon name="key" />}
          title="Sign-in slips"
          description="Print them now: the PINs are shown only this once."
          actions={
            <>
              {back}
              <PrintButton />
            </>
          }
        />
      </div>
      <div className="grid grid-cols-1 gap-6 print:block">
        {pages.map((slips, i) => (
          <section
            key={slips[0].loginId}
            aria-label={`Page ${i + 1} of ${pages.length}`}
            className="ring-border mx-auto w-full max-w-[21cm] bg-white p-4 text-black shadow-sm ring-1 not-last:break-after-page sm:p-10 print:max-w-none print:p-0 print:shadow-none print:ring-0"
          >
            <SheetHead sheet={sheet} page={pages.length > 1 ? `page ${i + 1} of ${pages.length}` : null} />
            <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 print:grid-cols-2">
              {slips.map((slip) => (
                <Slip key={slip.loginId} sheet={sheet} slip={slip} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}

function SheetHead({ sheet, page }: { sheet: IdSheet; page: string | null }) {
  const n = sheet.slips.length;
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-black pb-3">
      <div>
        <h2 className="text-lg leading-tight font-bold">{sheet.school.name} · Sign-in slips</h2>
        <p className="mt-1 text-xs">
          {[
            `${n} ${n === 1 ? 'student' : 'students'}`,
            `made by ${sheet.madeBy} on ${sheet.madeAt}`,
            'cut along the dashed lines',
            page,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
    </header>
  );
}

// Its height is fixed on paper, so five fit above each other on A4 and on Letter whatever the browser's margins.
function Slip({ sheet, slip }: { sheet: IdSheet; slip: IdSheet['slips'][number] }) {
  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-dashed border-black/60 px-4 py-3 *:shrink-0 print:h-[4.5cm] print:break-inside-avoid print:gap-1 print:py-2">
      <p className="flex items-center gap-2">
        <Lockup
          school={sheet.school}
          markClassName="size-6 rounded-md bg-transparent"
          nameClassName="text-xs truncate"
        />
      </p>
      <p className="truncate text-base leading-tight font-bold">{slip.name}</p>
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-0.5 text-xs">
        <dt>Sign in at</dt>
        <dd className="font-semibold break-all">{sheet.address}</dd>
        <dt>ID</dt>
        <dd className="font-mono text-[1.0625rem] leading-tight font-semibold">{slip.loginId}</dd>
        <dt>PIN</dt>
        <dd className="font-mono text-[1.0625rem] leading-tight font-semibold tracking-[0.12em]">
          {slip.pin.slice(0, 3)} {slip.pin.slice(3)}
        </dd>
      </dl>
      <p className="mt-auto text-[0.65rem] leading-snug">
        Keep this safe and show it to nobody. Lost it? Ask {sheet.school.name} for a new PIN.
      </p>
    </li>
  );
}
