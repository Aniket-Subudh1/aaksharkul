import { Suspense } from 'react';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import {
  BuildingsIcon,
  EnvelopeSimpleIcon,
  FileTextIcon,
  MapPinIcon,
  PhoneIcon,
  TagIcon,
  UserIcon,
} from '@phosphor-icons/react/ssr';
import { NewLink } from '@/components/new-link';
import { Button } from '@/components/ui/button';
import { Welcome } from '@/components/welcome';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { BRAND } from '@/lib/schemas/common';
import { ComplaintDialog } from './complaint-dialog';

export const metadata: Metadata = { title: 'Contact us' };

// M21 §7.1 (STO-13; the look approved on 27 Dec 2026): who sells, whom to complain to, and the way to complain.
// Both sections are read-only (UX-01); what is not yet filled in says so (the store is closed until it is).
export default function ContactPage() {
  return (
    <>
      <Welcome
        plain
        scene="institute"
        eyebrow="Help"
        title="Contact us"
        text="We acknowledge every complaint within 48 hours and resolve it within one month."
      >
        <Button asChild className="h-11 rounded-full px-5.5 text-[0.9375rem]">
          <NewLink href="?new=complaint">Raise a complaint</NewLink>
        </Button>
      </Welcome>
      <Suspense>
        <Details />
      </Suspense>
      <Suspense>
        <ComplaintDialog />
      </Suspense>
    </>
  );
}

async function Details() {
  // Read when the page is asked for, never while the app is built.
  await connection();
  const [seller, officer] = await Promise.all([getPlatformSetting('seller'), getPlatformSetting('grievance')]);
  const sections: [string, [typeof UserIcon, string, string][]][] = [
    [
      'Seller',
      [
        [BuildingsIcon, 'Legal name', seller.legalName || BRAND.legal],
        [MapPinIcon, 'Address', seller.address],
        [FileTextIcon, 'GSTIN', seller.gstin],
        [EnvelopeSimpleIcon, 'E-mail', seller.email],
        [PhoneIcon, 'Phone', seller.phone],
      ],
    ],
    [
      'Grievance officer',
      [
        [UserIcon, 'Name', officer.name],
        [TagIcon, 'Designation', officer.designation],
        [EnvelopeSimpleIcon, 'E-mail', officer.email],
        [PhoneIcon, 'Phone', officer.phone],
        [MapPinIcon, 'Address', officer.address],
      ],
    ],
  ];
  return sections.map(([title, facts]) => (
    <section key={title} className="surface rounded-[1.25rem] px-4 pt-4 pb-5 sm:px-5.5">
      <h2 className="text-[1.0625rem] font-semibold tracking-[-0.01em]">{title}</h2>
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:gap-2.5 lg:grid-cols-5">
        {facts.map(([Icon, label, value]) => (
          <div key={label} className="ring-border grid content-start gap-0.5 rounded-xl p-3 ring-1 sm:p-4">
            <span className="bg-brand-soft text-brand-ink mb-2 grid size-8.5 place-items-center rounded-lg max-sm:hidden">
              <Icon aria-hidden="true" className="size-4.5" />
            </span>
            <dt className="text-muted-foreground text-[0.8125rem]">{label}</dt>
            <dd className="text-[0.9375rem] font-semibold wrap-anywhere sm:text-base">
              {value || <span className="text-muted-foreground font-normal">Being added</span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  ));
}
