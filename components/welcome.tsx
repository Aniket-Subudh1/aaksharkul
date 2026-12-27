import type { ReactNode } from 'react';
import { SchoolArt } from '@/components/school-art';
import { cn } from '@/lib/cn';
import type { WorkspaceKind } from '@/lib/schemas/modules';

// The new look's welcome (17 Dec 2026): what the day turns on, on peach, beside the workspace's own building. On a phone
// the building sits above the words, which a wash keeps legible; `plain` leaves it out there, for a public page that
// must show its list within two screens (M21, UX-22).
export function Welcome({
  scene,
  name,
  eyebrow,
  title,
  text,
  plain = false,
  children,
}: {
  scene: WorkspaceKind;
  name?: string;
  eyebrow: string;
  title: string;
  text?: ReactNode;
  plain?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className="bg-welcome relative isolate overflow-hidden rounded-[1.75rem]">
      <SchoolArt
        scene={scene}
        name={name}
        sizes="(min-width: 1024px) 34rem, 22rem"
        priority
        className={cn(
          'absolute -top-12 -right-14 -z-10 w-[17rem] sm:-top-24 sm:-right-8 sm:w-[min(34rem,52%)]',
          plain && 'max-sm:hidden',
        )}
      />
      {!plain && (
        <div className="from-welcome/0 to-welcome absolute inset-x-0 bottom-0 -z-10 h-36 bg-gradient-to-b to-45% sm:hidden" />
      )}
      <div className={cn('grid gap-2 px-5 pb-5 sm:max-w-[min(38rem,58%)] sm:px-8 sm:py-7', plain ? 'pt-5' : 'pt-28')}>
        <p className="text-welcome-ink text-sm font-medium">{eyebrow}</p>
        <h1 className="text-[1.875rem] leading-[1.06] font-semibold tracking-[-0.045em] text-balance sm:text-[2.375rem]">
          {title}
        </h1>
        {text && <p className="text-welcome-ink text-base leading-normal">{text}</p>}
        {children && <div className="mt-3 flex flex-wrap gap-2.5">{children}</div>}
      </div>
    </section>
  );
}
