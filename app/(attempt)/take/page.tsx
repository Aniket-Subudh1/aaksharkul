import type { Metadata } from 'next';
import { Take } from './take';

// M20c (EXM-02): where a test at the edge is taken. One page for every test and everyone: the test's id is after the #,
// which no server is sent, and the paper and the ticket are on the device. So the CDN gives it, and Start works while
// our server does not answer.
export const ensureStatic = 'navigation';
export const metadata: Metadata = { title: 'Your test' };

export default function TakePage() {
  return <Take />;
}
