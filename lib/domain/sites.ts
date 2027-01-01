import { normalizeHost } from '@/lib/domain/hosts';
import { BRAND } from '@/lib/schemas/common';
import { SITE_LIMITS, SITE_SECTIONS, type SiteConfig } from '@/lib/schemas/sites';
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

// M25 (SIT-02): what someone typed for their own domain, as a host name, or why it cannot be one. An address pasted with
// `https://` and a path is read as its host. Whether it is a domain's main name is for the lookup: no list of public
// suffixes is kept here.
const EXAMPLE = 'Enter a domain like learn.yourschool.com.';
export type DomainTyped = { ok: true; host: string } | { ok: false; message: string };

export function checkOwnDomain(raw: string, mainHost: string, siteDomain: string): DomainTyped {
  const typed = raw.trim();
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `http://${typed}`;
  const host = URL.canParse(address) ? normalizeHost(new URL(address).hostname) : null;
  if (!host || !host.includes('.') || /^[\d.]+$/.test(host)) return { ok: false, message: EXAMPLE };
  const ours = [mainHost, siteDomain].some((name) => host === name || host.endsWith(`.${name}`));
  if (ours) return { ok: false, message: `This address belongs to ${BRAND.product}. Use your own domain.` };
  return { ok: true, host };
}

// The name a domain's record must point to: made for one request alone, two levels under the site domain, where no
// workspace's address can be.
export const connectName = (token: string, siteDomain: string): string => `${token}.connect.${siteDomain}`;

// What the public DNS says of a domain, set against the name it should point to.
export type RecordFound =
  | { kind: 'right' }
  | { kind: 'none' }
  | { kind: 'elsewhere'; target: string }
  | { kind: 'hidden' }
  | { kind: 'main' }
  | { kind: 'silent' };

// `silent`: the domain's own DNS gave no answer at all, while ours did.
export function recordFound(
  lookup: { cname: string | null; addresses: number; main: boolean; silent: boolean },
  expected: string,
): RecordFound {
  if (lookup.cname === expected) return { kind: 'right' };
  if (lookup.cname) return { kind: 'elsewhere', target: lookup.cname };
  if (lookup.silent) return { kind: 'silent' };
  if (lookup.main) return { kind: 'main' };
  return lookup.addresses > 0 ? { kind: 'hidden' } : { kind: 'none' };
}

// The same, in the words the domain's owner reads (J4). Null when the record is right.
export function recordProblem(host: string, expected: string, found: RecordFound): string | null {
  switch (found.kind) {
    case 'right':
      return null;
    case 'none':
      return `We have not found a record for ${host} yet. A new record can take up to an hour to show.`;
    case 'elsewhere':
      return `${host} points to ${found.target}, not to ${expected}.`;
    case 'main':
      return `${host} is the main name of the domain. Use a name under it, like www.${host}.`;
    case 'hidden':
      return `${host} has an address of its own, not the record we asked for. If your provider can hide a record, as Cloudflare does, switch it to "DNS only".`;
    case 'silent':
      return `The DNS of ${host} gives no answer. Ask whoever keeps your domain’s records to look at it.`;
  }
}

// A connected domain after a night's check: after `SITE_LIMITS.nights` failed nights running it is disconnected.
export function nextDomainState(failures: number, passed: boolean): { status: 'active' | 'waiting'; failures: number } {
  if (passed) return { status: 'active', failures: 0 };
  return failures + 1 >= SITE_LIMITS.nights
    ? { status: 'waiting', failures: 0 }
    : { status: 'active', failures: failures + 1 };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// When to look again for a record that is not there or not right: every ten minutes in the first hour of waiting, then
// every hour; never once the wait is over, which gives the domain up.
export function nextLookMs(waitedMs: number): number | null {
  if (waitedMs >= SITE_LIMITS.waitHours * HOUR) return null;
  return waitedMs < HOUR ? 10 * MINUTE : HOUR;
}

// SIT-01: the Owner is told fourteen days and one day before the add-on's last paid day. Both are IST days.
export function addonReminder(today: string, paidUntil: string): 14 | 1 | null {
  const days = Math.round((Date.parse(`${paidUntil}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
  return days === 14 || days === 1 ? days : null;
}

// M25 (SIT-04): the landing page a workspace starts from, so that Publish site works before anything is typed. Welcome
// is shown; what it sells is shown when it sells something (`listingIds`: its pages on sale, newest first); the other
// sections wait, switched off, under headings it can keep.
export function defaultSiteConfig(workspace: string, listingIds: readonly string[]): SiteConfig {
  const sells = listingIds.length > 0;
  return {
    template: 'simple',
    colours: { main: '#FF812E', second: '#1E1E1E' },
    order: [...SITE_SECTIONS],
    sections: {
      welcome: {
        on: true,
        headline: workspace.slice(0, SITE_LIMITS.headline),
        line: `${sells ? 'Courses by' : 'Welcome to'} ${workspace}`.slice(0, SITE_LIMITS.line),
        button: sells ? 'See courses' : 'Sign in',
        picture: null,
      },
      courses: { on: sells, heading: 'Courses', listingIds: listingIds.slice(0, SITE_LIMITS.listings) },
      about: { on: false, heading: 'About us', text: '', picture: null },
      teachers: { on: false, heading: 'Teachers', people: [] },
      reviews: { on: false, heading: 'What learners say' },
      questions: { on: false, heading: 'Questions', items: [] },
      contact: { on: false, email: '', phone: '', whatsapp: '', address: '' },
    },
    seo: { title: '', description: '', picture: null },
  };
}

// A text cut to `max` characters at the end of a word, for a description a reader sees whole.
function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : cut.slice(0, max)).trimEnd();
}

// What a link to the landing page says of it: the title and description its workspace gave, else the workspace's name
// and its Welcome line.
export function siteWords(config: SiteConfig, workspace: string): { title: string; description: string } {
  const { seo, sections } = config;
  return {
    title: seo.title || workspace,
    description:
      seo.description || cutAtWord(sections.welcome.line || `Welcome to ${workspace}`, SITE_LIMITS.seoDescription),
  };
}

// The picture of a shared link: the one chosen for it, else the Welcome picture. Null: the caller shows the logo.
export const sitePicture = (config: SiteConfig): string | null => config.seo.picture ?? config.sections.welcome.picture;

// Every picture a page uses, by its key: what a page may show is these and nothing else of the bucket.
export function sitePictures(config: SiteConfig): string[] {
  const { welcome, about, teachers } = config.sections;
  const keys = [welcome.picture, about.picture, config.seo.picture, ...teachers.people.map((person) => person.photo)];
  return [...new Set(keys.filter((key) => key !== null))];
}
