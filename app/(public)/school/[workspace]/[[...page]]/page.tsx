import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { EnvelopeSimpleIcon, WhatsappLogoIcon } from '@phosphor-icons/react/ssr';
import { PageNav } from '@/components/data-table';
import { ListingCard } from '@/components/listing-card';
import { Welcome } from '@/components/welcome';
import { getWorkspaceStore, MARKET_PAGE } from '@/lib/data/store-public';

export const generateStaticParams = () => [{ workspace: '_', page: [] }];

// M21 §7.1 (STO-02; the look approved on 27 Dec 2026): what a workspace sells, at its own address, for someone who is
// not signed in. A workspace with nothing on sale opens on its sign-in, as before. The page number is part of the
// path (`proxy.ts` puts `?page=` there), so each page is kept once for everyone.
export default function SchoolPage({ params }: PageProps<'/school/[workspace]/[[...page]]'>) {
  return (
    <Suspense>
      <OnSale params={params} />
    </Suspense>
  );
}

async function OnSale({ params }: Pick<PageProps<'/school/[workspace]/[[...page]]'>, 'params'>) {
  const { workspace: slug, page: [given, ...more] = [] } = await params;
  const page = given === undefined ? 1 : /^[1-9]\d{0,3}$/.test(given) && more.length === 0 ? Number(given) : null;
  const found = page === null ? null : await getWorkspaceStore(slug, page);
  if (!found || page === null || found.total === 0) redirect('/login');
  if (found.rows.length === 0) redirect('/');
  const { kind, brand } = found.workspace;
  return (
    <>
      <Welcome
        plain
        scene={kind}
        name={brand.name}
        eyebrow="On Aaksharkul"
        title={brand.name}
        text={`${found.total} ${found.total === 1 ? 'course or test' : 'courses and tests'} on sale. Prices include GST.`}
      >
        {brand.email && (
          <a
            href={`mailto:${brand.email}`}
            className="text-welcome-ink inline-flex min-h-11 items-center gap-2 text-sm"
          >
            <EnvelopeSimpleIcon aria-hidden="true" className="size-4" />
            {brand.email}
          </a>
        )}
        {brand.whatsapp && (
          <a
            href={`https://wa.me/${brand.whatsapp.replace(/\D/g, '')}`}
            rel="noreferrer"
            className="text-welcome-ink inline-flex min-h-11 items-center gap-2 text-sm"
          >
            <WhatsappLogoIcon aria-hidden="true" className="size-4" />
            WhatsApp {brand.whatsapp}
          </a>
        )}
      </Welcome>
      <ul className="grid gap-2 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4 lg:gap-4.5">
        {found.rows.map((card) => (
          <li key={card.id} className="grid min-w-0">
            <ListingCard card={card} href={`/c/${card.slug}`} />
          </li>
        ))}
      </ul>
      {found.total > MARKET_PAGE && (
        <PageNav shown={found.rows.length} total={found.total} page={page} pageSize={MARKET_PAGE} query={{}} path="/" />
      )}
    </>
  );
}
