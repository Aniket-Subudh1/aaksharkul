import { Suspense } from 'react';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import { SiteEditor } from '@/components/site-editor';
import { requireViewer } from '@/lib/auth/session';
import { getSiteEditor } from '@/lib/data/sites';

export const metadata: Metadata = { title: 'Site' };

// M25 (SIT-04, J5): the full-screen editor of a workspace's landing page (UX-06): no menu beside it, opened from
// Settings. For whoever may build the site, where the workspace has the add-on; nobody else finds it.
export default function SiteEditorPage() {
  return (
    <Suspense>
      <Editor />
    </Suspense>
  );
}

async function Editor() {
  await connection();
  const editor = await getSiteEditor();
  const viewer = await requireViewer('site.manage');
  return <SiteEditor editor={editor} workspaceId={viewer.workspace?.id ?? ''} />;
}
