import Image from 'next/image';
import markBlack from '@/public/brand/mark-black.png';
import { cn } from '@/lib/cn';

// Devsomeware's mark (M13), black on the light theme. The words beside it are the accessible name, so the picture is
// decorative.
export function BrandMark({ className, priority = false }: { className?: string; priority?: boolean }) {
  return (
    <span className={cn('relative inline-grid shrink-0 place-items-center', className)}>
      <Image
        src={markBlack}
        alt=""
        sizes="48px"
        loading={priority ? 'eager' : 'lazy'}
        className="size-full object-contain"
      />
    </span>
  );
}
