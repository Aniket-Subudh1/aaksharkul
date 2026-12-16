import { BrandMark } from '@/components/brand-mark';
import { BRAND } from '@/lib/schemas/common';

// The sign-in screens (saffron and white, 16 Dec 2026): the lockup along the top of the grey page and the form in one
// white card, as the app's cards. Signing in and up fill the screen instead: `AuthScreen` carries `data-wide`.
export default function AuthLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="group/auth flex min-h-dvh flex-col">
      <header className="flex items-center gap-3 px-5 py-4 group-has-data-wide/auth:hidden sm:px-10">
        <BrandMark priority className="size-10" />
        <span className="grid gap-1 leading-none">
          <span className="font-wordmark pt-1 text-[1.375rem] font-semibold tracking-[-0.01em]">{BRAND.product}</span>
          <span className="text-muted-foreground text-xs">
            <span lang="hi" className="font-wordmark font-medium">
              अक्षरकुल
            </span>{' '}
            · Learning Management System
          </span>
        </span>
      </header>
      <main className="motion-safe:animate-in motion-safe:fade-in-0 mx-auto flex w-full max-w-[27rem] flex-1 flex-col justify-center px-5 py-10 has-data-wide:max-w-none has-data-wide:p-0 motion-safe:duration-700">
        <div className="surface p-6 has-data-wide:rounded-none has-data-wide:p-0 has-data-wide:ring-0 sm:p-8">
          {children}
        </div>
      </main>
      <p className="text-muted-foreground px-5 pb-6 text-center text-xs group-has-data-wide/auth:hidden">
        © {BRAND.legal} · Page icons adapted from{' '}
        <a
          href="https://www.figma.com/community/file/1166831539721848736"
          className="underline-offset-2 hover:underline"
        >
          Solar by 480 Design
        </a>
        ,{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/" className="underline-offset-2 hover:underline">
          CC BY 4.0
        </a>
      </p>
    </div>
  );
}
