import Link from 'next/link';
import { connection } from 'next/server';
import { PencilSimpleIcon, PlayCircleIcon } from '@phosphor-icons/react/ssr';
import { ActionForm, Field, FieldErrors } from '@/components/action-form';
import { Choice } from '@/components/choice';
import {
  publishListing,
  saveListing,
  setLessonPreview,
  unpublishListing,
} from '@/app/(app)/courses/[offeringId]/selling/actions';
import { CopyButton } from '@/components/copy-button';
import { PageNav } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { ListingCard } from '@/components/listing-card';
import { NewLink } from '@/components/new-link';
import { PageIcon } from '@/components/page-icon';
import { ReportReview } from '@/components/report-review';
import { Review } from '@/components/review';
import { Section } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { getSellingTab } from '@/lib/data/listings';
import { listReviewsForSelling, SELLING_REVIEWS_PAGE, type SellingReview } from '@/lib/data/reviews';
import { rupees } from '@/lib/domain/money';
import { env } from '@/lib/env';
import { formatDate, formatDuration, formatRupees } from '@/lib/format';
import type { SaleItem } from '@/lib/schemas/store';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// How each thing that is sold is spoken of: where there are only tests, nothing says "course".
const SAYS: Record<SaleItem, { word: string; page: string; first: string }> = {
  course: { word: 'course', page: 'Course page', first: 'Publish the course first (Overview → Publish course).' },
  test: { word: 'test', page: 'Test page', first: 'Publish the test first.' },
  series: { word: 'series', page: 'Series page', first: 'Publish the series first.' },
};

// M21 §7.3 (STO-01, STO-15, J1; the look approved on 27 Dec 2026): the page that sells a course, a test or a series,
// as whoever sells it keeps it: `id` is the course's run, the test or the series, `base` the address of this screen,
// `asked` its `reviews` parameter. Every section is read-only (UX-01); the page's facts change in one modal (UX-04),
// and one main button puts it on sale or takes it off (UX-25).
export async function Selling({
  item,
  id,
  base,
  asked,
}: {
  item: SaleItem;
  id: string;
  base: string;
  asked: string | string[] | undefined;
}) {
  await connection();
  const reviewsPage = typeof asked === 'string' && /^[1-9]\d{0,3}$/.test(asked) ? Number(asked) : 1;
  const ref = { item, id };
  const [viewer, tab, reviews] = await Promise.all([
    requireViewer('member'),
    getSellingTab(ref),
    listReviewsForSelling(ref, reviewsPage),
  ]);
  const inBatches = viewerHas(viewer, 'batches') && !viewerHas(viewer, 'structure');
  const { page } = tab;
  const { word, first } = SAYS[item];
  const pageName = SAYS[item].page;
  const pageWord = pageName.toLowerCase();
  const hidden = (
    <>
      <input type="hidden" name="item" value={item} />
      <input type="hidden" name="id" value={id} />
    </>
  );
  // One review as whoever sells sees it: with Report while it is in sight, else how it stands.
  const row = (review: SellingReview) => (
    <li key={review.id} className="grid gap-1 py-3 first:pt-0 last:pb-0">
      <Review review={review} />
      {review.status === 'published' ? (
        <ReportReview review={review} />
      ) : (
        <Badge variant="secondary" className="normal-case">
          {review.status === 'held' ? 'Held for a look' : 'Hidden'}
        </Badge>
      )}
    </li>
  );
  const onSale = page?.status === 'published';
  const priced = page !== null;
  const access = page?.access ?? { kind: 'always' as const };
  const shown = tab.link.replace(/^https?:\/\//, '');
  const said = onSale
    ? `This ${word} is on sale, on your own page and in the marketplace.`
    : page?.status === 'removed'
      ? 'We took this page off sale. Write to us to put it back.'
      : !priced
        ? `Set a price, or make the ${word} free, to put it on sale.`
        : !tab.live
          ? `${first} Then put its page on sale here.`
          : !tab.storeOpen
            ? `Selling opens soon. Your ${pageWord} is ready and will go live when it does.`
            : `This page is ready. Publish it to put the ${word} on sale.`;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-[0.9375rem]">{said}</p>
        {onSale ? (
          <ActionForm
            action={unpublishListing}
            submitLabel={`Unpublish ${pageWord}`}
            submitVariant="outline"
            undo={{
              message: `The ${word} is off sale. Whoever bought it keeps it.`,
              action: publishListing,
              fields: ref,
            }}
          >
            {hidden}
          </ActionForm>
        ) : !priced ? (
          <Button asChild>
            <NewLink href="?new=page">Set a price</NewLink>
          </Button>
        ) : tab.asksTerms ? (
          <FormDialog
            trigger={<Button disabled={page.status === 'removed'}>Publish {pageWord}</Button>}
            title="Teacher terms"
            description="Selling here means agreeing to them, once for your workspace: we sell for you, keep our fee and pay you each week."
            action={publishListing}
            submitLabel="Accept and publish"
            successMessage={`The ${word} is on sale.`}
          >
            {hidden}
            <p className="text-[0.9375rem]">
              <a
                href={`${env().APP_URL}/legal/teachers`}
                target="_blank"
                rel="noreferrer"
                className="text-brand-ink underline underline-offset-2"
              >
                Read the teacher terms in full
              </a>
            </p>
            <div className="grid gap-1.5">
              <label className="flex items-start gap-2.5 text-[0.9375rem]">
                <Checkbox name="acceptTerms" value="true" required className="mt-0.5" />
                <span>I accept the teacher terms</span>
              </label>
              <FieldErrors name="acceptTerms" />
            </div>
          </FormDialog>
        ) : (
          <ActionForm
            action={publishListing}
            submitLabel={`Publish ${pageWord}`}
            successMessage={`The ${word} is on sale.`}
          >
            {hidden}
          </ActionForm>
        )}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="grid gap-4">
          <Section
            icon={<PageIcon name="baskets" />}
            title={pageName}
            description="What a learner sees before buying."
            action={
              <Button asChild variant="outline" size="sm">
                <NewLink href="?new=page">
                  <PencilSimpleIcon aria-hidden="true" />
                  Edit
                </NewLink>
              </Button>
            }
          >
            <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-[0.9375rem] sm:grid-cols-[9.5rem_minmax(0,1fr)]">
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                <Badge variant={onSale ? 'success' : 'secondary'} className="normal-case">
                  {onSale ? 'On sale' : page?.status === 'removed' ? 'Taken off sale' : 'Not on sale'}
                </Badge>
              </dd>
              {/* M23: a course's page sells one of its batches at a time; which one is chosen on that batch's Overview. */}
              {inBatches && tab.sells && (
                <>
                  <dt className="text-muted-foreground">Batch</dt>
                  <dd className="font-medium">
                    {tab.sells.title}
                    {tab.sells.id !== id && (
                      <span className="text-muted-foreground font-normal"> · another batch of this course</span>
                    )}
                  </dd>
                </>
              )}
              <dt className="text-muted-foreground">Price</dt>
              <dd className="font-medium">
                {!page ? (
                  <span className="text-muted-foreground font-normal">Not set</span>
                ) : page.card.pricing === 'free' ? (
                  'Free'
                ) : (
                  <>
                    {formatRupees(page.card.price)}{' '}
                    <span className="text-muted-foreground font-normal">GST included</span>
                  </>
                )}
              </dd>
              <dt className="text-muted-foreground">How long</dt>
              <dd className="font-medium">
                {access.kind === 'always'
                  ? 'Always, once bought'
                  : access.kind === 'days'
                    ? `${plural(access.days, 'day')} from the day of buying`
                    : `Until ${formatDate(new Date(`${access.until}T12:00:00+05:30`))}`}
              </dd>
              <dt className="text-muted-foreground">Summary</dt>
              <dd className="font-medium">
                {page?.card.summary || <span className="text-muted-foreground font-normal">None (optional)</span>}
              </dd>
              <dt className="text-muted-foreground">Web address</dt>
              <dd className="font-medium break-all">{shown}</dd>
            </dl>
          </Section>
          {item === 'course' && (
            <Section
              icon={<PlayCircleIcon weight="duotone" />}
              fold
              title="Free previews"
              description="Anyone can watch these before buying. Choose one from a lesson’s menu on the Lessons tab."
            >
              {tab.previews.length === 0 ? (
                <p className="text-muted-foreground text-[0.9375rem]">
                  No free previews. Pick a short lesson that shows how you teach.
                </p>
              ) : (
                <ul className="divide-border/70 divide-y">
                  {tab.previews.map((lesson) => (
                    <li key={lesson.id} className="flex min-h-12 items-center gap-3 py-1.5">
                      <PlayCircleIcon aria-hidden="true" className="text-muted-foreground size-4.5 shrink-0" />
                      <span className="min-w-0 flex-1 text-[0.9375rem]">{lesson.title}</span>
                      {lesson.durationSec !== null && lesson.durationSec > 0 && (
                        <span className="text-muted-foreground text-[0.8125rem] tabular-nums">
                          {formatDuration(lesson.durationSec)}
                        </span>
                      )}
                      <ActionForm
                        action={setLessonPreview}
                        submitLabel="Remove"
                        submitVariant="outline"
                        submitSize="sm"
                        undo={{
                          message: `“${lesson.title}” is no longer a free preview.`,
                          action: setLessonPreview,
                          fields: { offeringId: tab.sells?.id ?? id, lessonId: lesson.id, preview: 'true' },
                        }}
                      >
                        <input type="hidden" name="offeringId" value={tab.sells?.id ?? id} />
                        <input type="hidden" name="lessonId" value={lesson.id} />
                        <input type="hidden" name="preview" value="false" />
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}
        </div>
        <div className="grid gap-4">
          {page && (
            <Section
              icon={<PageIcon name="courses" />}
              fold
              title="How it looks in the marketplace"
              description="The card learners see on Explore and on your own page."
            >
              <div className="max-w-[18.75rem]">
                <ListingCard card={page.card} href={tab.link} by={tab.workspace.name} outside />
              </div>
            </Section>
          )}
          <Section
            icon={<PageIcon name="link" />}
            title="Your link"
            description={`Sales on your own address cost you ${tab.fees.ownPct} %; sales our marketplace brings cost ${tab.fees.marketPct} %.`}
            action={onSale ? <CopyButton value={tab.link} label="Copy link" /> : undefined}
          >
            <p className="text-[0.9375rem] font-semibold break-all">{shown}</p>
            {!onSale && (
              <p className="text-muted-foreground mt-1 text-[0.8125rem]">It opens once the {word} is on sale.</p>
            )}
          </Section>
        </div>
      </div>
      {reviews.total > 0 && (
        <Section
          icon={<PageIcon name="chat" />}
          fold
          title="Reviews"
          description={`What learners who bought the ${word} wrote. One held for a look, or hidden, is not on your page.`}
          action={
            <Link href={`${base}?reviews=1`} scroll={false} className="more-link">
              See all {reviews.total}
            </Link>
          }
        >
          <ul className="divide-border/70 divide-y">{reviews.rows.slice(0, 3).map(row)}</ul>
        </Section>
      )}
      {asked !== undefined && (
        <SidePanel
          title="Reviews"
          description={`${plural(reviews.total, 'review')} of ${tab.title}, newest first.`}
          closeHref={base}
        >
          <ul className="divide-border/70 divide-y">{reviews.rows.map(row)}</ul>
          {reviews.total > SELLING_REVIEWS_PAGE && (
            <PageNav
              shown={reviews.rows.length}
              total={reviews.total}
              page={reviewsPage}
              pageSize={SELLING_REVIEWS_PAGE}
              query={{}}
              path={base}
              param="reviews"
            />
          )}
        </SidePanel>
      )}
      <FormDialog
        openParam="page"
        title={pageName}
        description={`What ${tab.title} costs and how its page reads.`}
        action={saveListing}
        submitLabel="Save changes"
        successMessage={`The ${pageWord} is saved.`}
      >
        {hidden}
        <div className="group/page grid gap-5">
          <Choice
            name="pricing"
            label="Pricing"
            options={[
              { value: 'paid', label: 'Paid', flag: true },
              { value: 'free', label: 'Free' },
            ]}
            defaultValue={page?.card.pricing ?? 'paid'}
          />
          <div className="hidden group-has-[[data-flag]:is(:checked,[data-state=checked])]/page:block">
            {/* Asked for only while Paid is chosen, so it is not marked required, nor "(optional)". */}
            <div className="grid gap-2">
              <label htmlFor="page-price" className="text-sm font-medium">
                Price (rupees)
              </label>
              <span className="border-input bg-card focus-within:border-ring focus-within:ring-ring/50 flex max-w-44 items-center rounded-md border pl-3 focus-within:ring-3">
                <span aria-hidden="true" className="text-muted-foreground">
                  ₹
                </span>
                <Input
                  id="page-price"
                  name="price"
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={9}
                  aria-describedby="page-price-hint"
                  defaultValue={
                    page && page.card.pricing === 'paid'
                      ? page.card.price % 100 === 0
                        ? String(page.card.price / 100)
                        : rupees(page.card.price)
                      : ''
                  }
                  className="border-0 shadow-none focus-visible:ring-0"
                />
              </span>
              <p id="page-price-hint" className="text-muted-foreground text-[0.8125rem]">
                From ₹1 to ₹50,000, GST included.
              </p>
              <FieldErrors name="price" />
            </div>
          </div>
          <Choice
            name="accessKind"
            label="How long can they use it?"
            options={[
              { value: 'always', label: 'Always' },
              { value: 'days', label: 'For a number of days' },
              { value: 'until', label: 'Until a day' },
            ]}
            defaultValue={access.kind}
          />
          <div className="hidden group-has-[button[value=days][data-state=checked]]/page:block">
            <Field name="days" label="Days from the day of buying">
              <Input
                name="days"
                inputMode="numeric"
                autoComplete="off"
                maxLength={4}
                defaultValue={access.kind === 'days' ? String(access.days) : ''}
                className="max-w-32"
              />
            </Field>
          </div>
          <div className="hidden group-has-[button[value=until][data-state=checked]]/page:block">
            <Field name="until" label="Last day" hint="Nothing is sold after it.">
              <Input
                name="until"
                type="date"
                defaultValue={access.kind === 'until' ? access.until : ''}
                className="max-w-48"
              />
            </Field>
          </div>
          <Field
            name="summary"
            label="Summary"
            hint="One or two sentences that tell a learner what they will be able to do. Up to 160 characters."
          >
            <Textarea name="summary" rows={2} maxLength={160} defaultValue={page?.card.summary ?? ''} />
          </Field>
          <Field
            name="slug"
            label="Web address"
            hint={`The end of the page’s address, after ${shown.slice(0, shown.lastIndexOf('/') + 1)}. Letters, numbers and hyphens.`}
          >
            <Input
              name="slug"
              required
              maxLength={60}
              autoCapitalize="none"
              spellCheck={false}
              defaultValue={tab.slug}
            />
          </Field>
        </div>
      </FormDialog>
    </div>
  );
}
