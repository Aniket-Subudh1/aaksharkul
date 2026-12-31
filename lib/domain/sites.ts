// M25 (SIT-05): what a link to a public page carries where it is shared and for a search engine: its title and
// description, the one address the page is known by, and its picture. A cover is shown large; a logo is not.
export type SharePicture = { url: string; large: boolean };

export type ShareTags = {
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
  picture?: SharePicture | null;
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
