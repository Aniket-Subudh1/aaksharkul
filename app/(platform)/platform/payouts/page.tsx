import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { BankIcon, DownloadSimpleIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { markPayoutFailed, markPayoutPaid, preparePayouts } from './actions';
import { ActionForm, Field } from '@/components/action-form';
import { AutoRefresh } from '@/components/auto-refresh';
import { StatTile } from '@/components/charts';
import { ConsoleWindow, WindowForm } from '@/components/console-window';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import {
  BATCH_PAGE,
  batchTotals,
  getAnyPayout,
  listBatch,
  listBatches,
  payoutReadiness,
  type AnyPayout,
  type BatchRow,
} from '@/lib/data/platform-store';
import { payoutTaxBps } from '@/lib/domain/store';
import { istDayKey } from '@/lib/domain/time';
import { formatDate, formatRupees } from '@/lib/format';
import { istDate, objectId, page as pageParam } from '@/lib/schemas/common';
import { STORE_LIMITS, type PayoutStatus } from '@/lib/schemas/store';

export const metadata: Metadata = { title: 'Payouts' };

const Search = z.object({
  page: pageParam.catch(1),
  batch: istDate.optional().catch(undefined),
  payout: objectId.optional().catch(undefined),
  do: z.enum(['fail']).optional().catch(undefined),
});

const STATUS: Record<PayoutStatus, string> = { prepared: 'Prepared', paid: 'Paid', failed: 'Failed' };
const TONE = { prepared: 'warning', paid: 'success', failed: 'danger' } as const;
const count = new Intl.NumberFormat('en-IN');
const plural = (n: number, one: string) => `${count.format(n)} ${one}${n === 1 ? '' : 's'}`;
const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const dayOf = (batch: string) => new Date(`${batch}T00:00:00Z`);

// M21 §7.4 (STO-10; J8): the weekly run of payouts. What a run would pay now, the button that starts it, then the
// run: its file for the bank and, once the bank has sent each payout, its row's window to mark it paid or failed.
export default async function PayoutsPage({ searchParams }: PageProps<'/platform/payouts'>) {
  await connection();
  const search = Search.parse(await searchParams);
  const now = new Date();
  const today = istDayKey(now);
  const [ready, batches, tax, todays, open] = await Promise.all([
    payoutReadiness(now),
    listBatches(),
    getPlatformSetting('payoutTax'),
    batchTotals(today),
    search.payout ? getAnyPayout(search.payout) : null,
  ]);
  const batch = search.batch && batches.includes(search.batch) ? search.batch : batches[0];
  const [totals, { rows, total }] = await Promise.all([
    batch === undefined ? null : batch === today ? todays : batchTotals(batch),
    batch === undefined ? { rows: [], total: 0 } : listBatch(batch, search.page),
  ]);
  const confirmed = payoutTaxBps(tax) !== null;
  const running = todays.run === 'running';
  const at = (payout?: string, step?: 'fail') => {
    const params = new URLSearchParams({
      ...(batch && batch !== batches[0] && { batch }),
      ...(search.page > 1 && { page: String(search.page) }),
      ...(payout && { payout }),
      ...(step && { do: step }),
    });
    return params.size ? `/platform/payouts?${params}` : '/platform/payouts';
  };
  const marked = totals ? totals.paid + totals.failed : 0;
  const tiles = [
    { label: 'Ready to pay', value: formatRupees(ready.amount), line: plural(ready.ready, 'workspace'), down: false },
    {
      label: 'Held',
      value: count.format(ready.held),
      line: 'New bank account, still in its hold',
      down: ready.held > 0,
    },
    {
      label: 'No bank account',
      value: count.format(ready.noAccount),
      line: 'Due, with no account to pay',
      down: ready.noAccount > 0,
    },
    {
      label: batch ? `To send, ${formatDate(dayOf(batch))}` : 'To send',
      value: formatRupees(totals?.net ?? 0),
      line: totals && totals.payouts > 0 ? `${marked} of ${plural(totals.payouts, 'payout')} marked` : 'No run yet',
      down: false,
    },
  ];
  return (
    <>
      {running && <AutoRefresh seconds={5} />}
      <section className="surface flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-5">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-[-0.03em]">Payouts</h1>
          <p className="text-muted-foreground text-sm">
            {running
              ? 'Preparing today’s payouts. This page shows them as soon as they are ready.'
              : ready.ready > 0
                ? `Ready to pay: ${plural(ready.ready, 'workspace')}, ${formatRupees(ready.amount, true)}, for sales past their refund window.`
                : 'No workspace is due a payout now.'}
            {todays.run === 'failed' && ' The last try to prepare them failed: try again.'}
          </p>
        </div>
        {running ? (
          <Button disabled>Preparing…</Button>
        ) : confirmed ? (
          <ActionForm
            action={preparePayouts}
            submitLabel="Prepare payouts"
            confirm={{
              title: 'Prepare payouts now?',
              message:
                'Each workspace that is due gets one payout, and one file is made for the bank. Nothing is sent: you pay from the bank yourself.',
            }}
          />
        ) : (
          <div className="grid justify-items-end gap-1.5">
            <Button disabled>Prepare payouts</Button>
            <p className="text-sm">
              <Link href="/platform/selling?section=payoutTax" className="text-brand-ink underline underline-offset-2">
                Confirm the tax on payouts in Selling settings first
              </Link>
            </p>
          </div>
        )}
      </section>
      <div className="grid gap-4 max-sm:hidden sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((tile) => (
          <StatTile key={tile.label} label={tile.label} value={tile.value} change={tile.line} down={tile.down} />
        ))}
      </div>
      {/* On a phone the four figures share one card, so a run of ten stays within two screens (UX-22). */}
      <dl className="surface grid gap-2.5 px-4 py-3.5 sm:hidden">
        {tiles.map((tile) => (
          <div key={tile.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
            <dt className="text-muted-foreground text-sm">{tile.label}</dt>
            <dd className="text-right text-lg font-semibold tracking-[-0.02em] tabular-nums">{tile.value}</dd>
          </div>
        ))}
      </dl>
      <section className="surface grid gap-3 p-3 sm:p-4">
        {batch === undefined || totals === null ? (
          <p className="text-muted-foreground px-2 py-6 text-center text-[0.9375rem]">
            No payouts have been prepared yet. The first run makes the first batch.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <FilterForm action="/platform/payouts">
                <NativeSelect key={batch} name="batch" aria-label="Batch" defaultValue={batch}>
                  {batches.map((day) => (
                    <NativeSelectOption key={day} value={day}>
                      {weekday.format(dayOf(day))} {day.slice(0, 4)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </FilterForm>
              {totals.fileKey && (
                <Button asChild variant="outline">
                  <a href={`/api/files/${totals.fileKey}`}>
                    <DownloadSimpleIcon aria-hidden="true" />
                    Download bank file
                  </a>
                </Button>
              )}
            </div>
            <p className="text-muted-foreground px-1 text-sm">
              {plural(totals.payouts, 'payout')} · {formatRupees(totals.gross, true)} gross ·{' '}
              {formatRupees(totals.tds, true)} tax held back · {formatRupees(totals.net, true)} to send.
              <span className="max-sm:hidden"> A row opens Mark paid or Mark failed.</span>
            </p>
            <DataTable<BatchRow>
              bare
              cards
              rows={rows}
              rowKey={(row) => row.id}
              current={open?.id}
              empty="This run holds no payout."
              columns={[
                {
                  header: 'Workspace',
                  cell: (row) => (
                    <Link href={at(row.id)} scroll={false} className="font-semibold">
                      {row.workspace.name}
                    </Link>
                  ),
                },
                {
                  header: 'Gross',
                  cell: (row) => <span className="tabular-nums">{formatRupees(row.gross, true)}</span>,
                  className: 'text-right max-sm:hidden',
                },
                {
                  header: 'Tax held back',
                  cell: (row) => <span className="tabular-nums">{formatRupees(row.tds, true)}</span>,
                  className: 'text-right max-sm:hidden',
                },
                {
                  header: 'To send',
                  cell: (row) => <span className="font-semibold tabular-nums">{formatRupees(row.net, true)}</span>,
                  className: 'text-right',
                },
                { header: 'Account', cell: (row) => `ending ${row.last4}`, className: 'max-sm:text-xs' },
                {
                  header: 'Status',
                  cell: (row) => (
                    <Badge variant={TONE[row.status]} className="normal-case">
                      {STATUS[row.status]}
                    </Badge>
                  ),
                  className: 'text-right',
                },
              ]}
              total={total}
              page={search.page}
              pageSize={BATCH_PAGE}
              query={batch !== batches[0] ? { batch } : {}}
              path="/platform/payouts"
            />
          </>
        )}
      </section>
      {open && (
        <ConsoleWindow key={open.id} closeHref={at()} aside={<Aside payout={open} />}>
          <Mark payout={open} failing={search.do === 'fail'} at={(step) => at(open.id, step)} today={today} />
        </ConsoleWindow>
      )}
    </>
  );
}

function Aside({ payout }: { payout: AnyPayout }) {
  return (
    <aside className="bg-welcome flex shrink-0 flex-col gap-4 p-6 md:w-[21.5rem]">
      <div className="grid gap-1.5">
        <Badge variant={TONE[payout.status]} className="bg-card mb-1 justify-self-start normal-case">
          {STATUS[payout.status]}
        </Badge>
        <p className="text-welcome-ink text-sm">Payout of {formatDate(dayOf(payout.batch))}</p>
        <DialogTitle className="text-[2.25rem] leading-none font-semibold tracking-[-0.045em] tabular-nums">
          {formatRupees(payout.net, true)}
        </DialogTitle>
        <p className="text-welcome-ink text-sm">to {payout.workspace.name}</p>
      </div>
      <div className="bg-card/60 flex items-center gap-3 rounded-2xl p-3">
        <span className="bg-card text-brand-ink grid size-9 shrink-0 place-items-center rounded-xl">
          <BankIcon aria-hidden="true" className="size-5" />
        </span>
        <p className="grid min-w-0 text-sm">
          <span className="font-semibold wrap-anywhere">{payout.holder}</span>
          <span className="text-welcome-ink text-xs">
            Account ending {payout.last4} · {payout.ifsc}
          </span>
        </p>
      </div>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-sm tabular-nums">
        <dt>Gross, {plural(payout.sales, 'sale')}</dt>
        <dd className="text-right">{formatRupees(payout.gross, true)}</dd>
        <dt>Tax held back</dt>
        <dd className="text-right">−{formatRupees(payout.tds, true)}</dd>
        <dt className="text-welcome-ink">On the bank’s statement</dt>
        <dd className="text-welcome-ink text-right">{payout.reference}</dd>
      </dl>
    </aside>
  );
}

// What the bank did with it, said inside the window (UX-07): sent, with its reference and its day, or not sent.
function Mark({
  payout,
  failing,
  at,
  today,
}: {
  payout: AnyPayout;
  failing: boolean;
  at: (step?: 'fail') => string;
  today: string;
}) {
  if (payout.status !== 'prepared') {
    return (
      <section className="grid gap-2 md:pr-11">
        <h2 className="text-lg font-semibold tracking-[-0.02em]">
          {payout.status === 'paid' ? 'Marked paid' : 'Marked failed'}
        </h2>
        {payout.status === 'paid' ? (
          <p className="text-[0.9375rem]">
            Bank reference {payout.bankRef}
            {payout.paidOn && `, paid on ${formatDate(payout.paidOn)}`}. The workspace’s owner was told by e-mail.
          </p>
        ) : (
          <p className="text-[0.9375rem]">{payout.failure} Its earnings went back into the next payout.</p>
        )}
      </section>
    );
  }
  if (failing) {
    return (
      <WindowForm action={markPayoutFailed} back={at()} submitLabel="Mark failed" submitVariant="destructive">
        <header className="md:pr-11">
          <h2 className="text-lg font-semibold tracking-[-0.02em]">Mark failed</h2>
          <p className="text-muted-foreground text-sm">
            The bank did not send it. The earnings go back into the next payout.
          </p>
        </header>
        <input type="hidden" name="payoutId" value={payout.id} />
        <Field name="failure" label="What went wrong" hint="As the bank says it, for whoever looks next.">
          <Textarea name="failure" rows={3} maxLength={STORE_LIMITS.note} required />
        </Field>
      </WindowForm>
    );
  }
  return (
    <WindowForm action={markPayoutPaid} back={at()} submitLabel="Mark paid">
      <header className="flex flex-wrap items-start justify-between gap-3 md:pr-11">
        <div>
          <h2 className="text-lg font-semibold tracking-[-0.02em]">Mark paid</h2>
          <p className="text-muted-foreground text-sm">
            Once the bank has sent it. The owner gets an e-mail with the reference.
          </p>
        </div>
        <Button asChild variant="outline" size="sm" className="text-destructive">
          <Link href={at('fail')} replace scroll={false}>
            Mark failed
          </Link>
        </Button>
      </header>
      <input type="hidden" name="payoutId" value={payout.id} />
      <Field name="bankRef" label="Bank reference (UTR)" hint="From the bank’s statement of the transfer.">
        <Input name="bankRef" maxLength={STORE_LIMITS.bankRef} required autoComplete="off" />
      </Field>
      <Field name="paidOn" label="Paid on">
        <Input
          name="paidOn"
          type="date"
          required
          defaultValue={today}
          max={today}
          min={payout.batch}
          className="sm:max-w-56"
        />
      </Field>
    </WindowForm>
  );
}
