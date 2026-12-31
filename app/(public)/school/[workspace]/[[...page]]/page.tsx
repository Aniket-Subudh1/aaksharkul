import { Suspense } from 'react';
import type { Metadata } from 'next';
import { permanentRedirect, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { EnvelopeSimpleIcon, WhatsappLogoIcon } from '@phosphor-icons/react/ssr';
import { PageNav } from '@/components/data-table';
import { ListingCard } from '@/components/listing-card';
import { Welcome } from '@/components/welcome';
import { workspaceUrl } from '@/lib/auth/address';
import { schoolOf, slugAt } from '@/lib/auth/host';
import { getWorkspaceStore, MARKET_PAGE } from '@/lib/data/store-public';
import { schoolWords, shareTags } from '@/lib/domain/sites';

type Asked = Pick<PageProps<'/school/[workspace]/[[...page]]'>, 'params'>['params'];

// Where the workspace is asked for (its address's name or its own domain), and which page of what it sells: none for
// a path that names no page.
async function asked(params: Asked) {
  const { workspace: at, page: [given, ...more] = [] } = await params;
  const page = given === undefined ? 1 : /^[1-9]\d{0,3}$/.test(given) && more.length === 0 ? Number(given) : null;
  return { at, page };
}

// M25 (SIT-05): what a link to this page shows where it is shared, and what a search engine reads of it. An address
// that sells nothing opens on its sign-in: a link to it still says whose it is (UX-35), never our name in its place.
export async function generateMetadata({ params }: { params: Asked }): Promise<Metadata> {
  const { at, page } = await asked(params);
  const found = page === null ? null : await getWorkspaceStore(at, page);
  if (!found || page === null || found.rows.length === 0) {
    // The workspace is read live here, not from what is kept: at the request, as the sign-in it leads to is.
    await connection();
    const slug = await slugAt(at);
    const school = slug ? await schoolOf(slug) : null;
    return school ? { title: school.name, description: `Sign in to ${school.name}.` } : {};
  }
  const { name, logo } = found.workspace.brand;
  return shareTags({
    ...schoolWords(name, found.total),
    at: workspaceUrl(found.workspace, page === 1 ? '/' : `/?page=${page}`),
    site: name,
    picture: 'key' in logo ? { url: workspaceUrl(found.workspace, '/api/address/logo'), large: false } : null,
  });
}

// M21 §7.1 (STO-02; the look approved on 27 Dec 2026): what a workspace sells, at its own address, for someone who is
// not signed in. A workspace with nothing on sale opens on its sign-in, as before. The page number is part of the
// path (`proxy.ts` puts `?page=` there): nothing here depends on who asks.
export default function SchoolPage({ params }: PageProps<'/school/[workspace]/[[...page]]'>) {
  return (
    <Suspense>
      <OnSale params={params} />
    </Suspense>
  );
}

async function OnSale({ params }: { params: Asked }) {
  await connection();
  const { at, page } = await asked(params);
  const found = page === null ? null : await getWorkspaceStore(at, page);
  if (!found || page === null || found.total === 0) redirect('/login');
  // M25 (SIT-03): the address leads to the workspace's own domain while one is connected.
  if (found.workspace.domain && found.workspace.domain !== at) {
    permanentRedirect(workspaceUrl(found.workspace, page === 1 ? '/' : `/?page=${page}`));
  }
  if (found.rows.length === 0) redirect('/');
  const { kind, brand } = found.workspace;
  return (
    <>
      <Welcome
        plain
        scene={kind}
        name={brand.name}
        // M25 (SIT-06): a workspace with the add-on shows under its own name alone.
        eyebrow={found.workspace.ownName ? 'Welcome to' : 'On Aaksharkul'}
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
