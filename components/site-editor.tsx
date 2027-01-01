'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  CaretRightIcon,
  CircleNotchIcon,
  DotsThreeIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import { publishSite, saveSiteDraft, searchSiteListings, takeSiteOffline } from '@/app/(site-editor)/site/actions';
import { sendFile, toJpeg } from '@/components/file-upload';
import { WorkspaceTile } from '@/components/school-art';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/cn';
import type { SiteEditor as Opened } from '@/lib/data/sites';
import { TAB_WORKSPACE } from '@/lib/errors';
import { siteWords } from '@/lib/domain/sites';
import { Email } from '@/lib/schemas/auth';
import { formatDateTime } from '@/lib/format';
import { SITE_LIMITS, SITE_TEMPLATES, type SectionKey, type SiteConfig, type SiteTemplate } from '@/lib/schemas/sites';
import { UPLOAD_PURPOSES } from '@/lib/schemas/uploads';

// M25 (SIT-04, J5): the full-screen editor of a workspace's landing page (UX-06). At the left its parts, one open at a
// time; at the right the draft as the page it would be, at a computer's width or a phone's. Each change is saved as a
// draft a moment after it is made, and the preview then shows it; nothing reaches a visitor before Publish site.
type Part = 'template' | 'brand' | 'colours' | SectionKey | 'sharing';
const PART: Record<Part, string> = {
  template: 'Template',
  brand: 'Name and logo',
  colours: 'Colours',
  welcome: 'Welcome',
  courses: 'Courses',
  about: 'About',
  teachers: 'Teachers',
  reviews: 'Reviews',
  questions: 'Questions',
  contact: 'Contact',
  sharing: 'Search and sharing',
};
const TEMPLATE: Record<SiteTemplate, { name: string; says: string }> = {
  simple: { name: 'Simple', says: 'Your words beside a picture, on a light tint of your colour.' },
  bold: { name: 'Bold', says: 'Large words on your colour, and bands of colour down the page.' },
  academy: { name: 'Academy', says: 'Your words in the middle, the picture under them. Quiet.' },
};
type Saved = 'saved' | 'waiting' | 'saving' | 'failed';
type Chosen = Opened['chosen'];

export function SiteEditor({ editor, workspaceId }: { editor: Opened; workspaceId: string }) {
  const [config, setConfig] = useState(editor.config);
  const [saved, setSaved] = useState<Saved>('saved');
  // Why the last save failed; and why Publish site or Take site offline did, which is said whatever else stands.
  const [problem, setProblem] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [live, setLive] = useState({ on: editor.on, publishedAt: editor.publishedAt, changed: editor.changed });
  const [open, setOpen] = useState<Part | null>(null);
  const [device, setDevice] = useState<'computer' | 'phone'>('computer');
  const [peek, setPeek] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [chosen, setChosen] = useState<Chosen>(editor.chosen);
  const [undo, setUndo] = useState<{ said: string; back: (draft: SiteConfig) => void } | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  // The draft as it stands now, whatever render a change comes from: a picture arrives long after it was chosen.
  const latest = useRef(editor.config);
  const turn = useRef(0);
  const waiting = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The workspace this page was opened in goes with every call: after a switch in another tab it must not write into
  // the workspace its person went to.
  const here = { [TAB_WORKSPACE]: workspaceId };

  async function send(next: SiteConfig, mine: number) {
    waiting.current = false;
    setSaved('saving');
    // A call that never reaches us (no connection, a tab older than a deploy) is a failed save like any other.
    const result = await saveSiteDraft({ ...next, ...here }).catch(() => null);
    if (turn.current !== mine) return;
    setSaved(result?.ok ? 'saved' : 'failed');
    setProblem(result?.ok ? null : (result?.message ?? 'Not saved. Check your connection.'));
    if (!result?.ok) return;
    setLive((now) => ({ ...now, changed: true }));
    frame.current?.contentWindow?.location.reload();
  }
  // A change is kept here at once and sent 800 ms after the last one; only the newest answer says how it stands.
  function keep(next: SiteConfig) {
    latest.current = next;
    setConfig(next);
    setSaved('waiting');
    waiting.current = true;
    const mine = ++turn.current;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void send(next, mine), 800);
  }
  const change = (edit: (draft: SiteConfig) => void) => {
    const next = structuredClone(latest.current);
    edit(next);
    keep(next);
  };
  // UX-27: what was removed comes back for five seconds, and nothing else changes by it.
  function remove(said: string, edit: (draft: SiteConfig) => void, back: (draft: SiteConfig) => void) {
    const offer = { said, back };
    setUndo(offer);
    change(edit);
    setTimeout(() => setUndo((now) => (now === offer ? null : now)), 5_000);
  }
  // Leaving within the moment a change waits: it is sent on the way out. Closing the tab then asks first.
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => {
      if (waiting.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', ask);
    return () => {
      window.removeEventListener('beforeunload', ask);
      clearTimeout(timer.current);
      if (waiting.current) void saveSiteDraft({ ...latest.current, [TAB_WORKSPACE]: workspaceId });
    };
  }, [workspaceId]);

  const said = (result: Awaited<ReturnType<typeof publishSite>> | null, otherwise: string) =>
    result === null || result.ok || result.code === 'INTERNAL' ? otherwise : result.message;
  async function publish() {
    setBusy(true);
    const result = await publishSite(here).catch(() => null);
    setBusy(false);
    setRefused(result?.ok ? null : said(result, 'We could not publish your site. Try again in a minute.'));
    if (result?.ok) setLive({ on: true, publishedAt: result.data.publishedAt, changed: false });
  }
  async function offline() {
    setBusy(true);
    const result = await takeSiteOffline(here).catch(() => null);
    setBusy(false);
    setAsking(false);
    setRefused(result?.ok ? null : (result?.message ?? 'We could not take your site offline. Try again in a minute.'));
    if (result?.ok) setLive((now) => ({ ...now, on: false, changed: true }));
  }

  const wrong = refused ?? (saved === 'failed' ? problem : null);
  const state =
    wrong ??
    (saved !== 'saved'
      ? 'Saving…'
      : !live.on
        ? 'Saved · Not published'
        : live.changed
          ? 'Saved · Changes not published'
          : `Published ${live.publishedAt ? formatDateTime(live.publishedAt) : ''}`);
  const section = (key: SectionKey) => config.sections[key];
  const move = (key: SectionKey, by: -1 | 1) =>
    change((draft) => {
      const at = draft.order.indexOf(key);
      const other = draft.order[at + by];
      if (other === undefined) return;
      draft.order[at + by] = key;
      draft.order[at] = other;
    });

  return (
    <div className="bg-background flex h-dvh flex-col">
      <header className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 sm:px-4">
        <Button asChild variant="ghost" size="sm" className="-ml-1.5 gap-1.5 max-md:mr-auto">
          <Link href="/settings?section=site">
            <ArrowLeftIcon aria-hidden="true" className="size-4" />
            Settings
          </Link>
        </Button>
        <div className="grid min-w-0 flex-1 leading-tight max-md:order-last max-md:basis-full">
          <h1 className="truncate text-base font-semibold">Site</h1>
          <p role="status" className={cn('truncate text-sm', wrong ? 'text-destructive' : 'text-muted-foreground')}>
            {state}
          </p>
        </div>
        <RadioGroup
          aria-label="Preview as"
          value={device}
          onValueChange={(value) => setDevice(value === 'phone' ? 'phone' : 'computer')}
          className="hidden grid-flow-col gap-4 md:grid"
        >
          {(['computer', 'phone'] as const).map((kind) => (
            <label key={kind} className="flex min-h-9 items-center gap-2 text-sm font-medium">
              <RadioGroupItem value={kind} />
              {kind === 'computer' ? 'Computer' : 'Phone'}
            </label>
          ))}
        </RadioGroup>
        <Button variant="outline" size="sm" className="md:hidden" onClick={() => setPeek(true)}>
          Preview
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label="More">
              <DotsThreeIcon aria-hidden="true" weight="bold" className="size-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild disabled={!live.on}>
              <a href={editor.url} target="_blank" rel="noreferrer">
                Open site
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!live.on} onSelect={() => setAsking(true)}>
              Take site offline
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {saved === 'failed' && (
          <Button variant="outline" onClick={() => keep(latest.current)}>
            Try again
          </Button>
        )}
        <Button onClick={publish} disabled={busy || saved !== 'saved'}>
          {busy && <CircleNotchIcon aria-hidden="true" className="size-4 animate-spin" />}
          Publish site
        </Button>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside
          data-scroll-box
          className={cn('w-full shrink-0 overflow-y-auto md:w-[22.5rem] md:border-r', peek && 'max-md:hidden')}
        >
          {open === null ? (
            <nav aria-label="Parts of your site" className="grid gap-4 p-3">
              <Group name="Look">
                {(['template', 'brand', 'colours'] as const).map((part) => (
                  <Row
                    key={part}
                    onOpen={() => setOpen(part)}
                    says={part === 'template' ? TEMPLATE[config.template].name : ''}
                  >
                    {PART[part]}
                  </Row>
                ))}
              </Group>
              <Group name="Sections, in the order they show">
                {config.order.map((key, i) => (
                  <Row
                    key={key}
                    onOpen={() => setOpen(key)}
                    says={section(key).on ? 'Shown' : 'Hidden'}
                    before={
                      <>
                        <Step label={`Move ${PART[key]} up`} disabled={i === 0} onClick={() => move(key, -1)}>
                          <ArrowUpIcon aria-hidden="true" className="size-4" />
                        </Step>
                        <Step
                          label={`Move ${PART[key]} down`}
                          disabled={i === config.order.length - 1}
                          onClick={() => move(key, 1)}
                        >
                          <ArrowDownIcon aria-hidden="true" className="size-4" />
                        </Step>
                      </>
                    }
                  >
                    {PART[key]}
                  </Row>
                ))}
              </Group>
              <Group name="When a link is shared">
                <Row onOpen={() => setOpen('sharing')} says="">
                  {PART.sharing}
                </Row>
              </Group>
            </nav>
          ) : (
            <div className="grid gap-5 p-3 pb-8">
              <div className="flex items-center gap-1.5">
                <Button variant="ghost" size="sm" className="-ml-1.5 gap-1.5" onClick={() => setOpen(null)}>
                  <ArrowLeftIcon aria-hidden="true" className="size-4" />
                  All parts
                </Button>
              </div>
              <h2 className="text-lg font-semibold tracking-[-0.02em]">{PART[open]}</h2>
              {open === 'template' && (
                <RadioGroup
                  aria-label="Template"
                  value={config.template}
                  onValueChange={(value) => {
                    const template = SITE_TEMPLATES.find((one) => one === value);
                    if (template) change((draft) => (draft.template = template));
                  }}
                  className="grid gap-2"
                >
                  {SITE_TEMPLATES.map((template) => (
                    <label
                      key={template}
                      className="surface has-data-[state=checked]:ring-foreground flex cursor-pointer items-start gap-3 rounded-2xl p-3 has-data-[state=checked]:ring-2"
                    >
                      <RadioGroupItem value={template} className="mt-1" />
                      <span className="grid gap-0.5">
                        <span className="text-base font-semibold">{TEMPLATE[template].name}</span>
                        <span className="text-muted-foreground text-sm leading-snug">{TEMPLATE[template].says}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              )}
              {open === 'brand' && (
                <div className="grid gap-3">
                  <div className="flex items-center gap-3">
                    <WorkspaceTile
                      kind={editor.workspace.kind}
                      logoKey={editor.workspace.logoKey}
                      className="size-12 rounded-2xl"
                    />
                    <span className="text-base font-semibold">{editor.workspace.name}</span>
                  </div>
                  <p className="text-muted-foreground text-sm">Your site carries your workspace’s name and logo.</p>
                  <Button asChild variant="outline" className="w-fit">
                    <Link href="/settings?section=brand">Change in Settings</Link>
                  </Button>
                </div>
              )}
              {open === 'colours' && (
                <div className="grid gap-4">
                  <Colour
                    label="Main colour"
                    value={config.colours.main}
                    onChange={(hex) => change((d) => (d.colours.main = hex))}
                  />
                  <Colour
                    label="Second colour"
                    value={config.colours.second}
                    onChange={(hex) => change((d) => (d.colours.second = hex))}
                  />
                  <p className="text-muted-foreground text-sm">
                    Words on each colour are made dark or white, so they always read.
                  </p>
                </div>
              )}
              {open !== 'template' && open !== 'brand' && open !== 'colours' && open !== 'sharing' && (
                <label className="flex min-h-11 items-center justify-between gap-3 text-base font-medium">
                  Show this section
                  <Switch
                    checked={section(open).on}
                    onCheckedChange={(on) => change((draft) => (draft.sections[open].on = on))}
                  />
                </label>
              )}
              {open === 'welcome' && (
                <>
                  <Box
                    label="Headline"
                    max={SITE_LIMITS.headline}
                    value={config.sections.welcome.headline}
                    onChange={(v) => change((d) => (d.sections.welcome.headline = v))}
                  />
                  <Box
                    label="Short line"
                    long
                    max={SITE_LIMITS.line}
                    value={config.sections.welcome.line}
                    onChange={(v) => change((d) => (d.sections.welcome.line = v))}
                  />
                  <Box
                    label="Button text"
                    max={SITE_LIMITS.button}
                    value={config.sections.welcome.button}
                    onChange={(v) => change((d) => (d.sections.welcome.button = v))}
                  />
                  <Picture
                    label="Picture (optional)"
                    workspaceId={workspaceId}
                    value={config.sections.welcome.picture}
                    onChange={(key) => change((d) => (d.sections.welcome.picture = key))}
                  />
                </>
              )}
              {open === 'courses' && (
                <>
                  <Box
                    label="Heading"
                    max={SITE_LIMITS.heading}
                    value={config.sections.courses.heading}
                    onChange={(v) => change((d) => (d.sections.courses.heading = v))}
                  />
                  <Courses
                    workspaceId={workspaceId}
                    chosen={config.sections.courses.listingIds.flatMap(
                      (id) => chosen.find((one) => one.id === id) ?? [],
                    )}
                    onChange={(rows, gone) => {
                      setChosen((before) => [
                        ...before.filter((one) => !rows.some((row) => row.id === one.id)),
                        ...rows,
                      ]);
                      const edit = (draft: SiteConfig) =>
                        (draft.sections.courses.listingIds = rows.map((row) => row.id));
                      if (!gone) return change(edit);
                      remove(`Removed ${gone.row.title}`, edit, ({ sections: { courses } }) => {
                        const full = courses.listingIds.length >= SITE_LIMITS.listings;
                        if (!full && !courses.listingIds.includes(gone.row.id))
                          courses.listingIds.splice(gone.at, 0, gone.row.id);
                      });
                    }}
                  />
                </>
              )}
              {open === 'about' && (
                <>
                  <Box
                    label="Heading"
                    max={SITE_LIMITS.heading}
                    value={config.sections.about.heading}
                    onChange={(v) => change((d) => (d.sections.about.heading = v))}
                  />
                  <Box
                    label="Text"
                    long
                    rows={8}
                    max={SITE_LIMITS.about}
                    value={config.sections.about.text}
                    onChange={(v) => change((d) => (d.sections.about.text = v))}
                  />
                  <Picture
                    label="Picture (optional)"
                    workspaceId={workspaceId}
                    value={config.sections.about.picture}
                    onChange={(key) => change((d) => (d.sections.about.picture = key))}
                  />
                </>
              )}
              {open === 'teachers' && (
                <>
                  <Box
                    label="Heading"
                    max={SITE_LIMITS.heading}
                    value={config.sections.teachers.heading}
                    onChange={(v) => change((d) => (d.sections.teachers.heading = v))}
                  />
                  <People
                    workspaceId={workspaceId}
                    people={config.sections.teachers.people}
                    onChange={(people, gone) => {
                      const edit = (draft: SiteConfig) => (draft.sections.teachers.people = people);
                      if (!gone) return change(edit);
                      remove(`Removed ${gone.row.name}`, edit, ({ sections: { teachers } }) => {
                        if (teachers.people.length < SITE_LIMITS.people) teachers.people.splice(gone.at, 0, gone.row);
                      });
                    }}
                  />
                </>
              )}
              {open === 'reviews' && (
                <>
                  <Box
                    label="Heading"
                    max={SITE_LIMITS.heading}
                    value={config.sections.reviews.heading}
                    onChange={(v) => change((d) => (d.sections.reviews.heading = v))}
                  />
                  <p className="text-muted-foreground text-sm">
                    Shows the newest four- and five-star reviews of the courses above.
                  </p>
                </>
              )}
              {open === 'questions' && (
                <>
                  <Box
                    label="Heading"
                    max={SITE_LIMITS.heading}
                    value={config.sections.questions.heading}
                    onChange={(v) => change((d) => (d.sections.questions.heading = v))}
                  />
                  <Questions
                    items={config.sections.questions.items}
                    onChange={(items, gone) => {
                      const edit = (draft: SiteConfig) => (draft.sections.questions.items = items);
                      if (!gone) return change(edit);
                      remove('Removed the question', edit, ({ sections: { questions } }) => {
                        if (questions.items.length < SITE_LIMITS.questions)
                          questions.items.splice(gone.at, 0, gone.row);
                      });
                    }}
                  />
                </>
              )}
              {open === 'contact' && (
                <>
                  <Checked
                    label="E-mail (optional)"
                    type="email"
                    value={config.sections.contact.email}
                    read={(typed) => {
                      const address = Email.safeParse(typed);
                      return typed === '' ? '' : address.success ? address.data : null;
                    }}
                    wrong="Enter a valid email address."
                    onChange={(v) => change((d) => (d.sections.contact.email = v))}
                  />
                  <Mobile
                    label="Phone (optional)"
                    value={config.sections.contact.phone}
                    onChange={(v) => change((d) => (d.sections.contact.phone = v))}
                  />
                  <Mobile
                    label="WhatsApp number (optional)"
                    value={config.sections.contact.whatsapp}
                    onChange={(v) => change((d) => (d.sections.contact.whatsapp = v))}
                  />
                  <Box
                    label="Address (optional)"
                    long
                    max={SITE_LIMITS.address}
                    value={config.sections.contact.address}
                    onChange={(v) => change((d) => (d.sections.contact.address = v))}
                  />
                </>
              )}
              {open === 'sharing' && (
                <>
                  <Box
                    label="Page title (optional)"
                    max={SITE_LIMITS.seoTitle}
                    value={config.seo.title}
                    onChange={(v) => change((d) => (d.seo.title = v))}
                  />
                  <Box
                    label="Description (optional)"
                    long
                    max={SITE_LIMITS.seoDescription}
                    value={config.seo.description}
                    onChange={(v) => change((d) => (d.seo.description = v))}
                  />
                  <Picture
                    label="Share picture (optional)"
                    workspaceId={workspaceId}
                    value={config.seo.picture}
                    onChange={(key) => change((d) => (d.seo.picture = key))}
                  />
                  <div className="grid gap-1.5">
                    <p className="text-sm font-medium">How a shared link looks</p>
                    <div className="surface grid gap-0.5 rounded-2xl p-3">
                      <p className="truncate text-base font-semibold">
                        {siteWords(config, editor.workspace.name).title}
                      </p>
                      <p className="text-muted-foreground line-clamp-2 text-sm leading-snug">
                        {siteWords(config, editor.workspace.name).description}
                      </p>
                      <p className="text-muted-foreground truncate text-sm">
                        {editor.url.replace(/^https?:\/\/|\/$/g, '')}
                      </p>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
          {undo && (
            <p
              role="status"
              className="bg-foreground text-background sticky bottom-3 mx-3 flex items-center justify-between gap-3 rounded-full py-1.5 pr-1.5 pl-4 text-sm"
            >
              <span className="truncate">{undo.said}</span>
              <Button
                size="sm"
                variant="secondary"
                className="rounded-full"
                onClick={() => {
                  change(undo.back);
                  setUndo(null);
                }}
              >
                Undo
              </Button>
            </p>
          )}
        </aside>

        <section
          aria-label="Preview"
          className={cn('bg-muted/50 min-w-0 flex-1 flex-col p-3 md:flex', peek ? 'flex' : 'hidden')}
        >
          <div className="mb-2 flex items-center justify-between md:hidden">
            <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setPeek(false)}>
              <ArrowLeftIcon aria-hidden="true" className="size-4" />
              Back to editing
            </Button>
          </div>
          <Preview frame={frame} wide={device === 'computer'} />
        </section>
      </div>

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Take your site offline?</AlertDialogTitle>
            <AlertDialogDescription>
              Your address will show your course list instead, or your sign-in page if you sell nothing. Your site stays
              here as a draft.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={busy} onClick={offline}>
              Take site offline
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <p className="text-muted-foreground px-2 text-sm font-medium">{name}</p>
      <ul className="surface divide-y overflow-hidden rounded-2xl">{children}</ul>
    </div>
  );
}

function Row({
  children,
  says,
  before,
  onOpen,
}: {
  children: ReactNode;
  says: string;
  before?: ReactNode;
  onOpen: () => void;
}) {
  return (
    <li className="flex min-h-12 items-center gap-0.5 pl-1.5">
      {before}
      <button
        type="button"
        onClick={onOpen}
        className="hover:bg-muted/60 flex min-h-12 min-w-0 flex-1 items-center gap-2 px-2 text-left text-base font-medium"
      >
        <span className="min-w-0 flex-1 truncate">{children}</span>
        <span className="text-muted-foreground text-sm font-normal">{says}</span>
        <CaretRightIcon aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
      </button>
    </li>
  );
}

function Step({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-8 shrink-0"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

// A box of words with how many it has taken of those it may.
function Box({
  label,
  value,
  max,
  long = false,
  rows = 3,
  onChange,
}: {
  label: string;
  value: string;
  max: number;
  long?: boolean;
  rows?: number;
  onChange: (value: string) => void;
}) {
  const Field = long ? Textarea : Input;
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      <span className="flex items-baseline justify-between gap-3">
        {label}
        <span className="text-muted-foreground font-normal tabular-nums">
          {value.length} / {max}
        </span>
      </span>
      <Field value={value} maxLength={max} {...(long && { rows })} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

// A box whose words are kept only once they are right: an e-mail address, a colour's code.
function Checked({
  label,
  value,
  type = 'text',
  read,
  wrong,
  before,
  onChange,
}: {
  label: string;
  value: string;
  type?: 'text' | 'email' | 'tel';
  read: (typed: string) => string | null;
  wrong: string;
  before?: ReactNode;
  onChange: (value: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const bad = typed !== null && read(typed.trim()) === null;
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      <span className="flex items-center gap-2">
        {before}
        <Input
          type={type}
          value={typed ?? value}
          aria-invalid={bad}
          onChange={(event) => {
            setTyped(event.target.value);
            const kept = read(event.target.value.trim());
            if (kept !== null && kept !== value) onChange(kept);
          }}
          onBlur={() => !bad && setTyped(null)}
        />
      </span>
      {bad && <span className="text-destructive font-normal">{wrong}</span>}
    </label>
  );
}

function Mobile({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <Checked
      label={label}
      type="tel"
      value={value.replace(/^\+91/, '')}
      before={<span className="text-muted-foreground text-base font-normal">+91</span>}
      read={(typed) => {
        const digits = typed.replace(/[\s-]/g, '').replace(/^(\+?91)(?=\d{10}$)/, '');
        return digits === '' ? '' : /^[6-9]\d{9}$/.test(digits) ? digits : null;
      }}
      wrong="Enter a mobile number of ten digits."
      onChange={(digits) => onChange(digits === '' ? '' : `+91${digits}`)}
    />
  );
}

function Colour({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  return (
    <Checked
      label={label}
      value={value}
      before={
        <input
          type="color"
          aria-label={`${label}, chosen from a palette`}
          value={value}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
          className="border-input size-10 shrink-0 cursor-pointer rounded-lg border bg-transparent p-1"
        />
      }
      read={(typed) => (/^#[0-9a-f]{6}$/i.test(typed) ? typed.toUpperCase() : null)}
      wrong="Enter a colour like #FF812E."
      onChange={onChange}
    />
  );
}

// A picture of the page: chosen, cut to the page's frame in the browser, sent straight to storage, and then part of
// the draft. Until the draft is published only whoever builds the page sees it.
function Picture({
  label,
  workspaceId,
  value,
  onChange,
  onSending,
}: {
  label: string;
  workspaceId: string;
  value: string | null;
  onChange: (key: string | null) => void;
  onSending?: (sending: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sending = progress !== null;
  const { contentTypes, image, accepts } = UPLOAD_PURPOSES['site-picture'];
  async function choose(file: File | undefined) {
    if (!file) return;
    setError(null);
    setProgress(0);
    onSending?.(true);
    try {
      const cut = await toJpeg(file, image.width, image.height);
      const sent = await sendFile(
        cut,
        { purpose: 'site-picture', contextId: workspaceId },
        { onProgress: setProgress },
      );
      onChange(sent.key);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The picture could not be sent. Try again.');
    } finally {
      setProgress(null);
      onSending?.(false);
    }
  }
  return (
    <div className="grid gap-1.5 text-sm font-medium">
      {label}
      {value && (
        // eslint-disable-next-line @next/next/no-img-element -- a redirect to storage; next/image would proxy the bytes
        <img src={`/api/files/${value}`} alt="" className="aspect-[16/9] w-full rounded-xl object-cover" />
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={sending} onClick={() => input.current?.click()}>
          {sending && <CircleNotchIcon aria-hidden="true" className="size-4 animate-spin" />}
          {sending ? `Sending ${Math.round(progress)}%` : value ? 'Change picture' : 'Choose a picture'}
        </Button>
        {value && (
          <Button type="button" variant="ghost" onClick={() => onChange(null)}>
            Remove
          </Button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept={contentTypes.join(',')}
        aria-label={label}
        className="sr-only"
        onChange={(event) => {
          void choose(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <span className="text-muted-foreground font-normal">{error ?? `${accepts}, up to 2 MB. It is cut to fit.`}</span>
    </div>
  );
}

// The rows of a list in the pane, each with its own buttons.
function Rows<T>({
  rows,
  name,
  says,
  onEdit,
  onMove,
  onRemove,
}: {
  rows: readonly T[];
  name: (row: T) => string;
  says?: (row: T) => string;
  onEdit?: (at: number) => void;
  onMove?: (at: number, by: -1 | 1) => void;
  onRemove: (at: number) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <ul data-ux="rows" className="surface divide-y overflow-hidden rounded-2xl">
      {rows.map((row, at) => (
        <li key={at} className="flex min-h-12 items-center gap-0.5 py-1 pr-1 pl-3">
          <span className="grid min-w-0 flex-1 leading-tight">
            <span className="truncate text-base font-medium">{name(row)}</span>
            {says?.(row) && <span className="text-muted-foreground truncate text-sm">{says(row)}</span>}
          </span>
          {onMove && (
            <>
              <Step label={`Move ${name(row)} up`} disabled={at === 0} onClick={() => onMove(at, -1)}>
                <ArrowUpIcon aria-hidden="true" className="size-4" />
              </Step>
              <Step label={`Move ${name(row)} down`} disabled={at === rows.length - 1} onClick={() => onMove(at, 1)}>
                <ArrowDownIcon aria-hidden="true" className="size-4" />
              </Step>
            </>
          )}
          {onEdit && (
            <Step label={`Edit ${name(row)}`} disabled={false} onClick={() => onEdit(at)}>
              <PencilSimpleIcon aria-hidden="true" className="size-4" />
            </Step>
          )}
          <Step label={`Remove ${name(row)}`} disabled={false} onClick={() => onRemove(at)}>
            <TrashIcon aria-hidden="true" className="size-4" />
          </Step>
        </li>
      ))}
    </ul>
  );
}

const moved = <T,>(rows: readonly T[], at: number, by: -1 | 1): T[] => {
  const next = [...rows];
  const [row] = next.splice(at, 1);
  if (row !== undefined) next.splice(at + by, 0, row);
  return next;
};

type Person = SiteConfig['sections']['teachers']['people'][number];
function People({
  workspaceId,
  people,
  onChange,
}: {
  workspaceId: string;
  people: Person[];
  onChange: (people: Person[], gone?: { at: number; row: Person }) => void;
}) {
  const [at, setAt] = useState<number | null>(null);
  const [draft, setDraft] = useState<Person>({ name: '', line: '', photo: null });
  const [sending, setSending] = useState(false);
  const open = (index: number) => {
    setDraft(people[index] ?? { name: '', line: '', photo: null });
    setAt(index);
  };
  return (
    <>
      <Rows
        rows={people}
        name={(person) => person.name}
        says={(person) => person.line}
        onEdit={open}
        onMove={(index, by) => onChange(moved(people, index, by))}
        onRemove={(index) => {
          const row = people[index];
          if (row)
            onChange(
              people.filter((_, i) => i !== index),
              { at: index, row },
            );
        }}
      />
      {people.length < SITE_LIMITS.people && (
        <Button type="button" variant="outline" className="w-fit gap-1.5" onClick={() => open(people.length)}>
          <PlusIcon aria-hidden="true" className="size-4" />
          Add a person
        </Button>
      )}
      <Dialog open={at !== null} onOpenChange={(shown) => !shown && setAt(null)}>
        <DialogContent className="sm:max-w-md">
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (at === null || draft.name.trim() === '') return;
              const person = { ...draft, name: draft.name.trim(), line: draft.line.trim() };
              onChange(at < people.length ? people.map((one, i) => (i === at ? person : one)) : [...people, person]);
              setAt(null);
            }}
          >
            <DialogHeader>
              <DialogTitle>{at !== null && at < people.length ? 'Edit this person' : 'Add a person'}</DialogTitle>
            </DialogHeader>
            <label className="grid gap-1.5 text-sm font-medium">
              Name
              <Input
                required
                maxLength={SITE_LIMITS.personName}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              One line about them (optional)
              <Input
                maxLength={SITE_LIMITS.personLine}
                value={draft.line}
                onChange={(e) => setDraft({ ...draft, line: e.target.value })}
              />
            </label>
            <Picture
              label="Photo (optional)"
              workspaceId={workspaceId}
              value={draft.photo}
              onChange={(photo) => setDraft((now) => ({ ...now, photo }))}
              onSending={setSending}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAt(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={sending}>
                {at !== null && at < people.length ? 'Save' : 'Add person'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

type Asked = SiteConfig['sections']['questions']['items'][number];
function Questions({
  items,
  onChange,
}: {
  items: Asked[];
  onChange: (items: Asked[], gone?: { at: number; row: Asked }) => void;
}) {
  const [at, setAt] = useState<number | null>(null);
  const [draft, setDraft] = useState<Asked>({ question: '', answer: '' });
  const open = (index: number) => {
    setDraft(items[index] ?? { question: '', answer: '' });
    setAt(index);
  };
  return (
    <>
      <Rows
        rows={items}
        name={(item) => item.question}
        onEdit={open}
        onMove={(index, by) => onChange(moved(items, index, by))}
        onRemove={(index) => {
          const row = items[index];
          if (row)
            onChange(
              items.filter((_, i) => i !== index),
              { at: index, row },
            );
        }}
      />
      {items.length < SITE_LIMITS.questions && (
        <Button type="button" variant="outline" className="w-fit gap-1.5" onClick={() => open(items.length)}>
          <PlusIcon aria-hidden="true" className="size-4" />
          Add a question
        </Button>
      )}
      <Dialog open={at !== null} onOpenChange={(shown) => !shown && setAt(null)}>
        <DialogContent className="sm:max-w-md">
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (at === null || draft.question.trim() === '' || draft.answer.trim() === '') return;
              const item = { question: draft.question.trim(), answer: draft.answer.trim() };
              onChange(at < items.length ? items.map((one, i) => (i === at ? item : one)) : [...items, item]);
              setAt(null);
            }}
          >
            <DialogHeader>
              <DialogTitle>{at !== null && at < items.length ? 'Edit this question' : 'Add a question'}</DialogTitle>
            </DialogHeader>
            <label className="grid gap-1.5 text-sm font-medium">
              Question
              <Input
                required
                maxLength={SITE_LIMITS.question}
                value={draft.question}
                onChange={(e) => setDraft({ ...draft, question: e.target.value })}
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              Answer
              <Textarea
                required
                rows={5}
                maxLength={SITE_LIMITS.answer}
                value={draft.answer}
                onChange={(e) => setDraft({ ...draft, answer: e.target.value })}
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAt(null)}>
                Cancel
              </Button>
              <Button type="submit">{at !== null && at < items.length ? 'Save' : 'Add question'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

// What the page sells: the rows chosen, in their order, and a window to choose more from what is on sale.
function Courses({
  chosen,
  onChange,
  workspaceId,
}: {
  chosen: Chosen;
  onChange: (rows: Chosen, gone?: { at: number; row: Chosen[number] }) => void;
  workspaceId: string;
}) {
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ rows: { id: string; title: string }[]; total: number } | 'failed' | null>(null);
  const list = found === 'failed' ? null : found;
  const [picked, setPicked] = useState<Chosen>([]);
  const room = SITE_LIMITS.listings - chosen.length;
  async function search(words: string) {
    const result = await searchSiteListings({ q: words, page: 1, [TAB_WORKSPACE]: workspaceId }).catch(() => null);
    setFound(result?.ok ? result.data : 'failed');
  }
  return (
    <>
      <Rows
        rows={chosen}
        name={(row) => row.title}
        says={(row) => (row.onSale ? '' : 'No longer on sale: not shown')}
        onMove={(at, by) => onChange(moved(chosen, at, by))}
        onRemove={(at) => {
          const row = chosen[at];
          if (row)
            onChange(
              chosen.filter((_, i) => i !== at),
              { at, row },
            );
        }}
      />
      {room > 0 && (
        <Button
          type="button"
          variant="outline"
          className="w-fit gap-1.5"
          onClick={() => {
            setPicked([]);
            setQ('');
            setAdding(true);
            void search('');
          }}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          Add courses
        </Button>
      )}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add courses</DialogTitle>
          </DialogHeader>
          <form
            role="search"
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void search(q);
            }}
          >
            <Input
              type="search"
              aria-label="Search what you have on sale"
              placeholder="Search what you have on sale"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Button type="submit" variant="outline">
              Search
            </Button>
          </form>
          <ul data-ux="rows" data-scroll-box className="surface max-h-72 divide-y overflow-y-auto rounded-2xl">
            {list?.rows
              .filter((row) => !chosen.some((one) => one.id === row.id))
              .map((row) => {
                const on = picked.some((one) => one.id === row.id);
                return (
                  <li key={row.id}>
                    <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 text-base">
                      <Checkbox
                        checked={on}
                        disabled={!on && picked.length >= room}
                        onCheckedChange={(tick) =>
                          setPicked(
                            tick === true
                              ? [...picked, { ...row, onSale: true }]
                              : picked.filter((one) => one.id !== row.id),
                          )
                        }
                      />
                      <span className="truncate">{row.title}</span>
                    </label>
                  </li>
                );
              })}
          </ul>
          <p className="text-muted-foreground text-sm">
            {found === 'failed'
              ? 'We could not read what you have on sale. Search again.'
              : list === null
                ? 'Looking…'
                : list.total === 0
                  ? 'Nothing on sale matches.'
                  : list.rows.every((row) => chosen.some((one) => one.id === row.id)) && list.total <= list.rows.length
                    ? 'Everything here is on your site already.'
                    : list.total > list.rows.length
                      ? `Showing ${list.rows.length} of ${list.total}. Search to find the others.`
                      : `${list.total} on sale.`}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={picked.length === 0}
              onClick={() => {
                onChange([...chosen, ...picked]);
                setAdding(false);
              }}
            >
              Add {picked.length > 0 ? picked.length : ''} to your site
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// The draft as the page, in a frame as wide as a computer's screen or a phone's, made smaller to fit the pane.
function Preview({ frame, wide }: { frame: React.RefObject<HTMLIFrameElement | null>; wide: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // A pane too narrow for a computer's page to read in shows the phone's, whatever was chosen.
  const width = wide && size.width >= 640 ? 1280 : 390;
  const scale = size.width > 0 ? Math.min(1, size.width / width) : 1;
  return (
    <div ref={box} className="relative min-h-0 flex-1 overflow-hidden">
      <div className="absolute top-0 left-1/2 -translate-x-1/2" style={{ width: width * scale, height: size.height }}>
        <iframe
          ref={frame}
          title="Your site as it would look"
          src="/site/preview"
          className="bg-background origin-top-left rounded-2xl border"
          style={{ width, height: size.height / scale, transform: `scale(${scale})` }}
        />
      </div>
    </div>
  );
}
