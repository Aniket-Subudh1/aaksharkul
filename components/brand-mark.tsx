import Image from 'next/image';
import mark from '@/public/brand/mark.webp';
import { cn } from '@/lib/cn';

// Aaksharkul's mark (M13, 16 Dec 2026): a lotus of pages whose centre petal is a saffron pen nib, over an open book.
// The words beside it are the accessible name, so the picture is decorative. M19b (EDG-07): the file is 128 pixels,
// enough for the largest place it is shown (56), and goes out as it is, like the page icons.
export function BrandMark({ className, priority = false }: { className?: string; priority?: boolean }) {
  return (
    <span className={cn('relative inline-grid shrink-0 place-items-center', className)}>
      <Image
        src={mark.src}
        width={128}
        height={128}
        unoptimized
        alt=""
        loading={priority ? 'eager' : 'lazy'}
        className="size-full object-contain"
      />
    </span>
  );
}
