import type { ReactNode } from 'react';
import { ForgetTests } from '@/components/forget-tests';
import { Lockup, PoweredBy } from '@/components/lockup';
import { OwedAnswers } from '@/components/owed-answers';
import { SchoolArt } from '@/components/school-art';
import { Skeleton } from '@/components/ui/skeleton';
import { BRAND } from '@/lib/schemas/common';
import type { WorkspaceKind } from '@/lib/schemas/modules';

// The picture is as wide as it can be while its whole height shows; its panel is the container it is measured against.
export const AUTH_ART = {
  priority: true,
  sizes: '(min-width: 1024px) 57vw, 100vw',
  className: 'w-[min(100cqw,116.67cqh)]',
};
// The fields and buttons of these screens.
export const AUTH_INPUT = 'h-12 rounded-xl text-[0.9375rem]';

const GRID = 'bg-card grid min-h-dvh max-lg:grid-rows-[auto_1fr] lg:grid-cols-[57fr_43fr]';

// Signing up, signing in and choosing a password (design of 17 Dec 2026): the school on the left, the form on the right.
// On a phone the school is a strip above the form, short enough to keep the form's button in view. It fills the screen:
// the auth layout gives way to `data-wide`. T7b: at a workspace's address (`school`), its building with its name on the
// board, its name in place of ours, and "Powered by Aaksharkul" at the foot, unless it shows under its own name alone.
export function AuthScreen({
  school = null,
  art = <SchoolArt scene={school?.kind ?? 'individual'} name={school?.name ?? BRAND.product} {...AUTH_ART} />,
  words,
  strip = 'h-44',
  top,
  credit,
  children,
}: {
  school?: { name: string; kind: WorkspaceKind; logo?: string | null; ownName?: boolean } | null;
  art?: ReactNode;
  words: [string, string];
  strip?: string;
  top?: ReactNode;
  credit?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div data-wide className={GRID}>
      <ForgetTests />
      <OwedAnswers />
      <div className={`bg-brand-soft relative overflow-hidden lg:h-auto ${strip}`}>
        <div className="absolute top-4 left-5 z-10 flex items-center gap-2.5 lg:top-10 lg:left-12">
          <Lockup
            school={school}
            markClassName={school ? 'bg-card size-9 lg:size-11' : 'size-8 lg:size-9'}
            nameClassName={school ? 'text-base lg:text-[1.1875rem]' : 'text-xl lg:text-[1.4375rem]'}
          />
        </div>
        <div className="[container-type:size] absolute inset-0 grid place-items-center max-lg:place-items-end lg:top-18 lg:bottom-32">
          {art}
        </div>
        <p
          aria-hidden="true"
          className="font-display absolute bottom-11 left-12 text-[3.5rem] leading-[1.04] tracking-[-0.04em] max-lg:hidden"
        >
          {words[0]}
          <br />
          {words[1]}
        </p>
      </div>
      <div className="flex flex-col px-5 pt-6 pb-6 sm:px-10 lg:pt-12 lg:pb-8">
        <div className="mx-auto flex w-full max-w-[25rem] flex-1 flex-col">
          {top}
          <div className="grid flex-1 content-start gap-6 pt-6 lg:content-center lg:gap-7 lg:pt-0">{children}</div>
        </div>
        {school ? (
          !school.ownName && (
            <p className="mt-6 text-center">
              <PoweredBy />
            </p>
          )
        ) : (
          <p className="text-muted-foreground mt-6 text-center text-xs">
            © {BRAND.legal}
            {credit}
          </p>
        )}
      </div>
    </div>
  );
}

export function AuthHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="grid gap-2.5">
      <h1 className="font-display text-[1.75rem] leading-[1.15] lg:text-[2rem]">{title}</h1>
      {children && <p className="text-muted-foreground text-[0.9375rem] leading-relaxed">{children}</p>}
    </div>
  );
}

export function AuthSkeleton() {
  return (
    <div data-wide className={GRID}>
      <div className="bg-brand-soft max-lg:h-44" />
      <div
        aria-busy="true"
        aria-label="Loading"
        className="mx-auto grid w-full max-w-[25rem] content-center gap-5 px-5"
      >
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-12 rounded-xl" />
        <Skeleton className="h-12 rounded-xl" />
        <Skeleton className="h-12 rounded-xl" />
      </div>
    </div>
  );
}
