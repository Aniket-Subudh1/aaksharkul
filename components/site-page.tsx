import type { ReactNode } from 'react';
import Link from 'next/link';
import { EnvelopeSimpleIcon, MapPinIcon, PhoneIcon, StarIcon, WhatsappLogoIcon } from '@phosphor-icons/react/ssr';
import { ListingCard } from '@/components/listing-card';
import { SchoolArt } from '@/components/school-art';
import { cn } from '@/lib/cn';
import type { PublicReview, StoreCard } from '@/lib/data/store-public';
import { brandTones, textOn } from '@/lib/domain/brand';
import { initials } from '@/lib/format';
import type { WorkspaceKind } from '@/lib/schemas/modules';
import type { SectionKey, SiteConfig, SiteTemplate } from '@/lib/schemas/sites';

// M25 (SIT-04): a workspace's landing page, in one of three templates. It holds no data of its own: the address shows
// it with what is published, and the editor's preview with the draft, so the two cannot differ. Everything on it is
// text its workspace typed and pictures it chose; a link is one we build.
export type SitePageProps = {
  name: string;
  kind: WorkspaceKind;
  config: SiteConfig;
  // The chosen pages on sale, and the reviews its Reviews section shows.
  cards: StoreCard[];
  reviews: PublicReview[];
  // Where a picture is read from, by its key: the published page's own route, or the editor's for a draft.
  picture: (key: string) => string;
  // How many things the workspace has on sale: with more than the page shows, its Courses section leads to them all.
  onSale: number;
  // In the editor's frame the page is only looked at: nothing it links to is loaded ahead.
  preview?: boolean;
};

// What differs between the templates beyond the welcome: how a section's heading is set, and where a section stands
// on a band of colour instead of the page.
const LOOK: Record<SiteTemplate, { heading: string; band: Partial<Record<SectionKey, string>> }> = {
  simple: { heading: 'text-[1.375rem] font-semibold tracking-[-0.03em]', band: {} },
  bold: {
    heading: 'text-[1.75rem] leading-[1.05] font-bold tracking-[-0.045em] sm:text-[2.25rem]',
    band: {
      about: 'bg-brand-soft rounded-[1.75rem] px-5 py-6 sm:px-10 sm:py-9',
      teachers: 'rounded-[1.75rem] bg-(--site-second) px-5 py-6 text-(--site-on-second) sm:px-10 sm:py-9',
    },
  },
  academy: { heading: 'text-[1.5rem] font-semibold tracking-[-0.035em]', band: {} },
};

export function SitePage({ name, kind, config, cards, reviews, picture, onSale, preview = false }: SitePageProps) {
  const { template, colours, sections } = config;
  const tones = brandTones(colours.main);
  // The workspace's two colours, as the page's own: every part below reads them by name. Both are `#RRGGBB`, checked
  // where a page is saved (`SiteConfig`).
  const colour = [
    `--brand:${colours.main}`,
    `--brand-soft:${tones.soft}`,
    `--brand-ink:${tones.ink}`,
    `--welcome:color-mix(in oklab, ${colours.main} 28%, white)`,
    `--welcome-ink:color-mix(in oklab, ${tones.ink} 55%, black)`,
    `--site-on-main:${textOn(colours.main)}`,
    `--site-second:${colours.second}`,
    `--site-on-second:${textOn(colours.second)}`,
  ].join(';');
  const shown: Record<SectionKey, boolean> = {
    welcome: sections.welcome.on,
    courses: sections.courses.on && cards.length > 0,
    about: sections.about.on && (sections.about.text !== '' || sections.about.picture !== null),
    teachers: sections.teachers.on && sections.teachers.people.length > 0,
    reviews: sections.reviews.on && reviews.length > 0,
    questions: sections.questions.on && sections.questions.items.length > 0,
    contact:
      sections.contact.on &&
      [sections.contact.email, sections.contact.phone, sections.contact.whatsapp, sections.contact.address].some(
        Boolean,
      ),
  };
  const look = LOOK[template];
  const block = (key: SectionKey, heading: string, children: ReactNode) => (
    <section key={key} id={key} className={cn('grid scroll-mt-4 gap-4 sm:gap-5', look.band[key])}>
      <h2 className={cn('flex items-center gap-3 text-balance', look.heading)}>
        {template === 'academy' && <span aria-hidden="true" className="bg-brand size-2 shrink-0 rounded-full" />}
        {heading}
        {template === 'academy' && <span aria-hidden="true" className="bg-border h-px min-w-6 flex-1" />}
      </h2>
      {children}
    </section>
  );
  const parts: Record<SectionKey, () => ReactNode> = {
    welcome: () => (
      <Welcome
        key="welcome"
        template={template}
        kind={kind}
        name={name}
        welcome={sections.welcome}
        to={shown.courses ? '#courses' : '/login'}
        picture={picture}
      />
    ),
    courses: () =>
      block(
        'courses',
        sections.courses.heading || 'Courses',
        <>
          <ul className="grid gap-2 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4 lg:gap-4.5">
            {cards.map((card) => (
              <li key={card.id} className="grid min-w-0">
                <ListingCard card={card} href={`/c/${card.slug}`} outside={preview} />
              </li>
            ))}
          </ul>
          {onSale > cards.length && (
            <Link
              href="/?page=1"
              prefetch={false}
              className="text-brand-ink inline-flex min-h-11 items-center text-base font-semibold hover:underline"
            >
              See all {onSale} on sale
            </Link>
          )}
        </>,
      ),
    about: () =>
      block(
        'about',
        sections.about.heading || 'About us',
        <div
          className={cn(
            'grid items-start gap-5',
            sections.about.picture && 'sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]',
          )}
        >
          <div
            className={cn(
              'grid gap-3 text-base leading-relaxed',
              template === 'bold' && 'text-lg leading-snug font-medium tracking-[-0.01em] sm:text-[1.375rem]',
            )}
          >
            {sections.about.text
              .split(/\n\s*\n/)
              .filter((paragraph) => paragraph.trim() !== '')
              .map((paragraph, i) => (
                <p key={i} className="whitespace-pre-line">
                  {paragraph.trim()}
                </p>
              ))}
          </div>
          {sections.about.picture && (
            // eslint-disable-next-line @next/next/no-img-element -- a redirect to storage; next/image would proxy the bytes
            <img
              src={picture(sections.about.picture)}
              alt=""
              loading="lazy"
              className="aspect-[16/9] w-full rounded-3xl object-cover"
            />
          )}
        </div>,
      ),
    teachers: () =>
      block(
        'teachers',
        sections.teachers.heading || 'Teachers',
        <ul className="grid gap-x-4 gap-y-4 min-[30rem]:grid-cols-2 sm:grid-cols-3 sm:gap-y-5 lg:grid-cols-4">
          {sections.teachers.people.map((person, i) => (
            <li key={i} className="flex min-w-0 items-center gap-3">
              {person.photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- a redirect to storage; next/image would proxy the bytes
                <img
                  src={picture(person.photo)}
                  alt=""
                  loading="lazy"
                  className="size-14 shrink-0 rounded-full object-cover"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="bg-brand-soft text-brand-ink grid size-14 shrink-0 place-items-center rounded-full text-base font-semibold"
                >
                  {initials(person.name)}
                </span>
              )}
              <span className="grid min-w-0 gap-0.5">
                <span className="truncate text-base font-semibold">{person.name}</span>
                {person.line && <span className="line-clamp-2 text-sm leading-snug opacity-80">{person.line}</span>}
              </span>
            </li>
          ))}
        </ul>,
      ),
    reviews: () =>
      block(
        'reviews',
        sections.reviews.heading || 'What learners say',
        <ul className="grid gap-2.5 sm:grid-cols-3 sm:gap-3.5">
          {reviews.map((review) => (
            <li key={review.id} className="surface grid content-start gap-2 rounded-3xl p-4">
              <span className="text-brand-ink flex gap-0.5" role="img" aria-label={`${review.rating} of 5 stars`}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <StarIcon
                    key={star}
                    aria-hidden="true"
                    weight={star <= review.rating ? 'fill' : 'regular'}
                    className="size-4"
                  />
                ))}
              </span>
              {review.text && <p className="line-clamp-5 text-base leading-normal">{review.text}</p>}
              <p className="text-muted-foreground text-sm font-medium">{review.name}</p>
            </li>
          ))}
        </ul>,
      ),
    questions: () =>
      block(
        'questions',
        sections.questions.heading || 'Questions',
        <ul className={cn('grid gap-2', template === 'academy' && 'sm:grid-cols-2 sm:items-start')}>
          {sections.questions.items.map((item, i) => (
            <li key={i}>
              <details className="surface group/q rounded-2xl px-4">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2.5 text-base font-semibold [&::-webkit-details-marker]:hidden">
                  {item.question}
                  <span
                    aria-hidden="true"
                    className="text-muted-foreground text-xl leading-none group-open/q:rotate-45"
                  >
                    +
                  </span>
                </summary>
                <p className="pb-4 text-base leading-relaxed whitespace-pre-line">{item.answer}</p>
              </details>
            </li>
          ))}
        </ul>,
      ),
    contact: () =>
      block(
        'contact',
        'Contact',
        <ul className="surface grid gap-x-6 gap-y-1 rounded-3xl px-4 py-2 sm:grid-cols-2">
          {sections.contact.email && (
            <Reach
              href={`mailto:${sections.contact.email}`}
              icon={<EnvelopeSimpleIcon aria-hidden="true" className="size-5" />}
            >
              {sections.contact.email}
            </Reach>
          )}
          {sections.contact.phone && (
            <Reach href={`tel:${sections.contact.phone}`} icon={<PhoneIcon aria-hidden="true" className="size-5" />}>
              {spaced(sections.contact.phone)}
            </Reach>
          )}
          {sections.contact.whatsapp && (
            <Reach
              href={`https://wa.me/${sections.contact.whatsapp.replace(/\D/g, '')}`}
              icon={<WhatsappLogoIcon aria-hidden="true" className="size-5" />}
            >
              WhatsApp {spaced(sections.contact.whatsapp)}
            </Reach>
          )}
          {sections.contact.address && (
            <li className="flex min-h-11 items-start gap-2.5 py-2.5 text-base sm:col-span-2">
              <MapPinIcon aria-hidden="true" className="text-brand-ink mt-0.5 size-5 shrink-0" />
              <span className="whitespace-pre-line">{sections.contact.address}</span>
            </li>
          )}
        </ul>,
      ),
  };
  return (
    <div data-site={template} className="site-page flex flex-col gap-7 sm:gap-10">
      <style>{`.site-page{${colour}}`}</style>
      {!shown.welcome && <h1 className="sr-only">{name}</h1>}
      {config.order.filter((key) => shown[key]).map((key) => parts[key]())}
    </div>
  );
}

// +91 98765 43210, as a number is read.
const spaced = (mobile: string) => mobile.replace(/^(\+91)(\d{5})(\d{5})$/, '$1 $2 $3');

function Reach({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  return (
    <li className="min-w-0">
      <a href={href} rel="noreferrer" className="flex min-h-11 items-center gap-2.5 text-base hover:underline">
        <span className="text-brand-ink shrink-0">{icon}</span>
        <span className="truncate">{children}</span>
      </a>
    </li>
  );
}

// The top of the page. Simple: the words beside the picture, on a tint of the workspace's colour, as the workspace's
// own pages open. Bold: large words on the colour itself. Academy: the words in the middle, the picture under them.
function Welcome({
  template,
  kind,
  name,
  welcome,
  to,
  picture,
}: {
  template: SiteTemplate;
  kind: WorkspaceKind;
  name: string;
  welcome: SiteConfig['sections']['welcome'];
  to: string;
  picture: (key: string) => string;
}) {
  const headline = welcome.headline || name;
  const button = welcome.button && (
    <a
      href={to}
      className={cn(
        'inline-flex h-12 items-center rounded-full px-6 text-base font-semibold',
        template === 'bold' ? 'bg-(--site-second) text-(--site-on-second)' : 'bg-brand text-(--site-on-main)',
      )}
    >
      {welcome.button}
    </a>
  );
  const shot = welcome.picture && (
    // eslint-disable-next-line @next/next/no-img-element -- a redirect to storage; next/image would proxy the bytes
    <img
      src={picture(welcome.picture)}
      alt=""
      fetchPriority="high"
      className={cn(
        'w-full object-cover',
        template === 'academy' ? 'aspect-[21/9] rounded-[1.75rem]' : 'aspect-[16/10] rounded-3xl',
        template === 'bold' && 'relative rotate-1',
      )}
    />
  );
  if (template === 'academy') {
    return (
      <section className="grid gap-6 sm:gap-8">
        <div className="mx-auto grid max-w-3xl justify-items-center gap-3.5 px-2 pt-4 text-center sm:pt-8">
          <p className="surface text-muted-foreground inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-sm font-medium">
            <span aria-hidden="true" className="bg-brand size-2 rounded-full" />
            {name}
          </p>
          <h1 className="text-[2.125rem] leading-[1.04] font-semibold tracking-[-0.05em] text-balance sm:text-[3.5rem]">
            {headline}
          </h1>
          {welcome.line && (
            <p className="text-muted-foreground max-w-xl text-base leading-normal sm:text-lg">{welcome.line}</p>
          )}
          {button && <div className="mt-1.5">{button}</div>}
        </div>
        {shot}
      </section>
    );
  }
  const bold = template === 'bold';
  return (
    <section
      className={cn(
        'relative isolate grid items-center gap-6 overflow-hidden rounded-[1.75rem] px-5 py-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] sm:gap-8 sm:px-9 sm:py-9',
        bold ? 'bg-brand text-(--site-on-main)' : 'bg-welcome',
      )}
    >
      <div className="grid justify-items-start gap-3">
        <h1
          className={cn(
            'text-balance',
            bold
              ? 'text-[2.5rem] leading-[0.98] font-bold tracking-[-0.055em] sm:text-[4rem]'
              : 'text-[2rem] leading-[1.06] font-semibold tracking-[-0.045em] sm:text-[2.75rem]',
          )}
        >
          {headline}
        </h1>
        {welcome.line && (
          <p className={cn('max-w-xl text-base leading-normal sm:text-lg', !bold && 'text-welcome-ink')}>
            {welcome.line}
          </p>
        )}
        {button && <div className="mt-2">{button}</div>}
      </div>
      {shot ? (
        <div className="relative">
          {bold && (
            <span aria-hidden="true" className="absolute inset-0 -rotate-3 rounded-3xl bg-(--site-second) opacity-25" />
          )}
          {shot}
        </div>
      ) : (
        !bold && (
          <SchoolArt
            scene={kind}
            name={name}
            sizes="(min-width: 1024px) 30rem, 22rem"
            className="-my-10 max-sm:hidden"
          />
        )
      )}
    </section>
  );
}
