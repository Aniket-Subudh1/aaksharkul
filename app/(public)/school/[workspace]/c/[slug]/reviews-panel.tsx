'use client';

import { useState, useTransition } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { NewLink } from '@/components/new-link';
import { SidePanel } from '@/components/side-panel';
import { Button } from '@/components/ui/button';
import type { PublicReview } from '@/lib/data/store-public';
import { ReportReview } from '@/components/report-review';
import { Review } from '@/components/review';
import { moreReviews } from './actions';

const PAGE = 10;

// M21 §7.1 (STO-11; UX-12, UX-14): every review of the page, ten at a time, in a panel with its own address
// (`?reviews=1`). The first ten are the page's own; each other page is read as it is now. Anyone signed in at this
// workspace reports a review from here.
export function ReviewsPanel({
  listingId,
  summary,
  total,
  first,
}: {
  listingId: string;
  summary: string;
  total: number;
  first: readonly PublicReview[];
}) {
  const pathname = usePathname();
  const open = useSearchParams().has('reviews');
  const [shown, setShown] = useState({ page: 1, rows: first, total });
  const [wrong, setWrong] = useState('');
  const [loading, load] = useTransition();
  const go = (page: number) =>
    load(async () => {
      const found = await moreReviews({ listingId, page });
      if (found.ok) setShown({ page, rows: found.data.rows, total: found.data.total });
      setWrong(found.ok ? '' : found.message);
    });
  const pages = Math.max(1, Math.ceil(shown.total / PAGE));
  return (
    <>
      <NewLink
        href="?reviews=1"
        className="text-brand-ink inline-flex min-h-6 items-center text-sm font-semibold whitespace-nowrap underline underline-offset-2"
      >
        {total === 1 ? 'See the review' : `See all ${total} reviews`}
      </NewLink>
      {open && (
        <SidePanel title="Reviews" description={summary} closeHref={pathname}>
          <ul className="divide-border/70 grid divide-y" aria-busy={loading}>
            {shown.rows.map((review) => (
              <li key={review.id} className="grid gap-1 py-3 first:pt-0">
                <Review review={review} />
                <ReportReview review={review} />
              </li>
            ))}
          </ul>
          {wrong && (
            <p role="alert" className="text-destructive text-sm">
              {wrong}
            </p>
          )}
          {pages > 1 && (
            <nav aria-label="Pages of reviews" className="flex items-center justify-between gap-3">
              <Button
                variant="outline"
                size="sm"
                disabled={loading || shown.page <= 1}
                onClick={() => go(shown.page - 1)}
              >
                Newer
              </Button>
              <span className="text-muted-foreground text-sm tabular-nums">
                Page {shown.page} of {pages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={loading || shown.page >= pages}
                onClick={() => go(shown.page + 1)}
              >
                Older
              </Button>
            </nav>
          )}
        </SidePanel>
      )}
    </>
  );
}
