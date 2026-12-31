import { Suspense, type ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { connection } from 'next/server';
import {
  CalendarBlankIcon,
  CaretDownIcon,
  CertificateIcon,
  ClockIcon,
  FileTextIcon,
  InfinityIcon,
  LinkSimpleIcon,
  ListChecksIcon,
  PlayCircleIcon,
  ShieldCheckIcon,
  StarIcon,
} from '@phosphor-icons/react/ssr';
import { ListingCover, SALE_WORDS } from '@/components/listing-card';
import { NewLink } from '@/components/new-link';
import { Review, Stars } from '@/components/review';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { workspaceUrl } from '@/lib/auth/address';
import { getPlatformSetting, getStoreState } from '@/lib/data/platform-settings';
import { getCoursePage, type CoursePage } from '@/lib/data/store-public';
import { saleWords, shareTags } from '@/lib/domain/sites';
import { env } from '@/lib/env';
import { formatDate, formatDuration, formatRating, formatRupees, initials } from '@/lib/format';
import { BRAND } from '@/lib/schemas/common';
import type { LessonKind } from '@/lib/schemas/content';
import { PreviewPlayer } from './preview-player';
import { ReviewsPanel } from './reviews-panel';

const STEP_ICON: Record<LessonKind, typeof PlayCircleIcon> = {
  video: PlayCircleIcon,
  document: FileTextIcon,
  link: LinkSimpleIcon,
  quiz: ListChecksIcon,
};
const ABOUT = { course: 'About this course', test: 'About this test', series: 'About this series' } as const;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// M25 (SIT-05): what a link to this page shows where it is shared, and what a search engine reads of it. Its picture is
// the cover, else the workspace's logo. A page that is not on sale says nothing of itself.
export async function generateMetadata({ params }: PageProps<'/school/[workspace]/c/[slug]'>): Promise<Metadata> {
  const { workspace, slug } = await params;
  const found = await getCoursePage(workspace, slug);
  if (!found) return {};
  const { page, workspace: school } = found;
  const { name, logo } = school.brand;
  const price = page.pricing === 'free' ? 'Free' : formatRupees(page.price);
  return shareTags({
    ...saleWords({ item: page.item, title: page.title, summary: page.summary, price, workspace: name }),
    at: workspaceUrl(school, `/c/${page.slug}`),
    site: name,
    picture: page.cover
      ? { url: workspaceUrl(school, `/api/covers/${page.id}`), large: true }
      : 'key' in logo
        ? { url: workspaceUrl(school, '/api/address/logo'), large: false }
        : null,
  });
}

// M21 §7.1 (STO-02, J2; the look approved on 27 Dec 2026): the page that sells one course, test or series, at its
// workspace's address. It is the same for everyone: what depends on the address bar (a preview playing,
// the panel of every review) is worked out in the browser.
export default function SalePage({ params }: PageProps<'/school/[workspace]/c/[slug]'>) {
  return (
    <Suspense>
      <OnSale params={params} />
    </Suspense>
  );
}

async function OnSale({ params }: Pick<PageProps<'/school/[workspace]/c/[slug]'>, 'params'>) {
  await connection();
  const { workspace, slug } = await params;
  const found = await getCoursePage(workspace, slug);
  if (!found) notFound();
  const { page } = found;
  // M25 (SIT-03): the address leads to the workspace's own domain while one is connected.
  if (found.workspace.domain && found.workspace.domain !== workspace) {
    permanentRedirect(workspaceUrl(found.workspace, `/c/${page.slug}`));
  }
  const [store, rules, seller] = await Promise.all([
    getStoreState(),
    getPlatformSetting('rules'),
    getPlatformSetting('seller'),
  ]);
  const free = page.pricing === 'free';
  const price = free ? 'Free' : formatRupees(page.price);
  const lessons = page.outline.flatMap((module) => module.lessons);
  const seconds = lessons.reduce((sum, lesson) => sum + (lesson.durationSec ?? 0), 0);
  const facts: [typeof ClockIcon, string][] = [
    page.access.kind === 'always'
      ? [InfinityIcon, free ? 'Yours always, once you enrol' : 'Yours always, once bought']
      : page.access.kind === 'days'
        ? [CalendarBlankIcon, `Yours for ${plural(page.access.days, 'day')} from the day you ${free ? 'enrol' : 'buy'}`]
        : [CalendarBlankIcon, `Open until ${formatDate(new Date(`${page.access.until}T12:00:00+05:30`))}`],
    ...(lessons.length > 0
      ? [
          [
            ClockIcon,
            `${plural(lessons.length, 'lesson')}${seconds > 0 ? ` · ${formatDuration(seconds)}` : ''}`,
          ] satisfies [typeof ClockIcon, string],
        ]
      : []),
    ...(page.item === 'course'
      ? [[CertificateIcon, 'A certificate when you finish'] satisfies [typeof ClockIcon, string]]
      : []),
    ...(free
      ? []
      : [
          [
            ShieldCheckIcon,
            page.item === 'course'
              ? `Money back within ${plural(rules.refundDays, 'day')}`
              : `Money back within ${plural(rules.refundDays, 'day')}, until you start a test`,
          ] satisfies [typeof ClockIcon, string],
        ]),
  ];
  const line = !store.open
    ? 'Selling opens soon.'
    : page.joining === 'ended'
      ? 'No batch is open for joining right now.'
      : page.joining === 'full'
        ? 'Every seat is taken.'
        : null;
  const buy = line ? (
    <p className="bg-muted rounded-xl px-4 py-3 text-center text-[0.9375rem] font-medium">{line}</p>
  ) : (
    <Button asChild className="h-12.5 w-full rounded-full text-base">
      <Link href={`/c/${page.slug}/buy`} prefetch={false}>
        {free ? 'Enrol for free' : `Buy for ${price}`}
      </Link>
    </Button>
  );
  const buyCard = (withButton: boolean) => (
    <Card className="px-5.5 py-5">
      <p className="flex items-baseline gap-2 tabular-nums">
        <span className="text-[2.125rem] leading-[1.1] font-semibold tracking-[-0.045em]">{price}</span>
        {!free && <span className="text-muted-foreground text-sm">GST included</span>}
      </p>
      {withButton && <div className="mt-4 mb-3.5">{buy}</div>}
      <ul className="border-border/70 mt-3 grid border-t pt-3">
        {facts.map(([Icon, text]) => (
          <li key={text} className="flex min-h-8.5 items-center gap-2.5 text-sm">
            <Icon aria-hidden="true" className="text-muted-foreground size-4.5 shrink-0" />
            {text}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-3 text-[0.8125rem]">
        Sold by {seller.legalName || BRAND.legal}.{' '}
        <a href={`${env().APP_URL}/legal/refunds`} className="text-brand-ink underline underline-offset-2">
          Refund policy
        </a>
      </p>
    </Card>
  );
  const [shown, folded] = [page.outline.slice(0, 2), page.outline.slice(2)];
  const rated = page.rating.count > 0;
  return (
    <>
      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_20rem] md:gap-5 lg:grid-cols-[minmax(0,1fr)_23.75rem]">
        <div className="grid min-w-0 gap-2.5 sm:gap-4">
          <ListingCover
            listing={page}
            className="bg-foreground min-h-50 rounded-[1.375rem] text-white [--cover-glow:radial-gradient(90%_130%_at_0%_100%,rgb(255_129_46/0.45),transparent_65%)] sm:min-h-62.5 sm:rounded-[1.75rem]"
            initialsClassName="text-[13.75rem] max-sm:text-[9rem]"
          >
            <div className="absolute inset-x-5 bottom-5 sm:inset-x-6.5 sm:bottom-6">
              <span className="inline-flex h-5.5 items-center rounded-full bg-white/16 px-2.5 text-xs font-semibold">
                {SALE_WORDS[page.item]}
              </span>
              <h1 className="mt-3 text-[1.875rem] leading-[1.05] font-semibold tracking-[-0.045em] text-balance sm:text-[2.375rem]">
                {page.title}
              </h1>
              <p className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-sm text-white/78">
                {page.teachers.slice(0, 2).map((teacher) => (
                  <span key={teacher} className="inline-flex items-center gap-2">
                    <Avatar className="size-6.5">
                      <AvatarFallback className="bg-white text-[0.625rem] font-semibold text-black">
                        {initials(teacher)}
                      </AvatarFallback>
                    </Avatar>
                    <span className="font-semibold text-white">{teacher}</span>
                  </span>
                ))}
                {rated ? (
                  <span className="inline-flex items-center gap-1.5">
                    <StarIcon weight="fill" aria-hidden="true" className="text-brand size-3.5" />
                    <span className="font-semibold text-white">{formatRating(page.rating.avg)}</span> ·{' '}
                    {plural(page.rating.count, 'rating')}
                  </span>
                ) : (
                  <span>New {SALE_WORDS[page.item].toLowerCase()}</span>
                )}
              </p>
            </div>
          </ListingCover>
          <div className="md:hidden">{buyCard(false)}</div>
          {page.summary && (
            <Card title={ABOUT[page.item]}>
              <p className="mt-1.5 max-w-[68ch] text-[0.9375rem]">{page.summary}</p>
            </Card>
          )}
          {page.outline.length > 0 && (
            <Card
              title="What you will learn"
              right={
                <span className="text-muted-foreground text-[0.8125rem]">
                  {plural(page.outline.length, 'module')} · {plural(lessons.length, 'lesson')}
                </span>
              }
            >
              <div className="mt-1 grid gap-2.5">
                {shown.map((module, i) => (
                  <Module key={module.title} n={i + 1} module={module} folded={i > 0} />
                ))}
              </div>
              {folded.length > 0 && (
                <details className="group mt-2.5">
                  <summary className="text-brand-ink flex min-h-11 cursor-pointer list-none items-center text-sm font-semibold underline underline-offset-2 group-open:hidden">
                    Show all {page.outline.length} modules
                  </summary>
                  <div className="grid gap-2.5">
                    {folded.map((module, i) => (
                      <Module key={module.title} n={i + 3} module={module} folded={false} />
                    ))}
                  </div>
                </details>
              )}
            </Card>
          )}
          {rated && (
            <Card
              title="Reviews"
              right={
                <Suspense>
                  <ReviewsPanel
                    listingId={page.id}
                    summary={`${formatRating(page.rating.avg)} out of 5 · ${plural(page.rating.count, 'rating')}`}
                    total={page.rating.count}
                    first={page.reviews}
                  />
                </Suspense>
              }
            >
              <div className="mt-2 flex gap-x-8 gap-y-3 max-sm:flex-col">
                <div className="grid min-w-37.5 content-start justify-items-start gap-1.5">
                  <span className="text-[2.75rem] leading-none font-semibold tracking-[-0.045em] tabular-nums">
                    {formatRating(page.rating.avg)}
                  </span>
                  <Stars rating={page.rating.avg} className="size-4.5" />
                  <span className="text-muted-foreground text-[0.8125rem]">
                    out of 5 · {plural(page.rating.count, 'rating')}
                  </span>
                </div>
                <ul className="divide-border/70 grid min-w-0 flex-1 divide-y">
                  {page.reviews.slice(0, 2).map((review, i) => (
                    <li key={review.id} className={i > 0 ? 'py-3.5 max-sm:hidden' : 'py-3.5'}>
                      <Review review={review} />
                    </li>
                  ))}
                </ul>
              </div>
            </Card>
          )}
        </div>
        <div className="sticky top-4.5 max-md:hidden">{buyCard(true)}</div>
      </div>
      <div className="bg-card border-border/70 sticky bottom-0 -mx-3 -mb-5 flex items-center gap-3 border-t px-3.5 pt-2.5 pb-3.5 md:hidden">
        <p className="mr-auto grid leading-tight tabular-nums">
          <span className="text-xl font-semibold tracking-[-0.03em]">{price}</span>
          {!free && <span className="text-muted-foreground text-xs">GST included</span>}
        </p>
        <div className="min-w-44">{buy}</div>
      </div>
      <Suspense>
        <PreviewPlayer previews={lessons.filter((lesson) => lesson.preview)} />
      </Suspense>
    </>
  );
}

function Card({
  title,
  right,
  className = 'px-4 pt-3.5 pb-4 sm:px-5.5 sm:pt-4 sm:pb-5',
  children,
}: {
  title?: string;
  right?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`surface rounded-[1.25rem] ${className}`}>
      {title && (
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-3">
          <h2 className="text-[1.0625rem] font-semibold tracking-[-0.01em]">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

// One module of the outline: its number, its title and its lessons. On a phone every module after the first is
// folded, so the page opens within two screens (UX-22).
function Module({ n, module, folded }: { n: number; module: CoursePage['outline'][number]; folded: boolean }) {
  const rows = (
    <ul>
      {module.lessons.map((lesson) => {
        const Icon = STEP_ICON[lesson.kind];
        return (
          <li key={lesson.id} className="border-border/70 flex min-h-11.5 items-center gap-3 border-t px-0.5">
            <Icon aria-hidden="true" className="text-muted-foreground size-4.5 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 py-1.5">
              <span className="min-w-0 flex-[1_1_10.5rem] text-[0.9375rem]">{lesson.title}</span>
              {lesson.preview && (
                <NewLink
                  href={`?preview=${lesson.id}`}
                  className="text-brand-ink inline-flex min-h-6 items-center gap-1.5 text-[0.8125rem] font-semibold whitespace-nowrap underline underline-offset-2"
                >
                  <PlayCircleIcon aria-hidden="true" className="size-4" />
                  Free preview
                </NewLink>
              )}
            </span>
            {lesson.durationSec !== null && lesson.durationSec > 0 && (
              <span className="text-muted-foreground min-w-14 text-right text-[0.8125rem] whitespace-nowrap tabular-nums">
                {formatDuration(lesson.durationSec)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
  const head = (
    <>
      <h3 className="text-base font-semibold tracking-[-0.01em]">{module.title}</h3>
      <span className="text-muted-foreground text-[0.8125rem] whitespace-nowrap">
        {plural(module.lessons.length, 'lesson')}
      </span>
    </>
  );
  return (
    <div className="flex items-start gap-3.5">
      <span
        aria-hidden="true"
        className="text-brand w-8.5 shrink-0 text-[1.375rem] leading-[2.875rem] font-semibold tracking-[-0.03em] tabular-nums"
      >
        {String(n).padStart(2, '0')}
      </span>
      <div className="min-w-0 flex-1">
        {folded ? (
          <>
            <details className="sm:hidden">
              <summary className="group flex min-h-11.5 cursor-pointer list-none items-center justify-between gap-3">
                {head}
                <CaretDownIcon aria-hidden="true" className="text-muted-foreground -ml-1.5 size-3.5 shrink-0" />
              </summary>
              {rows}
            </details>
            <div className="max-sm:hidden">
              <div className="flex min-h-11.5 items-center justify-between gap-3">{head}</div>
              {rows}
            </div>
          </>
        ) : (
          <>
            <div className="flex min-h-11.5 items-center justify-between gap-3">{head}</div>
            {rows}
          </>
        )}
      </div>
    </div>
  );
}
