'use client';

import { Fragment, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  BookOpenIcon,
  CaretUpDownIcon,
  CheckIcon,
  GlobeHemisphereEastIcon,
  PlusIcon,
  QuestionIcon,
  SignOutIcon,
  UserCircleIcon,
} from '@phosphor-icons/react';
import { logout } from '@/app/(auth)/actions';
import { createWorkspace } from '@/app/(auth)/signup/actions';
import { ActionForm, Field } from '@/components/action-form';
import { CopyButton } from '@/components/copy-button';
import { IntentLink } from '@/components/intent-link';
import { LinkSpinner } from '@/components/link-spinner';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { SchoolArt, WorkspaceTile } from '@/components/school-art';
import { NamedSchool, SchoolNaming, UsesChoice, WorkspaceNameInput } from '@/components/school-board';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  useSidebar,
} from '@/components/ui/sidebar';
import { cn } from '@/lib/cn';
import type { WorkspaceKind } from '@/lib/schemas/modules';

// `also`: other pages it is the way to, for whoever has no item of their own for them.
type Item = { href: string; label: string; icon: PageIconName; also?: string };
type Group = { label: string; items: Item[] };

// FleetYo's labelled groups (Aniket, 16 Dec 2026). Which items a viewer sees is worked out on the server from their
// permissions, what they do in the workspace and its modules (app/(app)/layout.tsx, M19 §7.9, M20 §7.1). Notifications is the bell in the top
// bar, and Profile and Sign out are in the account menu.
const NAV: Group[] = [
  {
    label: 'Main menu',
    items: [
      { href: '/home', label: 'Dashboard', icon: 'dashboard' },
      // M19 (WSP-11): the courses someone takes in every workspace, for anyone enrolled anywhere.
      { href: '/learning', label: 'My learning', icon: 'lessons' },
      // M21 (STO-09): what a learner bought, with its invoices, where the workspace sells.
      { href: '/purchases', label: 'Purchases', icon: 'baskets' },
    ],
  },
  {
    // Named for the viewer: "Learning" for a student or a test candidate, "Teaching" for everyone else.
    label: 'Teaching',
    items: [
      { href: '/courses', label: 'My courses', icon: 'courses' },
      { href: '/batches', label: 'Batches', icon: 'batches' },
      { href: '/catalog', label: 'Course catalogue', icon: 'catalog' },
      // M04b (TP-02): standalone tests, and those a share link let anyone into (a candidate's whole LMS).
      { href: '/tests', label: 'Tests', icon: 'tests' },
      { href: '/meetings', label: 'Meetings', icon: 'meetings' },
      // M08 (DSH-07): a student's published grade sheets.
      { href: '/results', label: 'Results', icon: 'results' },
    ],
  },
  {
    label: 'Insights',
    // M06 (DSH-02): internal marks across a department's courses; M09 adds attainment and M10 engagement, as tabs.
    // A programme's outcomes too, for whoever reads the reports and does not keep the structure.
    items: [{ href: '/reports', label: 'Reports', icon: 'reports', also: '/structure/programmes' }],
  },
  {
    label: 'Structure',
    items: [
      { href: '/structure', label: 'Academic structure', icon: 'structure' },
      // M14 (ROL-02), M24: whoever runs courses makes a term's classes, a head of department their department's; a dean
      // looks at their school's.
      { href: '/classes', label: 'Classes', icon: 'offerings' },
    ],
  },
  {
    label: 'Records',
    items: [
      // M08: locks, the exam section's file and grade sheets, a batch at a time.
      { href: '/exams', label: 'Exams', icon: 'exams' },
      { href: '/admin/audit', label: 'Audit log', icon: 'audit' },
    ],
  },
  {
    // M21 (STO-14): what the workspace sells and earns, for whoever may see sales, coupons or the bank account.
    label: 'Selling',
    items: [{ href: '/earnings', label: 'Earnings', icon: 'baskets' }],
  },
  {
    label: 'System',
    items: [
      { href: '/people', label: 'People', icon: 'users' },
      { href: '/settings', label: 'Settings', icon: 'settings' },
    ],
  },
];

// FleetYo's rows: a 36 px row with the page mark beside its label, a faint grey on hover, and the current item on
// peach in deep saffron. Folded to the rail, the mark sits alone in a 40 px square.
const BUTTON =
  'h-9 gap-2.5 rounded-[0.625rem] px-2.5 text-[0.9375rem] font-medium text-foreground hover:bg-foreground/[0.04] hover:text-foreground data-[active=true]:bg-brand-soft data-[active=true]:text-brand-ink data-[active=true]:hover:bg-brand-soft group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!';

function useCurrent(groups: Group[]) {
  const pathname = usePathname();
  const under = (href: string | undefined) => pathname === href || pathname.startsWith(`${href}/`);
  // The longest matching href wins.
  return groups
    .flatMap((group) => group.items.map((item) => ({ group, item })))
    .filter(({ item }) => under(item.href) || under(item.also))
    .sort((a, b) => b.item.href.length - a.item.href.length)[0];
}

// `people` is the workspace's word for its page of people: Students for a teacher on their own.
export type Menu = { shown: string[]; learner: boolean; people: string };

function visible({ shown, learner, people }: Menu): Group[] {
  return NAV.map((g) => ({
    label: g.label === 'Teaching' && learner ? 'Learning' : g.label,
    items: g.items
      .filter((item) => shown.includes(item.href))
      .map((item) => (item.href === '/people' ? { ...item, label: people } : item)),
  })).filter((g) => g.items.length > 0);
}

export function AppNav({ menu }: { menu: Menu }) {
  const groups = visible(menu);
  const current = useCurrent(groups);
  const { setOpenMobile } = useSidebar();
  return groups.map((group, i) => (
    <Fragment key={group.label}>
      {i > 0 && (
        <SidebarSeparator className="bg-foreground/[0.06] mx-0 mt-3.5 mb-3 group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:my-2.5 group-data-[collapsible=icon]:w-8" />
      )}
      <SidebarGroup className="p-0">
        <SidebarGroupLabel className="text-muted-foreground mb-[3px] h-[1.125rem] rounded-none px-0 text-[0.8125rem] font-normal group-data-[collapsible=icon]:hidden">
          {group.label}
        </SidebarGroupLabel>
        <SidebarMenu className="gap-0.5 group-data-[collapsible=icon]:items-center">
          {group.items.map((item) => {
            const active = item === current?.item;
            return (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton asChild isActive={active} tooltip={item.label} className={BUTTON}>
                  <IntentLink
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setOpenMobile(false)}
                  >
                    <PageIcon name={item.icon} className="size-5" />
                    <span className="flex-1 truncate group-data-[collapsible=icon]:hidden">{item.label}</span>
                    <LinkSpinner className="group-data-[collapsible=icon]:hidden" />
                  </IntentLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroup>
    </Fragment>
  ));
}

// FleetYo's breadcrumb: the group in the muted colour, a slash, then the current page in ink.
export function AppBreadcrumb({ menu }: { menu: Menu }) {
  const current = useCurrent(visible(menu));
  if (!current) return null;
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-2.5 text-[0.9375rem] whitespace-nowrap">
        <li className="text-muted-foreground max-sm:hidden">{current.group.label}</li>
        <li aria-hidden="true" className="text-muted-foreground max-sm:hidden">
          /
        </li>
        <li className="truncate font-semibold">
          <Link href={current.item.href} className="hover:text-brand-ink transition-colors">
            {current.item.label}
          </Link>
        </li>
      </ol>
    </nav>
  );
}

// The panel under the logo: a workspace's building and name; folded to the rail, only the building.
const PANEL =
  'flex h-15 w-full items-center gap-2.5 pr-3 pl-2.5 text-left group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0';

function WorkspacePanel({ current, line }: { current: SwitcherWorkspace | null; line: string }) {
  return (
    <>
      <WorkspaceTile kind={current?.kind ?? 'individual'} />
      <span className="grid min-w-0 flex-1 gap-0.5 group-data-[collapsible=icon]:sr-only">
        <span className="truncate text-sm font-medium">{current?.name ?? 'Your workspaces'}</span>
        <span className="text-muted-foreground truncate text-xs">{line}</span>
      </span>
    </>
  );
}

export type SwitcherWorkspace = { slug: string; name: string; kind: WorkspaceKind; role: string };

// T7b (§19 Q11): where the current workspace's students sign in, shown in the open switcher with a button that copies it.
function StudentsAddress({ address }: { address: string }) {
  const host = new URL(address).host;
  return (
    <div className="bg-brand-soft mx-0.5 mb-1.5 grid gap-2 rounded-[0.875rem] p-3">
      <span className="text-[0.8125rem] font-medium">Your students sign in at</span>
      <span className="flex min-w-0 items-center gap-2">
        <b className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold" title={host}>
          {host}
        </b>
        <CopyButton value={address} label="Copy" />
      </span>
    </div>
  );
}

// M19 (WSP-03, J6; design of 17 Dec 2026): the workspace the person is in, in a panel of its own under the logo. It opens
// a picture of it with its name on the school's board, the other workspaces they work in, "Create a workspace" and My
// learning. Each is a plain link: entering a workspace is always a page load (§7.2). Folded to the rail, only the
// building shows.
export function AppSwitcher({
  current,
  others,
  address,
}: {
  current: SwitcherWorkspace | null;
  others: SwitcherWorkspace[];
  address: string | null;
}) {
  const [creating, setCreating] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            PANEL,
            'surface hover:bg-accent focus-visible:ring-ring/50 data-[state=open]:bg-accent outline-none focus-visible:ring-[3px]',
          )}
        >
          <WorkspacePanel current={current} line="Workspace" />
          <CaretUpDownIcon className="size-4.5 shrink-0 group-data-[collapsible=icon]:hidden" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={8}
          className="w-[21rem] max-w-[calc(100vw-1.5rem)] rounded-[1.25rem] p-1.5"
        >
          {current && (
            <>
              <div className="bg-brand/20 relative h-44 overflow-hidden rounded-2xl">
                <SchoolArt
                  scene={current.kind}
                  name={current.name}
                  sizes="400px"
                  className="absolute top-1/2 left-[45%] w-[121%] -translate-x-1/2 -translate-y-[41%]"
                />
              </div>
              <DropdownMenuLabel className="flex items-center gap-3 px-2 py-2.5 font-normal">
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-base font-semibold">{current.name}</span>
                  <span className="text-muted-foreground truncate text-[0.8125rem]">{current.role}</span>
                </span>
                <CheckIcon className="text-brand-ink size-4.5 shrink-0" />
              </DropdownMenuLabel>
              {address && <StudentsAddress address={address} />}
              <DropdownMenuSeparator className="-mx-1.5" />
            </>
          )}
          {others.length > 0 && (
            <>
              <DropdownMenuLabel className="text-muted-foreground px-2 pt-2 pb-1 text-[0.8125rem] font-normal">
                Go to
              </DropdownMenuLabel>
              {others.map((w) => (
                <DropdownMenuItem key={w.slug} asChild className="gap-3 rounded-xl p-2">
                  <a href={`/switch?w=${w.slug}&next=/home`}>
                    <WorkspaceTile kind={w.kind} className="size-11.5 rounded-[0.8125rem]" />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate text-[0.9375rem] font-medium">{w.name}</span>
                      <span className="text-muted-foreground truncate text-[0.8125rem]">{w.role}</span>
                    </span>
                  </a>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator className="-mx-1.5" />
            </>
          )}
          <DropdownMenuItem className="min-h-11 gap-2.5 rounded-xl px-3 font-medium" onSelect={() => setCreating(true)}>
            <PlusIcon />
            Create a workspace
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="min-h-11 gap-2.5 rounded-xl px-3 font-medium">
            <Link href="/learning">
              <BookOpenIcon />
              My learning
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateWorkspace open={creating} onOpenChange={setCreating} />
    </>
  );
}

// One field, as sign-up's last step: the name typed appears on the school's board.
function CreateWorkspace({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-x-hidden overflow-y-auto border-0 p-0 sm:w-[calc(100%-2rem)] sm:max-w-[26rem] md:max-w-[56rem] md:grid-cols-2">
        <SchoolNaming>
          <div className="bg-brand-soft relative h-52 overflow-hidden md:h-auto md:min-h-105">
            <NamedSchool
              sizes="(min-width: 768px) 660px, 420px"
              className="absolute top-[52%] left-[48.4%] w-[110%] -translate-x-1/2 -translate-y-1/2 md:w-[147%]"
            />
          </div>
          <div className="grid content-between gap-8 p-6 md:p-9 md:pt-10">
            <div className="grid gap-2.5 pr-6">
              <DialogTitle className="font-display text-[1.625rem] leading-tight">Create a workspace</DialogTitle>
              <DialogDescription className="text-[0.9375rem] leading-relaxed">
                A separate place with its own people and settings.
              </DialogDescription>
            </div>
            <ActionForm
              action={createWorkspace}
              submitLabel="Create workspace"
              secondary={
                <DialogClose asChild>
                  <Button variant="outline">Cancel</Button>
                </DialogClose>
              }
            >
              <Field name="name" label="Workspace name">
                <WorkspaceNameInput className="h-12 rounded-xl" />
              </Field>
              <UsesChoice hint="You can change this later in Settings." />
            </ActionForm>
          </div>
        </SchoolNaming>
      </DialogContent>
    </Dialog>
  );
}

type TabWorkspace = { id: string; slug: string; name: string };

// M19 (J6): the workspace this tab was opened in. ActionForm sends its id (`data-ws`) with every form, so one left open
// here is refused after a switch elsewhere. Tabs tell each other where they are: when another enters a different
// workspace, this one says so and offers to follow or to go back.
export function WorkspaceTab({ id, slug, name }: TabWorkspace) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const here = search ? `${pathname}?${search}` : pathname;
  const [latest, setLatest] = useState<TabWorkspace | null>(null);
  useEffect(() => {
    const channel = new BroadcastChannel('workspace');
    channel.onmessage = (event: MessageEvent<TabWorkspace>) => setLatest(event.data);
    channel.postMessage({ id, slug, name });
    return () => channel.close();
  }, [id, slug, name]);
  const moved = latest !== null && latest.id !== id ? latest : null;
  return (
    <div data-ws={id} className="print:hidden">
      {moved && (
        <div
          role="status"
          className="bg-brand/30 mb-4.5 flex min-h-15 flex-wrap items-center gap-2.5 rounded-2xl py-2.5 pr-2.5 pl-5"
        >
          <p className="min-w-0 flex-1 basis-64 text-[0.9375rem] font-medium">
            You switched to {moved.name} in another tab.
          </p>
          <Button asChild variant="outline" className="h-10 rounded-full px-4.5">
            <a href={`/switch?w=${slug}&next=${encodeURIComponent(here)}`}>Switch back</a>
          </Button>
          <Button asChild className="h-10 rounded-full px-4.5">
            <a href={`/switch?w=${moved.slug}&next=/home`}>Go to {moved.name}</a>
          </Button>
        </div>
      )}
    </div>
  );
}

// FleetYo's account panel at the foot of the sidebar: the initials, name and role over an up-and-down caret, opening
// the menu with the email (or a student's ID), Profile and Sign out. Folded to the rail, only the initials show. Profile closes the phone's
// sheet, as the menu's links do.
export function AppAccount({
  name,
  contact,
  role,
  initials,
  platform = false,
  help = false,
}: {
  name: string;
  contact: string;
  role: string;
  initials: string;
  // M19 T9: the superadmin's way to the console.
  platform?: boolean;
  // M20 (§4.8): who to ask in this workspace; someone in none has nobody to ask here.
  help?: boolean;
}) {
  const { setOpenMobile } = useSidebar();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="surface hover:bg-accent focus-visible:ring-ring/50 data-[state=open]:bg-accent flex h-15 w-full items-center gap-2.5 px-3 text-left outline-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 focus-visible:ring-[3px]">
        <Avatar className="size-9">
          <AvatarFallback className="bg-brand-soft text-brand-ink text-[0.8125rem] font-semibold">
            {initials}
          </AvatarFallback>
        </Avatar>
        <span className="grid min-w-0 flex-1 gap-0.5 group-data-[collapsible=icon]:sr-only">
          <span className="truncate text-[0.9375rem] font-medium">{name}</span>
          <span className="text-muted-foreground truncate text-xs">{role}</span>
        </span>
        <CaretUpDownIcon className="size-4.5 shrink-0 group-data-[collapsible=icon]:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-60">
        <DropdownMenuLabel className="grid font-normal">
          <span className="truncate font-medium">{name}</span>
          <span className="text-muted-foreground truncate text-xs">{contact}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/profile" onClick={() => setOpenMobile(false)}>
            <UserCircleIcon />
            Profile
          </Link>
        </DropdownMenuItem>
        {help && (
          <DropdownMenuItem asChild>
            <Link href="/help" onClick={() => setOpenMobile(false)}>
              <QuestionIcon />
              Help
            </Link>
          </DropdownMenuItem>
        )}
        {platform && (
          <DropdownMenuItem asChild>
            <Link href="/platform" onClick={() => setOpenMobile(false)}>
              <GlobeHemisphereEastIcon />
              Platform console
            </Link>
          </DropdownMenuItem>
        )}
        <form action={logout}>
          <DropdownMenuItem asChild variant="destructive">
            <button type="submit" className="w-full">
              <SignOutIcon />
              Sign out
            </button>
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
