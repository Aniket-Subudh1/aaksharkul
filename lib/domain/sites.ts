import type { SaleItem } from '@/lib/schemas/store';

// M25 (SIT-05): what a link to a public page carries where it is shared and for a search engine: its title and
// description, the one address the page is known by, and its picture. A cover is shown large; a logo is not.
type ShareTags = {
  title: string;
  description: string;
  alternates: { canonical: string };
  openGraph: { type: 'website'; url: string; siteName: string; title: string; description: string; images?: string[] };
  twitter: { card: 'summary' | 'summary_large_image' };
};

export function shareTags(page: {
  title: string;
  description: string;
  at: string;
  site: string;
  picture?: { url: string; large: boolean } | null;
}): ShareTags {
  const { title, description, at, site, picture } = page;
  return {
    title,
    description,
    alternates: { canonical: at },
    openGraph: {
      type: 'website',
      url: at,
      siteName: site,
      title,
      description,
      ...(picture && { images: [picture.url] }),
    },
    twitter: { card: picture?.large ? 'summary_large_image' : 'summary' },
  };
}

const A: Record<SaleItem, string> = { course: 'A course', test: 'A test', series: 'A test series' };

// What a page that sells says of itself: its own summary, or what it is, whose, and its price as the page shows it.
export function saleWords(sale: { item: SaleItem; title: string; summary: string; price: string; workspace: string }): {
  title: string;
  description: string;
} {
  return {
    title: `${sale.title} · ${sale.workspace}`,
    description: sale.summary || `${A[sale.item]} by ${sale.workspace}. ${sale.price}.`,
  };
}

// What a workspace's own page says of itself.
export function schoolWords(workspace: string, total: number): { title: string; description: string } {
  const things = total === 1 ? 'course or test' : 'courses and tests';
  return { title: workspace, description: `${total} ${things} on sale at ${workspace}. Prices include GST.` };
}
