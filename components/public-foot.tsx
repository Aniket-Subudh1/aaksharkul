import type { ReactNode } from 'react';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { BRAND } from '@/lib/schemas/common';

const LEGAL = [
  ['Terms of use', '/legal/terms'],
  ['Teacher terms', '/legal/teachers'],
  ['Refunds', '/legal/refunds'],
  ['Privacy', '/legal/privacy'],
  ['Contact', '/legal/contact'],
] as const;

// M21 (STO-13; E-Commerce Rules, rule 5): the foot of every public page says who sells, and links the five legal
// pages. They are the main site's: at a workspace's address `origin` is the main site, and the workspace's own
// pieces (Report this page, Powered by) stand before and after.
export async function PublicFoot({
  origin = '',
  withAddress = false,
  before,
  after,
}: {
  origin?: string;
  withAddress?: boolean;
  before?: ReactNode;
  after?: ReactNode;
}) {
  const seller = await getPlatformSetting('seller');
  const name = seller.legalName || BRAND.legal;
  return (
    <footer className="text-muted-foreground flex flex-wrap items-center gap-x-4.5 gap-y-0.5 px-1 pt-1.5 text-[0.8125rem]">
      {before}
      <span className="mr-auto max-sm:basis-full">
        Sold by {name}
        {withAddress && (
          <>
            <span className="max-sm:hidden">{seller.address && `, ${seller.address}`}</span> · Prices include GST
          </>
        )}
      </span>
      {LEGAL.map(([label, path]) => (
        <a
          key={path}
          href={`${origin}${path}`}
          className="text-brand-ink inline-flex min-h-6 items-center font-medium whitespace-nowrap underline underline-offset-2"
        >
          {label}
        </a>
      ))}
      {after}
    </footer>
  );
}
