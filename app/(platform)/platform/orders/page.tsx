import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { z } from 'zod';
import { addAdjustment, declineRefund, refundAnyOrder, resendAnyRefund } from './actions';
import { ActionForm, Field } from '@/components/action-form';
import { AreaChart, StatTile } from '@/components/charts';
import { Choice, FilterChoice } from '@/components/choice';
import { ConsoleWindow, WindowForm } from '@/components/console-window';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { PageIcon } from '@/components/page-icon';
import { Section } from '@/components/section';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  getAnyOrder,
  getOrderFigures,
  listAllOrders,
  ORDERS_PAGE,
  type AnyOrder,
  type AnyOrderRow,
} from '@/lib/data/platform-store';
import { niceTicks } from '@/lib/domain/activity';
import { istDateToDate } from '@/lib/domain/time';
import { formatDateTime, formatRupees, formatShortDate, initials } from '@/lib/format';
import { page as pageParam } from '@/lib/schemas/common';
import { INDIAN_STATES, orderRef, STORE_LIMITS, type SaleSource, type StateCode } from '@/lib/schemas/store';

export const metadata: Metadata = { title: 'Orders' };

const SHOWS = ['attention', 'requests', 'all'] as const;
const STEPS = ['refund', 'decline', 'adjust'] as const;
type Step = (typeof STEPS)[number];
const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(254).optional().catch(undefined),
  show: z.enum(SHOWS).catch('attention'),
  order: orderRef.optional().catch(undefined),
  do: z.enum(STEPS).optional().catch(undefined),
});

const SOURCE: Record<SaleSource, string> = { link: 'Own link', coupon: 'Coupon', marketplace: 'Marketplace' };
const WORD = { course: 'course', test: 'test', series: 'test series' } as const;
const METHOD: Record<string, string> = { upi: 'UPI', card: 'card', netbanking: 'net banking', wallet: 'wallet' };
const REFUNDER = { buyer: 'the learner', workspace: 'the workspace', superadmin: 'you', system: 'the system' } as const;
const count = new Intl.NumberFormat('en-IN');
const plural = (n: number, one: string) => `${count.format(n)} ${one}${n === 1 ? '' : 's'}`;

// How an order stands in one label: what needs a person first, then where it has got to.
function standing(order: Pick<AnyOrderRow, 'status' | 'problem' | 'asked'>): {
  label: string;
  tone: 'danger' | 'warning' | 'success' | 'secondary';
} {
  if (order.problem === 'amount') return { label: 'Amount differs', tone: 'danger' };
  if (order.problem === 'refund') return { label: 'Refund failed', tone: 'danger' };
  if (order.problem === 'full') return { label: 'Course was full', tone: 'danger' };
  if (order.problem === 'ended') return { label: 'Course had ended', tone: 'danger' };
  if (order.asked) return { label: 'Refund asked', tone: 'warning' };
  if (order.status === 'fulfilled') return { label: 'Paid', tone: 'success' };
  if (order.status === 'paid') return { label: 'Being given', tone: 'warning' };
  if (order.status === 'refunding') return { label: 'Refund started', tone: 'warning' };
  if (order.status === 'refunded') return { label: 'Refunded', tone: 'secondary' };
  return order.status === 'failed'
    ? { label: 'Not paid', tone: 'secondary' }
    : { label: 'Payment pending', tone: 'secondary' };
}

// M21 §7.4 (STO-09, STO-10; Q37): every order of every workspace. Four figures and two charts on top; under them
// what needs a person, the refunds that wait, or everything, and a box that finds one order by its number or a
// buyer by e-mail. A row opens the order in a window, where it is refunded or an adjustment is added.
export default async function OrdersPage({ searchParams }: PageProps<'/platform/orders'>) {
  await connection();
  const search = Search.parse(await searchParams);
  const { page, q, show } = search;
  const now = new Date();
  const [figures, { rows, total }, open] = await Promise.all([
    getOrderFigures(now),
    listAllOrders({ q, show, page }),
    search.order ? getAnyOrder(search.order) : null,
  ]);
  const query: Record<string, string> = { ...(q && { q }), ...(show !== 'attention' && { show }) };
  const at = (ref?: string, step?: Step) => {
    const params = new URLSearchParams({
      ...query,
      ...(page > 1 && { page: String(page) }),
      ...(ref && { order: ref }),
      ...(step && { do: step }),
    });
    return params.size ? `/platform/orders?${params}` : '/platform/orders';
  };
  const needs = Object.values(figures.attention).reduce((sum, orders) => sum + orders, 0);
  const why = [
    figures.attention.amount > 0 &&
      `${count.format(figures.attention.amount)} ${figures.attention.amount === 1 ? 'amount differs' : 'amounts differ'}`,
    figures.attention.full > 0 && `${count.format(figures.attention.full)} for a full course`,
    figures.attention.ended > 0 && `${count.format(figures.attention.ended)} for a course that had ended`,
    figures.attention.refund > 0 && `${plural(figures.attention.refund, 'refund')} failed`,
  ].filter((part) => part !== false);
  const sold = figures.month.sources.reduce((sum, row) => sum + row.amount, 0);
  const top = Math.max(1, ...figures.days.map((day) => day.amount / 100));
  const last = figures.days.length - 1;
  const day = (index: number) => formatShortDate(istDateToDate(figures.days[index]?.day ?? ''));
  const tiles = [
    {
      label: 'Sales today',
      value: formatRupees(figures.today.amount),
      line: plural(figures.today.orders, 'order'),
      down: false,
    },
    {
      label: 'Needs attention',
      value: count.format(needs),
      line: needs === 0 ? 'Nothing waits' : why.join(' · '),
      down: needs > 0,
    },
    {
      label: 'Refund requests',
      value: count.format(figures.requests.total),
      line: figures.requests.oldest
        ? `The oldest came on ${formatDateTime(figures.requests.oldest)}`
        : 'None waits for you',
      down: figures.requests.total > 0,
    },
    {
      label: 'Our margin, this month',
      value: formatRupees(figures.month.margin),
      line: 'Our fee less the gateway’s charge',
      down: figures.month.margin < 0,
    },
  ];
  return (
    <>
      <h1 className="sr-only">Orders</h1>
      <div className="grid gap-4 max-sm:hidden sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((tile) => (
          <StatTile key={tile.label} label={tile.label} value={tile.value} change={tile.line} down={tile.down} />
        ))}
      </div>
      {/* On a phone the four figures share one card, so the orders stay within two screens (UX-22). */}
      <dl className="surface grid gap-2.5 px-4 py-3.5 sm:hidden">
        {tiles.map((tile) => (
          <div key={tile.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
            <dt className="text-muted-foreground text-sm">{tile.label}</dt>
            <dd className="text-right text-lg font-semibold tracking-[-0.02em] tabular-nums">{tile.value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Section
          fold
          icon={<PageIcon name="chart" />}
          title="Sales, day by day"
          description="The last 30 days, in rupees. Paid orders that still stand."
        >
          <AreaChart
            values={figures.days.map((row) => Math.round(row.amount / 100))}
            labels={[0, 10, 20, last].map((index): [number, string] => [index, day(index)])}
            ticks={niceTicks(top)}
            label="What was sold on each of the last 30 days, in rupees"
            height={220}
          />
          <details className="mt-3 text-sm">
            <summary className="text-brand-ink cursor-pointer font-medium">See the figures</summary>
            <table className="mt-2 w-full text-left text-[0.8125rem] tabular-nums">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 font-medium">Day</th>
                  <th className="py-1 text-right font-medium">Orders</th>
                  <th className="py-1 text-right font-medium">Sold</th>
                </tr>
              </thead>
              <tbody>
                {figures.days
                  .filter((row) => row.orders > 0)
                  .map((row) => (
                    <tr key={row.day} className="border-border/70 border-t">
                      <td className="py-1">{formatShortDate(istDateToDate(row.day))}</td>
                      <td className="py-1 text-right">{count.format(row.orders)}</td>
                      <td className="py-1 text-right">{formatRupees(row.amount, true)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </details>
        </Section>
        <Section fold icon={<PageIcon name="link" />} title="Where sales came from" description="This month.">
          <ul className="grid gap-3">
            {figures.month.sources.map((row) => (
              <li key={row.source} className="grid gap-1.5">
                <p className="flex items-baseline justify-between gap-3 text-[0.9375rem]">
                  <span>
                    <b className="font-semibold">{SOURCE[row.source]}</b>
                    <span className="text-muted-foreground"> · {plural(row.orders, 'order')}</span>
                  </span>
                  <span className="font-semibold tabular-nums">{formatRupees(row.amount, true)}</span>
                </p>
                <span aria-hidden="true" className="bg-brand-soft block h-1.5 overflow-hidden rounded-full">
                  <i
                    className="bg-chart-1 block h-full rounded-full"
                    style={{ width: `${sold > 0 ? (100 * row.amount) / sold : 0}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
      <section className="surface grid gap-3 p-3 sm:p-4">
        <FilterForm
          action="/platform/orders"
          submitLabel="Find"
          search={{
            name: 'q',
            label: 'Find an order',
            placeholder: 'An order number or an e-mail',
            defaultValue: q,
          }}
        >
          <FilterChoice
            name="show"
            label="Show"
            options={[
              { value: 'attention', label: 'Needs attention' },
              { value: 'requests', label: 'Refund requests' },
              { value: 'all', label: 'All' },
            ]}
            defaultValue={show}
          />
        </FilterForm>
        <DataTable<AnyOrderRow>
          bare
          cards
          rows={rows}
          rowKey={(row) => row.ref}
          current={open?.ref}
          empty={
            q
              ? 'No order has that number, and no buyer that e-mail. Type either in full.'
              : show === 'attention'
                ? 'No order needs you. Choose All to see every order.'
                : show === 'requests'
                  ? 'No refund request waits for you.'
                  : 'No orders yet.'
          }
          columns={[
            { header: 'Date', cell: (row) => formatDateTime(row.at), className: 'max-sm:hidden' },
            {
              header: 'Order',
              cell: (row) => (
                <Link href={at(row.ref)} scroll={false} className="font-semibold tabular-nums">
                  {row.ref}
                </Link>
              ),
              className: 'max-sm:order-1',
            },
            {
              header: 'Buyer',
              cell: (row) => (
                <span className="grid">
                  <span className="font-medium">{row.buyer.name}</span>
                  <span className="text-muted-foreground text-xs wrap-anywhere max-sm:hidden">{row.buyer.email}</span>
                </span>
              ),
              className: 'max-sm:order-3',
            },
            { header: 'Workspace', cell: (row) => row.workspace.name, className: 'max-sm:hidden' },
            {
              header: 'Amount',
              cell: (row) => (
                <span className="font-semibold tabular-nums">
                  {row.amount === 0 ? 'Free' : formatRupees(row.amount, true)}
                </span>
              ),
              className: 'text-right max-sm:order-2',
            },
            {
              header: 'Status',
              cell: (row) => {
                const { label, tone } = standing(row);
                return (
                  <Badge variant={tone} className="normal-case">
                    {label}
                  </Badge>
                );
              },
              className: 'text-right max-sm:order-4',
            },
          ]}
          total={total}
          page={page}
          pageSize={ORDERS_PAGE}
          query={query}
          path="/platform/orders"
        />
      </section>
      {open && (
        <ConsoleWindow
          key={open.ref}
          closeHref={at()}
          aside={<Aside order={open} at={search.do ? null : (step) => at(open.ref, step)} />}
        >
          {search.do ? <StepForm order={open} step={search.do} back={at(open.ref)} /> : <Facts order={open} />}
        </ConsoleWindow>
      )}
    </>
  );
}

// What the order is and what can be done with it. Its buttons are away while one of them is open beside it.
function Aside({ order, at }: { order: AnyOrder; at: ((step: Step) => string) | null }) {
  const { label, tone } = standing(order);
  const refundable = order.amount > 0 && (order.status === 'paid' || order.status === 'fulfilled');
  return (
    <aside className="bg-welcome flex shrink-0 flex-col gap-4 p-6 md:w-[21.5rem]">
      <div className="grid gap-1.5">
        <Badge variant={tone} className="bg-card mb-1 justify-self-start normal-case">
          {label}
        </Badge>
        <p className="text-welcome-ink text-sm">Order {order.ref}</p>
        <DialogTitle className="text-[2.25rem] leading-none font-semibold tracking-[-0.045em] tabular-nums">
          {order.amount === 0 ? 'Free' : formatRupees(order.amount, true)}
        </DialogTitle>
        <p className="text-welcome-ink text-sm">
          {order.title}, a {WORD[order.item]} of {order.workspace.name}
        </p>
      </div>
      <div className="bg-card/60 flex items-center gap-3 rounded-2xl p-3">
        <Avatar className="size-9">
          <AvatarFallback className="bg-brand-soft text-brand-ink text-xs font-semibold">
            {initials(order.buyer.name)}
          </AvatarFallback>
        </Avatar>
        <p className="grid min-w-0 text-sm">
          <span className="font-semibold">{order.buyer.name}</span>
          <span className="text-welcome-ink text-xs wrap-anywhere">
            {order.buyer.email} · {INDIAN_STATES[order.state as StateCode] ?? order.state}
          </span>
        </p>
      </div>
      {order.problem && (
        <p className="text-sm">
          {order.problem === 'amount'
            ? 'The gateway took an amount that is not the order’s. Nothing was given to the learner. Give the money back, or put it right with an adjustment.'
            : order.problem === 'full'
              ? 'The course was full when the payment came, so nothing was given. Its refund starts by itself.'
              : order.problem === 'ended'
                ? 'The course’s last day had passed when the payment came, so nothing was given. Its refund starts by itself.'
                : 'The gateway did not send the refund. Most often our balance there is less than the refund: add money to it on the gateway’s site, then send the refund again.'}
        </p>
      )}
      {order.asked && order.refund && (
        <p className="text-sm">
          The learner asked for a refund on {formatDateTime(order.refund.requestedAt)}. It waits for you because they
          have had three in 90 days.
        </p>
      )}
      {at && (
        <div className="mt-auto grid gap-2 [&_a]:h-10.5 pointer-coarse:[&_a]:h-11">
          {order.problem === 'refund' && order.status === 'refunding' && (
            <ActionForm
              action={resendAnyRefund}
              submitLabel="Send refund again"
              fullWidth
              successMessage="Asked for again."
            >
              <input type="hidden" name="ref" value={order.ref} />
            </ActionForm>
          )}
          {refundable && (
            <Button asChild className="bg-foreground text-background hover:bg-foreground/90 w-full">
              <Link href={at('refund')} replace scroll={false}>
                Refund {formatRupees(order.amount, true)}
              </Link>
            </Button>
          )}
          {order.asked && (
            <Button asChild variant="outline" className="bg-card w-full">
              <Link href={at('decline')} replace scroll={false}>
                Decline refund request
              </Link>
            </Button>
          )}
          <Button asChild variant="outline" className="bg-card w-full">
            <Link href={at('adjust')} replace scroll={false}>
              Add adjustment
            </Link>
          </Button>
        </div>
      )}
    </aside>
  );
}

function Facts({ order }: { order: AnyOrder }) {
  const money: [string, string][] = [
    ['Price', order.price === 0 ? 'Free' : formatRupees(order.price, true)],
    ...(order.coupon
      ? [
          [
            `Coupon ${order.coupon.code}, ${order.coupon.percent} %`,
            `−${formatRupees(order.discount, true)}`,
          ] satisfies [string, string],
        ]
      : []),
    ['GST in it', formatRupees(order.gst, true)],
    [`Our fee, ${order.feeBps / 100} % (${SOURCE[order.source].toLowerCase()})`, formatRupees(order.fee, true)],
    ['The workspace’s share', formatRupees(order.share, true)],
    ...(order.gateway && order.paidAt
      ? [['The gateway’s charge', formatRupees(order.gateway.fee, true)] satisfies [string, string]]
      : []),
  ];
  const method = order.gateway?.method ? (METHOD[order.gateway.method] ?? order.gateway.method) : null;
  const events = [
    { at: order.at, title: 'Order placed', line: SOURCE[order.source].toLowerCase() },
    order.paidAt && {
      at: order.paidAt,
      title: method ? `Paid by ${method}` : order.amount === 0 ? 'Nothing to pay' : 'Paid',
      line: order.gateway?.paymentId ?? '',
    },
    order.fulfilledAt && {
      at: order.fulfilledAt,
      title: order.gift ? 'Given to the learner it was bought for' : 'Given to the learner',
      line: order.invoice ? `Invoice ${order.invoice}` : '',
    },
    order.failedAt && { at: order.failedAt, title: 'Given up, not paid', line: '' },
    order.refund && {
      at: order.refund.requestedAt,
      title: order.asked ? 'Refund asked for' : 'Refund started',
      line: `By ${REFUNDER[order.refund.by]}${order.refund.reason ? ` · ${order.refund.reason}` : ''}`,
    },
    order.refund?.error && { at: order.refund.requestedAt, title: 'The gateway refused', line: order.refund.error },
    order.refund?.processedAt && {
      at: order.refund.processedAt,
      title: 'Refunded',
      line: order.creditNote ? `Credit note ${order.creditNote}` : '',
    },
  ].flatMap((event) => (event ? [event] : []));
  return (
    <>
      <section className="md:pr-11">
        <h2 className="mb-2.5 text-lg font-semibold tracking-[-0.02em]">The money</h2>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-[0.9375rem] tabular-nums">
          {money.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right">{value}</dd>
            </div>
          ))}
          {order.margin !== null && (
            <>
              <dt className="border-border/70 border-t pt-2 font-semibold">We keep</dt>
              <dd className="border-border/70 border-t pt-2 text-right text-lg font-semibold">
                {formatRupees(order.margin, true)}
              </dd>
            </>
          )}
        </dl>
      </section>
      <section>
        <h2 className="mb-2.5 text-[0.9375rem] font-semibold">What happened</h2>
        <ol className="grid gap-2.5">
          {events.map((event) => (
            <li key={`${event.title}-${event.at.getTime()}`} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5">
              <span aria-hidden="true" className="bg-brand mt-1.5 size-2 rounded-full" />
              <p className="grid text-[0.9375rem]">
                <span className="font-medium">{event.title}</span>
                <span className="text-muted-foreground text-[0.8125rem] wrap-anywhere">
                  {formatDateTime(event.at)}
                  {event.line && ` · ${event.line}`}
                </span>
              </p>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

// A change opens inside the window (UX-07), and goes back to the order when done.
function StepForm({ order, step, back }: { order: AnyOrder; step: Step; back: string }) {
  if (step === 'adjust') {
    return (
      <WindowForm action={addAdjustment} back={back} submitLabel="Add adjustment">
        <Heading
          title="Add adjustment"
          line={`A line added by hand to the ledger of ${order.workspace.name}. It goes into its next payout.`}
        />
        <input type="hidden" name="workspaceId" value={order.workspace.id} />
        <Choice
          name="direction"
          label="Direction"
          defaultValue="more"
          options={[
            { value: 'more', label: 'Pay the workspace more' },
            { value: 'less', label: 'Take from the workspace' },
          ]}
        />
        <Field name="amount" label="Amount (rupees)" hint="Up to ₹50,000, like 250.">
          <Input name="amount" inputMode="decimal" maxLength={20} required autoComplete="off" />
        </Field>
        <Field name="reason" label="Reason" hint="Kept in the workspace’s activity log.">
          <Textarea name="reason" rows={3} maxLength={STORE_LIMITS.note} required />
        </Field>
      </WindowForm>
    );
  }
  const refund = step === 'refund';
  return (
    <WindowForm
      action={refund ? refundAnyOrder : declineRefund}
      back={back}
      submitLabel={refund ? `Refund ${formatRupees(order.amount, true)}` : 'Decline request'}
      submitVariant={refund ? 'destructive' : 'default'}
    >
      <Heading
        title={refund ? `Refund ${formatRupees(order.amount, true)}?` : 'Decline the refund request'}
        line={
          refund
            ? `${order.buyer.name} gets the money back and loses access now. The workspace’s share of ${formatRupees(order.share, true)} is taken back. This cannot be undone.`
            : `${order.buyer.name} keeps the ${WORD[order.item]} and is told why by e-mail.`
        }
      />
      <input type="hidden" name="ref" value={order.ref} />
      <Field
        name="reason"
        label="Reason"
        hint={refund ? 'Kept in the workspace’s activity log.' : 'E-mailed to the buyer as you write it.'}
      >
        <Textarea name="reason" rows={3} maxLength={STORE_LIMITS.reason} required />
      </Field>
    </WindowForm>
  );
}

function Heading({ title, line }: { title: string; line: string }) {
  return (
    <header className="md:pr-11">
      <h2 className="text-lg font-semibold tracking-[-0.02em]">{title}</h2>
      <p className="text-muted-foreground text-sm">{line}</p>
    </header>
  );
}
