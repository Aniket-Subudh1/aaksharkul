import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Slips } from './slips';
import { requireViewer } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Sign-in slips' };

// J10 step 1: opened by the action that made the PINs. The server has nothing to show here: it keeps only hashes.
export default async function SheetPage() {
  await connection();
  await requireViewer('members.view');
  return <Slips />;
}
