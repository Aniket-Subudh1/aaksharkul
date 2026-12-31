import { Suspense } from 'react';
import Link from 'next/link';
import { connection } from 'next/server';
import { BellIcon, CalendarBlankIcon } from '@phosphor-icons/react/ssr';
import { platformLeave } from '@/app/(platform)/platform/actions';
import { ActionForm } from '@/components/action-form';
import { AppAccount, AppBreadcrumb, AppNav, AppSwitcher, WorkspaceTab, type Menu } from '@/components/app-nav';
import { Lockup, PoweredBy } from '@/components/lockup';
import { NotificationsPanel } from '@/components/notifications-panel';
import { NavProgress } from '@/components/nav-progress';
import { PageSkeleton } from '@/components/page-skeleton';
import { Toaster } from '@/components/toaster';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuSkeleton,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import { workspaceUrl } from '@/lib/auth/address';
import { hostSchool, requestHost } from '@/lib/auth/host';
import { getViewer, type Viewer } from '@/lib/auth/session';
import { getViewerFacts } from '@/lib/data/classroom';
import { learnsAnywhere } from '@/lib/data/learning';
import { listRecentNotifications } from '@/lib/data/notifications';
import { workspacesOf } from '@/lib/data/workspaces';
import { cn } from '@/lib/cn';
import { hrefOn } from '@/lib/domain/modules';
import { contactOf } from '@/lib/domain/student-id';
import { wordsFor } from '@/lib/domain/words';
import { formatLongDate, formatTime, initials } from '@/lib/format';
import type { Permission } from '@/lib/schemas/permissions';

// FleetYo's outlined controls in the top bar: the card's colour on a hairline, a faint tint on hover.
const PILL =
  'border-input bg-card text-foreground hover:bg-accent focus-visible:ring-ring/50 shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-[3px]';

const roleOf = (member: Viewer['membership']) =>
  member ? member.roleNames.join(', ') || (member.candidate ? 'Candidate' : '') : '';

// M19 (J6, §10.3): the person's other workspaces, those they only learn in left out (My learning has them). T7b: none at
// a workspace's address, where the person is that workspace's student.
async function Switcher() {
  await connection();
  const viewer = await getViewer();
  if (!viewer || viewer.learner) return null;
  const here = viewer.workspace;
  const mine = await workspacesOf(viewer.id);
  // Someone who only studies has no workspace here (T7b): their schools are on My learning.
  if (!here && !mine.some((w) => w.listed)) return null;
  const others = mine.filter((w) => w.listed && w.id !== here?.id);
  return (
    <AppSwitcher
      current={here && { slug: here.slug, name: here.name, kind: here.kind, role: roleOf(viewer.membership) }}
      others={others.map(({ slug, name, kind, roles }) => ({ slug, name, kind, role: roles.join(', ') }))}
      address={here && workspaceUrl(here, '/')}
    />
  );
}

// M19 T7b (§7.11): our mark and name on the main site, the workspace's building and name at its address. The shell is
// prerendered once for every host, so this reads the host in a boundary of its own.
// At an address the session is that school's alone (T7b), so the shell takes the school from the session and reads the
// workspace again only when there is no session to take it from (M19b, EDG-10).
async function schoolHere() {
  const place = await requestHost();
  if (place?.kind.at !== 'address') return null;
  const workspace = (await getViewer())?.workspace;
  // M20 (SMP-11): its own logo in place of the building, at the address's lasting link to it.
  if (workspace) {
    return {
      ...workspace,
      logo: workspace.logoKey ? '/api/address/logo' : null,
      ownName: workspace.modules.includes('site'),
    };
  }
  return (await hostSchool())?.school ?? null;
}

async function Top() {
  await connection();
  const school = await schoolHere();
  return (
    <Lockup
      school={school}
      markClassName={school ? 'size-10' : 'size-8'}
      nameClassName={cn(
        school ? 'line-clamp-2 text-[0.9375rem]' : 'text-[1.4375rem]',
        'group-data-[collapsible=icon]:sr-only',
      )}
    />
  );
}

// At the foot of the menu at a workspace's address, unless it shows under its own name alone (M25, SIT-06).
async function Powered() {
  await connection();
  const school = await schoolHere();
  if (!school || school.ownName) return null;
  return <PoweredBy className="mt-auto px-2.5 pt-3 group-data-[collapsible=icon]:hidden" />;
}

async function Tab() {
  await connection();
  const workspace = (await getViewer())?.workspace;
  return workspace && <WorkspaceTab id={workspace.id} slug={workspace.slug} name={workspace.name} />;
}

async function Account() {
  await connection();
  const viewer = await getViewer();
  if (!viewer) return null;
  return (
    <AppAccount
      name={viewer.name}
      contact={contactOf({ email: viewer.email, loginId: viewer.membership?.loginId })}
      role={roleOf(viewer.membership)}
      initials={initials(viewer.name)}
      platform={viewer.platformRoles.includes('superadmin')}
      help={Boolean(viewer.workspace)}
    />
  );
}

// M19 T9 (WSP-10): while the superadmin is inside a workspace, every page says so, with the way out.
async function Visit() {
  await connection();
  const viewer = await getViewer();
  if (!viewer?.entry || !viewer.workspace) return null;
  return (
    <div
      role="status"
      className="bg-foreground text-background mb-4 flex min-h-15 flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl py-2 pr-2.5 pl-5"
    >
      <p className="flex-1 text-[0.9375rem] font-medium">
        You are inside {viewer.workspace.name} as the platform’s superadmin. This visit is recorded and ends at{' '}
        {formatTime(viewer.entry.endsAt)}.
      </p>
      <ActionForm action={platformLeave} submitLabel="Leave" submitVariant="outline" />
    </div>
  );
}

// COM-03: the unread count on a small red badge over the bell, which opens the newest notices where one is (UX-13).
async function Bell() {
  await connection();
  // Someone with no workspace (their profile only) has no notifications.
  const { rows, unread } = (await getViewer())?.workspace ? await listRecentNotifications() : { rows: [], unread: 0 };
  return (
    <NotificationsPanel
      unread={unread}
      rows={rows}
      trigger={
        <button
          type="button"
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          className={`${PILL} relative grid size-10 place-items-center pointer-coarse:size-11`}
        >
          <BellIcon className="size-5" />
          {unread > 0 && (
            <span className="bg-destructive ring-card absolute -top-1 -right-1 grid h-4.5 min-w-4.5 place-items-center rounded-full px-1 text-[0.6875rem] font-semibold text-white tabular-nums ring-2">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      }
    />
  );
}

// M19 §7.9: who sees each menu item, by permission and by what the viewer does in this workspace; M20 (SMP-01): and by
// the workspace's modules. A test candidate has only their tests.
async function menuOf(viewer: Viewer | null): Promise<Menu> {
  const people = wordsFor(viewer?.workspace?.kind ?? 'institute').peoplePage;
  if (!viewer) return { shown: [], learner: true, people };
  // My learning is the main site's: at a workspace's address the person is that school's student.
  const learning = !viewer.learner && (await learnsAnywhere()) ? ['/learning'] : [];
  if (!viewer.workspace || !viewer.membership) return { shown: learning, learner: true, people };
  const { modules } = viewer.workspace;
  if (viewer.membership.candidate) return { shown: ['/tests', ...learning], learner: true, people };
  const facts = await getViewerFacts();
  const has = (permission: Permission) => viewer.permissions.has(permission);
  const items: [string, boolean][] = [
    ['/home', true],
    ['/courses', true],
    // M23: a university's classes are made and kept a term at a time, under Classes.
    [
      '/batches',
      !modules.includes('structure') &&
        (facts.teaches || has('batches.manage') || has('courses.view') || has('courses.manage')),
    ],
    ['/meetings', true],
    ['/catalog', has('courses.create') || has('courses.manage')],
    ['/tests', has('tests.create') || facts.takesTests],
    ['/results', facts.learns],
    ['/purchases', facts.learns || viewer.permissions.size === 0],
    // Whoever sets the outcomes sees how far they are reached.
    ['/reports', has('reports.view') || has('outcomes.manage')],
    ['/structure', has('structure.manage')],
    ['/classes', has('courses.manage') || has('courses.view')],
    ['/exams', has('evaluation.view') || has('evaluation.manage')],
    // For whoever keeps the settings too, it is the last section of Settings (M20 Q1).
    ['/admin/audit', has('audit.view') && !has('workspace.settings')],
    ['/earnings', has('store.sales') || has('store.manage') || has('store.payouts')],
    ['/people', has('members.view')],
    ['/settings', has('workspace.settings')],
  ];
  return {
    shown: [...learning, ...items.flatMap(([href, shown]) => (shown && hrefOn(href, modules) ? [href] : []))],
    learner: viewer.permissions.size === 0 && !facts.teaches,
    people,
  };
}

async function Nav() {
  await connection();
  return <AppNav menu={await menuOf(await getViewer())} />;
}

async function Crumbs() {
  await connection();
  return <AppBreadcrumb menu={await menuOf(await getViewer())} />;
}

async function Today() {
  await connection();
  return (
    <>
      <p className={`${PILL} flex h-10 items-center gap-2 px-4 text-sm font-medium max-lg:hidden`}>
        <CalendarBlankIcon className="size-4.5" />
        {formatLongDate(new Date())}
      </p>
      <span aria-hidden="true" className="bg-input mx-0.5 h-5.5 w-px max-lg:hidden" />
    </>
  );
}

// The shell, copied from Nija Works' FleetYo dashboard (Aniket, 16 Dec 2026): on the page's cream, the sidebar is
// white panels (the lockup, the workspace, the menu, the account) and the top bar another. The menu panel scrolls on its
// own, so the others stay in view.
export default function AppLayout({ children }: LayoutProps<'/'>) {
  return (
    <SidebarProvider className="[--sidebar-width-icon:5.375rem]! [--sidebar-width:17.125rem]!">
      {/* It reads the address, which is not known when the shell is prerendered, so it has a boundary of its own. */}
      <Suspense>
        <NavProgress />
      </Suspense>
      <Sidebar collapsible="icon" className="py-[1.125rem] pl-[1.125rem] group-data-[side=left]:border-r-0">
        <SidebarHeader className="surface h-15 shrink-0 flex-row items-center gap-2 py-0 pr-3 pl-4.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0 in-data-[mobile=true]:mx-3 in-data-[mobile=true]:mt-3">
          <Link
            href="/home"
            className="focus-visible:ring-ring/50 flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:ring-[3px] focus-visible:outline-none"
          >
            <Suspense fallback={<Skeleton className="h-8 w-36 rounded-lg" />}>
              <Top />
            </Suspense>
          </Link>
          <SidebarTrigger className="text-muted-foreground ml-auto size-9 rounded-[0.625rem] group-data-[collapsible=icon]:hidden in-data-[mobile=true]:hidden" />
        </SidebarHeader>
        <div className="mt-2.5 shrink-0 empty:hidden in-data-[mobile=true]:mx-3">
          <Suspense fallback={<Skeleton className="h-15 rounded-2xl" />}>
            <Switcher />
          </Suspense>
        </div>
        <SidebarContent className="surface mt-2.5 [scrollbar-width:none] gap-0 p-2.5 group-data-[collapsible=icon]:overflow-auto group-data-[collapsible=icon]:px-0 in-data-[mobile=true]:mx-3 [&::-webkit-scrollbar]:hidden">
          <Suspense
            fallback={
              <SidebarMenu>
                <SidebarMenuSkeleton showIcon />
                <SidebarMenuSkeleton showIcon />
                <SidebarMenuSkeleton showIcon />
              </SidebarMenu>
            }
          >
            <Nav />
          </Suspense>
          <Suspense>
            <Powered />
          </Suspense>
        </SidebarContent>
        <SidebarFooter className="mt-2.5 p-0 in-data-[mobile=true]:mx-3 in-data-[mobile=true]:mb-3">
          <Suspense fallback={<Skeleton className="h-15 rounded-2xl" />}>
            <Account />
          </Suspense>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="bg-background min-w-0 px-3 pb-6 md:px-[1.125rem] lg:pb-8">
        {/* The top bar stays in view; the strip of page colour round it hides what scrolls under it. */}
        <div className="bg-background sticky top-0 z-10 py-3 md:py-[1.125rem] print:hidden">
          <header className="surface flex h-15 items-center gap-3 pr-2.5 pl-3 md:pl-5">
            {/* Below 768 px the sidebar is a sheet this button opens; folded to the rail, it unfolds it. */}
            <SidebarTrigger
              className={`${PILL} size-10 md:hidden md:group-has-data-[state=collapsed]/sidebar-wrapper:inline-flex pointer-coarse:size-11`}
            />
            <Suspense fallback={<Skeleton className="h-4 w-32" />}>
              <Crumbs />
            </Suspense>
            <div className="ml-auto flex items-center gap-2">
              <Suspense>
                <Today />
              </Suspense>
              <Suspense fallback={<Skeleton className="size-10 rounded-full" />}>
                <Bell />
              </Suspense>
            </div>
          </header>
        </div>
        <Suspense>
          <Visit />
        </Suspense>
        <Suspense>
          <Tab />
        </Suspense>
        <div className="motion-safe:animate-in motion-safe:fade-in-0 min-w-0 flex-1 motion-safe:duration-500">
          {/* M18: this boundary belongs to the layout, so it shows on a full page load only; a click between pages keeps
              the current one until the next is ready (a skeleton, once shown, stays 300 ms). */}
          <Toaster>
            <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
          </Toaster>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
