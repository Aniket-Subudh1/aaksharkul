import type { ReactNode } from 'react';
import { prefetch } from 'next/cache';

// M18 (02 §5.5): what this wraps stays out of the route's shared shell, which every link loads and which is static, and
// is loaded ahead of a click by a link that asks for it (IntentLink), or else at the click. The region inside declares
// how long a browser may keep it (`'use cache: private'` with the `screen` lifetime).
export async function Preload({ children }: { children: ReactNode }) {
  await prefetch();
  return children;
}
