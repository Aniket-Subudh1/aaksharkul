import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

// Tones picked from the course code, so a course without a picture keeps one look on every page (17 Oct 2026). Since
// 16 Dec 2026 they are Swaraloka's lesson tiles: ink lit by saffron from a corner, saffron with ink, and peach with ink.
const TONES = [
  {
    cover:
      'bg-foreground text-white [--cover-glow:radial-gradient(90%_130%_at_0%_100%,rgb(255_129_46/0.45),transparent_65%)]',
    chip: 'bg-foreground/[0.06] text-foreground',
  },
  {
    cover: 'bg-brand text-foreground',
    chip: 'bg-brand-soft text-brand-ink',
  },
  {
    cover: 'bg-brand-soft text-foreground',
    chip: 'bg-brand-soft text-brand-ink',
  },
];

export function coverTone(code: string) {
  return TONES[[...code].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % TONES.length];
}

// A class's cover (M03b): the teacher's picture when there is one (offering-cover, through /api/files), else the
// code's tone under a dot grid with the code's digits large and faint. A course without a code (M20) takes its tone from
// its title. Course cards and the classroom header use it.
export function CourseCover({
  code,
  title,
  coverKey,
  className,
  children,
}: {
  code: string;
  title: string;
  coverKey: string | null;
  className?: string;
  children?: ReactNode;
}) {
  if (coverKey) {
    return (
      <span className={cn('relative flex flex-col justify-end overflow-hidden text-white', className)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a redirect to storage; next/image would proxy the bytes */}
        <img src={`/api/files/${coverKey}`} alt="" className="absolute inset-0 size-full object-cover" />
        <span aria-hidden="true" className="absolute inset-0 bg-linear-to-t from-black/75 to-transparent" />
        {children}
      </span>
    );
  }
  return (
    <span
      className={cn(
        'cover-dots relative flex flex-col justify-end overflow-hidden',
        coverTone(code || title).cover,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="font-display absolute -top-[0.15em] -right-[0.08em] text-[6rem] leading-none opacity-10"
      >
        {code.replace(/^\D+/, '')}
      </span>
      {children}
    </span>
  );
}
