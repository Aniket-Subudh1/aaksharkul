'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { setOfferingCover } from '../actions';
import { PictureDrop } from '@/components/picture-drop';

const FRAME = 'h-28 overflow-hidden rounded-t-2xl sm:h-43';

// The cover over a course's title, as on a Facebook page (Aniket, 18 Dec 2026): on the Overview only, so the other tabs
// keep one slim row. Whoever teaches changes it on the picture itself; the server sends the picture.
export function CourseBanner({
  offeringId,
  label,
  children,
}: {
  offeringId: string;
  // The camera button's words; null for anyone who may not change the cover.
  label: string | null;
  children: ReactNode;
}) {
  if (usePathname() !== `/courses/${offeringId}`) return null;
  return (
    <div data-banner>
      {label ? (
        <PictureDrop
          purpose="offering-cover"
          contextId={offeringId}
          name="cover"
          fields={{ offeringId }}
          action={setOfferingCover}
          label={label}
          className={FRAME}
          buttonClassName="right-3.5 bottom-3.5"
        >
          {children}
        </PictureDrop>
      ) : (
        <div className={`relative ${FRAME}`}>{children}</div>
      )}
    </div>
  );
}
