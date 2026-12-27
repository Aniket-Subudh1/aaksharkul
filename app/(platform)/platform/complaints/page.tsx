import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { ClockIcon, GavelIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  enterOrder,
  hideLesson,
  hideReview,
  publishReview,
  removeListing,
  replyToComplaint,
  restoreListing,
  restoreReview,
  settleReport,
} from './actions';
import { ActionForm, Field } from '@/components/action-form';
import { StatTile } from '@/components/charts';
import { Choice, FilterChoice } from '@/components/choice';
import { ConsoleWindow, WindowForm } from '@/components/console-window';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { Stars } from '@/components/review';
import { TabNav } from '@/components/tab-nav';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  COMPLAINTS_PAGE,
  getComplaint,
  getComplaintFigures,
  getReportTargets,
  listComplaints,
  LISTINGS_PAGE,
  listReviewsToModerate,
  MODERATION_PAGE,
  searchAllListings,
  type AnyListing,
  type ComplaintDetail,
  type ComplaintRow,
  type ReviewToModerate,
} from '@/lib/data/platform-store';
import { actBy } from '@/lib/domain/store';
import { cn } from '@/lib/cn';
import { formatDate, formatDateTime, formatRupees, formatShortDate, initials } from '@/lib/format';
import { objectId, page as pageParam } from '@/lib/schemas/common';
import {
  COMPLAINT_KINDS,
  COMPLAINT_STATUSES,
  STORE_LIMITS,
  type ComplaintKind,
  type ReviewReport,
} from '@/lib/schemas/store';

export const metadata: Metadata = { title: 'Complaints' };

const Search = z.object({
  tab: z.enum(['complaints', 'reviews', 'courses']).catch('complaints'),
  q: z.string().trim().max(80).optional().catch(undefined),
  listing: objectId.optional().catch(undefined),
  page: pageParam.catch(1),
  show: z.enum(COMPLAINT_STATUSES).catch('open'),
  about: z.enum(COMPLAINT_KINDS).optional().catch(undefined),
  hidden: z.literal('1').optional().catch(undefined),
  complaint: z
    .string()
    .regex(/^[A-Z]{3}-[A-Z2-9]{5}-[A-Z2-9]{5}$/)
    .optional()
    .catch(undefined),
  review: objectId.optional().catch(undefined),
  do: z.enum(['reply', 'hide', 'lesson', 'page', 'nothing', 'remove']).optional().catch(undefined),
});

const KIND: Record<ComplaintKind, string> = {
  sale: 'A purchase',
  copied: 'Copied without asking',
  private: 'A private picture',
  pretends: 'Pretends to be someone',
  unlawful: 'Against the law',
  other: 'Something else',
  order: 'An order of a court',
};
const REPORTED: Record<ReviewReport, string> = {
  spam: 'Spam',
  offensive: 'Offensive',
  off_topic: 'Not about the course',
  other: 'Something else',
};
const WORD = { course: 'course', test: 'test', series: 'test series' } as const;
const count = new Intl.NumberFormat('en-IN');
const plural = (n: number, one: string) => `${count.format(n)} ${one}${n === 1 ? '' : 's'}`;
const left = (minutes: number) =>
  minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min left` : `${minutes} min left`;

// When a complaint is to be acted on: the time left while it counts in hours, "Late" once past, else its day.
function ActBy({ complaint, now }: { complaint: Pick<ComplaintRow, 'resolveBy' | 'status'>; now: Date }) {
  if (complaint.status === 'resolved') return formatDate(complaint.resolveBy);
  const { state, minutes } = actBy(complaint.resolveBy, now);
  if (state === 'late') {
    return (
      <Badge variant="danger" className="normal-case">
        Late
      </Badge>
    );
  }
  return (
    <span className={cn('inline-flex items-center gap-1.5 font-semibold', state === 'soon' && 'text-destructive')}>
      <ClockIcon aria-hidden="true" className="size-4" />
      {state === 'soon' ? left(minutes) : formatDate(complaint.resolveBy)}
    </span>
  );
}

const aboutOf = (complaint: ComplaintRow) =>
  [complaint.workspace, complaint.page, complaint.orderRef && `Order ${complaint.orderRef}`]
    .filter(Boolean)
    .join(' · ');

// M21 §7.4 (STO-11, STO-13; J12; Q37): what people complained of and the reviews that wait, each a tab. Complaints
// stand with the nearest time first, since the law gives each kind its own; a row opens its window, where it is
// answered. Reviews held for a look or reported are hidden, published or put back from theirs.
export default async function ComplaintsPage({ searchParams }: PageProps<'/platform/complaints'>) {
  await connection();
  const search = Search.parse(await searchParams);
  const { tab, page, show, about } = search;
  const hidden = search.hidden === '1';
  const now = new Date();
  const [figures, complaints, reviews, open, listings] = await Promise.all([
    getComplaintFigures(now),
    tab === 'complaints' ? listComplaints({ show, kind: about, page }) : null,
    listReviewsToModerate(tab === 'reviews' ? page : 1, tab === 'reviews' && hidden),
    search.complaint ? getComplaint(search.complaint) : null,
    tab === 'courses' ? searchAllListings(search.q, page) : null,
  ]);
  const review = tab === 'reviews' ? reviews.rows.find((row) => row.id === search.review) : undefined;
  const listing = listings?.rows.find((row) => row.id === search.listing);
  // A report that is still open can be acted on: the page it names, and that course's lessons.
  const report = open && open.kind !== 'sale' && open.status === 'open' ? open : null;
  const targets = report ? await getReportTargets(report.number) : null;
  const query: Record<string, string> =
    tab === 'reviews'
      ? { tab, ...(hidden && { hidden: '1' }) }
      : tab === 'courses'
        ? { tab, ...(search.q && { q: search.q }) }
        : { ...(show !== 'open' && { show }), ...(about && { about }) };
  const at = (more: Record<string, string> = {}) => {
    const params = new URLSearchParams({ ...query, ...(page > 1 && { page: String(page) }), ...more });
    return params.size ? `/platform/complaints?${params}` : '/platform/complaints';
  };
  return (
    <>
      <header className="flex items-center justify-between gap-3 px-1">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-[-0.03em] sm:text-2xl">Complaints and reports</h1>
          <p className="text-muted-foreground text-sm max-sm:hidden">
            The nearest deadline first. The law gives each kind its own time.
          </p>
        </div>
        <FormDialog
          trigger={
            <Button className="shrink-0">
              <GavelIcon aria-hidden="true" />
              {/* On a phone the button is its picture, so the list under it stays within two screens (UX-22). */}
              <span className="max-sm:sr-only">Enter an order</span>
            </Button>
          }
          title="Enter an order"
          description="An order of a court or the government. The law gives three hours from the moment you enter it."
          action={enterOrder}
          submitLabel="Enter order"
          successMessage="Entered."
        >
          <Field name="page" label="The address it names" hint="A page, or a workspace’s whole address.">
            <Input name="page" required maxLength={300} autoComplete="off" spellCheck={false} />
          </Field>
          <Field name="text" label="What it orders">
            <Textarea name="text" required rows={4} maxLength={STORE_LIMITS.complaint} />
          </Field>
        </FormDialog>
      </header>
      <TabNav
        open={tab === 'complaints' ? '/platform/complaints' : `/platform/complaints?tab=${tab}`}
        tabs={[
          { href: '/platform/complaints', label: 'Complaints', count: figures.open },
          {
            href: '/platform/complaints?tab=reviews',
            label: 'Reviews',
            ...(!hidden && { count: reviews.total }),
          },
          { href: '/platform/complaints?tab=courses', label: 'Courses' },
        ]}
      />
      {complaints ? (
        <>
          <div className="grid gap-4 max-sm:hidden sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Open"
              value={count.format(figures.open)}
              change={`${plural(figures.reports, 'report')} · ${plural(figures.open - figures.reports, 'complaint')}`}
            />
            <StatTile
              label="Due within 24 hours"
              value={count.format(figures.soon)}
              change={
                figures.soon > 0 && figures.nearest
                  ? `The nearest: ${left(actBy(figures.nearest, now).minutes)}`
                  : 'None so near'
              }
              down={figures.soon > 0}
            />
            <StatTile
              label="Late"
              value={count.format(figures.late)}
              change={figures.late > 0 ? 'Past their time' : 'None past its time'}
              down={figures.late > 0}
            />
            <StatTile
              label="Settled this month"
              value={count.format(figures.settled)}
              change={
                figures.settled === 0
                  ? 'None yet'
                  : figures.inTime === figures.settled
                    ? 'All within their time'
                    : `${count.format(figures.inTime)} within their time`
              }
              down={figures.inTime < figures.settled}
            />
          </div>
          {/* On a phone the four figures share one card, so the list stays within two screens (UX-22). */}
          <dl className="surface grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3.5 sm:hidden">
            {(
              [
                ['Open', figures.open],
                ['Due within 24 hours', figures.soon],
                ['Late', figures.late],
                ['Settled this month', figures.settled],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="grid">
                <dt className="text-muted-foreground text-xs">{label}</dt>
                <dd className="text-lg font-semibold tabular-nums">{count.format(value)}</dd>
              </div>
            ))}
          </dl>
          <section className="surface grid gap-3 p-3 sm:p-4">
            <FilterForm action="/platform/complaints">
              <FilterChoice
                name="show"
                label="Show"
                options={[
                  { value: 'open', label: 'Open' },
                  { value: 'resolved', label: 'Settled' },
                ]}
                defaultValue={show}
              />
              <FilterChoice
                name="about"
                label="About"
                all="Everything"
                options={COMPLAINT_KINDS.map((kind) => ({ value: kind, label: KIND[kind] }))}
                defaultValue={about}
              />
            </FilterForm>
            <DataTable<ComplaintRow>
              bare
              cards
              rows={complaints.rows}
              rowKey={(row) => row.number}
              current={open?.number}
              empty={
                show === 'open'
                  ? about
                    ? 'Nothing of this kind is open.'
                    : 'Nothing is open. Complaints and reports appear here as they come.'
                  : 'Nothing has been settled yet.'
              }
              columns={[
                {
                  header: 'About',
                  cell: (row) => (
                    <span className="grid">
                      <Link
                        href={at({ complaint: row.number })}
                        scroll={false}
                        className="flex min-h-6 items-center font-semibold"
                      >
                        {KIND[row.kind]}
                      </Link>
                      <span className="text-muted-foreground text-xs wrap-anywhere">{aboutOf(row)}</span>
                    </span>
                  ),
                  className: 'max-sm:col-span-2',
                },
                { header: 'Number', cell: (row) => row.number, className: 'tabular-nums max-sm:hidden' },
                { header: 'From', cell: (row) => row.name || row.email, className: 'max-sm:hidden' },
                { header: 'Received', cell: (row) => formatDateTime(row.receivedAt), className: 'max-sm:hidden' },
                { header: 'Act by', cell: (row) => <ActBy complaint={row} now={now} /> },
                {
                  header: 'Status',
                  cell: (row) => (
                    <Badge variant={row.status === 'open' ? 'warning' : 'success'} className="normal-case">
                      {row.status === 'open' ? 'Open' : 'Settled'}
                    </Badge>
                  ),
                  className: 'text-right',
                },
              ]}
              total={complaints.total}
              page={page}
              pageSize={COMPLAINTS_PAGE}
              query={query}
              path="/platform/complaints"
            />
          </section>
        </>
      ) : listings ? (
        <section className="surface grid gap-3 p-3 sm:p-4">
          <FilterForm
            action="/platform/complaints"
            submitLabel="Search"
            search={{
              name: 'q',
              label: 'Search every page that sells',
              placeholder: 'A course, a test or a series by its name',
              defaultValue: search.q,
            }}
          >
            <input type="hidden" name="tab" value="courses" />
          </FilterForm>
          <DataTable<AnyListing>
            bare
            cards
            rows={listings.rows}
            rowKey={(row) => row.id}
            current={listing?.id}
            empty={search.q ? 'No page that sells has those words in its name.' : 'Nothing is on sale yet.'}
            columns={[
              {
                header: 'Page',
                cell: (row) => (
                  <span className="grid">
                    <Link
                      href={at({ listing: row.id })}
                      scroll={false}
                      className="flex min-h-6 items-center font-semibold"
                    >
                      {row.title}
                    </Link>
                    <span className="text-muted-foreground text-xs wrap-anywhere">/c/{row.slug}</span>
                  </span>
                ),
                className: 'max-sm:col-span-2',
              },
              { header: 'Workspace', cell: (row) => row.workspace.name, className: 'max-sm:hidden' },
              {
                header: 'Price',
                cell: (row) => (
                  <span className="tabular-nums">{row.price === 0 ? 'Free' : formatRupees(row.price, true)}</span>
                ),
                className: 'text-right max-sm:text-left',
              },
              { header: 'Status', cell: (row) => <ListingBadge status={row.status} />, className: 'text-right' },
            ]}
            total={listings.total}
            page={page}
            pageSize={LISTINGS_PAGE}
            query={query}
            path="/platform/complaints"
          />
        </section>
      ) : (
        <section className="surface grid gap-3 p-3 sm:p-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <FilterForm action="/platform/complaints">
              <input type="hidden" name="tab" value="reviews" />
              <FilterChoice
                name="hidden"
                label="Show"
                options={[
                  { value: '', label: 'To look at' },
                  { value: '1', label: 'Hidden' },
                ]}
                defaultValue={hidden ? '1' : ''}
              />
            </FilterForm>
            <p className="text-muted-foreground max-w-xl text-sm max-sm:hidden">
              Most reported first. A review with a web address, an e-mail or a phone number waits here until you publish
              it.
            </p>
          </div>
          <DataTable<ReviewToModerate>
            bare
            cards
            rows={reviews.rows}
            rowKey={(row) => row.id}
            current={review?.id}
            empty={hidden ? 'No review is hidden.' : 'No review waits for you.'}
            columns={[
              {
                header: 'Review',
                cell: (row) => (
                  <span className="grid gap-0.5">
                    <span className="flex items-center gap-2">
                      <Stars rating={row.rating} />
                      <span className="text-muted-foreground text-xs">{formatShortDate(row.postedAt)}</span>
                    </span>
                    <Link href={at({ review: row.id })} scroll={false} className="line-clamp-1 leading-6 font-medium">
                      {row.text || 'No words, the rating alone'}
                    </Link>
                  </span>
                ),
                className: 'max-sm:col-span-2',
              },
              {
                header: 'Course',
                cell: (row) => (
                  <span className="grid">
                    <span className="font-medium">{row.page.title}</span>
                    <span className="text-muted-foreground text-xs">{row.page.workspace}</span>
                  </span>
                ),
                className: 'max-sm:hidden',
              },
              { header: 'By', cell: (row) => row.name, className: 'max-sm:hidden' },
              {
                header: 'Reports',
                cell: (row) => (
                  <span className={cn('font-semibold tabular-nums', row.reports > 0 && 'text-destructive')}>
                    {row.reports}
                    <span className="sm:hidden"> {row.reports === 1 ? 'report' : 'reports'}</span>
                  </span>
                ),
                className: 'text-right max-sm:text-left',
              },
              {
                header: 'Status',
                cell: (row) => <ReviewBadge review={row} />,
                className: 'text-right',
              },
            ]}
            total={reviews.total}
            page={page}
            pageSize={MODERATION_PAGE}
            query={query}
            path="/platform/complaints"
          />
        </section>
      )}
      {open && (
        <ConsoleWindow
          key={open.number}
          closeHref={at()}
          aside={
            <ComplaintAside complaint={open} now={now}>
              {report && !search.do && (
                <div className="mt-auto grid gap-2 [&_a]:h-10.5 pointer-coarse:[&_a]:h-11">
                  {targets && targets.lessons.length > 0 && (
                    <Button asChild className="bg-foreground text-background hover:bg-foreground/90 w-full">
                      <Link href={at({ complaint: open.number, do: 'lesson' })} replace scroll={false}>
                        Hide a lesson
                      </Link>
                    </Button>
                  )}
                  {targets && !targets.listing.removed && (
                    <Button asChild variant="outline" className="bg-card w-full">
                      <Link href={at({ complaint: open.number, do: 'page' })} replace scroll={false}>
                        Take this page off sale
                      </Link>
                    </Button>
                  )}
                  {open.workspaceId && (
                    <Button asChild variant="outline" className="bg-card w-full">
                      <Link href={`/platform/workspaces?workspace=${open.workspaceId}&do=suspend&report=${open.id}`}>
                        Close this workspace
                      </Link>
                    </Button>
                  )}
                  <Button asChild variant="outline" className="bg-card w-full">
                    <Link href={at({ complaint: open.number, do: 'nothing' })} replace scroll={false}>
                      Nothing is wrong
                    </Link>
                  </Button>
                </div>
              )}
            </ComplaintAside>
          }
        >
          {report && search.do === 'lesson' && targets ? (
            <WindowForm
              action={hideLesson}
              back={at({ complaint: open.number })}
              submitLabel="Hide this lesson"
              submitVariant="destructive"
            >
              <StepHead
                title="Hide a lesson"
                line={`Of ${targets.listing.title}. Nobody is shown it, and its teacher cannot publish it again. The workspace’s owner is told why, and the report is settled.`}
              />
              <input type="hidden" name="complaintId" value={open.id} />
              <Choice
                name="lessonId"
                label="Lesson"
                options={targets.lessons.map((lesson) => ({ value: lesson.id, label: lesson.title }))}
              />
              <ReasonField />
            </WindowForm>
          ) : report && search.do === 'page' && targets ? (
            <WindowForm
              action={removeListing}
              back={at({ complaint: open.number })}
              submitLabel="Take off sale"
              submitVariant="destructive"
            >
              <StepHead
                title={`Take ${targets.listing.title} off sale`}
                line="Whoever bought it keeps it. Nobody can buy it, and its workspace cannot put it back. The owner is told why, and the report is settled."
              />
              <input type="hidden" name="complaintId" value={open.id} />
              <input type="hidden" name="listingId" value={targets.listing.id} />
              <ReasonField />
            </WindowForm>
          ) : report && search.do === 'nothing' ? (
            <WindowForm action={settleReport} back={at({ complaint: open.number })} submitLabel="Settle report">
              <StepHead
                title="Nothing is wrong"
                line="The page stays as it is, and the report is settled with your reason."
              />
              <input type="hidden" name="complaintId" value={open.id} />
              <input type="hidden" name="done" value="nothing" />
              <ReasonField />
            </WindowForm>
          ) : search.do === 'reply' ? (
            <WindowForm action={replyToComplaint} back={at({ complaint: open.number })} submitLabel="Send reply">
              <header className="md:pr-11">
                <h2 className="text-lg font-semibold tracking-[-0.02em]">Reply</h2>
                <p className="text-muted-foreground text-sm">
                  E-mailed to {open.name || open.email} as you write it, and kept with the complaint.
                </p>
              </header>
              <input type="hidden" name="complaintId" value={open.id} />
              <Field name="text" label="Reply">
                <Textarea name="text" rows={5} maxLength={STORE_LIMITS.complaint} required />
              </Field>
              <Choice
                name="status"
                label="Status"
                defaultValue="resolved"
                options={[
                  { value: 'resolved', label: 'Resolved' },
                  { value: 'open', label: 'Still working on it' },
                ]}
              />
            </WindowForm>
          ) : (
            <ComplaintFacts complaint={open} reply={at({ complaint: open.number, do: 'reply' })} />
          )}
        </ConsoleWindow>
      )}
      {review && (
        <ConsoleWindow key={review.id} closeHref={at()} aside={<ReviewAside review={review} />}>
          {search.do === 'hide' ? (
            <WindowForm action={hideReview} back={at()} submitLabel="Hide this review" submitVariant="destructive">
              <header className="md:pr-11">
                <h2 className="text-lg font-semibold tracking-[-0.02em]">Hide this review</h2>
                <p className="text-muted-foreground text-sm">
                  It leaves the course’s page and its rating. You can put it back later.
                </p>
              </header>
              <input type="hidden" name="reviewId" value={review.id} />
              <Field name="reason" label="Your reason" hint="Kept in the workspace’s activity log.">
                <Textarea name="reason" rows={3} maxLength={STORE_LIMITS.note} required />
              </Field>
            </WindowForm>
          ) : (
            <ReviewFacts review={review} hide={at({ review: review.id, do: 'hide' })} />
          )}
        </ConsoleWindow>
      )}
      {listing && (
        <ConsoleWindow key={listing.id} closeHref={at()} aside={<ListingAside listing={listing} />}>
          {search.do === 'remove' && listing.status !== 'removed' ? (
            <WindowForm
              action={removeListing}
              back={at({ listing: listing.id })}
              submitLabel="Remove from sale"
              submitVariant="destructive"
            >
              <StepHead
                title="Remove from sale"
                line="Whoever bought it keeps it. Nobody can buy it, and its workspace cannot put it back. The owner is told why."
              />
              <input type="hidden" name="listingId" value={listing.id} />
              <ReasonField />
            </WindowForm>
          ) : (
            <>
              <section className="grid gap-2 md:pr-11">
                <h2 className="text-lg font-semibold tracking-[-0.02em]">How it stands</h2>
                <p className="text-[0.9375rem]">
                  {listing.removed
                    ? `Taken off sale by us on ${formatDate(listing.removed.at)}: ${listing.removed.reason}`
                    : listing.status === 'published'
                      ? 'On sale. Anyone can open its page and buy it.'
                      : 'Not on sale: its workspace has not published it.'}
                </p>
              </section>
              <div className="mt-auto flex justify-end border-t pt-4">
                {listing.status === 'removed' ? (
                  <ActionForm action={restoreListing} submitLabel="Restore" successMessage="Put back as it stood.">
                    <input type="hidden" name="listingId" value={listing.id} />
                  </ActionForm>
                ) : (
                  <Button asChild variant="outline" className="text-destructive">
                    <Link href={at({ listing: listing.id, do: 'remove' })} replace scroll={false}>
                      Remove from sale
                    </Link>
                  </Button>
                )}
              </div>
            </>
          )}
        </ConsoleWindow>
      )}
    </>
  );
}

function ReviewBadge({ review }: { review: ReviewToModerate }) {
  const [label, tone] =
    review.status === 'hidden'
      ? (['Hidden', 'secondary'] as const)
      : review.status === 'held'
        ? (['Held', 'warning'] as const)
        : (['Reported', 'danger'] as const);
  return (
    <Badge variant={tone} className="normal-case">
      {label}
    </Badge>
  );
}

function ComplaintAside({ complaint, now, children }: { complaint: ComplaintDetail; now: Date; children?: ReactNode }) {
  const { state, minutes } = actBy(complaint.resolveBy, now);
  const settled = complaint.status === 'resolved';
  return (
    <aside className="bg-welcome flex shrink-0 flex-col gap-4 p-6 md:w-[21.5rem]">
      <div className="grid gap-1.5">
        <Badge
          variant={settled ? 'success' : state === 'late' ? 'danger' : 'warning'}
          className="bg-card mb-1 justify-self-start normal-case"
        >
          {KIND[complaint.kind]}
        </Badge>
        <p className="text-welcome-ink text-sm">
          {complaint.kind === 'sale' ? 'Complaint' : 'Report'} {complaint.number}
        </p>
        <DialogTitle className="text-[2rem] leading-[1.05] font-semibold tracking-[-0.04em]">
          {settled
            ? 'Settled'
            : state === 'late'
              ? 'Late'
              : state === 'soon'
                ? left(minutes)
                : `By ${formatDate(complaint.resolveBy)}`}
        </DialogTitle>
        <p className="text-welcome-ink text-sm">
          Received {formatDateTime(complaint.receivedAt)}. To be settled by {formatDateTime(complaint.resolveBy)}.
          {complaint.resolvedAt && ` Settled ${formatDateTime(complaint.resolvedAt)}.`}
        </p>
      </div>
      {aboutOf(complaint) && (
        <div className="bg-card/60 grid gap-0.5 rounded-2xl p-3 text-sm">
          {complaint.workspace && <span className="font-semibold">{complaint.workspace}</span>}
          {complaint.page && <span className="text-welcome-ink wrap-anywhere">{complaint.page}</span>}
          {complaint.orderRef && (
            <Link
              href={`/platform/orders?order=${complaint.orderRef}`}
              className="text-brand-ink underline underline-offset-2"
            >
              Order {complaint.orderRef}
            </Link>
          )}
        </div>
      )}
      {children}
    </aside>
  );
}

function ComplaintFacts({ complaint, reply }: { complaint: ComplaintDetail; reply: string }) {
  return (
    <>
      <section className="grid gap-3 md:pr-11">
        <h2 className="text-lg font-semibold tracking-[-0.02em]">What was written</h2>
        <div className="flex items-center gap-3">
          <Avatar className="size-9">
            <AvatarFallback className="bg-brand-soft text-brand-ink text-xs font-semibold">
              {initials(complaint.name || complaint.email)}
            </AvatarFallback>
          </Avatar>
          <p className="grid min-w-0 text-sm">
            <span className="font-semibold">{complaint.name || 'No name given'}</span>
            <span className="text-muted-foreground text-xs wrap-anywhere">
              {complaint.email}
              {complaint.whose && ` · says the picture is of ${complaint.whose}`}
            </span>
          </p>
        </div>
      </section>
      <p className="bg-muted/60 rounded-2xl px-4 py-3 text-[0.9375rem] leading-relaxed whitespace-pre-line">
        {complaint.text}
      </p>
      <section>
        <h2 className="mb-2.5 text-[0.9375rem] font-semibold">What happened</h2>
        <ol className="grid gap-2.5">
          <Event title="Received" at={complaint.receivedAt} />
          {complaint.ackSentAt && <Event title="Acknowledged by e-mail" at={complaint.ackSentAt} />}
          {complaint.replies.map((sent) => (
            <Event key={sent.at.getTime()} title="You replied" at={sent.at} text={sent.text} />
          ))}
          {complaint.done && (
            <Event
              title={complaint.done.outcome === 'hidden' ? 'Taken out of sight' : 'Nothing was found wrong'}
              at={complaint.done.at}
              text={complaint.done.reason}
            />
          )}
        </ol>
      </section>
      <div className="mt-auto flex justify-end border-t pt-4">
        {complaint.replies.length < STORE_LIMITS.replies ? (
          <Button asChild>
            <Link href={reply} replace scroll={false}>
              Reply
            </Link>
          </Button>
        ) : (
          <p className="text-muted-foreground text-sm">
            A complaint holds {STORE_LIMITS.replies} replies. Write to them by e-mail.
          </p>
        )}
      </div>
    </>
  );
}

function Event({ title, at, text }: { title: string; at: Date; text?: string }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5">
      <span aria-hidden="true" className="bg-brand mt-1.5 size-2 rounded-full" />
      <p className="grid text-[0.9375rem]">
        <span className="font-medium">{title}</span>
        <span className="text-muted-foreground text-[0.8125rem]">{formatDateTime(at)}</span>
        {text && <span className="mt-1 text-sm whitespace-pre-line">{text}</span>}
      </p>
    </li>
  );
}

function ReviewAside({ review }: { review: ReviewToModerate }) {
  return (
    <aside className="bg-welcome flex shrink-0 flex-col gap-4 p-6 md:w-[21.5rem]">
      <div className="grid gap-1.5">
        <span className="[&>span]:bg-card mb-1 justify-self-start">
          <ReviewBadge review={review} />
        </span>
        <p className="text-welcome-ink text-sm">Review by {review.name}</p>
        <DialogTitle className="text-[1.75rem] leading-[1.1] font-semibold tracking-[-0.04em] text-balance">
          {review.page.title}
        </DialogTitle>
        <p className="text-welcome-ink text-sm">{review.page.workspace}</p>
      </div>
      <div className="bg-card/60 flex items-center gap-2.5 rounded-2xl p-3 text-sm">
        <Stars rating={review.rating} className="size-4" />
        <span className="text-welcome-ink">{formatDate(review.postedAt)}</span>
      </div>
    </aside>
  );
}

function ReviewFacts({ review, hide }: { review: ReviewToModerate; hide: string }) {
  return (
    <>
      <section className="grid gap-3 md:pr-11">
        <h2 className="text-lg font-semibold tracking-[-0.02em]">What it says</h2>
      </section>
      <p className="bg-muted/60 rounded-2xl px-4 py-3 text-[0.9375rem] leading-relaxed whitespace-pre-line">
        {review.text || 'No words, the rating alone.'}
      </p>
      {review.hidden && (
        <p className="text-[0.9375rem]">
          Hidden on {formatDate(review.hidden.at)}: {review.hidden.reason}
        </p>
      )}
      {review.reasons.length > 0 && (
        <section>
          <h2 className="mb-2 text-[0.9375rem] font-semibold">
            Reported {review.reports === 1 ? 'once' : `${review.reports} times`}
          </h2>
          <ul className="grid gap-1.5 text-[0.9375rem]">
            {review.reasons.map((report, index) => (
              <li key={index}>
                <b className="font-medium">{REPORTED[report.reason]}</b>
                {report.details && <span className="text-muted-foreground"> · {report.details}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        {review.status === 'hidden' ? (
          <ActionForm action={restoreReview} submitLabel="Restore" successMessage="Put back.">
            <input type="hidden" name="reviewId" value={review.id} />
          </ActionForm>
        ) : (
          <>
            <Button asChild variant="outline" className="text-destructive">
              <Link href={hide} replace scroll={false}>
                Hide this review
              </Link>
            </Button>
            {review.status === 'held' && (
              <ActionForm action={publishReview} submitLabel="Publish" successMessage="Published.">
                <input type="hidden" name="reviewId" value={review.id} />
              </ActionForm>
            )}
          </>
        )}
      </div>
    </>
  );
}

function StepHead({ title, line }: { title: string; line: string }) {
  return (
    <header className="md:pr-11">
      <h2 className="text-lg font-semibold tracking-[-0.02em]">{title}</h2>
      <p className="text-muted-foreground text-sm">{line}</p>
    </header>
  );
}

function ReasonField() {
  return (
    <Field name="reason" label="Your reason" hint="Kept in the workspace’s activity log, and told to its owner.">
      <Textarea name="reason" rows={3} maxLength={STORE_LIMITS.reason} required />
    </Field>
  );
}

function ListingBadge({ status }: { status: AnyListing['status'] }) {
  const [label, tone] =
    status === 'published'
      ? (['On sale', 'success'] as const)
      : status === 'removed'
        ? (['Taken off sale', 'danger'] as const)
        : (['Not on sale', 'secondary'] as const);
  return (
    <Badge variant={tone} className="normal-case">
      {label}
    </Badge>
  );
}

function ListingAside({ listing }: { listing: AnyListing }) {
  return (
    <aside className="bg-welcome flex shrink-0 flex-col gap-4 p-6 md:w-[21.5rem]">
      <div className="grid gap-1.5">
        <span className="[&>span]:bg-card mb-1 justify-self-start">
          <ListingBadge status={listing.status} />
        </span>
        <p className="text-welcome-ink text-sm">
          A {WORD[listing.item]} of {listing.workspace.name}
        </p>
        <DialogTitle className="text-[1.75rem] leading-[1.1] font-semibold tracking-[-0.04em] text-balance">
          {listing.title}
        </DialogTitle>
        <p className="text-welcome-ink text-sm tabular-nums">
          {listing.price === 0 ? 'Free' : formatRupees(listing.price, true)}
        </p>
      </div>
      <p className="bg-card/60 rounded-2xl p-3 text-sm wrap-anywhere">
        {listing.workspace.slug}/c/{listing.slug}
      </p>
    </aside>
  );
}
