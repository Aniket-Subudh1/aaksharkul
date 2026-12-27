import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeftIcon } from '@phosphor-icons/react/ssr';
import { Selling } from '@/components/selling';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Selling' };

// M21 (STO-15, J1 step 9): the page that sells a test on its own, for whoever runs it and may sell.
export default async function TestSellingPage({ params, searchParams }: PageProps<'/tests/[aid]/selling'>) {
  const [{ aid }, { reviews }] = await Promise.all([params, searchParams]);
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2">
        <Link href={`/tests/${aid}/edit`}>
          <ArrowLeftIcon /> Back to the test
        </Link>
      </Button>
      <Selling item="test" id={aid} base={`/tests/${aid}/selling`} asked={reviews} />
    </>
  );
}
