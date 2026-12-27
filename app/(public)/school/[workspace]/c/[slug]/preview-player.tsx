'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

// M21 §7.1 (STO-01, UX-14): a free preview plays in place, without signing in, in a window that has its own address
// (`?preview=<lesson>`). Only the lessons the page itself marks as previews open one.
export function PreviewPlayer({ previews }: { previews: readonly { id: string; title: string }[] }) {
  const pathname = usePathname();
  const asked = useSearchParams().get('preview');
  const lesson = previews.find((preview) => preview.id === asked);
  if (!lesson) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && window.history.replaceState(null, '', pathname)}>
      <DialogContent className="gap-4 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">{lesson.title}</DialogTitle>
          <DialogDescription>A free preview. Buy the course to watch every lesson.</DialogDescription>
        </DialogHeader>
        <video
          controls
          autoPlay
          playsInline
          preload="metadata"
          controlsList="nodownload"
          src={`/api/previews/${lesson.id}`}
          className="aspect-video w-full rounded-xl bg-black"
        />
      </DialogContent>
    </Dialog>
  );
}
