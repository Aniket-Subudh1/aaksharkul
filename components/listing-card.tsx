import type { ReactNode } from 'react';
import { StarIcon } from '@phosphor-icons/react/ssr';
import { coverTone } from '@/components/course-cover';
import { IntentLink } from '@/components/intent-link';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/cn';
import type { StoreCard } from '@/lib/data/store-public';
import { formatRating, formatRupees, initials } from '@/lib/format';
import type { SaleItem } from '@/lib/schemas/store';

export const SALE_WORDS: Record<SaleItem, string> = { course: 'Course', test: 'Test', series: 'Test series' };

// M21 (STO-02): the picture of something on sale, for anyone: its own cover (through `/api/covers`, which serves only
// a page on sale), else a tone picked from its title under a dot grid, with the title's initials large and faint.
export function ListingCover({
  listing,
  className,
  initialsClassName,
  children,
}: {
  listing: Pick<StoreCard, 'id' | 'title' | 'cover'>;
  className?: string;
  initialsClassName?: string;
  children?: ReactNode;
}) {
  if (listing.cover) {
    return (
      <span className={cn('relative block overflow-hidden text-white', className)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a redirect to storage; next/image would proxy the bytes */}
        <img
          src={`/api/covers/${listing.id}`}
          alt=""
          loading="lazy"
          className="absolute inset-0 size-full object-cover"
        />
        <span aria-hidden="true" className="absolute inset-0 bg-linear-to-t from-black/70 to-transparent" />
        {children}
      </span>
    );
  }
  return (
    <span className={cn('cover-dots relative block overflow-hidden', coverTone(listing.title).cover, className)}>
      <span
        aria-hidden="true"
        className={cn(
          'absolute -top-[0.18em] -right-[0.04em] text-[6rem] leading-none font-semibold tracking-[-0.04em] opacity-[0.12]',
          initialsClassName,
        )}
      >
        {initials(listing.title.replace(/[^\p{L}\p{N}\s]/gu, ''))}
      </span>
      {children}
    </span>
  );
}

// "4.6 (23)" beside a star, or "New" before the first rating.
export function ListingRating({ rating, className }: { rating: StoreCard['rating']; className?: string }) {
  if (rating.count < 1) return <span className={className}>New</span>;
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <StarIcon weight="fill" aria-hidden="true" className="text-brand size-3.5" />
      <span className="text-foreground font-semibold">{formatRating(rating.avg)}</span>
      <span>
        ({rating.count}
        <span className="sr-only"> ratings</span>)
      </span>
    </span>
  );
}

// M21 (STO-02, STO-03; the look approved on 27 Dec 2026): one thing on sale, in the marketplace and on its workspace's
// own page. `by` names the workspace where cards of many stand together. On a phone it is a row, the cover a small
// square beside the title, so a page of twelve opens within two screens (UX-22). `outside` is a link that leaves this
// site's pages (the marketplace's, which goes to the workspace's address through a route), so nothing is loaded ahead.
export function ListingCard({
  card,
  href,
  by,
  outside = false,
}: {
  card: StoreCard;
  href: string;
  by?: string;
  outside?: boolean;
}) {
  const kind = SALE_WORDS[card.item];
  const className =
    'surface-interactive group/card flex min-w-0 items-center gap-3 p-1.5 pr-3 sm:flex-col sm:items-stretch sm:p-2.5 sm:pb-3.5';
  const inside = (
    <>
      <ListingCover
        listing={card}
        className="aspect-[16/10] w-21 shrink-0 rounded-[0.875rem] sm:w-auto"
        initialsClassName="max-sm:text-[2.75rem]"
      >
        <span className="bg-background/85 text-foreground absolute bottom-2.5 left-2.5 hidden h-5.5 items-center rounded-full px-2.5 text-xs font-semibold sm:inline-flex">
          {kind}
        </span>
      </ListingCover>
      <span className="flex min-w-0 flex-1 flex-col sm:gap-1.5 sm:px-1.5">
        <span className="line-clamp-2 text-[0.9375rem] leading-tight font-semibold tracking-[-0.01em] group-hover/card:underline sm:text-base sm:leading-snug">
          {card.title}
        </span>
        <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[0.8125rem]">
          {by && (
            <Avatar className="size-5 max-sm:hidden">
              <AvatarFallback className="bg-brand-soft text-brand-ink text-[0.5625rem] font-semibold">
                {initials(by)}
              </AvatarFallback>
            </Avatar>
          )}
          <span className="truncate">
            <span className="sm:hidden">
              {kind}
              {by && ' · '}
            </span>
            {by}
          </span>
        </span>
        <span className="mt-auto flex items-center justify-between gap-2 leading-tight tabular-nums sm:pt-1.5 sm:leading-normal">
          <ListingRating rating={card.rating} className="text-muted-foreground text-[0.8125rem] whitespace-nowrap" />
          <span className="text-base font-bold tracking-[-0.02em] sm:text-[1.0625rem]">
            {card.pricing === 'free' ? 'Free' : formatRupees(card.price)}
          </span>
        </span>
      </span>
    </>
  );
  return outside ? (
    <a href={href} className={className}>
      {inside}
    </a>
  ) : (
    <IntentLink href={href} className={className}>
      {inside}
    </IntentLink>
  );
}
