'use client';

import { Fragment } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CaretUpDownIcon, SignOutIcon, UserCircleIcon } from '@phosphor-icons/react';
import { logout } from '@/app/(auth)/actions';
import { IntentLink } from '@/components/intent-link';
import { LinkSpinner } from '@/components/link-spinner';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ASSIGNABLE_ROLES, type Role } from '@/lib/schemas/common';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  useSidebar,
} from '@/components/ui/sidebar';

type Item = { href: string; label: string; icon: PageIconName; roles?: Role[] };
type Group = { label: string; items: Item[] };

const STAFF: Role[] = ['faculty', 'dean', 'hod', 'admin'];

// FleetYo's labelled groups (Aniket, 16 Dec 2026; 08 §3). A user with several roles sees the union; `roles` absent
// means everyone. Notifications is the bell in the top bar, and Profile and Sign out are in the account menu.
const NAV: Group[] = [
  {
    label: 'Main menu',
    items: [{ href: '/home', label: 'Dashboard', icon: 'dashboard', roles: [...ASSIGNABLE_ROLES] }],
  },
  {
    // Named for the viewer: "Learning" for a student or a test candidate, "Teaching" for everyone else.
    label: 'Teaching',
    items: [
      { href: '/courses', label: 'My courses', icon: 'courses', roles: ['student', ...STAFF] },
      { href: '/catalog', label: 'Course catalogue', icon: 'catalog', roles: STAFF },
      // M04b (TP-02): standalone tests, and those a share link let anyone into (a candidate's whole LMS).
      { href: '/tests', label: 'Tests', icon: 'tests' },
      { href: '/meetings', label: 'Meetings', icon: 'meetings', roles: ['student', ...STAFF] },
      // M08 (DSH-07): a student's published grade sheets.
      { href: '/results', label: 'Results', icon: 'results', roles: ['student'] },
    ],
  },
  {
    label: 'Insights',
    // M06 (DSH-02): internal marks across a department's courses; M09 adds attainment and M10 engagement, as tabs.
    items: [{ href: '/reports', label: 'Reports', icon: 'reports', roles: ['dean', 'hod', 'admin'] }],
  },
  {
    label: 'Structure',
    items: [
      { href: '/admin', label: 'Overview', icon: 'structure', roles: ['admin'] },
      { href: '/admin/departments', label: 'Departments', icon: 'departments', roles: ['admin'] },
      { href: '/admin/programs', label: 'Programmes', icon: 'programmes', roles: ['admin'] },
      { href: '/admin/terms', label: 'Terms', icon: 'terms', roles: ['admin'] },
      // M14 (ROL-02): a head of department sets up their department's offerings.
      { href: '/admin/offerings', label: 'Offerings', icon: 'offerings', roles: ['admin', 'hod'] },
    ],
  },
  {
    label: 'Records',
    items: [
      { href: '/admin/imports', label: 'Imports', icon: 'imports', roles: ['admin'] },
      // M08: locks, the exam section's file and grade sheets, a batch at a time.
      { href: '/admin/exams', label: 'Exams', icon: 'exams', roles: ['admin'] },
      { href: '/admin/audit', label: 'Audit log', icon: 'audit', roles: ['admin'] },
    ],
  },
  {
    label: 'System',
    items: [
      { href: '/admin/users', label: 'Users', icon: 'users', roles: ['admin', 'support'] },
      { href: '/admin/settings', label: 'Settings', icon: 'settings', roles: ['admin'] },
      // M07 T9: GitHub's state and every queue's failed jobs.
      { href: '/admin/integrations', label: 'Integrations', icon: 'integrations', roles: ['admin'] },
    ],
  },
];

// FleetYo's rows: a 36 px row with the page mark beside its label, a faint grey on hover, and the current item on
// peach in deep saffron. Folded to the rail, the mark sits alone in a 40 px square.
const BUTTON =
  'h-9 gap-2.5 rounded-[0.625rem] px-2.5 text-[0.9375rem] font-medium text-foreground hover:bg-foreground/[0.04] hover:text-foreground data-[active=true]:bg-brand-soft data-[active=true]:text-brand-ink data-[active=true]:hover:bg-brand-soft group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!';

function useCurrent(groups: Group[]) {
  const pathname = usePathname();
  // The longest matching href wins, so /admin/programs/… is Programmes and /admin alone is Overview.
  return groups
    .flatMap((group) => group.items.map((item) => ({ group, item })))
    .filter(({ item }) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .sort((a, b) => b.item.href.length - a.item.href.length)[0];
}

function visible(roles: Role[]): Group[] {
  const learner = roles.every((r) => r === 'student' || r === 'candidate');
  return NAV.map((g) => ({
    label: g.label === 'Teaching' && learner ? 'Learning' : g.label,
    items: g.items.filter((item) => !item.roles || item.roles.some((r) => roles.includes(r))),
  })).filter((g) => g.items.length > 0);
}

export function AppNav({ roles }: { roles: Role[] }) {
  const groups = visible(roles);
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
export function AppBreadcrumb({ roles }: { roles: Role[] }) {
  const current = useCurrent(visible(roles));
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

// FleetYo's account panel at the foot of the sidebar: the initials, name and role over an up-and-down caret, opening
// the menu with the email, Profile and Sign out. Folded to the rail, only the initials show. Profile closes the phone's
// sheet, as the menu's links do.
export function AppAccount({
  name,
  email,
  role,
  initials,
}: {
  name: string;
  email: string;
  role: string;
  initials: string;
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
          <span className="text-muted-foreground truncate text-xs">{email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/profile" onClick={() => setOpenMobile(false)}>
            <UserCircleIcon />
            Profile
          </Link>
        </DropdownMenuItem>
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
