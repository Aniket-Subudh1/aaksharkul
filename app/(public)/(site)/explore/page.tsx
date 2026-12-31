import { Suspense } from 'react';
import type { Metadata } from 'next';
import Form from 'next/form';
import { connection } from 'next/server';
import { CaretDownIcon, MagnifyingGlassIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { EmptyState, PageNav } from '@/components/data-table';
import { ListingCard } from '@/components/listing-card';
import { Button } from '@/components/ui/button';
import { Welcome } from '@/components/welcome';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { getMarketplace, MARKET_PAGE } from '@/lib/data/store-public';
import { shareTags } from '@/lib/domain/sites';
import { env } from '@/lib/env';
import { BRAND } from '@/lib/schemas/common';
import { OrderChoice } from './order-choice';

// M25 (SIT-05): the marketplace is known by one address a page. What someone searched for is no page of its own.
export async function generateMetadata({ searchParams }: PageProps<'/explore'>): Promise<Metadata> {
  const { q, page } = Search.parse(await searchParams);
  return {
    ...shareTags({
      title: 'Explore courses',
      description: 'Courses, tests and test series from teachers across India. Prices include GST.',
      at: new URL(page > 1 ? `/explore?page=${page}` : '/explore', env().APP_URL).href,
      site: BRAND.product,
    }),
    ...(q && { robots: { index: false, follow: true } }),
  };
}

const Search = z.object({
  q: z.string().trim().max(80).catch(''),
  order: z.enum(['newest', 'rated']).catch('newest'),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});

const HOW = 'newest first, or by rating among courses with at least 5 ratings. Nobody pays to be placed higher.';

// M21 §7.1 (STO-03; the look approved on 27 Dec 2026): the marketplace. The page is the same for everyone; only the
// results read what was asked, and each page of them is kept for a minute.
export default function ExplorePage({ searchParams }: PageProps<'/explore'>) {
  return (
    <>
      <Suspense fallback={<Hero days={null} />}>
        <RefundHero />
      </Suspense>
      <Suspense fallback={<p className="text-muted-foreground px-1 text-sm">Finding what is on sale…</p>}>
        <Results searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function RefundHero() {
  // Read when the page is asked for, never while the app is built.
  await connection();
  return <Hero days={(await getPlatformSetting('rules')).refundDays} />;
}

function Hero({ days }: { days: number | null }) {
  return (
    <Welcome
      plain
      scene="university"
      eyebrow="Courses, tests and test series"
      title="Learn from teachers across India"
      text={
        days === null
          ? 'Prices include GST.'
          : `Prices include GST. Your money back within ${days} days if a course is not for you.`
      }
    >
      <Form
        action="/explore"
        className="bg-card ring-input focus-within:ring-ring flex h-14 w-full max-w-[35rem] items-center gap-2 rounded-full pr-2 pl-4 ring-1"
      >
        <MagnifyingGlassIcon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
        <label htmlFor="explore-q" className="sr-only">
          Search courses
        </label>
        <input
          id="explore-q"
          type="search"
          name="q"
          maxLength={80}
          enterKeyHint="search"
          placeholder="Search by name, like organic chemistry"
          className="placeholder:text-muted-foreground h-10 min-w-0 flex-1 bg-transparent text-base outline-none sm:text-[0.9375rem]"
        />
        <Button type="submit" className="h-10 rounded-full px-4.5 text-[0.9375rem]">
          Search
        </Button>
      </Form>
    </Welcome>
  );
}

async function Results({ searchParams }: Pick<PageProps<'/explore'>, 'searchParams'>) {
  const { q, order, page } = Search.parse(await searchParams);
  const found = await getMarketplace({ q, order, page });
  if (!found.open) return <EmptyState text="Courses open for sale soon." />;
  const query = { ...(q && { q }), ...(order === 'rated' && { order }) };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 px-1">
        <p className="text-[0.9375rem] tabular-nums">
          <span className="font-semibold">{found.total}</span>{' '}
          <span className="text-muted-foreground">{q ? `found for “${q}”` : 'on sale'}</span>
        </p>
        {!q && <OrderChoice order={order} />}
      </div>
      {found.rows.length === 0 ? (
        <EmptyState
          text={
            q
              ? `No courses match “${q}”. Try fewer words.`
              : order === 'rated'
                ? 'No course has five ratings yet. Choose Newest to see everything on sale.'
                : 'Courses will appear here as teachers put them on sale.'
          }
        />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4 lg:gap-4.5">
          {found.rows.map((card) => (
            <li key={card.id} className="grid min-w-0">
              <ListingCard card={card} href={`/explore/go/${card.id}`} by={card.workspace.name} outside />
            </li>
          ))}
        </ul>
      )}
      {found.total > MARKET_PAGE && (
        <PageNav
          shown={found.rows.length}
          total={found.total}
          page={page}
          pageSize={MARKET_PAGE}
          query={query}
          path="/explore"
        />
      )}
      <p className="text-muted-foreground px-1 text-[0.8125rem] max-sm:hidden">How courses are ordered: {HOW}</p>
      <details className="text-muted-foreground group px-1 text-[0.8125rem] sm:hidden">
        <summary className="text-foreground flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-semibold">
          How courses are ordered
          <CaretDownIcon aria-hidden="true" className="size-3.5 group-open:rotate-180" />
        </summary>
        <p className="mt-1">{HOW.charAt(0).toUpperCase() + HOW.slice(1)}</p>
      </details>
    </>
  );
}
