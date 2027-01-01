import { Suspense } from 'react';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Lockup } from '@/components/lockup';
import { SitePage } from '@/components/site-page';
import { getSitePreview } from '@/lib/data/sites';

export const metadata: Metadata = { title: 'Preview of your site', robots: { index: false } };

// M25 (SIT-04): the draft as the page it would be, for the frame in the landing page's editor: the same parts the
// address shows, with the draft's own pictures. Nothing in it can be pressed: it is there to be looked at.
export default function SitePreviewPage() {
  return (
    <Suspense>
      <Draft />
    </Suspense>
  );
}

async function Draft() {
  await connection();
  const { workspace, config, cards, reviews, onSale } = await getSitePreview();
  return (
    <div
      inert
      className="mx-auto flex min-h-dvh w-full max-w-[80rem] flex-col gap-2.5 px-3 pt-3 pb-5 sm:gap-3.5 sm:px-6 sm:pt-4.5 sm:pb-7 lg:gap-4.5"
    >
      <header className="surface flex h-16 items-center gap-2.5 rounded-3xl pr-3 pl-4">
        <span className="flex min-w-0 items-center gap-2.5">
          <Lockup
            school={{
              name: workspace.name,
              kind: workspace.kind,
              logo: workspace.logoKey ? `/api/files/${workspace.logoKey}` : null,
            }}
            markClassName="size-9.5"
            nameClassName="truncate text-base font-bold"
          />
        </span>
        <span className="border-input ml-auto inline-flex h-10 items-center rounded-full border px-4.5 text-[0.9375rem] font-medium">
          Sign in
        </span>
      </header>
      <main className="flex flex-1 flex-col gap-2.5 sm:gap-3.5 lg:gap-4.5">
        <SitePage
          name={workspace.name}
          kind={workspace.kind}
          config={config}
          cards={cards}
          reviews={reviews}
          picture={(key) => `/api/files/${key}`}
          onSale={onSale}
          preview
        />
      </main>
    </div>
  );
}
