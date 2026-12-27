import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { z } from 'zod';
import { StackedColumns, StatTile } from '@/components/charts';
import { Field } from '@/components/action-form';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { Section } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { requireViewer } from '@/lib/auth/session';
import { refundSale } from './actions';
import {
  getEarningsCharts,
  getEarningsSummary,
  getSale,
  listSales,
  SALES_PAGE,
  type SaleRow,
} from '@/lib/data/earnings';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { istDateToDate } from '@/lib/domain/time';
import { formatDate, formatDateTime, formatRupees, formatShortDate, initials } from '@/lib/format';
import { orderRef, SALE_SOURCES, STORE_LIMITS, type SaleSource } from '@/lib/schemas/store';

export const metadata: Metadata = { title: 'Earnings' };

const SOURCE: Record<SaleSource, string> = { link: 'Own link', coupon: 'Coupon', marketplace: 'Marketplace' };
const STATUS = { fulfilled: 'Paid', refunding: 'Refund started', refunded: 'Refunded' } as const;
const TONE = { fulfilled: 'success', refunding: 'warning', refunded: 'secondary' } as const;

const Search = z.object({
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
  status: z.enum(['fulfilled', 'refunding', 'refunded']).optional().catch(undefined),
  source: z.enum(SALE_SOURCES).optional().catch(undefined),
  order: orderRef.optional().catch(undefined),
});

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const thousands = (paise: number) =>
  paise >= 100_000 ? `₹${Number((paise / 100_000).toFixed(1))}K` : formatRupees(paise);

// M21 §7.3 (STO-14, J7; the look approved on 27 Dec 2026): what the workspace sold and what it is owed. Three figures,
// the share week by week and where this month's sales came from, then every sale, newest first; a row opens its sale
// in a side panel (UX-12). Live: orders and earnings are records.
export default async function SalesPage({ searchParams }: PageProps<'/earnings'>) {
  await connection();
  const viewer = await requireViewer('member');
  // AC-M21-24: where there are only tests, nothing speaks of courses.
  const word = viewer.workspace?.modules.includes('courses') ? 'course' : 'test';
  // Whoever only keeps the coupons has no sales to read: their part of Earnings opens instead.
  if (!viewer.permissions.has('store.sales') && viewer.permissions.has('store.manage')) redirect('/earnings/coupons');
  const { page, status, source, order } = Search.parse(await searchParams);
  const query = { ...(status && { status }), ...(source && { source }) };
  const [summary, charts, sales, sale, fees] = await Promise.all([
    getEarningsSummary(),
    getEarningsCharts(),
    listSales({ page, status, source }),
    order ? getSale(order) : null,
    getPlatformSetting('fees'),
  ]);
  const here = (ref?: string) => {
    const params = new URLSearchParams({
      ...query,
      ...(page > 1 && { page: String(page) }),
      ...(ref && { order: ref }),
    });
    return params.size ? `/earnings?${params}` : '/earnings';
  };
  const month = charts.month.reduce((sum, row) => sum + Math.max(0, row.share), 0);
  const week = (key: string) => formatShortDate(istDateToDate(key));
  const figures = [
    {
      label: 'Due in the next payout',
      value: formatRupees(summary.due, true),
      line: `On ${formatDate(istDateToDate(summary.nextPayout))}`,
    },
    {
      label: 'In the refund window',
      value: formatRupees(summary.inWindow, true),
      line: `Yours once ${plural(summary.refundDays, 'day')} pass`,
    },
    {
      label: 'Paid to you this year',
      value: formatRupees(summary.paidThisYear, true),
      line: summary.paidThisMonth > 0 ? `+${formatRupees(summary.paidThisMonth, true)} this month` : 'Since 1 April',
    },
  ];
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 max-sm:hidden sm:grid-cols-3">
        {figures.map((figure) => (
          <StatTile key={figure.label} label={figure.label} value={figure.value} change={figure.line} />
        ))}
      </div>
      {/* On a phone the three figures share one card, so the sales below stay within two screens (UX-22). */}
      <dl className="surface grid gap-2.5 px-4 py-3.5 sm:hidden">
        {figures.map((figure) => (
          <div key={figure.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
            <dt className="text-muted-foreground text-sm">{figure.label}</dt>
            <dd className="text-right text-lg font-semibold tracking-[-0.02em] tabular-nums">{figure.value}</dd>
            <dd className="text-up col-span-2 text-[0.8125rem] font-medium">{figure.line}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Section
          fold
          icon={<PageIcon name="chart" />}
          title="Your share, week by week"
          description="The last 12 weeks, by where the sales came from."
        >
          <StackedColumns
            label="Your share for each of the last 12 weeks, by where the sales came from"
            labels={charts.weeks.map((row) => week(row.week))}
            series={[
              { name: 'Own link and coupon', values: charts.weeks.map((row) => row.own) },
              { name: 'Marketplace', values: charts.weeks.map((row) => row.market) },
            ]}
            tick={thousands}
            format={(paise) => formatRupees(paise, true)}
          />
          <details className="mt-3 text-[0.8125rem]">
            <summary className="text-brand-ink w-fit cursor-pointer font-semibold underline underline-offset-2">
              See the figures
            </summary>
            <table className="mt-2 w-full max-w-md tabular-nums">
              <thead className="text-muted-foreground text-left">
                <tr>
                  <th className="py-1 font-medium">Week of</th>
                  <th className="py-1 text-right font-medium">Own link and coupon</th>
                  <th className="py-1 text-right font-medium">Marketplace</th>
                </tr>
              </thead>
              <tbody>
                {charts.weeks.map((row) => (
                  <tr key={row.week} className="border-border/70 border-t">
                    <td className="py-1">{week(row.week)}</td>
                    <td className="py-1 text-right">{formatRupees(row.own, true)}</td>
                    <td className="py-1 text-right">{formatRupees(row.market, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </Section>
        <Section fold icon={<PageIcon name="link" />} title="Where sales came from" description="This month.">
          <ul className="grid gap-3">
            {charts.month.map((row) => (
              <li key={row.source} className="grid gap-1.5">
                <p className="flex items-baseline justify-between gap-3 text-[0.9375rem]">
                  <span>
                    <b className="font-semibold">{SOURCE[row.source]}</b>
                    <span className="text-muted-foreground"> · {plural(row.sales, 'sale')}</span>
                  </span>
                  <span className="font-semibold tabular-nums">{formatRupees(row.share, true)}</span>
                </p>
                <span aria-hidden="true" className="bg-brand-soft block h-1.5 overflow-hidden rounded-full">
                  <i
                    className="bg-chart-1 block h-full rounded-full"
                    style={{ width: `${month > 0 ? (100 * Math.max(0, row.share)) / month : 0}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground border-border/70 mt-3 border-t pt-3 text-[0.8125rem]">
            Sales by your own link or coupon cost you {fees.ownPct} %. Sales our marketplace brings cost{' '}
            {fees.marketPct} %.
          </p>
        </Section>
      </div>
      <section className="surface grid gap-3 p-3 sm:p-4">
        <FilterForm action="/earnings">
          <NativeSelect name="status" defaultValue={status ?? ''} aria-label="Status">
            <NativeSelectOption value="">Any status</NativeSelectOption>
            {Object.entries(STATUS).map(([value, label]) => (
              <NativeSelectOption key={value} value={value}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <NativeSelect name="source" defaultValue={source ?? ''} aria-label="Came from">
            <NativeSelectOption value="">Came from anywhere</NativeSelectOption>
            {SALE_SOURCES.map((value) => (
              <NativeSelectOption key={value} value={value}>
                {SOURCE[value]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FilterForm>
        <DataTable<SaleRow>
          bare
          cards
          rows={sales.rows}
          rowKey={(row) => row.ref}
          current={order}
          empty={
            status || source
              ? 'No sale matches. Choose another status, or where it came from.'
              : `Your sales will appear here. Put a ${word} on sale from its Selling ${word === 'course' ? 'tab' : 'page'} and share its link.`
          }
          columns={[
            {
              header: 'Date',
              cell: (row) => (
                <>
                  <Link href={here(row.ref)} scroll={false} className="text-muted-foreground hover:text-foreground">
                    {row.paidAt ? formatDateTime(row.paidAt) : 'Not paid'}
                  </Link>
                  {/* On a phone a row is two lines: only a sale that is not simply paid says how it stands. */}
                  {row.status !== 'fulfilled' && (
                    <Badge variant={TONE[row.status]} className="ml-2 normal-case sm:hidden">
                      {STATUS[row.status]}
                    </Badge>
                  )}
                </>
              ),
            },
            {
              header: 'Learner',
              cell: (row) => (
                <Link href={here(row.ref)} scroll={false} className="flex min-h-6 items-center gap-2.5 font-semibold">
                  <Avatar className="size-7 max-sm:hidden">
                    <AvatarFallback className="bg-brand-soft text-brand-ink text-[0.625rem] font-semibold">
                      {initials(row.learner)}
                    </AvatarFallback>
                  </Avatar>
                  {row.learner}
                </Link>
              ),
            },
            { header: word === 'course' ? 'Course' : 'Test', cell: (row) => row.title },
            { header: 'Came from', cell: (row) => SOURCE[row.source], className: 'max-sm:hidden' },
            {
              header: 'Your share',
              cell: (row) => <span className="font-semibold tabular-nums">{formatRupees(row.share, true)}</span>,
              className: 'text-right',
            },
            {
              header: 'Status',
              cell: (row) => (
                <Badge variant={TONE[row.status]} className="normal-case">
                  {STATUS[row.status]}
                </Badge>
              ),
              className: 'text-right max-sm:hidden',
            },
          ]}
          total={sales.total}
          page={page}
          pageSize={SALES_PAGE}
          query={query}
          path="/earnings"
        />
      </section>
      {sale && (
        <SidePanel
          title={sale.title}
          description={`Order ${sale.ref} · ${sale.learner}${sale.paidAt ? ` · ${formatDateTime(sale.paidAt)}` : ''}`}
          closeHref={here()}
        >
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2.5 text-[0.9375rem] tabular-nums">
            <dt className="text-muted-foreground">Price</dt>
            <dd className="text-right">{formatRupees(sale.price, true)}</dd>
            {sale.coupon && (
              <>
                <dt className="text-muted-foreground">Coupon {sale.coupon}</dt>
                <dd className="text-right">−{formatRupees(sale.discount, true)}</dd>
              </>
            )}
            <dt className="text-muted-foreground">The learner paid</dt>
            <dd className="text-right">{formatRupees(sale.amount, true)}</dd>
            <dt className="text-muted-foreground">GST inside it</dt>
            <dd className="text-right">−{formatRupees(sale.gst, true)}</dd>
            <dt className="text-muted-foreground">
              Platform fee ({sale.feeBps / 100} %, {SOURCE[sale.source].toLowerCase()})
            </dt>
            <dd className="text-right">−{formatRupees(sale.fee, true)}</dd>
            <dt className="border-border/70 border-t pt-2.5 font-semibold">Your share</dt>
            <dd className="border-border/70 border-t pt-2.5 text-right font-semibold">
              {formatRupees(sale.share, true)}
            </dd>
          </dl>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2.5 text-[0.9375rem]">
            <dt className="text-muted-foreground">Status</dt>
            <dd className="text-right">
              <Badge variant={TONE[sale.status]} className="normal-case">
                {STATUS[sale.status]}
              </Badge>
            </dd>
            <dt className="text-muted-foreground">Payable on</dt>
            <dd className="text-right">{sale.payableAt ? formatDate(sale.payableAt) : 'Not yet'}</dd>
            <dt className="text-muted-foreground">In a payout</dt>
            <dd className="text-right">{sale.paidOut ? 'Yes' : 'Not yet'}</dd>
            <dt className="text-muted-foreground">Invoice</dt>
            <dd className="text-right">{sale.invoice ?? 'Being made'}</dd>
            {sale.refund && (
              <>
                <dt className="text-muted-foreground">Refund asked for</dt>
                <dd className="text-right">{formatDate(sale.refund.requestedAt)}</dd>
                <dt className="text-muted-foreground">Refund sent</dt>
                <dd className="text-right">
                  {sale.refund.processedAt ? formatDate(sale.refund.processedAt) : 'Not yet'}
                </dd>
              </>
            )}
          </dl>
          {/* M21 (STO-18, J7 step 2): the workspace gives the money back itself, while the sale is in no payout. */}
          {viewer.permissions.has('store.refund') && sale.status === 'fulfilled' && !sale.paidOut && (
            <div className="border-border/70 flex justify-end border-t pt-4">
              <FormDialog
                trigger={
                  <Button variant="outline" className="text-destructive">
                    Refund
                  </Button>
                }
                title={`Refund ${formatRupees(sale.amount, true)} to ${sale.learner}?`}
                action={refundSale}
                submitLabel={`Refund ${formatRupees(sale.amount, true)}`}
                submitVariant="destructive"
                successMessage="Refund started."
              >
                <input type="hidden" name="ref" value={sale.ref} />
                <p className="text-[0.9375rem] leading-relaxed">
                  {sale.learner} gets {formatRupees(sale.amount, true)} back and loses access now. Your share of{' '}
                  {formatRupees(sale.share, true)} is taken back. This cannot be undone.
                </p>
                <Field name="reason" label="Reason" hint="Kept in your activity log.">
                  <Textarea name="reason" rows={3} maxLength={STORE_LIMITS.reason} required />
                </Field>
              </FormDialog>
            </div>
          )}
        </SidePanel>
      )}
    </div>
  );
}
