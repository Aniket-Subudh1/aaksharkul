import Image from 'next/image';
import mark from '@/public/brand/mark.png';
import { cn } from '@/lib/cn';

// Aaksharkul's mark (M13, 16 Dec 2026): a lotus of pages whose centre petal is a saffron pen nib, over an open book.
// The words beside it are the accessible name, so the picture is decorative.
export function BrandMark({ className, priority = false }: { className?: string; priority?: boolean }) {
  return (
    <span className={cn('relative inline-grid shrink-0 place-items-center', className)}>
      <Image
        src={mark}
        alt=""
        sizes="48px"
        loading={priority ? 'eager' : 'lazy'}
        className="size-full object-contain"
      />
    </span>
  );
}
