import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeftIcon } from '@phosphor-icons/react/ssr';
import { Selling } from '@/components/selling';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Selling' };

// M21 (STO-15, J1 step 9): the page that sells a test series, for whoever runs it and may sell.
export default async function SeriesSellingPage({
  params,
  searchParams,
}: PageProps<'/tests/series/[seriesId]/selling'>) {
  const [{ seriesId }, { reviews }] = await Promise.all([params, searchParams]);
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2">
        <Link href={`/tests/series/${seriesId}`}>
          <ArrowLeftIcon /> Back to the series
        </Link>
      </Button>
      <Selling item="series" id={seriesId} base={`/tests/series/${seriesId}/selling`} asked={reviews} />
    </>
  );
}
