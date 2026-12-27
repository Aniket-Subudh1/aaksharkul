import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { DownloadSimpleIcon, StarIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { DataTable } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { ListingCover } from '@/components/listing-card';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { RateCourse } from '@/components/rate-course';
import { SidePanel } from '@/components/side-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { requireViewer } from '@/lib/auth/session';
import { getMyPurchase, listMyPurchases, PURCHASES_PAGE, type PurchaseRow } from '@/lib/data/purchases';
import { env } from '@/lib/env';
import { formatDate, formatDateTime, formatRupees } from '@/lib/format';
import { orderRef } from '@/lib/schemas/store';
import { requestRefund } from './actions';

export const metadata: Metadata = { title: 'Purchases' };

const Search = z.object({
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
  order: orderRef.optional().catch(undefined),
});
const STATUS = {
  pending: 'Payment pending',
  confirming: 'Confirming payment',
  paid: 'Paid',
  refunding: 'Refund started',
  refunded: 'Refunded',
} as const;
const TONE = {
  pending: 'secondary',
  confirming: 'secondary',
  paid: 'success',
  refunding: 'warning',
  refunded: 'secondary',
} as const;
const WORD = { course: 'course', test: 'test', series: 'test series' } as const;
const METHOD: Record<string, string> = { upi: 'UPI', card: 'card', netbanking: 'net banking', wallet: 'wallet' };

// M21 §7.2 (STO-09, J6; the look approved on 27 Dec 2026): what the account bought, with its invoice: on a workspace's
// address what was bought there, elsewhere everything. A row opens its purchase in a side panel (UX-12, UX-14): the
// invoice, the refund the learner may still ask for, and their rating. Found by the account that paid: an order
// number of someone else's opens nothing.
export default async function PurchasesPage({ searchParams }: PageProps<'/purchases'>) {
  await connection();
  const viewer = await requireViewer('account');
  const { page, order: open } = Search.parse(await searchParams);
  const within = viewer.learner ? viewer.workspace?.id : undefined;
  // AC-M21-24: at the address of a workspace that has only tests, nothing speaks of courses.
  const tests = within !== undefined && !viewer.workspace?.modules.includes('courses');
  const empty = `${tests ? 'Tests' : 'Courses'} you buy will appear here.`;
  const [purchases, shown] = await Promise.all([
    listMyPurchases(viewer.id, page, within),
    open ? getMyPurchase(viewer.id, open, new Date(), within) : null,
  ]);
  const here = (ref?: string) => {
    const params = new URLSearchParams({ ...(page > 1 && { page: String(page) }), ...(ref && { order: ref }) });
    return params.size ? `/purchases?${params}` : '/purchases';
  };
  return (
    <>
      <PageHeader
        title="Purchases"
        icon={<PageIcon name="baskets" />}
        description={`Everything you bought${within ? ' here' : ''}, with its invoice. A row opens its details.`}
      />
      {purchases.total === 0 ? (
        <section className="surface grid justify-items-center gap-2 px-6 py-10 text-center">
          <p className="text-muted-foreground text-[0.9375rem]">{empty}</p>
          <Button asChild variant="outline">
            <a href={`${env().APP_URL}/explore`}>{tests ? 'Explore' : 'Explore courses'}</a>
          </Button>
        </section>
      ) : (
        <DataTable<PurchaseRow>
          cards
          rows={purchases.rows}
          rowKey={(row) => row.ref}
          current={open}
          empty={empty}
          columns={[
            {
              header: tests ? 'Test' : 'Course',
              cell: (row) => (
                <Link href={here(row.ref)} scroll={false} className="font-semibold">
                  {row.title}
                </Link>
              ),
            },
            ...(within
              ? []
              : [{ header: 'From', cell: (row: PurchaseRow) => row.workspace, className: 'max-sm:hidden' }]),
            { header: 'Paid on', cell: (row) => (row.paidAt ? formatDate(row.paidAt) : 'Not yet') },
            {
              header: 'Amount',
              cell: (row) => (
                <span className="font-semibold tabular-nums">
                  {row.amount === 0 ? 'Free' : formatRupees(row.amount, true)}
                </span>
              ),
              className: 'text-right',
            },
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
          total={purchases.total}
          page={page}
          pageSize={PURCHASES_PAGE}
          query={{}}
          path="/purchases"
        />
      )}
      {shown && (
        <SidePanel
          title={`Order ${shown.ref}`}
          description={
            shown.status === 'paid' && shown.paidAt
              ? `Paid · ${formatDateTime(shown.paidAt)}`
              : `${STATUS[shown.status]}${shown.paidAt ? ` · paid ${formatDateTime(shown.paidAt)}` : ''}`
          }
          closeHref={here()}
        >
          <div className="flex items-center gap-3">
            <ListingCover
              listing={{ id: shown.listingId, title: shown.title, cover: false }}
              className="aspect-[16/11] w-21 shrink-0 rounded-xl"
              initialsClassName="text-[2.5rem]"
            />
            <p className="grid min-w-0">
              <span className="font-semibold tracking-[-0.01em]">{shown.title}</span>
              <span className="text-muted-foreground text-[0.8125rem]">{shown.workspace}</span>
            </p>
          </div>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-[0.9375rem] tabular-nums">
            <dt className="text-muted-foreground">Price</dt>
            <dd className="text-right">{shown.price === 0 ? 'Free' : formatRupees(shown.price, true)}</dd>
            {shown.coupon && (
              <>
                <dt className="text-success">Coupon {shown.coupon}</dt>
                <dd className="text-success text-right font-medium">−{formatRupees(shown.discount, true)}</dd>
              </>
            )}
            {shown.amount > 0 && (
              <>
                <dt className="text-muted-foreground">GST inside</dt>
                <dd className="text-right">{formatRupees(shown.gst, true)}</dd>
                <dt className="border-border/70 border-t pt-2 font-semibold">
                  {shown.status === 'pending'
                    ? 'To pay'
                    : `Paid${shown.method ? ` by ${METHOD[shown.method] ?? shown.method}` : ''}`}
                </dt>
                <dd className="border-border/70 border-t pt-2 text-right text-lg font-semibold">
                  {formatRupees(shown.amount, true)}
                </dd>
              </>
            )}
          </dl>
          {[
            ['Invoice', 'Download invoice', shown.invoice] as const,
            ['Credit note', 'Download credit note', shown.creditNote] as const,
          ].map(
            ([label, download, document]) =>
              document && (
                <div
                  key={label}
                  className="border-border/70 flex flex-wrap items-center justify-between gap-3 border-t pt-4"
                >
                  <p className="grid text-[0.9375rem]">
                    <span className="text-muted-foreground text-[0.8125rem]">{label}</span>
                    <span className="font-semibold">{document.number}</span>
                  </p>
                  {document.key ? (
                    <Button asChild variant="outline">
                      <a href={`/api/files/${document.key}`}>
                        <DownloadSimpleIcon aria-hidden="true" />
                        {download}
                      </a>
                    </Button>
                  ) : (
                    <span className="text-muted-foreground text-sm">Being made</span>
                  )}
                </div>
              ),
          )}
          {shown.status === 'paid' && shown.amount > 0 && !shown.invoice && (
            <p className="text-muted-foreground border-border/70 border-t pt-4 text-[0.9375rem]">
              Your GST invoice is being made. It is e-mailed to you and appears here.
            </p>
          )}
          {shown.refund && (
            <div className="border-border/70 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              {shown.refund.asked ? (
                <p className="text-[0.9375rem]">
                  We have passed your request for a refund to our team. They reply within 48 hours.
                </p>
              ) : shown.refund.refusal === null ? (
                <>
                  <p className="grid text-[0.9375rem]">
                    <span className="text-muted-foreground text-[0.8125rem]">Refundable until</span>
                    <span className="font-semibold">{formatDateTime(shown.refund.until)}</span>
                  </p>
                  <FormDialog
                    trigger={
                      <Button variant="outline" className="text-destructive">
                        Request refund
                      </Button>
                    }
                    title={`Refund ${formatRupees(shown.amount, true)} for ${shown.title}?`}
                    action={requestRefund}
                    submitLabel={`Refund ${formatRupees(shown.amount, true)}`}
                    submitVariant="destructive"
                    successMessage="Refund started."
                  >
                    <input type="hidden" name="ref" value={shown.ref} />
                    <p className="text-[0.9375rem] leading-relaxed">
                      {shown.learns ? 'You lose' : 'Whoever you bought it for loses'} access to the {WORD[shown.item]}{' '}
                      now. The money goes back to how you paid, in 5 to 7 working days. This cannot be undone.
                    </p>
                  </FormDialog>
                </>
              ) : (
                <p className="text-[0.9375rem]">
                  {shown.refund.refusal === 'started' ? (
                    `You have started a test of this, so it can no longer be returned here. Ask ${shown.workspace}.`
                  ) : (
                    <>
                      The {shown.refund.days}-day refund window ended on {formatDate(shown.refund.until)}. For a problem
                      with the {WORD[shown.item]},{' '}
                      <a
                        href={`${env().APP_URL}/legal/contact`}
                        className="text-brand-ink underline underline-offset-2"
                      >
                        raise a complaint
                      </a>
                      .
                    </>
                  )}
                </p>
              )}
            </div>
          )}
          {shown.status === 'refunding' && (
            <p className="border-border/70 border-t pt-4 text-[0.9375rem]">
              Refund started. The money goes back to how you paid, in 5 to 7 working days.
            </p>
          )}
          {shown.status === 'refunded' && (
            <p className="border-border/70 border-t pt-4 text-[0.9375rem]">
              Refunded{shown.refundedAt ? ` on ${formatDate(shown.refundedAt)}` : ''}.
            </p>
          )}
          {shown.status === 'paid' && !shown.learns && (
            <p className="border-border/70 border-t pt-4 text-[0.9375rem]">
              You bought this for someone else. It opens with their own sign-in, and the rating is theirs to give.
            </p>
          )}
          {shown.status === 'paid' && shown.learns && (
            <div className="border-border/70 flex flex-wrap gap-2 border-t pt-4">
              <Button asChild>
                <a href={shown.opens}>Open {WORD[shown.item]}</a>
              </Button>
              {shown.review?.status !== 'hidden' && (
                <RateCourse
                  orderRef={shown.ref}
                  title={shown.title}
                  word={WORD[shown.item]}
                  review={shown.review}
                  trigger={
                    <Button variant="secondary">
                      <StarIcon aria-hidden="true" />
                      {shown.review ? 'Change your rating' : `Rate this ${WORD[shown.item]}`}
                    </Button>
                  }
                />
              )}
            </div>
          )}
        </SidePanel>
      )}
    </>
  );
}
