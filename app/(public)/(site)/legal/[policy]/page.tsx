import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RichTextView } from '@/components/rich-text-view';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { plainText } from '@/lib/domain/rich-text';
import { formatDate } from '@/lib/format';
import { BRAND, type RichTextDoc } from '@/lib/schemas/common';
import { POLICIES, type Policy } from '@/lib/schemas/store';

// A sample for the build: it names no policy, so nothing is read. A real one is made the first time it is asked for
// and kept until the policy is saved again.
export const generateStaticParams = () => [{ policy: '_' }];

const TITLE: Record<Policy, string> = {
  terms: 'Terms of use',
  teachers: 'Terms for teachers',
  refunds: 'Refund and cancellation policy',
  privacy: 'Privacy notice',
};
const isPolicy = (name: string): name is Policy => POLICIES.some((policy) => policy === name);

export async function generateMetadata({ params }: PageProps<'/legal/[policy]'>): Promise<Metadata> {
  const { policy } = await params;
  return isPolicy(policy) ? { title: TITLE[policy] } : {};
}

// M21 §7.1 (STO-13; the look approved on 27 Dec 2026): one of the four policies, as the superadmin wrote it.
export default function PolicyPage({ params }: PageProps<'/legal/[policy]'>) {
  return (
    <Suspense>
      <Written params={params} />
    </Suspense>
  );
}

type Part = { title: string; doc: RichTextDoc };

// The policy cut at its headings, so each part has a number and an address of its own on the page.
function partsOf(doc: RichTextDoc): { lead: RichTextDoc | null; parts: Part[] } {
  const parts: Part[] = [];
  const lead: RichTextDoc['content'] = [];
  for (const node of doc.content ?? []) {
    if (node.type === 'heading') {
      parts.push({ title: plainText({ type: 'doc', content: [node] }), doc: { type: 'doc', content: [] } });
    } else (parts.at(-1)?.doc.content ?? lead)?.push(node);
  }
  return { lead: lead && lead.length > 0 ? { type: 'doc', content: lead } : null, parts };
}

async function Written({ params }: Pick<PageProps<'/legal/[policy]'>, 'params'>) {
  const { policy } = await params;
  if (!isPolicy(policy)) notFound();
  const [policies, seller, rules] = await Promise.all([
    getPlatformSetting('policies'),
    getPlatformSetting('seller'),
    policy === 'refunds' ? getPlatformSetting('rules') : null,
  ]);
  const { doc, version, updatedAt } = policies[policy];
  if (!doc) {
    return (
      <section className="surface rounded-[1.75rem] px-5 py-6 sm:px-7.5">
        <h1 className="text-[1.875rem] leading-tight font-semibold tracking-[-0.045em] sm:text-[2.375rem]">
          {TITLE[policy]}
        </h1>
        <p className="text-muted-foreground mt-2">This page is being prepared.</p>
      </section>
    );
  }
  const { lead, parts } = partsOf(doc);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-7">
      {parts.length > 1 && (
        <nav aria-label="On this page" className="surface rounded-[1.25rem] px-2 py-3.5 max-lg:hidden">
          <p className="text-muted-foreground px-2.5 pb-2 text-[0.8125rem]">On this page</p>
          <ol>
            {parts.map((part, i) => (
              <li key={i}>
                <a
                  href={`#part-${i + 1}`}
                  className="hover:bg-accent flex min-h-9.5 items-center gap-3 rounded-xl px-2.5 py-1.5 text-[0.9375rem] font-medium"
                >
                  <span className="text-muted-foreground w-3 tabular-nums">{i + 1}</span>
                  {part.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      )}
      <article className="surface rounded-[1.75rem] px-5 py-6 sm:px-7.5 sm:py-7 lg:col-start-2">
        <span className="bg-muted inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold">
          Version {version}
        </span>
        <h1 className="mt-3 text-[1.875rem] leading-[1.05] font-semibold tracking-[-0.045em] text-balance sm:text-[2.375rem]">
          {TITLE[policy]}
        </h1>
        <p className="text-muted-foreground mt-2 text-[0.9375rem]">
          {updatedAt && `Updated ${formatDate(new Date(updatedAt))} · `}
          {seller.legalName || BRAND.legal}
        </p>
        {rules && (
          <dl className="mt-5 grid gap-2 sm:grid-cols-3 sm:gap-4">
            {[
              ['Refund window', `${rules.refundDays} ${rules.refundDays === 1 ? 'day' : 'days'}`],
              ['Money back in', '5 to 7 working days'],
              ['Goes back to', 'How you paid'],
            ].map(([label, value]) => (
              <div key={label} className="ring-border rounded-xl px-3.5 py-2.5 ring-1">
                <dt className="text-muted-foreground text-[0.8125rem]">{label}</dt>
                <dd className="text-[1.0625rem] font-semibold tracking-[-0.01em]">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="mt-6 grid gap-6">
          {lead && <RichTextView doc={lead} />}
          {parts.map((part, i) => (
            <section key={i} id={`part-${i + 1}`} className="grid scroll-mt-6 gap-2.5">
              <h2 className="flex gap-2.5 text-[1.1875rem] font-semibold tracking-[-0.01em]">
                <span className="text-muted-foreground font-normal tabular-nums">{i + 1}</span>
                {part.title}
              </h2>
              <RichTextView doc={part.doc} />
            </section>
          ))}
        </div>
      </article>
    </div>
  );
}
